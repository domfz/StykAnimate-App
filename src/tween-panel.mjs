/**
 * Nightshift: the Tween tab (beside Properties), modelled on Stick Nodes' frame tweening.
 *
 * Pick a keyframe on the advanced timeline; the tab tweens from it to the next keyframe (or from the previous one
 * to it). Settings: tween frames, hold at start / end (Stick Nodes' delay), spacing on ones / twos / threes, the
 * curve (Stick Nodes' interpolations) and ease in / out. Applying replaces whatever lies between the two keyframes
 * with real keyframes at the tweened poses (engine `sheetBakeInbetweens` with per-frame source ticks), marked
 * `tweened` so the timeline draws them orange. They stay editable; Remove and Keep as keyframes act on the run.
 * Only the active layer changes. UI strings are English on purpose (Nightshift is a personal build).
 */
import {renderInspector} from './inspector-kit.mjs';
import {updateInspectorDOM} from './inspector-dom.mjs';
import {sheetKeyAt} from './layer-sheet.mjs';

const STORE = 'nightshift.tween.v1';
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
  {id: 'linear', label: 'Linear', in: t => t},
  {id: 'sine', label: 'Sine', in: t => 1 - Math.cos(t * Math.PI / 2)},
  {id: 'quad', label: 'Quadratic', in: t => t * t},
  {id: 'cubic', label: 'Cubic', in: t => t ** 3},
  {id: 'quart', label: 'Quartic', in: t => t ** 4},
  {id: 'quint', label: 'Quintic', in: t => t ** 5},
  {id: 'expo', label: 'Exponential', in: t => t <= 0 ? 0 : 2 ** (10 * t - 10)},
  {id: 'circ', label: 'Circular', in: t => 1 - Math.sqrt(1 - t * t)},
  {id: 'bounce', label: 'Bounce', in: t => 1 - bounceOut(1 - t)},
]);
const EASES = [{id: 'in', label: 'Ease in'}, {id: 'out', label: 'Ease out'}, {id: 'in-out', label: 'In & out'}];
const SPACINGS = [{id: 1, label: 'Ones'}, {id: 2, label: 'Twos'}, {id: 3, label: 'Threes'}];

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
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
  if (timelineMode === 'simple') return {problem: 'Tweening works in the Advanced timeline. Switch the timeline to Advanced, then select a keyframe.'};
  const sheet = editor?.report?._styk?.layerSheet;
  if (!sheet) return {problem: 'This project has no layer timeline.'};
  const id = editor.activeLayerId, layer = editor.getLayer?.(id);
  if (!layer) return {problem: 'Select a layer on the timeline.'};
  if (layer.drawing) return {problem: 'Drawing layers can’t be tweened. Select a keyframe on a figure layer.', layer};
  const track = sheet.tracks?.[id], keys = track?.keys ?? [], {key, index} = sheetKeyAt(track, editor.tick);
  if (!solid(key) || key.tick !== editor.tick)
    return {problem: `Select a keyframe on “${layer.name}” to tween from it. Click a keyframe dot on the timeline.`, layer};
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
  const dots = samples.map((v, i) => `<circle cx="${x((i + 1) / (n + 1)).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" fill="#ff9f43"/>`).join('');
  const ticks = samples.map(v => `<line x1="${x(v).toFixed(1)}" x2="${x(v).toFixed(1)}" y1="${chartY - 6}" y2="${chartY + 6}" stroke="#ff9f43" stroke-width="2"/>`).join('');
  const keyTick = v => `<circle cx="${x(v)}" cy="${chartY}" r="4.5" fill="currentColor"/>`;
  return `<figure class="tween-preview" aria-label="Spacing preview">
    <svg viewBox="0 0 ${W} ${chartY + 16}" width="100%" role="img" aria-hidden="true">
      <rect x="${pad}" y="${pad}" width="${W - 2 * pad}" height="${H - 2 * pad}" rx="4" fill="none" stroke="currentColor" stroke-opacity=".18"/>
      <path d="${path}" fill="none" stroke="currentColor" stroke-opacity=".55" stroke-width="1.5"/>${dots}
      <line x1="${x(0)}" x2="${x(1)}" y1="${chartY}" y2="${chartY}" stroke="currentColor" stroke-opacity=".4"/>${ticks}${keyTick(0)}${keyTick(1)}
    </svg>
    <figcaption>Top: how far each added frame moves over time. Bottom: spacing chart from keyframe to keyframe; ticks bunched together mean slow motion.</figcaption>
  </figure>`;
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
      {id: 'tween-intro', title: 'Tween', icon: 'tween', rows: [{kind: 'meta', text: c.problem},
        {kind: 'meta', text: 'Tween frames are real keyframes, drawn orange on the timeline. You can pose, move and delete them like any keyframe.'}]},
    ]};
    if (c.generated) {
      const fromText = `keyframe ${c.from.tick + 1}`, toText = c.to ? `keyframe ${c.to.tick + 1}` : 'the end';
      return {kind: 'tween', sections: [
        {id: 'tween-generated', title: `Tween frame ${c.position} of ${c.count}`, icon: 'tween', rows: [
          {kind: 'meta', text: `Generated between ${fromText} and ${toText} on “${c.layer.name}”. It is a real keyframe: pose it freely. To change the tween, go to the start keyframe and apply again.`},
          {kind: 'actions', fill: true, label: 'Go to', items: [
            {action: 'tween-goto-start', label: `Go to ${fromText}`, text: true, variant: 'outline'},
            {action: 'tween-goto-end', label: `Go to ${toText}`, text: true, variant: 'outline', disabled: !c.to},
          ]},
          {kind: 'actions', fill: true, label: 'Keep', items: [
            {action: 'tween-keep-one', label: 'Keep this one as a keyframe', text: true, variant: 'ghost', disabled: c.locked,
              tip: 'Turns this frame into an ordinary keyframe (no longer orange). Remove and re-tween leave it alone.'},
          ]},
        ]},
      ]};
    }
    const {start, end, run, between} = segment(c), samples = tweenSamples(options), added = samples.length;
    const forward = options.direction === 'next';
    const where = start && end ? `Keyframe ${start.tick + 1} → keyframe ${end.tick + 1} on “${c.layer.name}”.` : '';
    const missing = forward ? `“${c.layer.name}” has no keyframe after this one. Add one to tween to.` : `“${c.layer.name}” has no keyframe before this one.`;
    const replaces = between ? ` Replaces the ${plural(between, 'frame')} between them${run ? ` (${plural(run, 'tween frame')})` : ''}.` : '';
    const ready = Boolean(start && end) && !c.locked && added > 0;
    const stepper = (key, label, tip) => ({kind: 'stepper', id: `tween-${key}`, label, value: options[key], min: 0, max: LIMIT, disabled: c.locked, data: {'tween-field': key},
      down: {action: `tween-${key}-less`, label: `Less: ${label}`}, up: {action: `tween-${key}-more`, label: `More: ${label}`}, tip});
    const linear = options.curve === 'linear';
    return {kind: 'tween', sections: [
      {id: 'tween-target', title: `Keyframe ${c.key.tick + 1}`, icon: 'tween', rows: [
        {kind: 'segmented', mode: 'pressed', label: 'Direction', description: 'Tween direction', fill: true, value: options.direction, options: [
          {value: 'previous', label: '← From previous', action: 'tween-direction-previous', disabled: !c.previous, tip: 'Tween from the previous keyframe to this one'},
          {value: 'next', label: 'To next →', action: 'tween-direction-next', disabled: !c.next, tip: 'Tween from this keyframe to the next one'},
        ]},
        {kind: 'meta', text: c.locked ? 'This layer is locked.' : start && end ? where + replaces : missing},
      ]},
      {id: 'tween-timing', title: 'Timing', icon: 'timeline', rows: [
        stepper('frames', 'Tween frames', 'In-between frames from one pose to the other (Stick Nodes: tween frames)'),
        stepper('holdStart', 'Hold at start', 'Frames the start pose stays still before it moves (Stick Nodes: delay)'),
        stepper('holdEnd', 'Hold at end', 'Frames the end pose arrives early and stays still'),
        {kind: 'segmented', mode: 'pressed', label: 'Spacing', description: 'Spacing', fill: true, value: options.spacing,
          options: SPACINGS.map(s => ({value: s.id, label: s.label, action: `tween-spacing-${s.id}`, tip: s.id === 1 ? 'A new pose every frame' : `Each pose held for ${s.id} frames (animating on ${s.label.toLowerCase()})`}))},
        {kind: 'meta', text: `Adds ${plural(added, 'frame')}: ${options.holdStart ? `${options.holdStart} hold + ` : ''}${options.frames} moving${options.holdEnd ? ` + ${options.holdEnd} hold` : ''}.`},
      ]},
      {id: 'tween-motion', title: 'Motion', icon: 'tween', rows: [
        {kind: 'select', id: 'tween-curve', label: 'Curve', value: options.curve, data: {'tween-field': 'curve'},
          options: CURVES.map(curve => ({value: curve.id, label: curve.label}))},
        {kind: 'segmented', mode: 'pressed', label: 'Ease', description: 'Ease', fill: true, value: options.ease, disabled: linear,
          options: EASES.map(e => ({value: e.id, label: e.label, action: `tween-ease-${e.id}`, tip: linear ? 'Choose a curve other than Linear to ease' : undefined}))},
        {kind: 'markup', html: previewMarkup(options)},
      ]},
      {id: 'tween-apply', title: 'Apply', icon: 'check', rows: [
        {kind: 'actions', fill: true, label: 'Apply tween', items: [
          {action: 'tween-apply', icon: 'tween', label: run || between ? `Replace with ${plural(added, 'tween frame')}` : `Add ${plural(added, 'tween frame')}`, text: true, variant: 'primary', disabled: !ready},
        ]},
        {kind: 'actions', fill: true, label: 'Tween frames', items: [
          {action: 'tween-remove', icon: 'trash', label: 'Remove tween frames', text: true, variant: 'ghost', disabled: !run || c.locked,
            tip: 'Deletes the frames between the two keyframes, so they sit next to each other again'},
          {action: 'tween-keep', icon: 'check', label: 'Keep as keyframes', text: true, variant: 'ghost', disabled: !run || c.locked,
            tip: 'Turns the orange tween frames into ordinary keyframes'},
        ]},
        {kind: 'actions', label: 'Settings', items: [{action: 'tween-reset', label: 'Reset settings', text: true, variant: 'ghost', size: 'sm'}]},
        {kind: 'meta', text: 'Tween frames are real keyframes, drawn orange on the timeline: pose, move or delete them like any keyframe. Ctrl+Z undoes a whole tween.'},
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
    if (c.locked) { toast('This layer is locked.'); return null; }
    return c;
  }
  function apply() {
    const c = current();
    if (!c || c.generated) return;
    const {start, end, between} = segment(c), samples = tweenSamples(options), n = samples.length;
    if (!start || !end) return toast(options.direction === 'next' ? 'There is no keyframe after this one to tween to.' : 'There is no keyframe before this one.');
    if (!n) return toast('Set at least one tween or hold frame.');
    pause?.(); finishEdit?.();
    const ids = [c.id], a = start.tick, b = a + n + 1, layerEnd = layerEndOf(c.id);
    editor.movieclipBatch('Tween frames', () => {
      if (between > 0) editor.sheetRemoveFrames(ids, a + 1, end.tick - 1);
      editor.sheetInsertFrames(ids, a + 1, n);
      keepLength(ids, layerEnd, n - between);
      // Sampled on a linear segment, so the curve alone decides the spacing.
      editor.sheetSetEasing(ids, a, a, {interpolation: 'linear'});
      editor.sheetBakeInbetweens(ids, a, b, {sources: samples.map(v => a + v * (b - a))});
      // Every frame is a key now; hold easing keeps a later drag of one of them a plain hold.
      editor.sheetSetEasing(ids, a, b - 1, {interpolation: 'constant'});
    });
    editor.seek(options.direction === 'next' ? a : b);
  }
  const layerEndOf = id => editor.report._styk.layerSheet.tracks[id]?.end ?? 0;
  /** Fewer frames than before: the layer's last keyframe holds longer, so the layer keeps its length (no empty end). */
  function keepLength(ids, layerEnd, net) {
    if (net < 0) editor.sheetInsertFrames(ids, layerEnd + net, -net);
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
      const layerEnd = layerEndOf(ids[0]), between = end.tick - start.tick - 1;
      editor.movieclipBatch('Remove tween frames', () => { editor.sheetRemoveFrames(ids, start.tick + 1, end.tick - 1); keepLength(ids, layerEnd, -between); });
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
