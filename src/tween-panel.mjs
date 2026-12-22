/**
 * The Tween tab (beside Properties), modelled on Stick Nodes' frame tweening.
 *
 * Pick a keyframe on the advanced timeline; the tab tweens from it to the next keyframe (or from the previous one
 * to it). Settings: tween frames, hold at start / end (Stick Nodes' delay), spacing on ones / twos / threes, the
 * curve (Stick Nodes' interpolations) and ease in / out. Applying replaces whatever lies between the two keyframes
 * with real keyframes at the tweened poses (engine `sheetBakeInbetweens` with per-frame source ticks), marked
 * `tweened` so the timeline draws them orange. They stay editable; Remove and Keep as keyframes act on the run.
 * Only the active layer changes; the layer keeps its length. Drawing layers are not tweened. docs/TIMELINE.md.
 */
import {escapeHTML, renderInspector} from './inspector-kit.mjs';
import {t as interfaceText} from './localization.mjs';
import {updateInspectorDOM} from './inspector-dom.mjs';
import {sheetKeyAt} from './layer-sheet.mjs';

const STORE = 'stykanimate.tween.v1';
const LIMIT = 500;
export const TWEEN_DEFAULTS = Object.freeze({frames: 3, curve: 'linear', ease: 'in-out', holdStart: 0, holdEnd: 0, spacing: 1, direction: 'next'});

const bounceOut = t => {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + .75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + .9375;
  return n * (t -= 2.625 / d) * t + .984375;
};
/** Stick Nodes' interpolations that stay between the two poses (no overshoot: a pose past a keyframe cannot be sampled). */
export const CURVES = Object.freeze([
  {id: 'linear', in: t => t},
  {id: 'sine', in: t => 1 - Math.cos(t * Math.PI / 2)},
  {id: 'quad', in: t => t * t},
  {id: 'cubic', in: t => t ** 3},
  {id: 'quart', in: t => t ** 4},
  {id: 'quint', in: t => t ** 5},
  {id: 'expo', in: t => t <= 0 ? 0 : 2 ** (10 * t - 10)},
  {id: 'circ', in: t => 1 - Math.sqrt(1 - t * t)},
  {id: 'bounce', in: t => 1 - bounceOut(1 - t)},
]);
const EASES = [{id: 'in', key: 'tweenPanel.easeIn'}, {id: 'out', key: 'tweenPanel.easeOut'}, {id: 'in-out', key: 'tweenPanel.easeInOut'}];
const SPACINGS = [{id: 1, key: 'tweenPanel.ones'}, {id: 2, key: 'tweenPanel.twos'}, {id: 3, key: 'tweenPanel.threes'}];

export function curveValue(curveId, ease, t) {
  const curve = CURVES.find(item => item.id === curveId) ?? CURVES[0];
  if (curve.id === 'linear') return t;
  if (ease === 'in') return curve.in(t);
  if (ease === 'out') return 1 - curve.in(1 - t);
  return t < .5 ? curve.in(2 * t) / 2 : 1 - curve.in(2 * (1 - t)) / 2;
}

/** The progress (0 = start keyframe, 1 = end keyframe) of every frame the tween adds, holds included. */
export function tweenSamples(o) {
  const out = [];
  for (let i = 0; i < o.holdStart; i++) out.push(0);
  for (let j = 1; j <= o.frames; j++) {
    const shown = Math.floor((j - 1) / o.spacing) * o.spacing + 1;
    out.push(curveValue(o.curve, o.ease, shown / (o.frames + 1)));
  }
  for (let i = 0; i < o.holdEnd; i++) out.push(1);
  return out;
}

const solid = key => Boolean(key) && !key.empty && key.value?.frameId !== null;
const say = interfaceText;

function loadOptions(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(STORE) ?? 'null') ?? {};
    return sanitize({...TWEEN_DEFAULTS, ...raw});
  } catch { return {...TWEEN_DEFAULTS}; }
}
function sanitize(o) {
  const count = (v, min, fallback) => Number.isFinite(Number(v)) ? Math.max(min, Math.min(LIMIT, Math.round(Number(v)))) : fallback;
  return {
    frames: count(o.frames, 0, TWEEN_DEFAULTS.frames),
    holdStart: count(o.holdStart, 0, 0), holdEnd: count(o.holdEnd, 0, 0),
    spacing: [1, 2, 3].includes(Number(o.spacing)) ? Number(o.spacing) : 1,
    curve: CURVES.some(c => c.id === o.curve) ? o.curve : 'linear',
    ease: EASES.some(e => e.id === o.ease) ? o.ease : 'in-out',
    direction: o.direction === 'previous' ? 'previous' : 'next',
  };
}

