import {formatWeekField, parseWeekTime} from './material-import-dialog.js';

const minPart = .1;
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
export function createLessonPractice({host, template, read, onMode, onPart, onWeekEnd, onRecordMarker, onMarkerAction, onError}) {
  const doc = host.ownerDocument;
  const content = doc.importNode((template || doc.getElementById('lesson-practice-template')).content, true);
  // An inert template's cloned style can fail to load in a separate window.
  const originalStyle = content.querySelector('style'), style = doc.createElement('style');
  style.textContent = originalStyle.textContent; originalStyle.replaceWith(style);
  host.append(content);
  const one = selector => host.querySelector(selector), all = selector => [...host.querySelectorAll(selector)];
  const modes = all('[data-practice-mode]'), parts = one('.practice-parts'), ticks = one('.practice-ticks');
  const slider = one('[data-practice-end]'), reset = one('[data-practice-end-reset]'), endValue = one('[data-practice-end-value]');
  const selectedRange = one('[data-practice-range]'), axisStart = one('[data-practice-start]'), axisEnd = one('[data-practice-limit]');
  const mark = one('[data-practice-mark]'), edit = one('[data-practice-edit]'), dialog = one('.practice-dialog');
  const form = one('form'), select = one('[data-marker-select]'), field = one('[data-marker-time]');
  const save = one('[data-practice-save]'), cancel = one('[data-practice-cancel]'), error = one('[data-practice-error]');
  const enable = one('[data-marker-action=enable]'), disable = one('[data-marker-action=disable]'), remove = one('[data-marker-action=delete]');
  const partSelect = doc.createElement('select');
  partSelect.className = 'practice-part-select'; partSelect.dataset.practicePartSelect = '';
  partSelect.setAttribute('aria-label','반복할 파트 선택');
  let editing = null, dragging = null, busy = false, markerSignature, partSignature;
  partSelect.addEventListener('change', () => void run(() => onPart(Number(partSelect.value))));

  function endAt(state) {
    const {start,end} = state.weekRange;
    return Number.isFinite(state.weekEnd) ? Math.max(start,Math.min(end,state.weekEnd)) : end;
  }
  function setEndValue(value) {
    const time = formatWeekField(value);
    text(endValue,time || '—');
    slider.setAttribute('aria-valuetext', time || '시간 미정');
  }
  function clearError() {error.hidden = true; text(error,''); field.removeAttribute('aria-invalid');}
  function invalid(message, focusField = false) {
    text(error,message); error.hidden = false;
    if (focusField) {field.setAttribute('aria-invalid','true'); field.focus(); field.select();}
  }
  function closeEditor() {
    if (dialog.open) dialog.close();
    editing = null;
  }
  function renderParts(state, blocked) {
    const list = state.parts || [];
    const signature = JSON.stringify(list.map(p => [p.start,p.end]));
    if (signature !== partSignature) {
      const options = list.map((part,index) => {
        const option = doc.createElement('option'); option.value = index;
        option.textContent = (index+1)+'파트 · '+rangeText(part); return option;
      });
      partSelect.replaceChildren(...options);
      parts.toggleAttribute('data-many',list.length > 8);
      parts.replaceChildren(partSelect,...list.map((part,index) => {
        const button = doc.createElement('button'), time = doc.createElement('small');
        button.type = 'button'; button.dataset.practicePart = String(index);
        time.textContent = rangeText(part);
        button.append((index+1) + '파트 ',time);
        button.addEventListener('click', () => {
          if (index !== read().partIndex) void run(() => onPart(index));
        });
        return button;
      }));
      partSignature = signature;
    }
    parts.hidden = state.mode !== 'part' || !list.length;
    partSelect.value = String(state.partIndex); partSelect.disabled = blocked;
    for (const button of parts.querySelectorAll('button')) {
      button.disabled = blocked;
      button.setAttribute('aria-pressed',String(state.mode === 'part' && Number(button.dataset.practicePart) === state.partIndex));
    }
  }
  function renderMarkers(state, blocked) {
    const range = state.weekRange, marks = state.markers || [];
    const signature = JSON.stringify([range.start,range.end,endAt(state),...marks.map(m => [m.time,m.enabled])]);
    if (signature !== markerSignature) {
      ticks.replaceChildren(...marks.map(({time,enabled},index) => {
        const button = doc.createElement('button');
        button.type = 'button'; button.dataset.practiceMarker = String(time);
        const active = enabled && time < endAt(state);
        button.dataset.state = active ? 'on' : 'off';
        button.setAttribute('aria-haspopup','dialog');
        button.title = formatWeekField(time) + ' 마커' + (!enabled ? ' · 비활성' : !active ? ' · 반복 끝 이후' : '') + ' 편집';
        button.setAttribute('aria-label',button.title);
        const span = range.end-range.start;
        button.style.left = ((time-range.start)/span*100) + '%';
        // Adjacent marker targets must not cover one another on narrow mini rails.
        const gap = Math.min(time-(marks[index-1]?.time ?? range.start), (marks[index+1]?.time ?? range.end)-time);
        button.style.width = 'min(22px,' + gap/span*98 + '%)';
        button.addEventListener('click', () => openEditor(time));
        button.addEventListener('contextmenu', e => {e.preventDefault(); openEditor(time);});
        return button;
      }));
      markerSignature = signature;
    }
    ticks.hidden = !marks.length;
    for (const button of ticks.children) button.disabled = blocked;
  }
  function sync() {
    const state = read();
    host.hidden = state.hidden;
    if (editing && (state.hidden || !sameWeek(editing.original,state) || (!busy &&
        JSON.stringify(editing.original.markers) !== JSON.stringify(state.markers)))) closeEditor();
    if (dragging && (state.hidden || !sameWeek(dragging,state) || dragging.weekEnd !== state.weekEnd)) dragging = null;
    if (state.hidden) return;
    const range = state.weekRange;
    const valid = validBounds(range), blocked = !!state.disabled || busy;
    for (const button of modes) {
      const mode = button.dataset.practiceMode;
      button.disabled = blocked || (mode === 'part' && !(state.parts?.length));
      button.setAttribute('aria-pressed',String(mode === state.mode));
    }
    renderParts(state,blocked);
    text(selectedRange, state.mode === 'free' ? '수동 정지' : validBounds(state.range) ? '반복 ' + rangeText(state.range) : '');
    mark.disabled = edit.disabled = slider.disabled = blocked || !valid;
    if (!valid) {
      reset.disabled = true; ticks.hidden = true;
      text(axisStart,'—'); text(axisEnd,'—'); setEndValue(null);
      return;
    }
    renderMarkers(state,blocked);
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
      // Dispatch before sync can remove focus from the button or change the capture time.
      const result = action(); sync();
      if (await result === false && sameWeek(original,read())) onError?.('재생 위치가 준비된 뒤 다시 시도해 주세요.');
    } catch (e) {onError?.(e.message || '연습 설정을 바꾸지 못했어요.');}
    finally {busy = false; sync();}
  }
  for (const button of modes) button.addEventListener('click', () => {
    const mode = button.dataset.practiceMode;
    if (!button.disabled && mode !== read().mode) void run(() => onMode(mode));
  });
  mark.addEventListener('click', () => {
    const state = read();
    if (!validBounds(state.weekRange)) return;
    if (!Number.isFinite(state.position) || state.position-state.weekRange.start+tolerance < minPart ||
        endAt(state)-state.position+tolerance < minPart) {
      onError?.('반복 구간 안에서 마커를 남길 위치로 먼저 이동해 주세요.');
      return;
    }
    void run(() => onRecordMarker());
  });
  reset.addEventListener('click', () => {const state = read(); void run(() => onWeekEnd(null,state));});
  function preview(value) {
    const state = read();
    if (state.hidden || state.disabled || !validBounds(state.weekRange) || busy) return;
    dragging ||= state;
    const {start,end} = state.weekRange;
    const next = Math.min(end,Math.max(start+minPart,Math.round(value*1000)/1000));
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

  function chooseMarker() {
    const time = select.value ? Number(select.value) : null;
    const marker = editing.original.markers?.find(m => m.time === time);
    editing.time = marker?.time ?? null;
    field.value = marker ? formatWeekField(marker.time) : '';
    save.dataset.markerAction = marker ? 'move' : 'add'; text(save,marker ? '시간 저장' : '마커 추가');
    disable.hidden = !marker?.enabled; enable.hidden = !marker || marker.enabled; remove.hidden = !marker;
    clearError();
  }
  function openEditor(time = null) {
    const state = read();
    if (state.hidden || state.disabled || busy || dialog.open || !validBounds(state.weekRange)) return;
    editing = {original:{...state,weekRange:{...state.weekRange},markers:(state.markers || []).map(m => ({...m}))},time:null};
    const options = [ ['','새 마커'],...editing.original.markers.map(m => [String(m.time),formatWeekField(m.time) + (!m.enabled ? ' · 비활성' : m.time>=endAt(state) ? ' · 반복 끝 이후' : '')]) ];
    select.replaceChildren(...options.map(([value,label]) => {const opt=doc.createElement('option'); opt.value=value;opt.textContent=label;return opt;}));
    select.value = time === null ? '' : String(time); chooseMarker();
    text(one('.practice-summary'),(state.weekIndex+1)+'주차 · '+rangeText(state.weekRange));
    dialog.showModal();
    if (time !== null || options.length === 1) {field.focus(); field.select();} else select.focus();
  }
  edit.addEventListener('click', () => openEditor());
  select.addEventListener('change',chooseMarker);
  field.addEventListener('input',clearError);
  async function submit(action) {
    const state = read(), draft = editing;
    if (!draft || busy) return;
    if (state.hidden || !sameWeek(draft.original,state)) {closeEditor();return;}
    if (state.disabled) {invalid('재생 위치가 준비된 뒤 다시 시도해 주세요.');return;}
    let time = draft.time, newTime;
    if (action === 'move' || action === 'add') {
      const value = time !== null && field.value === formatWeekField(time) ? time : parseWeekTime(field.value);
      if (!Number.isFinite(value)) {invalid('시간을 103 또는 1:03.250 형식으로 입력해 주세요.',true);return;}
      const {start,end} = state.weekRange;
      if (value-start+tolerance < minPart || end-value+tolerance < minPart ||
          (state.markers || []).some(m => m.time !== time && Math.abs(m.time-value)+tolerance < minPart)) {
        invalid('주차의 시작, 끝, 다른 마커에서 0.1초 이상 떨어진 시간을 입력해 주세요.',true);return;
      }
      if (action === 'add') time = value; else newTime = value;
    }
    clearError(); busy = true;
    const buttons = [...form.querySelectorAll('button,select,input')];
    buttons.forEach(node=>{node.disabled=true;}); sync();
    try {
      const saved = await onMarkerAction(action,time,draft.original,newTime);
      if (editing === draft) {
        if (saved === false && sameWeek(draft.original,read())) invalid('아직 저장하지 못했어요. 재생 위치가 준비되면 다시 시도해 주세요.');
        else closeEditor();
      }
    } catch (e) {if (editing === draft) invalid(e.message || '마커를 저장하지 못했어요.');}
    finally {busy = false; buttons.forEach(node=>{node.disabled=false;}); sync();}
  }
  form.addEventListener('submit',e=>{e.preventDefault(); void submit(save.dataset.markerAction);});
  for (const button of [enable,disable,remove]) button.addEventListener('click',()=>void submit(button.dataset.markerAction));
  cancel.addEventListener('click', () => {if (!busy) closeEditor();});
  dialog.addEventListener('cancel',e=>{if (busy) e.preventDefault();});
  dialog.addEventListener('close',()=>{if (!dialog.open) editing = null;});
  return {sync,editorOpen:()=>dialog.open};
}
