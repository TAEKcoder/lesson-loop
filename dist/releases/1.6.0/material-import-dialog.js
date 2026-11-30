import { parseLessonText, matchLessonAudio } from './classify-materials.js';
import { compareClassSchedules } from './class-schedule.js';
import { recognizeLessonImages } from './image-ocr.js';
import { parseTime, formatTime } from './storage.js';

const imageExtension = /\.(?:jpe?g|png|webp|gif|bmp|tiff?|avif|heic|heif)$/i;
const audioExtension = /\.(?:mp3|wav|flac|m4a|aac|ogg|opus|aiff?|webm)$/i;
const htmlText = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const normalized = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const fileKey = file => JSON.stringify([file.name, file.size, file.lastModified]);
const baseTitle = name => name.replace(/\.[^.]+$/, '');
const weekSlots = () => Array.from({length:4}, () => ({start:'', end:''}));

function displayRangeValue(value) {
  return Number.isFinite(value) ? formatTime(value, !Number.isInteger(value)) : '';
}

function newDraft(lesson = {}, source = 'manual') {
  const weeks = weekSlots();
  for (const [i, range] of (lesson.weeks || []).slice(0, 4).entries()) {
    if (range) weeks[i] = {start:displayRangeValue(range.start), end:displayRangeValue(range.end)};
  }
  return {
    teacher:lesson.teacher || '', schedule:lesson.schedule || '', title:lesson.title || '', warmup:lesson.kind==='warmup',
    artist:lesson.artist || '', weeks, source, selected:true, fileIndex:null,
    chooseFile:false, dirty:false, expanded:false, conflicts:new Map(), inferredWeekOrder:lesson.inferredWeekOrder===true
  };
}

function inputMarkup(label, field, value, attributes = '') {
  return `<label><span>${label}</span><input type="text" data-field="${field}" value="${htmlText(value)}" autocomplete="off" ${attributes}></label>`;
}

function routeLabel(teacher, track) {
  return `${teacher?.name || '준비운동'} · ${track.title}`;
}

export function mergeMaterialDrafts(drafts, lessons) {
  for (const lesson of lessons) {
    const candidate = newDraft(lesson, 'text');
    const other = drafts.find(row => (candidate.teacher || candidate.warmup) && candidate.title && row.warmup===candidate.warmup &&
      normalized(row.teacher) === normalized(candidate.teacher) &&
      normalized(row.title) === normalized(candidate.title) &&
      (!row.artist || !candidate.artist || normalized(row.artist) === normalized(candidate.artist)) &&
      (!row.schedule || !candidate.schedule || normalized(row.schedule) === normalized(candidate.schedule)));
    if (other) {
      for (const [i, incoming] of candidate.weeks.entries()) {
        if (!incoming.start || !incoming.end) continue;
        const previous=other.weeks[i];
        if (!other.conflicts.has(i) && !previous.start && !previous.end) {
          other.weeks[i]=incoming;
        } else if (previous.start!==incoming.start || previous.end!==incoming.end) {
          const choices=other.conflicts.get(i) || [previous].filter(r=>r.start && r.end);
          if (!choices.some(r=>r.start===incoming.start && r.end===incoming.end)) choices.push(incoming);
          other.conflicts.set(i,choices);
          other.weeks[i]={start:'',end:''};
          other.expanded=true;
        }
      }
      other.schedule ||= candidate.schedule;
      other.artist ||= candidate.artist;
      other.inferredWeekOrder ||= candidate.inferredWeekOrder;
    } else {
      candidate.expanded=!candidate.title || (!candidate.warmup && (!candidate.teacher || !candidate.weeks.some(w=>w.start)));
      drafts.push(candidate);
    }
  }
}

