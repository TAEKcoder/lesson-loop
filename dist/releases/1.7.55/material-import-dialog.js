import { recognizeLessonImages } from './image-ocr.js';
import { readTrackIdentity, trackFileTitle } from './track-identity.js';
import { parseTime, formatTime } from './storage.js';

const imageExtension = /\.(?:jpe?g|png|webp|gif|bmp|tiff?|avif|heic|heif)$/i;
const audioExtension = /\.(?:mp3|wav|wave|flac|m4a|mp4|aac|ogg|opus|aiff?|webm|alac)$/i;

export function formatWeekField(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const ms = Math.round(seconds * 1000);
  const fraction = String(ms % 1000).padStart(3, '0').replace(/0+$/, '');
  return formatTime(Math.floor(ms / 1000)) + (fraction ? '.' + fraction : '');
}

export function parseWeekTime(text) {
  const value = text.trim();
  if (/^\d{3,}$/.test(value)) return parseTime(value.slice(0,-2) + ':' + value.slice(-2));
  return parseTime(value);
}

export function enableWeekTimeShortcuts(panel) {
  panel.addEventListener('focusout', ({target}) => {
    if (!target.matches('input') || !/^\d+$/.test(target.value.trim())) return;
    const seconds = parseWeekTime(target.value);
    if (seconds !== null) target.value = formatWeekField(seconds);
  });
}

export function readManualWeeks(fields, original = []) {
  return fields.map((range, index) => {
    const startText = range.start.trim(), endText = range.end.trim();
    const previous = original[index];
    // Preserve the original precision when only the file or a different week was edited.
    if (previous && startText === formatWeekField(previous.start) && endText === formatWeekField(previous.end)) {
      return {...previous};
    }
    if (!startText && !endText) return {start:0, end:null};
    const start = parseWeekTime(startText), end = endText ? parseWeekTime(endText) : null;
    if (start === null || (endText && end === null)) {
      throw Object.assign(new Error(`${index+1}주차 시간을 확인해 주세요. 1분 3초는 103 또는 1:03으로 입력합니다. 분 뒤의 초는 00~59 사이여야 합니다.`), {weekField:start === null ? 'start' : 'end'});
    }
    if (end !== null && end - start < 0.1 - 1e-9) {
      throw Object.assign(new Error(`${index+1}주차 끝 시간은 시작보다 0.1초 이상 뒤여야 합니다.`), {weekField:'end'});
    }
    return {start, end};
  });
}

