function weekEntryMarkup({index, icon}) {
  const week = (index + 1) + '주차';
  return `<div class="week-entry">
    <button type="button" class="week-card" data-week="${index}">
      <span class="week-card-top" aria-hidden="true">WEEK 0${index + 1}<span class="week-dot"></span></span>
      <span class="week-heading-space" aria-hidden="true"></span>
      <span class="week-times"><span></span><i>–</i><span></span></span>
      <span class="week-card-bottom"><span></span>${icon('play')}</span>
    </button>
    <div class="week-entry-heading"><span class="week-name" aria-hidden="true">${week}</span>
      <label class="week-attendance-field">
        <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" data-week-attendance="${index}" aria-label="${week} 참석 인원" title="참석 인원 · Enter 또는 다른 곳을 눌러 저장" placeholder="–">
        <span aria-hidden="true">명</span>
      </label>
    </div>
    <button type="button" class="week-edit-shortcut" data-edit-week="${index}" aria-label="${week} 시간 수정" title="${week} 시간 수정">${icon('pencil')}</button>
  </div>`;
}

// Times on a card open in place for editing; the hint follows whether that is possible.
export function markWeekTimeEditable(button, editable) {
  const [start, , end] = button.querySelector('.week-times').children;
  button.toggleAttribute('data-time-editable', Boolean(editable));
  start.title = editable ? '눌러서 시작 시간 수정' : '';
  end.title = editable ? '눌러서 끝 시간 수정' : '';
}

export function renderWeekGrid(grid, teacherId, entries) {
  const owner = teacherId ?? '';
  if (grid.dataset.teacherId !== owner || grid.children.length !== entries.length) {
    grid.dataset.teacherId = owner;
    grid.innerHTML = entries.map(weekEntryMarkup).join('');
  }
  for (const {index, selected, item, warning, selectable, record, timeText, editableTime} of entries) {
    const entry = grid.children[index];
    const button = entry.querySelector('[data-week]');
    const start = timeText(item.start);
    const end = item.end === null ? '끝까지' : timeText(item.end);
    const range = entry.querySelector('.week-times');
    range.firstElementChild.textContent = start;
    range.lastElementChild.textContent = end;
    const footer = entry.querySelector('.week-card-bottom');
    footer.firstElementChild.textContent = warning ? '다듬기 범위 밖' : item.end === null ?
      '종료 시간 미설정' : `${Math.round((item.end - item.start) * 100) / 100}초 구간`;
    footer.querySelector('use').setAttribute('href', selected ? '#i-volume' : '#i-play');
    button.classList.toggle('active', selected);
    button.toggleAttribute('data-range-warning', Boolean(warning));
    button.setAttribute('aria-pressed', String(selected));
    button.setAttribute('aria-label', `${index + 1}주차 ${start} – ${end}${warning ? ' · 다듬기 범위 밖' : ''}`);
    button.disabled = !selectable;
    button.title = warning || '주차 선택';
    markWeekTimeEditable(button, editableTime);
    entry.querySelector('[data-edit-week]').disabled = !editableTime;
    const input = entry.querySelector('[data-week-attendance]');
    input.dataset.teacherId = owner;
    if (grid.ownerDocument.activeElement !== input) {
      const saved = String(record?.attendance ?? '');
      input.dataset.savedAttendance = saved;
      if (input.value !== saved) input.value = saved;
    }
  }
}
