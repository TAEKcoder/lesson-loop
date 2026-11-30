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

function modifiedOrComposing(event) {
  return event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
    event.isComposing || event.keyCode === 229;
}

// Reserve the whole physical key press, even if playing changes the focused button.
export function bindPlaybackSpace(win, toggle) {
  const doc = win.document;
  let held = false;
  const isSpace = event => event.code === 'Space' || event.key === ' ' || event.key === 'Spacebar';

  win.addEventListener('keydown', event => {
    if (held && isSpace(event)) { consume(event); return; }
    if (modifiedOrComposing(event)) return;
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

// In the player, digits select a week, arrows adjust volume, and Tab toggles speed.
export function bindLessonShortcuts(win, { available, selectWeek, adjustVolume, toggleRate }) {
  const doc = win.document;
  const held = new Set();
  const physicalKey = event => event.code && event.code !== 'Unidentified' ? event.code : event.key;

  win.addEventListener('keydown', event => {
    const id = physicalKey(event);
    if (held.has(id)) { consume(event); return; }
    const week = /^[1-4]$/.test(event.key);
    // With Num Lock off, keypad navigation (e.g. Numpad2 → ArrowDown) stays native.
    const keypad = event.location === 3 || id?.startsWith('Numpad');
    const arrow = !keypad && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
    const tab = event.key === 'Tab';
    if ((!week && !arrow && !tab) || event.defaultPrevented || modifiedOrComposing(event) ||
        acceptsText(event.target) || acceptsText(doc.activeElement) ||
        event.target?.tagName === 'SELECT' || doc.activeElement?.tagName === 'SELECT' || !available(event)) return;
    consume(event);
    held.add(id);
    if (event.repeat) return;
    if (week) selectWeek(Number(event.key) - 1);
    else if (arrow) adjustVolume(event.key === 'ArrowUp' ? 5 : -5);
    else toggleRate();
  }, true);
  win.addEventListener('keyup', event => {
    if (held.delete(physicalKey(event))) consume(event);
  }, true);
  win.addEventListener('blur', () => held.clear());
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) held.clear(); });
}
