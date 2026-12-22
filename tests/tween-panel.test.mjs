import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyDocument, createFrame, createObject} from '../src/demo.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';
import {bakeTween, curveValue, removeTween, tweenContext, tweenSamples, TWEEN_DEFAULTS} from '../src/tween-panel.mjs';

// One figure keyed at ticks 0 (x 0) and 6 (x 300), held to tick 10; the Tween tab works on the layer timeline.
function fixture() {
  const report = emptyDocument(), figure = report.figure_types[0];
  report.keyframes = [0, 300].map(x => createFrame([createObject(figure, 1, x, 200)], 6));
  const editor = ownedEditorFor({demo: false, propertyChannels: true, layerTimeline: true}, report);
  editor.sheetInsertFrames(['layer-1'], 7, 4);
  return editor;
}
const x = (editor, tick) => { editor.seek(tick); return editor.evaluatedFrame.objects.find(o => o.unique_id === 1)?.root_x ?? null; };
const keys = editor => editor.layerFrameKeys('layer-1').map(key => `${key.tick}${key.tweened ? '*' : ''}`);
const end = editor => editor.report._styk.layerSheet.tracks['layer-1'].end;

test('tween samples: holds, then the eased frames, on ones or twos', () => {
  assert.deepEqual(tweenSamples({...TWEEN_DEFAULTS, frames: 3}), [.25, .5, .75]);
  assert.deepEqual(tweenSamples({...TWEEN_DEFAULTS, frames: 4, spacing: 2}), [.2, .2, .6, .6]);
  assert.deepEqual(tweenSamples({...TWEEN_DEFAULTS, frames: 1, holdStart: 2, holdEnd: 1}), [0, 0, .5, 1]);
  for (const curve of ['sine', 'quad', 'cubic', 'expo', 'circ', 'bounce']) for (const ease of ['in', 'out', 'in-out']) {
    for (let t = 0; t <= 1; t += .125) {
      const v = curveValue(curve, ease, t);
      assert.ok(v >= -1e-9 && v <= 1 + 1e-9, `${curve} ${ease} stays between the poses at ${t}: ${v}`);
    }
    assert.ok(Math.abs(curveValue(curve, ease, 0)) < 1e-9 && Math.abs(curveValue(curve, ease, 1) - 1) < 1e-9, `${curve} ${ease} ends on the poses`);
  }
  assert.ok(curveValue('cubic', 'in', .5) < .5 && curveValue('cubic', 'out', .5) > .5, 'ease in starts slow, ease out ends slow');
});

test('a tween replaces the frames between two keyframes with tweened keys and is one undo step; fewer frames keep the layer length', () => {
  const editor = fixture(), before = editor.serialize(), length = end(editor);
  assert.equal(tweenContext(editor, 'advanced').problem, undefined);
  const moved = bakeTween(editor, 'layer-1', 0, 6, tweenSamples({...TWEEN_DEFAULTS, frames: 3, curve: 'linear'}));
  assert.equal(moved, 4, 'the end keyframe now follows the three tween frames');
  assert.deepEqual(keys(editor), ['0', '1*', '2*', '3*', '4']);
  assert.deepEqual([0, 1, 2, 3, 4].map(tick => x(editor, tick)), [0, 75, 150, 225, 300]);
  assert.equal(end(editor), length, 'two frames fewer, and the last pose holds two frames longer');
  assert.equal(x(editor, length - 1), 300);
  assert.ok(editor.layerFrameKeys('layer-1').slice(0, 4).every(key => key.interpolation === 'constant'), 'tween frames hold: dragging one out does not tween');

  const context = (editor.seek(2), tweenContext(editor, 'advanced'));
  assert.equal(context.generated, true);
  assert.deepEqual([context.from.tick, context.to.tick, context.position, context.count], [0, 4, 2, 3]);

  const reopened = ownedEditorFor({demo: false, propertyChannels: true, layerTimeline: true}, editor.serialize());
  assert.deepEqual(keys(reopened), ['0', '1*', '2*', '3*', '4'], 'the tween frames stay marked through a save');

  editor.undo();
  assert.deepEqual(editor.serialize(), before, 'one undo takes the tween back');
});

test('a second tween replaces the first, and removing it brings the keyframes together', () => {
  const editor = fixture(), length = end(editor);
  bakeTween(editor, 'layer-1', 0, 6, tweenSamples({...TWEEN_DEFAULTS, frames: 2}));
  bakeTween(editor, 'layer-1', 0, 3, tweenSamples({...TWEEN_DEFAULTS, frames: 5, holdStart: 1, curve: 'cubic', ease: 'in-out'}));
  assert.deepEqual(keys(editor), ['0', '1*', '2*', '3*', '4*', '5*', '6*', '7']);
  assert.equal(x(editor, 1), 0, 'the hold keeps the start pose');
  assert.equal(x(editor, 7), 300);
  assert.equal(end(editor), length + 4, 'six frames where there were two: what follows moves four frames later');

  removeTween(editor, 'layer-1', 0, 7);
  assert.deepEqual(keys(editor), ['0', '1']);
  assert.equal(end(editor), length + 4, 'removing frames does not shorten the layer: the last pose holds longer');
  assert.equal(x(editor, length + 3), 300);
});

test('the Tween tab says what to do when it cannot tween', () => {
  const editor = fixture();
  assert.match(tweenContext(editor, 'simple').problem, /Advanced/);
  editor.seek(3);
  assert.match(tweenContext(editor, 'advanced').problem, /Select a keyframe/);
  editor.seek(6);
  const last = tweenContext(editor, 'advanced');
  assert.equal(last.next, null, 'no keyframe after the last one');
  assert.equal(last.previous.tick, 0);
});