/** What the playhead is on, for the active layer of the layer timeline. */
export function tweenContext(editor, timelineMode) {
  if (timelineMode === 'simple') return {problem: say('tweenPanel.needsAdvanced')};
  const sheet = editor?.report?._styk?.layerSheet;
  if (!sheet) return {problem: say('tweenPanel.noLayerSheet')};
  const id = editor.activeLayerId, layer = editor.getLayer?.(id);
  if (!layer) return {problem: say('tweenPanel.selectLayer')};
  if (layer.drawing) return {problem: say('tweenPanel.drawingLayer'), layer};
  const track = sheet.tracks?.[id], keys = track?.keys ?? [], {key, index} = sheetKeyAt(track, editor.tick);
  if (!solid(key) || key.tick !== editor.tick)
    return {problem: say('tweenPanel.selectKeyframe', {layer: layer.name}), layer};
  if (key.tweened) {
    let a = index, b = index;
    while (a > 0 && keys[a].tweened) a--;
    while (b < keys.length - 1 && keys[b].tweened) b++;
    return {generated: true, id, layer, key, from: keys[a], to: keys[b]?.tweened ? null : keys[b], position: index - a, count: b - a - 1, locked: Boolean(layer.locked)};
  }
  let b = index + 1, a = index - 1;
  while (b < keys.length && keys[b].tweened) b++;
  while (a >= 0 && keys[a].tweened) a--;
  return {id, layer, key, next: solid(keys[b]) ? keys[b] : null, previous: solid(keys[a]) ? keys[a] : null,
    nextRun: b - index - 1, previousRun: index - a - 1, locked: Boolean(layer.locked)};
}

/** The spacing preview: the curve with a dot per added frame, and an animator's spacing chart under it. */
function previewMarkup(o) {
  const W = 260, H = 96, pad = 10, chartY = H + 22, samples = tweenSamples(o), n = samples.length;
  const x = i => pad + (W - 2 * pad) * i, y = v => pad + (H - 2 * pad) * (1 - v);
  let path = '';
  for (let s = 0; s <= 48; s++) { const t = s / 48; path += `${s ? 'L' : 'M'}${x(t).toFixed(1)} ${y(curveValue(o.curve, o.ease, t)).toFixed(1)}`; }
  const dots = samples.map((v, i) => `<circle cx="${x((i + 1) / (n + 1)).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" class="tween-dot"/>`).join('');
  const ticks = samples.map(v => `<line x1="${x(v).toFixed(1)}" x2="${x(v).toFixed(1)}" y1="${chartY - 6}" y2="${chartY + 6}" class="tween-tick"/>`).join('');
  const keyTick = v => `<circle cx="${x(v)}" cy="${chartY}" r="4.5" fill="currentColor"/>`;
  return `<figure class="tween-preview" aria-label="${escapeHTML(say('tweenPanel.preview'))}">
    <svg viewBox="0 0 ${W} ${chartY + 16}" width="100%" role="img" aria-hidden="true">
      <rect x="${pad}" y="${pad}" width="${W - 2 * pad}" height="${H - 2 * pad}" rx="4" fill="none" stroke="currentColor" stroke-opacity=".18"/>
      <path d="${path}" fill="none" stroke="currentColor" stroke-opacity=".55" stroke-width="1.5"/>${dots}
      <line x1="${x(0)}" x2="${x(1)}" y1="${chartY}" y2="${chartY}" stroke="currentColor" stroke-opacity=".4"/>${ticks}${keyTick(0)}${keyTick(1)}
    </svg>
    <figcaption>${escapeHTML(say('tweenPanel.previewCaption'))}</figcaption>
  </figure>`;
}

