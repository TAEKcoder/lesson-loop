import { changeDialogPanel } from './interaction-motion.js';
import { trackFileTitle, readTrackIdentity } from './track-identity.js';
import { readManualWeeks, enableWeekTimeShortcuts, formatWeekField } from './material-import-dialog.js';
import { readWeekRecords, parseWeekRecord, changedWeekRecordFields, readTrackSource, sameSourceRecording } from './library-model.js';

/** The three panels share one form. Tab and track switches preserve every unsaved draft. */
export function openClassManager({classProfile, warmup, tracks, songId, initialTab, focusWeek, focusRecord=false, initSchedulePicker, save, openTool, onFirstClassSaved}) {
  const get=id=>document.getElementById(id);
  const dialog=get('class-manager'), body=get('manager-body');
  const creating=classProfile?.createNew===true;
  const pages=warmup?[['song','곡·음원']]:[['teacher','선생님·일정'],['song','곡·음원'],['weeks','주차 구간·기록']];
  const originalRecords=warmup?[]:readWeekRecords(classProfile);
  let tab=pages.some(([key])=>key===initialTab)?initialTab:pages[0][0];
  let key=tracks.some(song=>song.id===songId)?songId:(tracks[0]?.id||'@new');
  const drafts=new Map();
  function draftFor(id) {
    if (!drafts.has(id)) {
      const song=tracks.find(item=>item.id===id);
      drafts.set(id,{song,title:song?.title||'',artist:song?.artist||'',file:null,fileIdentity:null,
        ...readTrackSource(song),
        fields:Array.from({length:4},(_,i)=>({start:formatWeekField(song?.weeks?.[i]?.start),end:formatWeekField(song?.weeks?.[i]?.end)}))});
    }
    return drafts.get(id);
  }
  const markup=(label,i)=>`<div class="week-edit-row"><label for="week-start-${i}">${label}</label><input type="text" id="week-start-${i}" aria-label="${label} 시작 시간" placeholder="0:00" autocomplete="off"><input type="text" id="week-end-${i}" aria-label="${label} 끝 시간" placeholder="곡 끝까지" autocomplete="off"></div>`;
  body.innerHTML=`<form id="manage-form" novalidate>
    <div class="manage-tabs" ${onFirstClassSaved?'hidden':''} role="tablist" aria-label="편집 항목">${pages.map(([key,label])=>`<button type="button" role="tab" id="manage-${key}-tab" aria-controls="manage-${key}-panel">${label}</button>`).join('')}</div>
    ${warmup?'':`<section id="manage-teacher-panel" role="tabpanel" aria-labelledby="manage-teacher-tab">
      <label class="form-field"><span>선생님 이름</span><input type="text" id="manage-teacher-name" name="name" maxlength="30" autocomplete="off" placeholder="예: 은솔"></label>
      <div id="schedule-picker"></div>
      <div class="manage-tools"><button type="button" id="manage-new-teacher" class="text-button">${creating?'':'새 선생님 추가'}</button><button type="button" id="delete-class" class="danger-button">수업 삭제</button></div>
    </section>`}
    <label id="manage-target" class="form-field"><span>편집할 곡</span><select id="manage-track"></select></label>
    <section id="manage-song-panel" role="tabpanel" aria-labelledby="manage-song-tab">
      <div class="manage-file"><div><span>연결한 파일</span><strong id="manage-filename"></strong></div>
        <button type="button" class="secondary-button" id="manage-connect">음원 선택</button>
        <input hidden type="file" id="manage-audio-file" accept="audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.aif,.aiff,.webm"></div>
      <label class="form-field"><span>곡명</span><input type="text" id="manage-title" name="title" maxlength="260" autocomplete="off"></label>
      <label class="form-field"><span>가수</span><input type="text" id="manage-artist" name="artist" maxlength="150" autocomplete="off"></label>
      <details id="manage-source"><summary>음원 출처</summary>
        <label class="form-field"><span>제작자 · 이용 조건</span><textarea id="manage-credit" rows="2" maxlength="1024"></textarea></label>
        <label class="form-field"><span>원본 링크</span><input type="url" id="manage-source-url" maxlength="4096" placeholder="https://" autocomplete="off"></label>
      </details>
      <div class="manage-tools"><button class="secondary-button" id="manage-trim" type="button">앞뒤 자르기</button>
        <button class="danger-button" id="delete-song" type="button">곡 삭제</button></div>
    </section>
    ${warmup?'':`<section id="manage-weeks-panel" role="tabpanel" aria-labelledby="manage-weeks-tab">
      <div id="manage-week-ranges">
      <div class="week-edit-header"><span>주차</span><span>시작</span><span>끝</span></div>
      ${Array.from({length:4},(_,i)=>markup((i+1)+'주차',i)).join('')}
      <p class="modal-note">103은 1분 3초, 3은 3초로 입력됩니다. 끝 시간을 비우면 곡 끝까지 재생합니다.</p>
      </div>
      <section class="week-record-editor" aria-labelledby="week-record-heading">
        <div class="week-record-heading"><h3 id="week-record-heading">수업 기록</h3>
          <select id="record-week" aria-label="기록할 주차">${originalRecords.map((_,i)=>`<option value="${i}">${i+1}주차</option>`).join('')}</select></div>
        ${originalRecords.map((_,i)=>`<div class="week-record-fields" data-record-week="${i}" role="group" aria-label="${i+1}주차 수업 기록" hidden>
          <label class="form-field"><span>수업 날짜</span><input type="date" id="record-date-${i}" min="0001-01-01" max="9999-12-31"></label>
          <label class="form-field"><span>참석 인원</span><input type="number" id="record-attendance-${i}" inputmode="numeric" min="0" step="1" placeholder="명"></label>
          <label class="form-field week-record-memo"><span>수업 메모</span><textarea id="record-memo-${i}" rows="2"></textarea></label>
        </div>`).join('')}
      </section>
    </section>`}
    <p id="manage-error" class="form-error" role="alert"></p>
    <div class="manage-actions"><button type="button" class="text-button" id="import-materials" ${onFirstClassSaved?'hidden':''}>캡처·음원 자료 가져오기</button>
      <button type="button" class="secondary-button" id="manage-cancel">취소</button><button type="submit" class="primary-button" id="manage-save">${onFirstClassSaved?'저장하고 음원 연결':'저장'}</button></div>
    <div class="manage-leave" id="manage-leave" hidden><p>편집한 내용을 저장하고 이동할까요?</p><button type="button" class="secondary-button" id="manage-stay">계속 편집</button><button type="button" class="primary-button" id="manage-save-next">저장 후 이동</button></div>
  </form>`;
  get('manager-title').textContent=onFirstClassSaved?'내 첫 수업 만들기':creating?'선생님 추가':warmup?'준비운동 관리':'수업 관리';
  const form=get('manage-form'),select=get('manage-track'),title=get('manage-title'),artist=get('manage-artist');
  function showRecordWeek(index) {
    get('record-week').value=String(index);
    for (const group of body.querySelectorAll('[data-record-week]')) group.hidden=Number(group.dataset.recordWeek)!==index;
  }
  if (!warmup) {
    enableWeekTimeShortcuts(get('manage-week-ranges'));
    originalRecords.forEach((record,i)=>{
      get('record-date-'+i).value=record?.date || '';
      get('record-attendance-'+i).value=record?.attendance ?? '';
      get('record-memo-'+i).value=record?.memo || '';
    });
    showRecordWeek(Number.isInteger(focusWeek)&&focusWeek>=0&&focusWeek<4?focusWeek:0);
    get('record-week').onchange=event=>showRecordWeek(Number(event.target.value));
  }
  const error=get('manage-error'),nameField=get('manage-teacher-name');
  if(nameField)nameField.value=classProfile.name;
  const readSchedule=warmup?null:initSchedulePicker(classProfile.schedule||'');
  if(!warmup){get('delete-class').hidden=creating;get('manage-new-teacher').hidden=creating;}
  for(const song of tracks)select.add(new Option([song.title,song.artist].filter(Boolean).join(' · '),song.id));
  select.add(new Option('새 곡 추가','@new'));
  if(!dialog.open)dialog.showModal();
  let busy=false, afterSave=null, pageShown=false;
  function readFields(){
    const d=draftFor(key);
    d.title=title.value.trim();d.artist=artist.value.trim();
    d.sourceUrl=get('manage-source-url').value.trim();d.sourceCredit=get('manage-credit').value.trim();
    if(!warmup)d.fields=d.fields.map((_,i)=>({start:get('week-start-'+i).value.trim(),end:get('week-end-'+i).value.trim()}));
  }
  function showDraft(){
    const d=draftFor(key);
    select.value=key;title.value=d.title;artist.value=d.artist;
    get('manage-source-url').value=d.sourceUrl;get('manage-credit').value=d.sourceCredit;
    get('manage-source').open=Boolean(d.sourceUrl||d.sourceCredit);
    get('manage-filename').textContent=d.file?.name||d.song?.fileName||'연결한 음원 없음';
    get('manage-connect').textContent=d.file||d.song?.hasAudio?'음원 교체':'음원 연결';
    get('manage-trim').disabled=!(d.song?.hasAudio||d.file);
    get('delete-song').hidden=!d.song;
    if(!warmup)d.fields.forEach((f,i)=>{get('week-start-'+i).value=f.start;get('week-end-'+i).value=f.end;});
  }
  function showPage(page,focus=false){
    const changing=pageShown && tab!==page;
    if(changing)readFields();
    function renderPage(){
      tab=page;
      for(const [key] of pages){
        const node=get('manage-'+key+'-tab');
        node.setAttribute('aria-selected',String(key===tab));node.tabIndex=key===tab?0:-1;
        get('manage-'+key+'-panel').hidden=key!==tab;
      }
      const recordOnly=tab==='weeks' && focusRecord && !tracks.length && !changed(draftFor(key));
      get('manage-target').hidden=tab==='teacher'||recordOnly;
      if(!warmup)get('manage-week-ranges').hidden=recordOnly;
    }
    if(changing)changeDialogPanel(dialog,renderPage);else renderPage();
    pageShown=true;
    if(focus)get('manage-'+tab+'-tab').focus({preventScroll:true});
  }
  function changed(d){
    return Boolean(d.file||d.title!==(d.song?.title||'')||d.artist!==(d.song?.artist||'')||
      d.sourceUrl!==(d.song?.sourceUrl||'')||d.sourceCredit!==(d.song?.sourceCredit||'')||
      (!warmup&&d.fields.some((field,i)=>field.start!==formatWeekField(d.song?.weeks?.[i]?.start)||field.end!==formatWeekField(d.song?.weeks?.[i]?.end))));
  }
  function recordChanges(focusInvalid=false) {
    const changes=[];
    originalRecords.forEach((original,i)=>{
      const date=get('record-date-'+i), attendance=get('record-attendance-'+i);
      let field=date;
      try {
        if(!date.validity.valid)throw new Error('수업 날짜를 확인해 주세요.');
        field=attendance;
        if(!attendance.validity.valid)throw new Error('참석 인원은 0 이상의 정수로 입력해 주세요.');
        const record=parseWeekRecord({date:date.value,attendance:attendance.value,memo:get('record-memo-'+i).value});
        const fields=changedWeekRecordFields(original,record);
        if(Object.keys(fields).length)changes.push({index:i,fields});
      } catch(e) {
        if(focusInvalid){showPage('weeks');showRecordWeek(i);field.focus();}
        throw new Error(`${i+1}주차 · ${e.message}`);
      }
    });
    return changes;
  }
  function dirty(){
    readFields();
    if(!warmup&&(creating||nameField.value.trim()!==classProfile.name))return true;
    try{if(!warmup&&(readSchedule()!==(classProfile.schedule||'')||recordChanges().length))return true;}catch{return true;}
    return [...drafts.values()].some(changed);
  }
  function busyUI(value){
    busy=value;form.inert=value;get('manager-close').disabled=value;
  }
  async function saveAll(action=null){
    if(busy)return;
    error.textContent='';readFields();
    let profile,rows=[],saved;
    try{
      if(!warmup){
        const name=nameField.value.trim();
        if(!name){showPage('teacher');nameField.focus();throw new Error('선생님 이름을 입력해 주세요.');}
        let schedule;try{schedule=readSchedule();}catch(e){showPage('teacher');throw e;}
        if(creating||name!==classProfile.name||schedule!==(classProfile.schedule||''))profile={id:classProfile.id,name,schedule,createNew:creating};
        const changes=recordChanges(true);
        if(changes.length)profile={id:classProfile.id,...profile,weekRecordChanges:changes};
      }
      for(const [id,d] of drafts){
        if(!changed(d))continue;
        if(!d.title){key=id;showDraft();showPage('song');title.focus();throw new Error('곡명을 입력해 주세요.');}
        try { readTrackSource(d); }
        catch(e){key=id;showDraft();showPage('song');get('manage-source').open=true;get('manage-source-url').focus();throw e;}
        let weeks;
        if(!warmup){
          try{weeks=readManualWeeks(d.fields,d.song?.weeks);}
          catch(e){key=id;showDraft();showPage('weeks');throw e;}
        }
        const row={teacherId:classProfile?.id,trackId:d.song?.id,createNew:!d.song,warmup,
          title:d.title,artist:d.artist,file:d.file,weeks};
        if(d.sourceUrl!==(d.song?.sourceUrl||'')||(d.freshFile&&d.sourceUrl))row.sourceUrl=d.sourceUrl;
        if(d.sourceCredit!==(d.song?.sourceCredit||'')||(d.freshFile&&d.sourceCredit))row.sourceCredit=d.sourceCredit;
        if(d.song&&(row.sourceUrl!==undefined||row.sourceCredit!==undefined))row.expectedRecordingId=d.song.recordingId;
        if (d.file) {
          if (d.fileIdentity.fileTags) row.fileTags=d.fileIdentity.fileTags;
          row.titleEdited=d.title!==d.fileIdentity.title.trim();
          row.artistEdited=d.artist!==d.fileIdentity.artist.trim();
        } else {
          const fileTitle=trackFileTitle(d.song?.fileName,d.song?.fileTeacher || nameField?.value,d.song?.fileTags);
          if (d.title!==(d.song?.title||'')) row.titleEdited=d.title!==fileTitle.trim();
          if (d.artist!==(d.song?.artist||'')) row.artistEdited=true;
        }
        rows.push(row);
      }
      busyUI(true);
      if(profile||rows.length)saved=await save(profile,rows);
    }catch(e){error.textContent=e.message||'수업을 저장하지 못했습니다.';return;}
    finally{busyUI(false);}
    dialog.close();
    const editId=key==='@new' ? saved?.createdId : key;
    if(action)openTool(action,editId,tab,classProfile?.id);
    else if(onFirstClassSaved)await onFirstClassSaved();
  }
  function go(action){
    if(busy)return;
    if(dirty()){
      afterSave=action;get('manage-leave').hidden=false;get('manage-save-next').focus();return;
    }
    dialog.close();openTool(action,key==='@new'?null:key,tab,classProfile?.id);
  }
  select.onchange=()=>{readFields();key=select.value;showDraft();error.textContent='';};
  for (const [page] of pages) {
    const button=get('manage-'+page+'-tab');
    button.onclick=()=>showPage(page);
    button.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();const idx=pages.findIndex(([key])=>key===tab);
      const next=e.key==='Home'?0:e.key==='End'?pages.length-1:(idx+(e.key==='ArrowLeft'?-1:1)+pages.length)%pages.length;
      showPage(pages[next][0],true);
    };
  }
  get('manage-connect').onclick=()=>get('manage-audio-file').click();
  get('manage-audio-file').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';
    if(!file||busy)return;
    const d=draftFor(key);readFields();busyUI(true);
    try{
      const identity=await readTrackIdentity(file,nameField?.value||'');
      d.freshFile=Boolean(d.file||d.song?.hasAudio||(d.song?.fileName&&!sameSourceRecording(d.song,{fileName:file.name})));
      if(d.freshFile){
        d.sourceUrl='';d.sourceCredit='';
      }
      d.file=file;d.fileIdentity=identity;d.title=identity.title;d.artist=identity.artist;
      showDraft();
    }
    catch(e){error.textContent=e.message||'파일 정보를 읽지 못했습니다.';}
    finally{busyUI(false);if(dialog.open)get('manage-connect').focus();}
  };
  if(!warmup){get('delete-class').onclick=()=>go('delete-class');get('manage-new-teacher').onclick=()=>go('new-teacher');}
  get('delete-song').onclick=()=>go('delete-song');
  get('manage-trim').onclick=()=>go('trim');
  get('import-materials').onclick=()=>go('import');
  get('manage-stay').onclick=()=>{afterSave=null;get('manage-leave').hidden=true;get('manage-'+tab+'-tab').focus();};
  get('manage-save-next').onclick=()=>saveAll(afterSave);
  get('manager-close').onclick=get('manage-cancel').onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  form.onsubmit=e=>{e.preventDefault();void saveAll();};
  showDraft();showPage(tab,!onFirstClassSaved);
  if(onFirstClassSaved)nameField.focus();
  if (tab==='weeks' && Number.isInteger(focusWeek) && focusWeek>=0 && focusWeek<4) {
    if(focusRecord)get('record-date-'+focusWeek).focus();
    else {
      const start=get('week-start-'+focusWeek);
      start.focus();start.select();
    }
  }
}
