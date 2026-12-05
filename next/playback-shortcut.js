function acceptsText(element) {
  if (!element) return false;
  if (element.isContentEditable || element.tagName === 'TEXTAREA') return true;
  return element.tagName === 'INPUT' &&
    !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'image', 'color'].includes(element.type);
}
function consume(event) {
  event.preventDefault();
  event.stopPropagation();
}

function modifiedOrComposing(event, identifiedArrow = false) {
  return event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
    event.isComposing || (event.keyCode === 229 && !identifiedArrow);
}

export function volumeStep(event) {
  let key = event.key;
  // Some input methods report Process/229 even on non-editable player controls.
  // A reported character still wins over its physical key (including Num Lock).
  if (!key || key === 'Process' || key === 'Unidentified') {
    key = event.code;
    if (key !== 'ArrowUp' && key !== 'ArrowDown') {
      if (event.keyCode === 38) key = 'ArrowUp';
      if (event.keyCode === 40) key = 'ArrowDown';
    }
  }
  if (key === 'ArrowUp' || key === 'Up') return 5;
  if (key === 'ArrowDown' || key === 'Down') return -5;
  return 0;
}

// Reserve the whole physical key press, even if playing changes the focused button.
export function bindPlaybackSpace(win, toggle, available = () => true) {
  const doc = win.document;
  let held = false;
  const isSpace = event => event.code === 'Space' || event.key === ' ' || event.key === 'Spacebar';

  win.addEventListener('keydown', event => {
    if (held && isSpace(event)) { consume(event); return; }
    if (!available() || modifiedOrComposing(event)) return;
    const input = doc.activeElement;
    // With Space reserved for playback, Enter still lets a keyboard user change a checkbox.
    if (event.key === 'Enter' && input?.tagName === 'INPUT' &&
        (input.type === 'checkbox' || input.type === 'radio')) {
      consume(event);
      if (!event.repeat) input.click();
      return;
    }
    if (!isSpace(event) || acceptsText(event.target) || acceptsText(input)) return;
    consume(event);
    held = true;
    if (!event.repeat) toggle();
  }, true);
  win.addEventListener('keyup', event => {
    if (!held || !isSpace(event)) return;
    consume(event);
    held = false;
  }, true);
  win.addEventListener('blur', () => { held = false; });
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) held = false; });
}

// In the player, digits select a week, arrows adjust the current track volume, and Tab toggles speed.
export function bindLessonShortcuts(win, { available, volumeAvailable = available, selectWeek, adjustVolume, volumeTarget, finishVolume, toggleRate }) {
  const doc = win.document;
  const held = new Set(), arrowTargets = new Map();
  const physicalKey = (event, step) => event.code && event.code !== 'Unidentified' ? event.code : step || event.key;

  win.addEventListener('keydown', event => {
    const step = volumeStep(event);
    const id = physicalKey(event, step);
    if (!step && held.has(id)) { consume(event); return; }
    const week = /^[1-4]$/.test(event.key);
    const tab = event.key === 'Tab';
    const enabled = step ? volumeAvailable : available;
    if ((!week && !step && !tab) || event.defaultPrevented || modifiedOrComposing(event, Boolean(step)) ||
        acceptsText(event.target) || acceptsText(doc.activeElement) ||
        event.target?.tagName === 'SELECT' || doc.activeElement?.tagName === 'SELECT' || !enabled(event)) {
      if (step) held.delete(id);
      return;
    }
    consume(event);
    held.add(id);
    // Volume follows every repeat. Week and speed changes fire once per press.
    if (step) {
      // A held key belongs to the track on which it was pressed. Selection may change while it repeats.
      const target = volumeTarget?.();
      if (!event.repeat && volumeTarget) arrowTargets.set(id, target);
      if (!volumeTarget || (arrowTargets.has(id) && arrowTargets.get(id) === target)) adjustVolume(step, event);
    }
    else if (!event.repeat) {
      if (week) selectWeek(Number(event.key) - 1);
      else toggleRate();
    }
  }, true);
  win.addEventListener('keyup', event => {
    const step = volumeStep(event), id = physicalKey(event, step);
    if (step && arrowTargets.delete(id)) finishVolume?.();
    if (held.delete(id)) consume(event);
  }, true);
  const reset = () => { if (arrowTargets.size) finishVolume?.(); arrowTargets.clear(); held.clear(); };
  win.addEventListener('blur', reset);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) reset(); });
}
