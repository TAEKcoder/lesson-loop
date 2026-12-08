import { trackFileTitle, coverFileIdentity, matchedFilenameTags } from './track-identity.js';
import { reconcileWeekStops, useFilenameTitles, rememberFileTeacher, readWeekRecords, validWeekRecord, mergeWeekRecordFields, sameSourceRecording, setTrackSource } from './library-model.js';
import { openDB, writeOriginalAudio } from './storage.js';
import { effectivePlaybackRange, effectiveLessonPracticeRange, fitsPracticeEnd, getWeekPracticeCuts, usablePracticeCuts } from './playback-plan.js';
const recordingIds = new WeakMap();

// Apply one edit to the latest stored week. Moving or deleting a mark never replaces other tabs' marks.
function editPracticeWeek(song, row) {
  const i = row.practiceIndex;
  if (row.warmup || !Number.isInteger(i) || i < 0 || i > 3 || !song.weeks?.[i])
    throw new Error('편집할 주차를 다시 선택해 주세요.');
  const week = song.weeks[i], rawEnd = week.end ?? Infinity;
  const range = effectivePlaybackRange(song, 'lesson', i, song.duration);
  if (row.practiceEnd !== undefined) {
    if (row.practiceEnd === null) delete week.practiceEnd;
    else {
      if (!range.valid || !fitsPracticeEnd(row.practiceEnd, range.start, range.end))
        throw new Error('반복 끝점은 주차 시작보다 0.1초 이상 뒤인 주차 안의 시간으로 정해 주세요.');
      week.practiceEnd = Math.min(row.practiceEnd, range.end);
    }
  }
  if (row.practiceCuts !== undefined) {
    if (row.practiceCuts === null) {
      delete week.practiceCuts;
      delete week.practiceDisabledCuts;
    } else {
      if (!range.valid) throw new Error(range.warning);
      const cuts = usablePracticeCuts(row.practiceCuts, range.start, range.end);
      if (!Array.isArray(row.practiceCuts) || cuts.length !== row.practiceCuts.length)
        throw new Error('주차 안에서 파트 경계를 앞에서부터 0.1초 이상 간격으로 입력해 주세요.');
      week.practiceCuts = cuts;
    }
  }
  if (row.practiceMarker === undefined) return;
  const {action, time, to, enabled} = row.practiceMarker || {};
  if (!Number.isFinite(time)) throw new Error('마커 시간을 확인해 주세요.');
  const cuts = getWeekPracticeCuts(week), disabled = new Set(Array.isArray(week.practiceDisabledCuts) ? week.practiceDisabledCuts : []);
  const at = cuts.findIndex(cut => Math.abs(cut - time) < .001);
  if (action === 'move' || action === 'add') {
    const value = action === 'move' ? to : time;
    const span = effectiveLessonPracticeRange(song, i, song.duration);
    if (!span.valid || !usablePracticeCuts([value], span.start, span.end).length)
      throw new Error('시작점과 반복 끝점 사이에 마커를 놓아 주세요.');
    if (action === 'add' && at >= 0) disabled.delete(cuts[at]);
    else {
      if (action === 'move') {
        if (at < 0) throw new Error('마커 위치가 바뀌었습니다. 다시 선택해 주세요.');
        if (disabled.delete(cuts[at])) disabled.add(value);
        cuts.splice(at, 1);
      }
      cuts.push(value);
      cuts.sort((a, b) => a - b);
      if (usablePracticeCuts(cuts, week.start, rawEnd).length !== cuts.length)
        throw new Error('마커 사이에 0.1초 이상 간격을 두세요.');
    }
  } else if (action === 'delete') {
    if (at >= 0) {disabled.delete(cuts[at]); cuts.splice(at, 1);}
  } else if (action === 'toggle') {
    if (at < 0) throw new Error('마커 위치가 바뀌었습니다. 다시 선택해 주세요.');
    if (enabled ?? disabled.has(cuts[at])) disabled.delete(cuts[at]);
    else disabled.add(cuts[at]);
  } else throw new Error('마커 편집 방식을 확인해 주세요.');
  week.practiceCuts = cuts;
  const off = cuts.filter(cut => disabled.has(cut));
  if (off.length) week.practiceDisabledCuts = off;
  else delete week.practiceDisabledCuts;
}
/** Apply reviewed rows to a detached library snapshot, retaining all unrelated records and media. */
export function mergeMaterialRows(library, rows, media, {keepSavedRanges = false, classProfile} = {}) {
  if (!rows.length && !classProfile) throw new Error('적용할 수업이나 준비운동 곡을 선택해 주세요.');
  library.warmupTracks ||= [];
  useFilenameTitles(library);
  if (classProfile) {
    const {id,name,schedule,createNew,weekRecordChanges}=classProfile;
    const editIdentity=createNew || name!==undefined || schedule!==undefined || !weekRecordChanges;
    if (!id || (editIdentity && (typeof name!=='string' || !name.trim() || typeof schedule!=='string'))) {
      throw new Error('선생님 이름과 일정을 확인해 주세요.');
    }
    let teacher=library.teachers.find(item=>item.id===id);
    if (createNew) {
      if (teacher) throw new Error('이미 저장된 수업입니다. 창을 다시 열어 주세요.');
      teacher={id,tracks:[]};
      library.teachers.push(teacher);
    } else if (!teacher) throw new Error('이 수업이 변경되었습니다. 목록을 다시 열어 주세요.');
    if (editIdentity) {
      teacher.name=name.trim();
      teacher.schedule=schedule.trim();
    }
    if (weekRecordChanges) {
      const records=readWeekRecords(teacher);
      for (const {index, record, fields} of weekRecordChanges) {
        if (!Number.isInteger(index) || index<0 || index>=4 || (fields===undefined && !validWeekRecord(record))) {
          throw new Error('주차별 수업 기록을 확인해 주세요.');
        }
        if (fields!==undefined) records[index]=mergeWeekRecordFields(records[index],fields);
        else records[index]=record===null ? null : {...record};
      }
      if (records.some(Boolean)) teacher.weekRecords=records;
      else delete teacher.weekRecords;
    }
  }
  const audio = [];
  const touched = new Set();
  for (const row of rows) {
    const teacher = row.warmup ? null : library.teachers.find(item => item.id === row.teacherId);
    if (!row.warmup && !teacher) throw new Error('저장할 선생님을 선택해 주세요.');
    const tracks = row.warmup ? library.warmupTracks : teacher.tracks;
    let song = row.trackId ? tracks.find(item => item.id === row.trackId) : null;
    // A single-week edit supplies only ranges. Read the current title inside the transaction.
    const rangesOnly = row.title === undefined && !row.file && !row.createNew && row.weeks?.length > 0;
    const practiceEdit = row.practiceCuts !== undefined || row.practiceMarker !== undefined || row.practiceEnd !== undefined;
    const title = (rangesOnly || practiceEdit ? song?.title : row.title)?.trim();
    if (!title) throw new Error('곡 제목을 입력해 주세요.');
    // A second tab may have filled the empty slot while these files were being inspected.
    const occupied = row.fillIfEmpty === true && song?.hasAudio === true;
    if (occupied || (row.createNew === true && !row.trackId)) {
      song = {id:crypto.randomUUID(), title, artist:'', trim:{start:0,end:null}};
      if (!row.warmup) song.weeks=Array.from({length:4},()=>({start:0,end:null}));
      tracks.push(song);
    } else {
      if (!song) throw new Error('선택한 곡을 찾을 수 없습니다. 곡을 다시 선택해 주세요.');
    }
    if (touched.has(song.id)) throw new Error(`‘${title}’ 곡이 두 번 선택됐습니다. 같은 곡의 자료를 한 항목에 모아 주세요.`);
    if ('expectedRecordingId' in row && row.expectedRecordingId !== song.recordingId)
      throw new Error('편집 중에 음원이 바뀌었습니다. 곡 정보를 다시 열어 주세요.');
    touched.add(song.id);
    const filename=row.file?.name || song.fileName;
    const fileTeacher=row.file ? teacher?.name : song.fileTeacher || teacher?.name;
    const fileTags=row.file ? matchedFilenameTags(filename,fileTeacher,row.fileTags) : song.fileTags;
    const sourceTitle=trackFileTitle(filename,fileTeacher,fileTags);
    if (sourceTitle && (row.file || typeof row.titleEdited==='boolean' || title!==song.title.trim())) {
      // Reconnecting resets old overrides; form-only edits keep their independent provenance.
      const edited=row.titleEdited ?? (title!==sourceTitle.trim());
      if (edited && title!==sourceTitle.trim()) song.titleEdited=true;
      else delete song.titleEdited;
    }
    song.title=sourceTitle && !song.titleEdited ? sourceTitle : title;
    if (typeof row.artist === 'string') {
      const artist=row.artist.trim();
      if (filename && (row.file || typeof row.artistEdited==='boolean' || artist!==(song.artist || ''))) {
        const fileArtist=coverFileIdentity(filename,fileTeacher,fileTags).artist;
        const edited=row.artistEdited ?? (!row.file && artist!==song.artist);
        if (edited && (artist!==fileArtist || !fileArtist)) song.artistEdited=true;
        else delete song.artistEdited;
      }
      song.artist=artist;
    }
    if (row.file) {
      const info=media.get(row.file);
      if (!info) throw new Error(`‘${row.file.name}’ 파일을 다시 선택해 주세요.`);
      // Relinking a matching file to a settings-only backup keeps its chosen cover.
      // Explicitly replacing a connected recording starts with that recording's artwork.
      const originalName=song.fileName || song.expectedFile;
      const relinking = !song.hasAudio && sameSourceRecording(song, {fileName:row.file.name,duration:info.duration});
      if (!relinking) setTrackSource(song, {});
      if (!relinking || !song.recordingId) {
        if (!recordingIds.has(row.file)) recordingIds.set(row.file, crypto.randomUUID());
        song.recordingId = recordingIds.get(row.file);
      }
      if (originalName && originalName.normalize('NFC')!==row.file.name.normalize('NFC')) delete song.volumePercent;
      if (song.manualCover && (song.hasAudio || originalName?.normalize('NFC')!==row.file.name.normalize('NFC'))) delete song.manualCover;
      song.fileName=row.file.name; song.expectedFile=row.file.name; song.hasAudio=true;
      if (row.builtInPractice===true) song.builtInPractice=true;
      else delete song.builtInPractice;
      if (fileTags) song.fileTags=fileTags;
      else delete song.fileTags;
      delete song.fileTeacher;
      rememberFileTeacher(song,teacher?.name);
      song.duration=info.duration; song.audioInfo=info.audioInfo;
      delete song.peaks;
      delete song.waveform;
      audio.push({id:song.id,blob:row.file});
    }
    if (row.sourceUrl !== undefined || row.sourceCredit !== undefined) {
      setTrackSource(song, {sourceUrl:row.sourceUrl ?? song.sourceUrl, sourceCredit:row.sourceCredit ?? song.sourceCredit});
    }
    if (!row.warmup) {
      if (row.file && row.resetLessonRanges) song.weeks=Array.from({length:4},()=>({start:0,end:null}));
      for (const [i,w] of (row.weeks || []).entries()) {
        if (!w) continue;
        if (i>3 || !Number.isFinite(w.start) || w.start<0 ||
            (w.end!==null && (!Number.isFinite(w.end) || w.end-w.start<0.1-1e-9)))
          throw new Error(`‘${title}’ ${i+1}주차의 시작·끝 시간을 확인해 주세요.`);
        if (rangesOnly && song.duration && (w.start>=song.duration || (w.end!==null && w.end>song.duration+.01)))
          throw new Error(`‘${title}’ ${i+1}주차 시간이 음원 길이를 넘습니다.`);
        song.weeks[i]={...song.weeks[i],start:w.start,end:w.end};
      }
      if (!keepSavedRanges && song.duration) song.weeks.forEach((w,i)=>{
        if (w.start>=song.duration || (w.end!==null && w.end>song.duration+.01)) throw new Error(`‘${title}’ ${i+1}주차 시간이 음원 길이를 넘습니다. 구간 또는 파일을 확인해 주세요.`);
      });
    }
    if (practiceEdit) editPracticeWeek(song, row);
    if (!keepSavedRanges && song.duration && song.trim && (song.trim.start>=song.duration || (song.trim.end!==null && song.trim.end>song.duration+.01)))
      throw new Error(`‘${title}’의 기존 자르기 구간보다 음원이 짧습니다. 파일을 확인해 주세요.`);
    if (!row.warmup) reconcileWeekStops(song);
    if (row.warmup && !library.selectedWarmupTrack) library.selectedWarmupTrack=song.id;
  }
  return {library,audio,touched};
}

/** Merge against the latest committed library inside the same transaction as its original files. */
export async function commitMaterialImport(fallback, rows, media, options) {
  const db=await openDB();
  const files=rows.map(row=>row.file).filter(Boolean);
  return writeOriginalAudio(files, value => new Promise((resolve,reject)=>{
    const tx=db.transaction(['library','audio'],'readwrite');
    let result, failure;
    const store=tx.objectStore('library');
    const get=store.get('main');
    get.onsuccess=()=>{
      try {
        result=mergeMaterialRows(get.result || structuredClone(fallback),rows,media,options);
        for (const entry of result.audio) tx.objectStore('audio').put(value(entry.blob),entry.id);
        store.put(result.library,'main');
      } catch(error) { failure=error;tx.abort(); }
    };
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(failure || new Error(tx.error?.name==='QuotaExceededError'
      ? '기기 저장 공간이 부족합니다. 공간을 확보한 뒤 다시 적용해 주세요.'
      : '수업 자료를 저장하지 못했습니다. 원본이 유지되었습니다. 다시 시도해 주세요.',{cause:tx.error}));
  }));
}
