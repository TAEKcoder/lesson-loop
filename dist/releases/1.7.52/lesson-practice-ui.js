import {formatWeekField, parseWeekTime} from './material-import-dialog.js';

const partLetters = ['A', 'B', 'C'];
const minimumPart = 0.1;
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

// The main deck and the separate window use independent drafts and the same transport callbacks.
export function createLessonPractice({host, template, read, onMode, onPart, onEditCuts, onError}) {
  const doc = host.ownerDocument;
  const content = doc.importNode((template || doc.getElementById('lesson-practice-template')).content, true);
  // Recreate the inline style: a cloned stylesheet from an inert template can fail to load in a popup.
  const originalStyle = content.querySelector('style'), style = doc.createElement('style');
  style.textContent = originalStyle.textContent; originalStyle.replaceWith(style);
  host.append(content);
  const one = selector => host.querySelector(selector), all = selector => [...host.querySelectorAll(selector)];
  const modes = all('[data-practice-mode]'), parts = all('[data-practice-part]');
  const times = parts.map(button => button.querySelectorAll('small span'));
  const partGroup = one('.practice-parts'), edit = one('[data-practice-edit]');
  const dialog = one('.practice-dialog'), form = one('form'), countButtons = all('[data-part-count]');
  const fields = all('.practice-field input'), positionButtons = all('[data-use-position]');
  const error = one('[data-practice-error]'), save = one('[data-practice-save]'), cancel = one('[data-practice-cancel]');
  let draft = null, selecting = false;

  function clearError() {
    error.hidden = true; text(error, '');
    fields.forEach(field => field.removeAttribute('aria-invalid'));
  }
  function invalid(message, field) {
    text(error, message); error.hidden = false;
    if (field) {field.setAttribute('aria-invalid','true'); field.focus(); field.select();}
  }
  function closeEditor() {
    if (dialog.open) dialog.close();
    draft = null;
  }
  function sync() {
    const state = read();
    host.hidden = state.hidden;
    if (draft && (state.hidden || !sameWeek(draft.original, state) || (!draft.saving &&
        draft.original.cuts?.join(',') !== state.cuts?.join(',')))) closeEditor();
    if (state.hidden) return;
    const splits = state.parts || [], blocked = !!state.disabled || selecting;
    for (const button of modes) {
      const mode = button.dataset.practiceMode;
      button.disabled = blocked || (mode === 'part' && splits.length < 2);
      button.setAttribute('aria-pressed',String(mode === state.mode));
    }
    partGroup.hidden = edit.hidden = state.mode !== 'part';
    for (const [index, button] of parts.entries()) {
      const range = splits[index];
      button.hidden = !range;
      button.disabled = !range || blocked;
      button.setAttribute('aria-pressed',String(!!range && state.mode === 'part' && index === state.partIndex));
      if (range) {
        text(times[index][0], formatWeekField(range.start));
        text(times[index][1], formatWeekField(range.end));
        button.setAttribute('aria-label', partLetters[index] + '파트 ' + rangeText(range));
      }
    }
    edit.disabled = blocked || splits.length < 2;
  }
  async function choose(action, value) {
    const state = read();
    if (selecting || state.hidden || state.disabled) return;
    selecting = true; sync();
    try {await action(value);}
    catch (e) {onError?.(e.message || '연습 구간을 바꾸지 못했어요.');}
    finally {selecting = false; sync();}
  }
  for (const button of modes) button.addEventListener('click', () => {
    const mode = button.dataset.practiceMode;
    if (!button.disabled && mode !== read().mode) void choose(onMode, mode);
  });
  for (const [index, button] of parts.entries()) button.addEventListener('click', () => {
    if (!button.disabled && index !== read().partIndex) void choose(onPart, index);
  });

  function showCount(count) {
    const {original, drafts} = draft;
    if (draft.count) drafts.set(draft.count, fields.slice(0,draft.count-1).map(field => field.value));
    draft.count = count;
    let values = drafts.get(count);
    if (!values) {
      const {start, end} = original.weekRange;
      const proposed = original.parts.length === count ? original.parts.slice(0,-1).map(part => part.end) :
        Array.from({length:count-1}, (_,i) => start + (end-start)*(i+1)/count);
      draft.proposals.set(count, proposed);
      values = proposed.map(formatWeekField);
    }
    fields.forEach((field,i) => {
      field.value = values[i] || '';
      field.closest('.practice-field').hidden = i >= count-1;
    });
    for (const button of countButtons) button.setAttribute('aria-pressed',String(Number(button.dataset.partCount) === count));
    clearError();
  }
  edit.addEventListener('click', () => {
    const state = read();
    if (state.hidden || state.disabled || !(state.parts?.length >= 2) || dialog.open) return;
    const original = {...state, weekRange:{...state.weekRange}, cuts:state.cuts?.slice(), parts:state.parts.map(p=>({...p}))};
    draft = {original,count:0,drafts:new Map(),proposals:new Map(),saving:false};
    text(one('.practice-summary'), (state.weekIndex + 1) + '주차 · ' + rangeText(state.weekRange));
    for (const button of countButtons) {
      button.disabled = state.weekRange.end - state.weekRange.start + tolerance < minimumPart * Number(button.dataset.partCount);
    }
    for (const button of [...positionButtons, save, cancel]) button.disabled = false;
    fields.forEach(field => {field.readOnly = false;});
    showCount(original.parts.length);
    dialog.showModal();
    fields[0].focus(); fields[0].select();
  });
  for (const button of countButtons) button.addEventListener('click', () => {
    const count = Number(button.dataset.partCount);
    if (draft && !draft.saving && !button.disabled && count !== draft.count) showCount(count);
  });
  for (const [index, button] of positionButtons.entries()) button.addEventListener('click', () => {
    if (!draft || draft.saving) return;
    const state = read();
    if (state.hidden || !sameWeek(draft.original, state)) {closeEditor();return;}
    if (!Number.isFinite(state.position) || state.position <= state.weekRange.start || state.position >= state.weekRange.end) {
      invalid('현재 재생 위치가 주차의 시작과 끝 사이에 있어야 해요.', fields[index]);return;
    }
    fields[index].value = formatWeekField(state.position);
    clearError(); fields[index].focus();
  });
  form.addEventListener('input', clearError);
  dialog.addEventListener('close', () => {if (!dialog.open) draft = null;});
  dialog.addEventListener('cancel', e => {if (draft?.saving) e.preventDefault();});
  cancel.addEventListener('click', () => {if (!draft?.saving) closeEditor();});
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const active = draft, now = read();
    if (!active || active.saving) return;
    if (now.hidden || !sameWeek(active.original, now)) {closeEditor();return;}
    if (now.disabled) {invalid('재생 위치를 준비한 뒤 다시 저장해 주세요.');return;}
    const {start,end} = now.weekRange, cuts = [], proposed = active.proposals.get(active.count);
    for (let i=0;i<active.count-1;i++) {
      const field = fields[i], value = field.value.trim();
      // Preserve exact suggested/saved cuts when only another field is changed.
      const cut = value === formatWeekField(proposed[i]) ? proposed[i] : parseWeekTime(value);
      if (!Number.isFinite(cut)) {invalid('시간을 103 또는 1:03.250 형식으로 입력해 주세요.', field);return;}
      const previous = i ? cuts[i-1] : start;
      if (cut-previous+tolerance < minimumPart || end-cut+tolerance < minimumPart) {
        invalid('주차 안에서 각 파트가 0.1초 이상이 되도록 경계를 순서대로 입력해 주세요.', field);return;
      }
      cuts.push(cut);
    }
    active.saving = true; clearError();
    save.disabled = cancel.disabled = true;
    for (const button of [...countButtons,...positionButtons]) button.disabled = true;
    fields.forEach(field => {field.readOnly = true;});
    try {
      const saved = await onEditCuts(cuts, active.original);
      if (draft === active) {
        const latest = read();
        if (saved === false && !latest.hidden && sameWeek(active.original, latest))
          invalid('아직 저장하지 못했어요. 재생 위치가 준비되면 다시 저장해 주세요.');
        else closeEditor();
      }
    } catch(e) {
      if (draft === active) invalid(e.message || '파트 경계를 저장하지 못했어요.');
    } finally {
      if (draft === active) {
        active.saving = false; save.disabled = cancel.disabled = false;
        for (const button of countButtons) button.disabled = end-start+tolerance < minimumPart*Number(button.dataset.partCount);
        positionButtons.forEach(b => {b.disabled = false;});
        fields.forEach(field => {field.readOnly = false;});
      }
      sync();
    }
  });
  return {sync, editorOpen:() => dialog.open};
}
