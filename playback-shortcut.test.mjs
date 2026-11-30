import test from 'node:test';
import assert from 'node:assert/strict';
import { bindPlaybackSpace } from './next/playback-shortcut.js';

function control(tagName, properties = {}) {
  return { tagName, isContentEditable: false, ...properties };
}

function setup() {
  const win = new EventTarget();
  const doc = new EventTarget();
  win.document = doc;
  doc.activeElement = control('BODY');
  let toggles = 0;
  bindPlaybackSpace(win, () => { toggles++; return true; });

  function key(type, fields = {}) {
    const event = new Event(type, { cancelable: true, bubbles: true });
    const target = doc.activeElement;
    Object.defineProperty(event, 'target', { value: target });
    Object.assign(event, { code: 'Space', key: ' ', repeat: false, ...fields });
    event.composedPath = () => [target, doc, win];
    win.dispatchEvent(event);
    if (!event.cancelBubble) doc.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return { win, focus: element => { doc.activeElement = element; }, key, count: () => toggles };
}

test('Space toggles playback once from buttons and sliders, even when focus changes before release', () => {
  const s = setup();
  for (const [index, element] of [control('BUTTON'), control('INPUT', { type: 'range' })].entries()) {
    s.focus(element);
    assert.equal(s.key('keydown'), true);
    assert.equal(s.count(), index + 1);
    assert.equal(s.key('keydown', { repeat: true }), true);
    assert.equal(s.count(), index + 1);
    s.focus(control('INPUT', { type: 'text' }));
    assert.equal(s.key('keydown', { repeat: true }), true);
    assert.equal(s.key('keyup'), true);
    assert.equal(s.count(), index + 1);
  }
});

test('typing, IME composition, modified Space and Enter preserve native controls', () => {
  const s = setup();
  for (const element of [control('INPUT', { type: 'text' }), control('TEXTAREA'), control('DIV', { isContentEditable: true })]) {
    s.focus(element);
    assert.equal(s.key('keydown'), false);
    assert.equal(s.key('keyup'), false);
  }
  s.focus(control('BUTTON'));
  for (const protectedKey of [
    { isComposing: true }, { keyCode: 229 }, { ctrlKey: true }, { altKey: true },
    { metaKey: true }, { shiftKey: true }, { code: 'Enter', key: 'Enter' },
  ]) {
    assert.equal(s.key('keydown', protectedKey), false);
    assert.equal(s.key('keyup', protectedKey), false);
  }
  assert.equal(s.count(), 0);
});

test('blur releases an unfinished press and the next Space toggles immediately', () => {
  const s = setup();
  s.focus(control('BUTTON'));
  assert.equal(s.key('keydown'), true);
  s.win.dispatchEvent(new Event('blur'));
  // The original keyup may have gone to a different application.
  assert.equal(s.key('keydown'), true);
  assert.equal(s.key('keyup'), true);
  assert.equal(s.count(), 2);
});

test('Enter can change a focused checkbox while Space controls playback', () => {
  const s = setup();
  let clicks = 0;
  const input = control('INPUT', { type: 'checkbox', click: () => { clicks++; } });
  s.focus(input);
  assert.equal(s.key('keydown'), true);
  assert.equal(s.key('keyup'), true);
  assert.equal(clicks, 0);
  assert.equal(s.count(), 1);
  assert.equal(s.key('keydown', { code: 'Enter', key: 'Enter' }), true);
  assert.equal(clicks, 1);
  assert.equal(s.count(), 1);
});