const layerEndOf = (editor, id) => editor.report._styk.layerSheet.tracks[id]?.end ?? 0;
/** Fewer frames than before: the layer's last keyframe holds longer, so the layer keeps its length (no empty end). */
function keepLength(editor, ids, layerEnd, net) {
  if (net < 0) editor.sheetInsertFrames(ids, layerEnd + net, -net);
}

/**
 * Replaces the frames between the keyframes at `start` and `end` on layer `id` with one tween frame per sample (the
 * progress `tweenSamples` gives), in one undo step. Returns the tick the end keyframe moved to.
 */
export function bakeTween(editor, id, start, end, samples) {
  const ids = [id], n = samples.length, between = end - start - 1, b = start + n + 1, layerEnd = layerEndOf(editor, id);
  editor.movieclipBatch(say('tweenPanel.historyTween'), () => {
    if (between > 0) editor.sheetRemoveFrames(ids, start + 1, end - 1);
    editor.sheetInsertFrames(ids, start + 1, n);
    keepLength(editor, ids, layerEnd, n - between);
    // Sampled on a linear segment, so the curve alone decides the spacing.
    editor.sheetSetEasing(ids, start, start, {interpolation: 'linear'});
    editor.sheetBakeInbetweens(ids, start, b, {sources: samples.map(v => start + v * (b - start))});
    // Every frame is a key now; hold easing keeps a later drag of one of them a plain hold.
    editor.sheetSetEasing(ids, start, b - 1, {interpolation: 'constant'});
  });
  return b;
}

/** Deletes the frames between the keyframes at `start` and `end` on layer `id`, in one undo step; the layer keeps its length. */
export function removeTween(editor, id, start, end) {
  const layerEnd = layerEndOf(editor, id), between = end - start - 1;
  if (between < 1) return;
  editor.movieclipBatch(say('tweenPanel.historyRemove'), () => {
    editor.sheetRemoveFrames([id], start + 1, end - 1);
    keepLength(editor, [id], layerEnd, -between);
  });
}