export function openMaterialImport({files = [], library, showModal, closeModal, onApply}) {
  const teachers = library.teachers || [];
  const catalog = [
    ...teachers.flatMap(teacher => teacher.tracks.map(track => ({teacher, track, warmup:false}))),
    ...(library.warmupTracks || []).map(track => ({teacher:null,track,warmup:true}))
  ];
  const suggestionsByFile = new Map();
  const seen = new Set(), failedImages = new Set(), media = [], queue = [], drafts = [], routes = new Map();
  let working = false, applying = false, closed = false, edited = false, activeReader = null;
  let imageCount = 0, sourceChanged = false;
  const lifetime = new AbortController();
  const events = {signal:lifetime.signal};

  showModal('수업 자료 가져오기', `
    <div id="material-import">
      <div class="mi-drop"><div><strong>카톡 캡처와 음원을 여기에 놓으세요</strong><p>선생님, 곡명, 주차별 시간을 이 기기에서 읽습니다.</p></div>
        <button type="button" class="secondary-button" id="mi-pick">파일 선택</button>
        <input type="file" id="mi-files" accept="image/*,audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.aif,.aiff,.webm" multiple hidden>
      </div>
      <div class="mi-progress"><span id="mi-progress" role="status"></span><button type="button" class="text-button" id="mi-stop" hidden>읽기 중단</button></div>
      <p id="mi-file-notice" class="mi-warning" role="status" hidden></p>
      <details id="mi-source"><summary>인식한 글 확인 · 카톡 내용 붙여넣기</summary>
        <label class="mi-sr" for="mi-text">카톡 원문</label><textarea id="mi-text" rows="7" spellcheck="false" placeholder="선생님 이름과 일정, 곡명, 주차별 시간을 붙여넣으세요."></textarea>
        <button type="button" class="secondary-button" id="mi-reparse">이 글로 다시 분류</button>
      </details>
      <div class="mi-section-head"><h3>수업 <span id="mi-count"></span></h3><button type="button" class="text-button" id="mi-new">+ 수업 직접 입력</button></div>
      <div id="mi-cards"></div>
      <section id="mi-other" hidden><h3>음원 연결</h3><div id="mi-routes"></div></section>
      <datalist id="mi-teachers">${teachers.map(t=>`<option value="${htmlText(t.name)}"></option>`).join('')}</datalist>
      <div class="form-error" id="mi-error" role="alert"></div>
      <div class="modal-actions"><span id="mi-summary" class="mi-summary" aria-live="polite"></span><button type="button" class="secondary-button" id="mi-cancel">취소</button><button type="button" class="primary-button" id="mi-apply" disabled>선택한 자료 적용</button></div>
    </div>`, 'LESSON LOOP');
  const el = id => document.getElementById(id);
  const modal = el('modal'), panel = el('material-import');
  modal.classList.add('material-import-modal');
  const originalClose = el('close-modal');

  function existingFileTargets(file) {
    const name = normalized(file.name);
    return catalog.filter(({track}) => [track.fileName,track.expectedFile].some(known => known && normalized(known) === name));
  }

  function suggestRoute(file) {
    const exact = existingFileTargets(file);
    if (exact.length === 1) return 'track:' + catalog.indexOf(exact[0]);
    if (exact.length > 1) return '';
    if (suggestionsByFile.has(file)) return suggestionsByFile.get(file);
    const matching = catalog.filter(({teacher,track})=>{
      const match=matchLessonAudio({...track,teacher:teacher?.name || ''},[file],library);
      return ['file','artist-title','teacher-title'].includes(match.reason);
    });
    if (matching.length) {
      const route=matching.length===1 ? 'track:'+catalog.indexOf(matching[0]) : '';
      suggestionsByFile.set(file,route);
      return route;
    }
    const firstPart = normalized(baseTitle(file.name).split(/[-_–—]/)[0]);
    if (['준비운동','준비운동곡','워밍업','warmup','warm up'].includes(firstPart)) return 'warmup';
    const owners = teachers.filter(t => normalized(t.name) === firstPart);
    const route=owners.length === 1 ? 'teacher:' + teachers.indexOf(owners[0]) : '';
    suggestionsByFile.set(file,route);
    return route;
  }

  function refreshMatches() {
    const taken = new Set(drafts.filter(row => row.chooseFile).map(row => row.fileIndex));
    const suggestions = new Map();
    for (const row of drafts) {
      if (row.chooseFile) continue;
      row.fileIndex = null;
      if (!row.title && !row.teacher) continue;
      const {index} = matchLessonAudio(row, media, library);
      if (index == null || taken.has(index)) continue;
      if (!suggestions.has(index)) suggestions.set(index, []);
      suggestions.get(index).push(row);
    }
    for (const [index, matchingRows] of suggestions) {
      if (matchingRows.length === 1) matchingRows[0].fileIndex = index;
    }
  }

  function addLessons(text) {
    const lessons=parseLessonText(text);
    mergeMaterialDrafts(drafts,lessons);
    refreshMatches();
    return lessons.length;
  }

  function nameFor(row) {
    return [row.warmup?'준비운동':row.teacher, row.title].filter(Boolean).join(' · ') || '수업 정보 입력';
  }

  function cardSummary(row) {
    const count = row.weeks.filter(w => w.start && w.end).length;
    const detail = row.conflicts.size ? ' · 구간 충돌 확인' : row.inferredWeekOrder ? ' · 주차 순서 확인' : '';
    return `${row.warmup?'준비운동곡':count+'/4주차'}${detail} · ${row.fileIndex == null ? '음원 미선택' : media[row.fileIndex].name}`;
  }

  function cardMarkup(row,i) {
    const options = media.map((file,j)=>`<option value="${j}" ${row.fileIndex === j?'selected':''}>${htmlText(file.name)}</option>`).join('');
    const conflictsMarkup=(week)=>{
      const choices=row.conflicts.get(week);
      if (!choices) return '';
      return `<div class="mi-week-conflict" data-conflict="${week}">원문에서 서로 다른 시간이 나왔어요. 구간을 고르거나 직접 입력하세요.
        <div>${choices.map((r,index)=>`<button type="button" class="secondary-button" data-choice="${index}" data-for-week="${week}">${htmlText(r.start)} – ${htmlText(r.end)}</button>`).join('')}</div></div>`;
    };
    const ranges = row.weeks.map((range,j) => `<div class="mi-week"><span>${j+1}주차</span>
        <input type="text" data-week="${j}" data-bound="start" aria-label="${j+1}주차 시작 시간" placeholder="분:초" value="${htmlText(range.start)}">
        <span aria-hidden="true">–</span>
        <input type="text" data-week="${j}" data-bound="end" aria-label="${j+1}주차 종료 시간" placeholder="분:초" value="${htmlText(range.end)}"></div>${conflictsMarkup(j)}`).join('');
    return `<article class="mi-card" data-card="${i}"><div class="mi-card-head">
      <label><input type="checkbox" data-include aria-label="${htmlText(nameFor(row))} 적용" ${row.selected?'checked':''}></label>
      <button type="button" data-expand aria-expanded="${row.expanded}" aria-controls="mi-card-${i}"><strong data-name>${htmlText(nameFor(row))}</strong>
        <small data-summary>${htmlText(cardSummary(row))}</small></button></div>
      <div id="mi-card-${i}" class="mi-fields" ${row.expanded?'':'hidden'}>
        <label class="mi-wide"><span>분류</span><select data-kind><option value="lesson">수업곡</option><option value="warmup" ${row.warmup?'selected':''}>준비운동곡</option></select></label>
        ${row.warmup?'':inputMarkup('선생님','teacher',row.teacher,'list="mi-teachers" maxlength="60"')+inputMarkup('수업 일정','schedule',row.schedule,'maxlength="120"')}
        ${inputMarkup('곡명','title',row.title,'maxlength="200"')}
        ${inputMarkup('아티스트','artist',row.artist,'maxlength="120"')}
        <label class="mi-wide"><span>연결할 음원</span><select data-audio>
          <option value="">음원 없이 수업 정보만 적용</option>${options}</select></label>
        <div class="mi-wide mi-weeks" ${row.warmup?'hidden':''}>
          ${row.inferredWeekOrder?'<p class="mi-range-note">주차 번호가 흐려 위에서부터 1~4주차로 정렬했습니다. 순서를 확인해 주세요.</p>':''}
          ${!row.warmup && row.source==='text' && row.weeks.some(w=>!w.start || !w.end)?'<p class="mi-range-note">읽히지 않은 주차는 비워 두었습니다. 원문을 보고 채우거나 기존 구간을 유지하세요.</p>':''}
          ${ranges}</div>
      </div></article>`;
  }

  function availableRoutes() {
    const used = new Set(drafts.map(r => r.fileIndex));
    return media.flatMap((file,index) => used.has(index) ? [] : [{file,index}]);
  }

  function routeMarkup({file,index}) {
    const selected = routes.get(index) ?? suggestRoute(file);
    const option = (value,label) => `<option value="${htmlText(value)}" ${selected===value?'selected':''}>${htmlText(label)}</option>`;
    return `<label class="mi-route"><span>${htmlText(file.name)}</span><select data-route="${index}" aria-label="${htmlText(file.name)} 분류">
      ${option('','선택 안 함 · 이번에 제외')}${option('warmup','준비운동곡으로 추가')}
      <optgroup label="새 수업곡으로 추가">${teachers.map((t,i)=>option('teacher:'+i,t.name+' 선생님')).join('')}${option('new','새 선생님 직접 입력')}</optgroup>
      ${catalog.length?`<optgroup label="기존 곡에 연결">${catalog.map((entry,i)=>option('track:'+i,routeLabel(entry.teacher,entry.track))).join('')}</optgroup>`:''}</select></label>`;
  }

  function updateFooter() {
    const selectedCount = drafts.filter(r=>r.selected).length +
      availableRoutes().filter(({file,index})=>Boolean(routes.get(index) ?? suggestRoute(file))).length;
    el('mi-summary').textContent = selectedCount ? `${selectedCount}개 항목 선택` : '';
    el('mi-apply').disabled = !selectedCount || applying || working;
    el('mi-stop').hidden = !working;
    el('mi-count').textContent = drafts.length ? String(drafts.length) : '';
  }

  function render() {
    el('mi-cards').innerHTML = drafts.map(cardMarkup).join('');
    const remaining = availableRoutes();
    el('mi-other').hidden = !remaining.length;
    el('mi-routes').innerHTML = remaining.map(routeMarkup).join('');
    updateFooter();
  }

  function notice(message) {
    const output = el('mi-file-notice');
    output.textContent = [output.textContent,message].filter(Boolean).join('\n');
    output.hidden = !output.textContent;
  }

  function quietStatus() {
    el('mi-progress').textContent = imageCount || media.length ? `이미지 ${imageCount}장 · 음원 ${media.length}개` : '';
  }

  async function readQueue() {
    if (working || closed || !queue.length) return;
    working = true;
    const reader = new AbortController();
    activeReader = reader;
    updateFooter();
    try {
      while (queue.length && !reader.signal.aborted) {
        const batch = queue.splice(0);
        let outputs;
        try {
          outputs = await recognizeLessonImages(batch, {
            signal:reader.signal,
            onProgress({file,index,total,progress,status}) {
              if (!closed && !reader.signal.aborted) {
                el('mi-progress').textContent = `${file?.name || '이미지'} · ${status || '글자 읽는 중'} ${Math.round(progress*100)}% (${index+1}/${total})`;
              }
            }
          });
        } catch(error) {
          for (const file of batch) failedImages.add(fileKey(file));
          if (reader.signal.aborted) break;
          notice(error?.message || '이미지를 읽지 못했습니다. 카톡 원문을 붙여넣을 수 있어요.');
          el('mi-source').open = true;
          continue;
        }
        if (closed || reader.signal.aborted) break;
        const pieces = [];
        for (const {file,text,error} of outputs) {
          if (error || !text?.trim()) {
            failedImages.add(fileKey(file));
            notice(`${file.name} · ${error || '글자를 찾지 못했습니다.'}`);
          } else pieces.push(text.trim());
        }
        if (pieces.length) {
          const added = pieces.join('\n\n');
          const raw = el('mi-text');
          raw.value = [raw.value.trim(),added].filter(Boolean).join('\n\n');
          if (!addLessons(added)) {
            notice('인식한 글에서 수업을 찾지 못했습니다. 원문을 수정하거나 수업을 직접 입력해 주세요.');
            el('mi-source').open = true;
          }
        } else el('mi-source').open = true;
        render();
      }
    } finally {
      working = false;
      activeReader = null;
      if (!closed) {
        quietStatus();render();
        if (queue.length) void readQueue();
      }
    }
  }

  function addFiles(items) {
    if (closed || applying) return;
    const unsupported = [];
    for (const file of Array.from(items || [])) {
      const key = fileKey(file);
      const retry = failedImages.delete(key);
      if (seen.has(key) && !retry) continue;
      const image = file.type.startsWith('image/') || imageExtension.test(file.name);
      const audio = file.type.startsWith('audio/') || audioExtension.test(file.name);
      if (!file.size || (!image && !audio)) { unsupported.push(file.name); continue; }
      seen.add(key);
      if (image) {
        if (!retry) imageCount++;
        queue.push(file);
      } else media.push(file);
    }
    if (unsupported.length) notice('읽을 수 없는 파일 · '+unsupported.join(', '));
    refreshMatches();
    if (!working) quietStatus();
    render();
    void readQueue();
  }

  function collectRows() {
    const rows = [], fileIndices = new Set();
    function append(row,index) {
      if (index != null && fileIndices.has(index)) throw new Error(`${media[index].name}이 여러 항목에 선택되어 있습니다. 연결할 항목을 하나만 선택해 주세요.`);
      if (index != null) fileIndices.add(index);
      rows.push({...row,file:index == null ? null : media[index]});
    }
    for (const row of drafts.filter(r=>r.selected)) {
      row.expanded = true;
      const teacher=row.teacher.trim(), title=row.title.trim(), artist=row.artist.trim(), schedule=row.schedule.trim();
      if ((!teacher && !row.warmup) || !title) throw new Error(row.warmup?'준비운동 곡명을 입력해 주세요.':'적용할 수업의 선생님 이름과 곡명을 입력해 주세요.');
      if (!row.warmup && row.conflicts.size) throw new Error(`${nameFor(row)} · ${[...row.conflicts.keys()].map(i=>(i+1)+'주차').join(', ')}에 서로 다른 시간이 있습니다. 사용할 구간을 선택해 주세요.`);
      const weeks = row.warmup ? Array(4).fill(null) : row.weeks.map(({start,end},i)=>{
        if (!start.trim() && !end.trim()) return null;
        const from=parseTime(start), to=parseTime(end);
        if (from == null || to == null || to-from<.1-1e-9) throw new Error(`${nameFor(row)} · ${i+1}주차의 시작과 끝을 확인해 주세요. 예: 0:30 – 0:44`);
        return {start:from,end:to};
      });
      if (row.fileIndex == null && !weeks.some(Boolean)) throw new Error(`${nameFor(row)} · 음원이나 주차 구간을 하나 이상 연결해 주세요.`);
      // A reused filename identifies a recording, not which of a teacher's classes to update.
      const owners = teachers.filter(t=>normalized(t.name)===normalized(teacher));
      const same = schedule ? owners.filter(t=>compareClassSchedules(t.schedule,schedule)==='same') : [];
      const eligible = same.length ? same : owners.filter(t=>!schedule || compareClassSchedules(t.schedule,schedule)!=='different');
      const matches = row.fileIndex == null ? [] : existingFileTargets(media[row.fileIndex])
        .filter(entry=>row.warmup ? entry.warmup : eligible.length===1 && entry.teacher===eligible[0]);
      const linked = matches.length === 1 ? {teacherId:matches[0].teacher?.id,trackId:matches[0].track.id} : {};
      append({teacher,schedule,title,artist,weeks,warmup:row.warmup,...linked},row.fileIndex);
    }
    for (const {file,index} of availableRoutes()) {
      const value=routes.get(index) ?? suggestRoute(file);
      if (!value) continue;
      const [kind,id] = value.split(':');
      const entry = kind==='track' ? catalog[Number(id)] : null;
      const owner = entry?.teacher || (kind==='teacher' ? teachers[Number(id)] : null);
      const warmup = entry ? entry.warmup : kind==='warmup';
      append({teacher:owner?.name || '',teacherId:owner?.id,trackId:entry?.track.id,
        title:entry?.track.title || baseTitle(file.name),artist:entry?.track.artist || '',
        schedule:owner?.schedule || '',weeks:Array(4).fill(null),warmup},index);
    }
    const identity = row => JSON.stringify([
      row.warmup?'warmup':normalized(row.teacher), row.warmup?'':normalized(row.schedule),
      normalized(row.title),normalized(row.artist)
    ]);
    const identities = rows.map(identity);
    if (new Set(identities).size !== rows.length) throw new Error('같은 수업곡이 두 번 선택되었습니다. 중복된 항목을 확인하고 하나만 선택해 주세요.');
    return rows;
  }

  panel.addEventListener('input',event=>{
    const control=event.target;
    if (control.id==='mi-text') { sourceChanged=edited=true; return; }
    const card=control.closest('[data-card]');
    if (!card || (!control.hasAttribute('data-field') && !control.hasAttribute('data-week'))) return;
    const row=drafts[Number(card.dataset.card)];
    if (control.dataset.field) row[control.dataset.field]=control.value;
    else {
      const i=Number(control.dataset.week);
      row.weeks[i][control.dataset.bound]=control.value;
      if (row.conflicts.has(i)) {
        const start=parseTime(row.weeks[i].start),end=parseTime(row.weeks[i].end);
        if(start!=null && end!=null && end>start) {
          row.conflicts.delete(i);card.querySelector('[data-conflict="'+i+'"]').remove();
        }
      }
    }
    row.dirty=edited=true;
    card.querySelector('[data-name]').textContent=nameFor(row);
    card.querySelector('[data-summary]').textContent=cardSummary(row);
  },events);

  panel.addEventListener('change',event=>{
    const control=event.target;
    const card=control.closest('[data-card]');
    if (card) {
      const row=drafts[Number(card.dataset.card)];
      if (control.hasAttribute('data-include')) {
        row.selected=control.checked;edited=true;updateFooter();
      } else if (['teacher','artist','title'].includes(control.dataset.field)) {
        refreshMatches();
        for (const [i, item] of drafts.entries()) {
          const node = el('mi-cards').querySelector('[data-card="'+i+'"]');
          node.querySelector('[data-audio]').value = item.fileIndex ?? '';
          node.querySelector('[data-summary]').textContent=cardSummary(item);
        }
        const remaining=availableRoutes();
        el('mi-other').hidden=!remaining.length;
        el('mi-routes').innerHTML=remaining.map(routeMarkup).join('');updateFooter();
      } else if (control.hasAttribute('data-kind')) {
        row.warmup=control.value==='warmup';row.dirty=edited=true;render();
      } else if (control.hasAttribute('data-audio')) {
        row.fileIndex=control.value===''?null:Number(control.value);
        row.chooseFile=true;row.dirty=edited=true;
        refreshMatches();render();
      }
    }
    if (control.hasAttribute('data-route')) {
      const index=Number(control.dataset.route);
      edited=true;
      if (control.value==='new') {
        const row=newDraft({title:baseTitle(media[index].name)});
        row.fileIndex=index;row.chooseFile=row.expanded=true;drafts.push(row);
        render();
        el('mi-cards').lastElementChild?.querySelector('[data-field=teacher]').focus();
      } else {
        routes.set(index,control.value);updateFooter();
      }
    }
  },events);

  panel.addEventListener('click',event=>{
    const choice=event.target.closest('button[data-choice]');
    if (choice) {
      const row=drafts[Number(choice.closest('[data-card]').dataset.card)];
      const week=Number(choice.dataset.forWeek);
      row.weeks[week]={...row.conflicts.get(week)[Number(choice.dataset.choice)]};
      row.conflicts.delete(week);row.dirty=edited=true;render();return;
    }
    const button=event.target.closest('button[data-expand]');
    if (!button) return;
    const row=drafts[Number(button.closest('[data-card]').dataset.card)];
    row.expanded=!row.expanded;
    button.setAttribute('aria-expanded',String(row.expanded));
    el(button.getAttribute('aria-controls')).hidden=!row.expanded;
  },events);

  el('mi-new').onclick=()=>{
    const row=newDraft();row.expanded=true;drafts.push(row);edited=true;
    render();el('mi-cards').lastElementChild?.querySelector('[data-field=teacher]').focus();
  };
  el('mi-reparse').onclick=()=>{
    const raw=el('mi-text').value.trim();
    if (!raw || !parseLessonText(raw).length) { el('mi-error').textContent='글에서 수업을 찾지 못했습니다. 선생님·곡명·주차 표기를 확인해 주세요.';return; }
    if (drafts.some(r=>r.source==='text' && r.dirty) && !window.confirm('원문에서 만든 수업 항목을 다시 읽을까요? 해당 항목의 직접 수정 사항이 바뀝니다.')) return;
    for (let i=drafts.length-1;i>=0;i--) if(drafts[i].source==='text') drafts.splice(i,1);
    el('mi-error').textContent='';sourceChanged=false;addLessons(raw);render();
  };
  el('mi-pick').onclick=()=>el('mi-files').click();
  el('mi-files').onchange=event=>{addFiles(event.target.files);event.target.value='';};
  modal.addEventListener('dragover',event=>{event.preventDefault();event.stopPropagation();},events);
  modal.addEventListener('drop',event=>{event.preventDefault();event.stopPropagation();addFiles(event.dataTransfer?.files);},events);
  el('mi-stop').onclick=()=>{
    queue.splice(0).forEach(file=>failedImages.add(fileKey(file)));
    activeReader?.abort();notice('이미지 읽기를 중단했습니다. 같은 파일을 다시 선택하거나 원문을 붙여넣을 수 있어요.');
  };
  function mayDismiss() {
    return !applying && (!edited || window.confirm('직접 수정한 내용을 버리고 가져오기를 닫을까요?'));
  }
  el('mi-cancel').onclick=()=>{ if(mayDismiss()) closeModal(); };
  modal.addEventListener('cancel',event=>{if(!mayDismiss()) event.preventDefault();},events);
  modal.addEventListener('click',event=>{
    const box=modal.getBoundingClientRect();
    const backdrop=event.target===modal && (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom);
    if ((backdrop || originalClose.contains(event.target)) && !mayDismiss()) {
      event.preventDefault();event.stopImmediatePropagation();
    }
  },{...events,capture:true});
  modal.addEventListener('close',()=>{
    closed=true;activeReader?.abort();lifetime.abort();modal.classList.remove('material-import-modal');
  },{once:true});
  el('mi-apply').onclick=async()=>{
    if (working || applying || closed) return;
    el('mi-error').textContent='';
    try {
      if (sourceChanged) {
        el('mi-source').open=true;
        el('mi-reparse').focus();
        throw new Error('원문이 수정되었습니다. ‘이 글로 다시 분류’를 누른 뒤 적용해 주세요.');
      }
      const rows=collectRows();
      if (!rows.length) return;
      applying=true;
      panel.inert=true;originalClose.disabled=true;el('mi-apply').textContent='적용 중…';
      await onApply(rows);
      closeModal();
    } catch(error) {
      render();el('mi-error').textContent=error?.message || '자료를 적용하지 못했습니다.';
    } finally {
      applying=false;panel.inert=false;originalClose.disabled=false;
      if (!closed) { el('mi-apply').textContent='선택한 자료 적용';updateFooter(); }
    }
  };
  addFiles(files);
  return {addFiles};
}
