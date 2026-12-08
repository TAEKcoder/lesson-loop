import {formatWeekField} from './material-import-dialog.js';

export function createLessonPractice({host, template, read, onMode, onError, showRange = false}) {
  const doc = host.ownerDocument;
  const content = doc.importNode((template || doc.getElementById('lesson-practice-template')).content, true);
  // An inert template's cloned style can fail to load in a separate window.
  const originalStyle = content.querySelector('style'), style = doc.createElement('style');
  style.textContent = originalStyle.textContent; originalStyle.replaceWith(style);
  host.append(content);
  const modes = host.querySelectorAll('[data-practice-mode]');
  const selectedRange = showRange ? doc.createElement('output') : null;
  if (selectedRange) {
    selectedRange.dataset.practiceRange = '';
    selectedRange.setAttribute('aria-live', 'off');
    host.querySelector('.practice-controls').append(selectedRange);
  }
  let busy = false;

  function sync() {
    const state = read();
    host.hidden = state.hidden;
    if (state.hidden) return;
    for (const button of modes) {
      button.disabled = state.disabled || busy;
      button.setAttribute('aria-pressed', String(button.dataset.practiceMode === state.mode));
    }
    if (!selectedRange) return;
    const {range} = state;
    let label = '';
    if (state.mode === 'free') label = '수동 정지';
    else if (range.valid) label = formatWeekField(range.start) + '–' + formatWeekField(range.end);
    if (selectedRange.textContent !== label) selectedRange.textContent = label;
  }

  async function select(mode) {
    const initial = read();
    if (busy || initial.hidden || initial.disabled || mode === initial.mode) return;
    busy = true;
    try {
      const result = onMode(mode);
      sync();
      if (await result === false) {
        const current = read();
        if (!current.hidden && current.trackId === initial.trackId && current.recordingId === initial.recordingId && current.weekIndex === initial.weekIndex)
          onError?.('재생 위치가 준비된 뒤 다시 시도해 주세요.');
      }
    } catch (e) {onError?.(e.message || '재생 방식을 바꾸지 못했어요.');}
    finally {busy = false; sync();}
  }

  for (const button of modes) button.addEventListener('click', () => {void select(button.dataset.practiceMode);});
  return {sync};
}