export function installTweenPanel({editor, actions, root, open, storage = globalThis.localStorage, timelineMode, pause, finishEdit, toast, onError}) {
  const body = document.createElement('div');
  body.id = 'tween-body';
  body.className = 'tween-body';
  root.append(body);
  let options = loadOptions(storage), shown = true, frame = 0;
  const save = () => { try { storage?.setItem(STORE, JSON.stringify(options)); } catch { /* private mode */ } };
  const set = changes => { options = sanitize({...options, ...changes}); save(); render(); };
  const run = fn => { try { return fn(); } catch (error) { onError?.(error); } finally { render(); } };

  function segment(c) {
    const forward = options.direction === 'next';
    const start = forward ? c.key : c.previous, end = forward ? c.next : c.key;
    return {start, end, run: forward ? c.nextRun : c.previousRun, between: start && end ? end.tick - start.tick - 1 : 0};
  }

  function descriptor() {
    const c = tweenContext(editor, timelineMode());
    if (c.problem) return {kind: 'tween', sections: [
      {id: 'tween-intro', title: say('tweenPanel.title'), icon: 'tween', rows: [{kind: 'meta', text: c.problem},
        {kind: 'meta', text: say('tweenPanel.about')}]},
    ]};
    if (c.generated) {
      const from = c.from.tick + 1, to = c.to ? c.to.tick + 1 : null, layer = c.layer.name;
      return {kind: 'tween', sections: [
        {id: 'tween-generated', title: say('tweenPanel.generatedTitle', {position: c.position, count: c.count}), icon: 'tween', rows: [
          {kind: 'meta', text: to ? say('tweenPanel.generatedAbout', {from, to, layer}) : say('tweenPanel.generatedAboutEnd', {from, layer})},
          {kind: 'actions', fill: true, label: say('tweenPanel.goTo'), items: [
            {action: 'tween-goto-start', label: say('tweenPanel.goToKeyframe', {frame: from}), text: true, variant: 'outline'},
            ...(to ? [{action: 'tween-goto-end', label: say('tweenPanel.goToKeyframe', {frame: to}), text: true, variant: 'outline'}] : []),
          ]},
          {kind: 'actions', fill: true, label: say('tweenPanel.keep'), items: [
            {action: 'tween-keep-one', label: say('tweenPanel.keepOne'), text: true, variant: 'ghost', disabled: c.locked,
              tip: say('tweenPanel.keepOneTip')},
          ]},
        ]},
      ]};
    }
    const {start, end, run, between} = segment(c), samples = tweenSamples(options), added = samples.length;
    const forward = options.direction === 'next';
    const layer = c.layer.name;
    const where = start && end ? say('tweenPanel.span', {from: start.tick + 1, to: end.tick + 1, layer}) : '';
    const missing = say(forward ? 'tweenPanel.noNext' : 'tweenPanel.noPrevious', {layer});
    const replaces = !between ? '' : ' ' + (run === between ? say('tweenPanel.replacesTween', {count: between}) : say('tweenPanel.replaces', {count: between}));
    const ready = Boolean(start && end) && !c.locked && added > 0;
    const stepper = key => {
      const label = say(`tweenPanel.${key}`);
      return {kind: 'stepper', id: `tween-${key}`, label, value: options[key], min: 0, max: LIMIT, disabled: c.locked, data: {'tween-field': key},
        down: {action: `tween-${key}-less`, label: say('tweenPanel.less', {label})}, up: {action: `tween-${key}-more`, label: say('tweenPanel.more', {label})}, tip: say(`tweenPanel.${key}Tip`)};
    };
    const held = options.holdStart + options.holdEnd;
    const linear = options.curve === 'linear';
    return {kind: 'tween', sections: [
      {id: 'tween-target', title: say('tweenPanel.keyframe', {frame: c.key.tick + 1}), icon: 'tween', rows: [
        {kind: 'segmented', mode: 'pressed', label: say('tweenPanel.direction'), description: say('tweenPanel.directionDescription'), fill: true, value: options.direction, options: [
          {value: 'previous', label: say('tweenPanel.fromPrevious'), action: 'tween-direction-previous', disabled: !c.previous, tip: say('tweenPanel.fromPreviousTip')},
          {value: 'next', label: say('tweenPanel.toNext'), action: 'tween-direction-next', disabled: !c.next, tip: say('tweenPanel.toNextTip')},
        ]},
        {kind: 'meta', text: c.locked ? say('tweenPanel.locked') : start && end ? where + replaces : missing},
      ]},
      {id: 'tween-timing', title: say('tweenPanel.timing'), icon: 'timeline', rows: [
        stepper('frames'), stepper('holdStart'), stepper('holdEnd'),
        {kind: 'segmented', mode: 'pressed', label: say('tweenPanel.spacing'), description: say('tweenPanel.spacing'), fill: true, value: options.spacing,
          options: SPACINGS.map(s => ({value: s.id, label: say(s.key), action: `tween-spacing-${s.id}`, tip: s.id === 1 ? say('tweenPanel.onesTip') : say('tweenPanel.heldTip', {count: s.id})}))},
        {kind: 'meta', text: held ? say('tweenPanel.addsWithHolds', {count: added, moving: options.frames, held}) : say('tweenPanel.addsMoving', {count: added})},
      ]},
      {id: 'tween-motion', title: say('tweenPanel.motion'), icon: 'tween', rows: [
        {kind: 'select', id: 'tween-curve', label: say('tweenPanel.curve'), value: options.curve, data: {'tween-field': 'curve'},
          options: CURVES.map(curve => ({value: curve.id, label: say(`tweenPanel.curve.${curve.id}`)}))},
        {kind: 'segmented', mode: 'pressed', label: say('tweenPanel.ease'), description: say('tweenPanel.ease'), fill: true, value: options.ease, disabled: linear,
          options: EASES.map(e => ({value: e.id, label: say(e.key), action: `tween-ease-${e.id}`, tip: linear ? say('tweenPanel.easeNeedsCurve') : undefined}))},
        {kind: 'markup', html: previewMarkup(options)},
      ]},
      {id: 'tween-apply', title: say('tweenPanel.apply'), icon: 'check', rows: [
        {kind: 'actions', fill: true, label: say('tweenPanel.applyTween'), items: [
          {action: 'tween-apply', icon: 'tween', label: say(run || between ? 'tweenPanel.replace' : 'tweenPanel.add', {count: added}), text: true, variant: 'primary', disabled: !ready},
        ]},
        {kind: 'actions', fill: true, label: say('tweenPanel.frames'), items: [
          {action: 'tween-remove', icon: 'trash', label: say('tweenPanel.remove'), text: true, variant: 'ghost', disabled: !run || c.locked,
            tip: say('tweenPanel.removeTip')},
          {action: 'tween-keep', icon: 'check', label: say('tweenPanel.keepAll'), text: true, variant: 'ghost', disabled: !run || c.locked,
            tip: say('tweenPanel.keepAllTip')},
        ]},
        {kind: 'actions', label: say('tweenPanel.settings'), items: [{action: 'tween-reset', label: say('tweenPanel.reset'), text: true, variant: 'ghost', size: 'sm'}]},
        {kind: 'meta', text: say('tweenPanel.footer')},
      ]},
    ]};
  }

  function render() {
    if (!shown || !root.isConnected) return;
    try { updateInspectorDOM(body, renderInspector(descriptor(), {kind: 'tween'})); }
    catch (error) { onError?.(error); }
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); };

  function current() {
    const c = tweenContext(editor, timelineMode());
    if (c.problem) { toast(c.problem); return null; }
    if (c.locked) { toast(say('tweenPanel.locked')); return null; }
    return c;
  }
  function apply() {
    const c = current();
    if (!c || c.generated) return;
    const {start, end} = segment(c), samples = tweenSamples(options), n = samples.length;
    if (!start || !end) return toast(say(options.direction === 'next' ? 'tweenPanel.noNextToast' : 'tweenPanel.noPreviousToast'));
    if (!n) return toast(say('tweenPanel.nothingToAdd'));
    pause?.(); finishEdit?.();
    const b = bakeTween(editor, c.id, start.tick, end.tick, samples);
    editor.seek(options.direction === 'next' ? start.tick : b);
  }
  function onRun(fn) {
    const c = current();
    if (!c || c.generated) return;
    const {start, end, run} = segment(c);
    if (!start || !end || !run) return;
    pause?.(); finishEdit?.();
    fn([c.id], start, end);
  }

  Object.assign(actions, {
    'tween-panel': () => api.open(),
    'tween-apply': () => run(apply),
    'tween-remove': () => run(() => onRun((ids, start, end) => {
      removeTween(editor, ids[0], start.tick, end.tick);
      editor.seek(options.direction === 'next' ? start.tick : start.tick + 1);
    })),
    'tween-keep': () => run(() => onRun((ids, start, end) => editor.sheetMarkTweened(ids, start.tick + 1, end.tick - 1, false))),
    'tween-keep-one': () => run(() => { const c = current(); if (c?.generated) editor.sheetMarkTweened([c.id], c.key.tick, c.key.tick, false); }),
    'tween-goto-start': () => run(() => { const c = current(); if (c?.generated) editor.seek(c.from.tick); }),
    'tween-goto-end': () => run(() => { const c = current(); if (c?.generated && c.to) editor.seek(c.to.tick); }),
    'tween-reset': () => set({...TWEEN_DEFAULTS}),
    'tween-direction-next': () => set({direction: 'next'}),
    'tween-direction-previous': () => set({direction: 'previous'}),
    ...Object.fromEntries(EASES.map(e => [`tween-ease-${e.id}`, () => set({ease: e.id})])),
    ...Object.fromEntries(SPACINGS.map(s => [`tween-spacing-${s.id}`, () => set({spacing: s.id})])),
    ...Object.fromEntries(['frames', 'holdStart', 'holdEnd'].flatMap(key => [
      [`tween-${key}-less`, () => set({[key]: options[key] - 1})], [`tween-${key}-more`, () => set({[key]: options[key] + 1})]])),
  });
  body.addEventListener('change', event => {
    const field = event.target.closest('[data-tween-field]')?.dataset.tweenField ?? event.target.id?.replace(/^tween-/, '');
    if (['frames', 'holdStart', 'holdEnd', 'curve'].includes(field)) set({[field]: event.target.value});
  });
  // Typing in the counts must not reach the editor's hotkeys.
  body.addEventListener('keydown', event => { if (event.target.matches('input,select')) event.stopPropagation(); });
  editor.addEventListener('change', schedule);

  const api = {
    open: () => open?.(),
    render,
    schedule,
    visible(value) { shown = value; if (value) render(); },
    get options() { return {...options}; },
  };
  return api;
}