export function openMaterialImport({files = [], library, showModal, closeModal, onApply}) {
  const weekMarkup = Array.from({length:4}, (_,i) => `
    <div class="mi-week">
      <span>${i+1}주차</span>
      <input id="mi-start-${i}" aria-label="${i+1}주차 시작 시간" type="text" placeholder="0:00" autocomplete="off" spellcheck="false">
      <input id="mi-end-${i}" aria-label="${i+1}주차 끝 시간" type="text" placeholder="곡 끝까지" autocomplete="off" spellcheck="false">
    </div>`).join('');
  showModal('수업 자료 가져오기', `
    <div id="material-import">
      <div class="mi-drop"><p>캡처나 음원 파일을 여기에 놓으세요.</p>
        <button type="button" class="secondary-button" id="mi-pick">캡처·음원 추가</button>
        <input type="file" id="mi-file" accept="image/*,audio/*,.heic,.heif,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.aif,.aiff,.webm" multiple hidden>
      </div>
      <p id="mi-file-notice" class="mi-notice" role="status" hidden></p>
      <div class="mi-columns">
        <section class="mi-source" aria-labelledby="mi-source-label">
          <h3><label id="mi-source-label" for="mi-text">캡처에서 읽은 글</label></h3>
          <p class="mi-hint">이 글을 보면서 주차 시간을 직접 입력하세요.</p>
          <textarea id="mi-text" spellcheck="false" rows="11" placeholder="캡처를 추가하면 글자가 여기에 표시됩니다. 텍스트를 붙여넣거나 고칠 수도 있어요."></textarea>
          <small id="mi-progress" role="status"></small>
        </section>
        <section class="mi-destination" aria-labelledby="mi-destination-label">
          <h3 id="mi-destination-label">곡과 주차 지정</h3>
          <div class="mi-fields">
            <label><span>선생님</span><select id="mi-teacher"></select></label>
            <label><span>수업곡</span><select id="mi-track" disabled></select></label>
            <label class="mi-wide"><span>연결할 음원</span><select id="mi-audio" disabled></select></label>
            <div id="mi-song" class="mi-wide" hidden>
              <div class="mi-fields">
                <label><span>곡명</span><input type="text" id="mi-title" maxlength="200" autocomplete="off" required></label>
                <label><span>가수</span><input type="text" id="mi-artist" maxlength="150" autocomplete="off"></label>
              </div>
              <div id="mi-weeks">
                <div class="mi-week mi-week-heading" aria-hidden="true"><span>주차</span><span>시작</span><span>끝</span></div>
                ${weekMarkup}
                <p class="mi-hint">103은 1분 3초, 3은 3초로 입력됩니다. 끝 시간을 비우면 곡 끝까지 재생합니다.</p>
              </div>
            </div>
          </div>
        </section>
      </div>
      <p id="mi-status" role="status"></p><div id="mi-error" class="form-error" role="alert"></div>
      <div class="modal-actions">
        <button type="button" class="secondary-button" id="mi-cancel">닫기</button>
        <button type="button" class="primary-button" id="mi-apply" disabled>저장</button>
      </div>
    </div>`, 'LESSON LOOP');

  const el = id => document.getElementById(id);
  const modal = el('modal'), panel = el('material-import'), close = el('close-modal');
  const owner = el('mi-teacher'), trackSelect = el('mi-track'), audioSelect = el('mi-audio');
  const title = el('mi-title'), artist = el('mi-artist');
  const weeks = Array.from({length:4}, (_,index) => ({start:el('mi-start-'+index), end:el('mi-end-'+index)}));
  enableWeekTimeShortcuts(el('mi-weeks'));
  const audio = [], images = [], seenImages = new Set();
  const lifetime = new AbortController(), events = {signal:lifetime.signal};
  let reading = false, saving = false, closed = false, metadataVersion = 0, readingTags = false;
  let fileTags=null;
  modal.classList.add('material-import-modal');

  function isWarmup() { return owner.value === '@warmup'; }
  function selectedTeacher() { return library.teachers.find(teacher => teacher.id === owner.value); }
  function tracks() { return isWarmup() ? library.warmupTracks || [] : selectedTeacher()?.tracks || []; }
  function selectedTrack() { return tracks().find(track => track.id === trackSelect.value); }
  function selectedAudio() { return /^\d+$/.test(audioSelect.value) ? audio[Number(audioSelect.value)] : null; }
  function buildOwners(value = '') {
    owner.replaceChildren(new Option('선생님 선택', ''));
    for (const teacher of library.teachers) {
      owner.add(new Option([teacher.name,teacher.schedule].filter(Boolean).join(' · '), teacher.id));
    }
    owner.add(new Option('준비운동곡', '@warmup'));
    owner.value = value;
  }
  function buildTracks() {
    trackSelect.replaceChildren(new Option('곡 선택', ''));
    for (const track of tracks()) {
      trackSelect.add(new Option([track.title,track.artist].filter(Boolean).join(' · '), track.id));
    }
    trackSelect.add(new Option('새 곡 추가', '@new'));
    trackSelect.disabled = !owner.value;
  }
  function buildAudioOptions(selected = null, keep = false) {
    audioSelect.replaceChildren(new Option(audio.length ? '연결할 파일 선택' : '추가한 파일 없음', ''));
    audio.forEach((file,i) => audioSelect.add(new Option(file.name, String(i))));
    if (audio.length) audioSelect.add(new Option('이번에는 음원 없이 입력', '@keep'));
    if (selected && audio.includes(selected)) audioSelect.value = String(audio.indexOf(selected));
    else audioSelect.value = keep && audio.length ? '@keep' : '';
    audioSelect.disabled = !audio.length;
  }
  function updateSave() {
    el('mi-apply').disabled = saving || readingTags || !owner.value || !trackSelect.value || !title.value.trim() ||
      (audio.length > 0 && !audioSelect.value);
  }
  async function fillSongInfo() {
    const version = ++metadataVersion;
    fileTags=null;
    const file = selectedAudio(), song = selectedTrack();
    readingTags = !!file && !!trackSelect.value;
    artist.disabled = readingTags;
    const teacherName=selectedTeacher()?.name || '';
    title.value = title.defaultValue = file ? trackFileTitle(file.name,teacherName) : song?.title || '';
    artist.value = artist.defaultValue = file ? '' : song?.artist || '';
    updateSave();
    if (!readingTags) return;
    try {
      const info = await readTrackIdentity(file,teacherName);
      if (closed || version !== metadataVersion) return;
      fileTags=info.fileTags || null;
      if (title.value===title.defaultValue) title.value=info.title;
      title.defaultValue=info.title;
      artist.value=artist.defaultValue=info.artist || '';
    } catch {
      // The filename remains editable even when the file's tags cannot be read.
    } finally {
      if (!closed && version === metadataVersion) {
        readingTags = false;
        artist.disabled = false;
        updateSave();
      }
    }
  }
  function fillTrack() {
    const song = selectedTrack();
    el('mi-song').hidden = !trackSelect.value;
    el('mi-weeks').hidden = isWarmup();
    for (const [index, fields] of weeks.entries()) {
      fields.start.value = formatWeekField(song?.weeks?.[index]?.start);
      fields.end.value = formatWeekField(song?.weeks?.[index]?.end);
    }
    el('mi-error').textContent = '';
    void fillSongInfo();
  }
  function notice(message) {
    const line = el('mi-file-notice');
    line.textContent = [line.textContent,message].filter(Boolean).join('\n');
    line.hidden = !line.textContent;
  }
  const fileKey = file => JSON.stringify([file.name,file.size,file.lastModified]);
  async function readImages() {
    if (reading || !images.length) return;
    reading = true;
    try {
      while (images.length && !closed) {
        const batch = images.splice(0);
        try {
          const results = await recognizeLessonImages(batch, {
            signal:lifetime.signal,
            onProgress({file,status,progress}) {
              if (!closed) el('mi-progress').textContent = `${file.name} · ${status} ${Math.round(progress*100)}%`;
            }
          });
          if (closed) return;
          for (const result of results) {
            if (result.text?.trim()) {
              const area = el('mi-text');
              area.value = [area.value, result.text.trim()].filter(Boolean).join('\n\n');
            } else {
              seenImages.delete(fileKey(result.file));
              notice(result.file.name+' · '+(result.error || '읽을 수 있는 글자가 없습니다.'));
            }
          }
        } catch (error) {
          if (closed) return;
          batch.forEach(file => seenImages.delete(fileKey(file)));
          notice(error?.message || '캡처를 읽지 못했습니다. 글을 직접 붙여넣을 수 있습니다.');
        }
      }
    } finally {
      reading = false;
      if (!closed) el('mi-progress').textContent = '';
    }
  }
  function addFiles(items) {
    if (closed || saving) return;
    const before = audio.length;
    const selected = selectedAudio();
    for (const file of Array.from(items || [])) {
      if (file.size && (file.type.startsWith('image/') || imageExtension.test(file.name))) {
        const key = fileKey(file);
        if (!seenImages.has(key)) { seenImages.add(key); images.push(file); }
      } else if (file.size && (file.type.startsWith('audio/') || audioExtension.test(file.name))) {
        if (!audio.some(known => fileKey(known) === fileKey(file))) audio.push(file);
      } else notice(file.name+' · 지원하는 캡처나 음원 파일을 선택해 주세요.');
    }
    if (audio.length !== before) {
      const next = selected || (!before && audio.length === 1 ? audio[0] : null);
      buildAudioOptions(next, audioSelect.value === '@keep');
      if (next !== selected) void fillSongInfo();
      updateSave();
      el('mi-status').textContent = audio.length > 1 ? `음원 ${audio.length}개를 추가했습니다. 연결할 파일을 한 곡씩 선택해 주세요.` : '';
    }
    void readImages();
  }

  async function save() {
    if (el('mi-apply').disabled) return;
    el('mi-error').textContent = '';
    try {
      const file = selectedAudio(), teacher = selectedTeacher(), song = selectedTrack();
      const row = {teacher:teacher?.name || '', teacherId:teacher?.id, trackId:song?.id,
        warmup:isWarmup(), createNew:trackSelect.value === '@new', title:title.value.trim(), artist:artist.value.trim(), file,
        weeks:isWarmup() ? [] : readManualWeeks(weeks.map(fields => ({start:fields.start.value,end:fields.end.value})), song?.weeks)};
      const titleChanged = row.title !== title.defaultValue.trim();
      if (file && fileTags) row.fileTags=fileTags;
      if (file || titleChanged) row.titleEdited = titleChanged;
      const artistChanged=row.artist!==artist.defaultValue.trim();
      if (file || artistChanged) row.artistEdited=artistChanged;
      saving = true;
      close.disabled = panel.inert = true;
      updateSave();
      const saved = await onApply([row]);
      if (saved?.teachers) library = saved;
      if (file && audio.length > 1) {
        audio.splice(audio.indexOf(file),1);
        buildOwners(owner.value);
        buildTracks();
        buildAudioOptions(audio.length === 1 ? audio[0] : null);
        fillTrack();
        el('mi-status').textContent = `‘${row.title}’ 저장 완료 · 남은 음원 ${audio.length}개의 수업과 곡을 선택하세요.`;
      } else closeModal();
    } catch (error) {
      el('mi-error').textContent = error?.message || '수업 자료를 저장하지 못했습니다.';
    } finally {
      saving = false;
      close.disabled = panel.inert = false;
      if (!closed) updateSave();
    }
  }

  buildOwners();
  buildTracks();
  buildAudioOptions();
  owner.onchange = () => { buildTracks(); fillTrack(); };
  trackSelect.onchange = fillTrack;
  audioSelect.onchange = () => { el('mi-error').textContent = ''; void fillSongInfo(); };
  title.oninput = updateSave;
  el('mi-apply').onclick = save;
  el('mi-cancel').onclick = closeModal;
  el('mi-pick').onclick = () => el('mi-file').click();
  el('mi-file').onchange = event => { addFiles(event.target.files); event.target.value = ''; };
  modal.addEventListener('paste',event => {
    if (event.clipboardData?.files.length) { event.preventDefault(); addFiles(event.clipboardData.files); }
  },events);
  modal.addEventListener('dragover',event => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  },events);
  modal.addEventListener('drop',event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    addFiles(event.dataTransfer.files);
  },events);
  modal.addEventListener('cancel',event => { if (saving) event.preventDefault(); },events);
  modal.addEventListener('click',event => {
    if (saving) { event.preventDefault(); event.stopImmediatePropagation(); }
  },{...events,capture:true});
  modal.addEventListener('close',() => {
    closed = true;
    lifetime.abort();
    modal.classList.remove('material-import-modal');
  },{once:true});
  addFiles(files);
  return {addFiles};
}
