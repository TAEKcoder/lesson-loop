import test from 'node:test';
import assert from 'node:assert/strict';
import { bindLessonShortcuts, bindPlaybackSpace } from './next/playback-shortcut.js';

function control(tagName, properties = {}) {
  return { tagName, isContentEditable: false, ...properties };
}

function setup(available) {
  const win = new EventTarget();
  const doc = new EventTarget();
  win.document = doc;
  doc.activeElement = control('BODY');
  let toggles = 0;
  bindPlaybackSpace(win, () => { toggles++; return true; }, available);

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

test('a guided step leaves Space to its focused button and restores normal playback afterwards', () => {
  let guideOpen = true;
  const s = setup(() => !guideOpen);
  s.focus(control('BUTTON'));
  assert.equal(s.key('keydown'), false);
  assert.equal(s.key('keyup'), false);
  assert.equal(s.count(), 0);
  guideOpen = false;
  assert.equal(s.key('keydown'), true);
  assert.equal(s.key('keyup'), true);
  assert.equal(s.count(), 1);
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

test('number row and keypad select each week; arrows adjust volume five points and one Tab press toggles speed once', () => {
  const s = setup(), weeks = [], volumeChanges = [];
  let rateChanges = 0;
  bindLessonShortcuts(s.win, {
    available: () => true, selectWeek: n => weeks.push(n),
    adjustVolume: delta => volumeChanges.push(delta), toggleRate: () => { rateChanges++; },
  });
  for (const prefix of ['Digit', 'Numpad']) {
    s.focus(prefix === 'Digit' ? control('BUTTON') : control('INPUT', { type: 'range' }));
    for (let n = 1; n <= 4; n++) {
      const fields = { key: String(n), code: prefix + n };
      assert.equal(s.key('keydown', fields), true);
      assert.equal(s.key('keydown', { ...fields, repeat: true }), true);
      assert.equal(s.key('keyup', fields), true);
    }
  }
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp']) {
    assert.equal(s.key('keydown', { key, code: key }), true);
    assert.equal(s.key('keyup', { key, code: key }), true);
  }
  const tab = { code: 'Tab', key: 'Tab' };
  for (const element of [control('BUTTON'), control('INPUT', { type: 'range' })]) {
    s.focus(element);
    assert.equal(s.key('keydown', tab), true);
    assert.equal(s.key('keydown', { ...tab, repeat: true }), true);
    assert.equal(s.key('keyup', tab), true);
  }
  assert.deepEqual(weeks, [0,1,2,3,0,1,2,3]);
  assert.deepEqual(volumeChanges, [-5,-5,5,5]);
  assert.equal(rateChanges, 2);
  assert.equal(s.count(), 0);
});

test('lesson shortcuts respect inactive views, editors, IME and modifiers', () => {
  const s = setup(), calls = [];
  let available = false;
  bindLessonShortcuts(s.win, { available: () => available, selectWeek: n => calls.push(n), adjustVolume: delta => calls.push(delta), toggleRate: () => calls.push('speed') });
  function native(fields) {
    assert.equal(s.key('keydown', fields), false);
    assert.equal(s.key('keyup', fields), false);
  }
  const week = { code: 'Digit1', key: '1' }, arrow = { code: 'ArrowDown', key: 'ArrowDown' }, tab = { code: 'Tab', key: 'Tab' };
  native(week);native(arrow);native(tab);
  available = true;
  for (const element of [control('INPUT', { type: 'number' }), control('TEXTAREA'), control('DIV', { isContentEditable: true }), control('SELECT')]) {
    s.focus(element);native(week);native(arrow);native(tab);
  }
  s.focus(control('BUTTON'));
  for (const flags of [{isComposing:true}, {altKey:true}, {ctrlKey:true}, {shiftKey:true}, {metaKey:true}]) {
    native({...week,...flags});native({...arrow,...flags});native({...tab,...flags});
  }
  native({...week,keyCode:229});native({...tab,keyCode:229});
  native({code:'Numpad8',key:'8',location:3});native({code:'ArrowUp',key:'PageUp'});
  native({code:'Digit5',key:'5'});native({code:'ArrowRight',key:'ArrowRight'});native({code:'KeyS',key:'s'});
  assert.deepEqual(calls, []);
});

test('a held key stays consumed across focus changes and blur releases a lost keyup', () => {
  const s = setup(), weeks = [];
  let available = true;
  const press = { code: 'Digit2', key: '2' };
  bindLessonShortcuts(s.win, { available: () => available, selectWeek: n => weeks.push(n), adjustVolume: () => assert.fail(), toggleRate: () => assert.fail() });
  assert.equal(s.key('keydown', press), true);
  s.focus(control('INPUT', { type: 'text' }));available = false;
  assert.equal(s.key('keydown', { ...press, repeat: true }), true);
  assert.equal(s.key('keyup', { ...press, key:'@', shiftKey:true }), true);
  s.focus(control('BUTTON'));available = true;
  assert.equal(s.key('keydown', press), true);
  s.win.dispatchEvent(new Event('blur'));
  assert.equal(s.key('keydown', press), true);
  assert.deepEqual(weeks, [1,1,1]);
});

test('volume has a separate availability guard and accepts a fresh press after a missed keyup', () => {
  const s = setup(), changes = [];
  let volumeEnabled = true;
  bindLessonShortcuts(s.win, {
    available: () => false, volumeAvailable: () => volumeEnabled,
    adjustVolume: step => changes.push(step), selectWeek: () => assert.fail(), toggleRate: () => assert.fail(),
  });
  const up = { code:'ArrowUp', key:'ArrowUp' }, down = { code:'ArrowDown', key:'ArrowDown' };
  s.focus(control('INPUT', { type:'range', id:'seek' }));
  assert.equal(s.key('keydown', down), true);
  assert.equal(s.key('keydown', { ...down,repeat:true }), true);
  assert.equal(s.key('keydown', down), true); // Prior keyup went to another window.
  assert.equal(s.key('keyup', down), true);
  s.focus(control('INPUT', { type:'range', id:'volume' }));
  assert.equal(s.key('keydown', up), true);
  s.focus(control('BUTTON'));
  assert.equal(s.key('keydown', { ...up,repeat:true }), true);
  s.focus(control('INPUT', { type:'text' }));
  assert.equal(s.key('keydown', { ...up,repeat:true }), false);
  assert.equal(s.key('keyup', up), false);
  s.focus(control('BUTTON'));
  volumeEnabled = false;
  assert.equal(s.key('keydown', down), false);
  assert.deepEqual(changes, [-5,-5,-5,5,5]);
});

test('a held track-volume key never spills into the next song, even from a focused master fader', () => {
  const s = setup(), edits = [], finished = [];
  const down = {code:'ArrowDown',key:'ArrowDown'};
  let selected = 'lesson';
  bindLessonShortcuts(s.win, {
    available: () => false, volumeAvailable: () => selected !== null, volumeTarget: () => selected,
    adjustVolume: (step, event) => edits.push([selected, step, event.repeat]),
    finishVolume: () => finished.push('saved'),
  });
  s.focus(control('INPUT', {type:'range',id:'volume'}));
  assert.equal(s.key('keydown', down), true);
  assert.equal(s.key('keydown', {...down,repeat:true}), true);
  selected = null;
  assert.equal(s.key('keydown', {...down,repeat:true}), false);
  selected = 'warmup';
  assert.equal(s.key('keydown', {...down,repeat:true}), true);
  assert.equal(s.key('keyup', down), true);
  assert.deepEqual(edits, [['lesson',-5,false],['lesson',-5,true]]);
  assert.deepEqual(finished, ['saved']);
  assert.equal(s.key('keydown', down), true);
  assert.equal(s.key('keyup', down), true);
  assert.deepEqual(edits.at(-1), ['warmup',-5,false]);
  assert.equal(finished.length, 2);
});

test('changing windows finishes track-volume edits and ignores orphaned repeats until a fresh press', () => {
  for (const reset of ['blur', 'visibilitychange']) {
    const s = setup(), up = {code:'ArrowUp',key:'ArrowUp'};
    let changes = 0, saves = 0;
    bindLessonShortcuts(s.win, {
      available: () => true, volumeTarget: () => 'same song',
      adjustVolume: () => changes++, finishVolume: () => saves++,
    });
    s.key('keydown', up);
    if (reset === 'blur') s.win.dispatchEvent(new Event('blur'));
    else {s.win.document.hidden = true; s.win.document.dispatchEvent(new Event('visibilitychange')); s.win.document.hidden = false;}
    assert.equal(saves, 1, reset);
    s.key('keydown', {...up,repeat:true}); s.key('keyup', up);
    assert.equal(changes, 1, reset);
    assert.equal(saves, 1, reset);
    s.key('keydown', up); s.key('keyup', up);
    assert.equal(changes, 2, reset);
    assert.equal(saves, 2, reset);
  }
});

test('logical keypad arrows, legacy names, and identifiable IME arrow events control volume', () => {
  const s = setup(), changes = [], weeks = [];
  bindLessonShortcuts(s.win, {
    available: () => true, adjustVolume: step => changes.push(step),
    selectWeek: week => weeks.push(week), toggleRate: () => assert.fail(),
  });
  const keys = [
    { code:'Numpad8',key:'ArrowUp',location:3 }, { code:'Numpad2',key:'ArrowDown',location:3 },
    { code:'',key:'Up' }, { code:'',key:'Down' },
    { code:'ArrowUp',key:'Process',keyCode:229 }, { code:'ArrowDown',key:'ArrowDown',keyCode:229 },
    { code:'ArrowUp',key:'Unidentified' }, { code:'Unidentified',key:'Unidentified',keyCode:40 },
  ];
  s.focus(control('BUTTON'));
  for (const key of keys) {
    assert.equal(s.key('keydown', key), true);
    assert.equal(s.key('keyup', key), true);
  }
  for (const key of [
    { code:'KeyA',key:'Process',keyCode:229 }, { ...keys[4],isComposing:true },
    { ...keys[0],key:'8' }, { code:'ArrowUp',key:'PageUp' },
  ]) {
    assert.equal(s.key('keydown', key), false);
    assert.equal(s.key('keyup', key), false);
  }
  const digit = { ...keys[1],key:'2' };
  assert.equal(s.key('keydown', digit), true);
  assert.equal(s.key('keyup', digit), true);
  for (const element of [control('INPUT', { type:'text' }), control('SELECT'), control('DIV', { isContentEditable:true })]) {
    s.focus(element);
    assert.equal(s.key('keydown', keys[4]), false);
    assert.equal(s.key('keyup', keys[4]), false);
  }
  assert.deepEqual(weeks, [1]);
  assert.deepEqual(changes, [5,-5,5,-5,5,-5,5,-5]);
});
