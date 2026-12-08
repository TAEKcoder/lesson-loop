import {formatWeekField} from './material-import-dialog.js';

const minimumInterval = .1;
const tolerance = 1e-9;

function sameWeek(a, b) {
  return a.trackId === b.trackId && a.recordingId === b.recordingId && a.weekIndex === b.weekIndex &&
    a.weekRange?.start === b.weekRange?.start && a.weekRange?.end === b.weekRange?.end;
}

function rangeText(range) {
  return formatWeekField(range.start) + '–' + formatWeekField(range.end);
}

function text(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function validBounds(range) {
  return Number.isFinite(range?.start) && Number.isFinite(range?.end) && range.end > range.start;
}

// Each window owns its uncommitted edit. The transport and stored week stay in the original deck.
export function createLessonPractice({host, template, read, onMode, onWeekEnd, onError}) {
  const doc = host.ownerDocument;
  const content = doc.importNode((template || doc.getElementById('lesson-practice-template')).content, true);
  // An inert template's cloned style can fail to load in a separate window.
  const originalStyle = content.querySelector('style'), style = doc.createElement('style');
  style.textContent = originalStyle.textContent; originalStyle.replaceWith(style);
  host.append(content);
  const one = selector => host.querySelector(selector), all = selector => [...host.querySelectorAll(selector)];
  const modes = all('[data-practice-mode]');
  const slider = one('[data-practice-end]'), reset = one('[data-practice-end-reset]'), endValue = one('[data-practice-end-value]');
  const selectedRange = one('[data-practice-range]'), axisStart = one('[data-practice-start]'), axisEnd = one('[data-practice-limit]');
  let dragging = null, busy = false;

  function endAt(state) {
    const {start,end} = state.weekRange;
    return Number.isFinite(state.weekEnd) ? Math.max(start,Math.min(end,state.weekEnd)) : end;
  }
  function setEndValue(value) {
    const time = formatWeekField(value);
    text(endValue,time || '—');
    slider.setAttribute('aria-valuetext', time || '시간 미정');
  }
  function sync() {
    const state = read();
    host.hidden = state.hidden;
    if (dragging && (state.hidden || !sameWeek(dragging,state) || dragging.weekEnd !== state.weekEnd)) dragging = null;
    if (state.hidden) return;
    const range = state.weekRange;
    const valid = validBounds(range), blocked = !!state.disabled || busy;
    for (const button of modes) {
      const mode = button.dataset.practiceMode;
      button.disabled = blocked;
      button.setAttribute('aria-pressed',String(mode === state.mode));
    }
    text(selectedRange, state.mode === 'free' ? '수동 정지' : validBounds(state.range) ? '반복 ' + rangeText(state.range) : '');
    slider.disabled = blocked || !valid;
    if (!valid) {
      reset.disabled = true;
      text(axisStart,'—'); text(axisEnd,'—'); setEndValue(null);
      return;
    }
    const end = endAt(state);
    reset.disabled = blocked || !Number.isFinite(state.weekEnd);
    text(axisStart,formatWeekField(range.start)); text(axisEnd,formatWeekField(range.end));
    if (slider.min !== String(range.start)) slider.min = range.start;
    if (slider.max !== String(range.end)) slider.max = range.end;
    if (!dragging) {slider.value = end; setEndValue(end);}
  }
  async function run(action) {
    const original = read();
    if (original.hidden || original.disabled || busy) return;
    busy = true;
    try {
      // Dispatch while the initiating control is still focused.
      const result = action(); sync();
      if (await result === false && sameWeek(original,read())) onError?.('재생 위치가 준비된 뒤 다시 시도해 주세요.');
    } catch (e) {onError?.(e.message || '연습 설정을 바꾸지 못했어요.');}
    finally {busy = false; sync();}
  }
  for (const button of modes) button.addEventListener('click', () => {
    const mode = button.dataset.practiceMode;
    if (!button.disabled && mode !== read().mode) void run(() => onMode(mode));
  });
  reset.addEventListener('click', () => {const state = read(); void run(() => onWeekEnd(null,state));});
  function preview(value) {
    const state = read();
    if (state.hidden || state.disabled || !validBounds(state.weekRange) || busy) return;
    dragging ||= state;
    const {start,end} = state.weekRange;
    const next = Math.min(end,Math.max(start+minimumInterval,Math.round(value*1000)/1000));
    slider.value = next; setEndValue(next);
  }
  function commit() {
    const original = dragging, value = slider.valueAsNumber;
    dragging = null;
    if (!original || !sameWeek(original,read()) || original.weekEnd !== read().weekEnd || Math.abs(endAt(original)-value) < tolerance) {sync();return;}
    void run(() => onWeekEnd(value,original));
  }
  slider.addEventListener('input', () => preview(slider.valueAsNumber));
  slider.addEventListener('change', () => {preview(slider.valueAsNumber);commit();});
  // WebKit can omit change after a live range value is rounded on input.
  // Catch the physical release even when it ends beyond the rail.
  let dragPointer = null;
  slider.addEventListener('pointerdown', e => {dragPointer = e.pointerId;});
  doc.addEventListener('pointerup', e => {
    if (e.pointerId !== dragPointer) return;
    dragPointer = null;
    queueMicrotask(() => {if (dragging) commit();});
  },true);
  slider.addEventListener('pointercancel', () => {dragPointer = null; dragging = null; sync();});
  const stepKeys = ['ArrowRight','ArrowUp','ArrowLeft','ArrowDown','Home','End'];
  slider.addEventListener('keydown', e => {
    if (!stepKeys.includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopPropagation();
    const state = read(), step = e.shiftKey ? 1 : .1;
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : -step;
    preview(e.key === 'Home' ? state.weekRange.start : e.key === 'End' ? state.weekRange.end : Math.round((slider.valueAsNumber+delta)*1000)/1000);
  });
  slider.addEventListener('keyup', e => {if (stepKeys.includes(e.key)) {e.preventDefault(); e.stopPropagation(); commit();}});
  slider.addEventListener('blur', () => {if (dragging) commit();});

  return {sync};
}
