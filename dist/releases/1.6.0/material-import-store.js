import { openDB } from './storage.js';
import { compareClassSchedules } from './class-schedule.js';

const key = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '').trim();

function unique(items, label) {
  if (items.length > 1) throw new Error(`‘${label}’ 후보가 여러 개입니다. 수업 일정이나 곡명을 구분해 주세요.`);
  return items[0];
}

function findClass(classes, row) {
  if (row.teacherId) {
    const saved = classes.find(item => item.id === row.teacherId);
    if (!saved) throw new Error('이 수업이 변경되었습니다. 목록을 다시 열어 주세요.');
    return saved;
  }
  const matches = classes.filter(item => key(item.name) === key(row.teacher));
  if (!row.schedule?.trim()) return unique(matches, row.teacher);
  const exact = matches.filter(item => key(item.schedule) === key(row.schedule));
  if (exact.length) return unique(exact, row.teacher);
  const same = matches.filter(item => compareClassSchedules(item.schedule, row.schedule) === 'same');
  if (same.length) return unique(same, row.teacher);
  const possible = matches.filter(item => compareClassSchedules(item.schedule, row.schedule) === 'unknown');
  return unique(possible, row.teacher);
}

function findSong(tracks, row) {
  if (row.trackId) {
    const saved = tracks.find(item => item.id === row.trackId);
    if (!saved) throw new Error('연결할 곡이 변경되었습니다. 곡을 다시 선택해 주세요.');
    return saved;
  }
  const names = tracks.filter(item => key(item.title) === key(row.title) &&
    (!row.artist || !item.artist || key(item.artist) === key(row.artist)));
  const files = row.file ? tracks.filter(item => [item.fileName,item.expectedFile].some(name => key(name) === key(row.file.name))) : [];
  return unique([...new Set([...names,...files])], row.title);
}

/** Apply reviewed rows to a detached library snapshot, retaining all unrelated records and media. */
export function mergeMaterialRows(library, rows, media) {
  if (!rows.length) throw new Error('적용할 수업이나 준비운동 곡을 선택해 주세요.');
  library.warmupTracks ||= [];
  const audio = [];
  const touched = new Set();
  for (const row of rows) {
    const title = row.title?.trim(), name = row.teacher?.trim();
    if (!title || (!row.warmup && !name)) throw new Error('선생님과 곡명을 확인해 주세요.');
    let tracks = library.warmupTracks;
    if (!row.warmup) {
      let teacher = findClass(library.teachers,row);
      if (!teacher) {
        teacher = {id:crypto.randomUUID(), name, schedule:'', tracks:[]};
        library.teachers.push(teacher);
      }
      if (row.schedule?.trim()) teacher.schedule=row.schedule.trim();
      tracks=teacher.tracks;
    }
    let song = findSong(tracks,row);
    if (!song) {
      song = {id:crypto.randomUUID(),title,artist:'',trim:{start:0,end:null}};
      if (!row.warmup) song.weeks=Array.from({length:4},()=>({start:0,end:null}));
      tracks.push(song);
    }
    if (touched.has(song.id)) throw new Error(`‘${title}’ 곡이 두 번 선택됐습니다. 같은 곡의 자료를 한 항목에 모아 주세요.`);
    touched.add(song.id);
    song.title=title;
    if (row.artist?.trim()) song.artist=row.artist.trim();
    if (row.file) {
      const info=media.get(row.file);
      if (!info) throw new Error(`‘${row.file.name}’ 파일을 다시 선택해 주세요.`);
      song.fileName=row.file.name; song.expectedFile=row.file.name; song.hasAudio=true;
      song.duration=info.duration; song.audioInfo=info.audioInfo;
      delete song.peaks;
      audio.push({id:song.id,blob:row.file});
    }
    if (!row.warmup) {
      for (const [i,w] of (row.weeks || []).entries()) {
        if (!w) continue;
        if (i>3 || !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start<0 || w.end-w.start<0.1-1e-9)
          throw new Error(`‘${title}’ ${i+1}주차의 시작·끝 시간을 확인해 주세요.`);
        song.weeks[i]={start:w.start,end:w.end};
      }
      if (song.duration) song.weeks.forEach((w,i)=>{
        if (w.start>=song.duration || (w.end!==null && w.end>song.duration+.01)) throw new Error(`‘${title}’ ${i+1}주차 시간이 음원 길이를 넘습니다. 구간 또는 파일을 확인해 주세요.`);
      });
    }
    if (song.duration && song.trim && (song.trim.start>=song.duration || (song.trim.end!==null && song.trim.end>song.duration+.01)))
      throw new Error(`‘${title}’의 기존 자르기 구간보다 음원이 짧습니다. 파일을 확인해 주세요.`);
    if (row.warmup && !library.selectedWarmupTrack) library.selectedWarmupTrack=song.id;
  }
  return {library,audio,touched};
}

/** Merge against the latest committed library inside the same transaction as its original files. */
export async function commitMaterialImport(fallback, rows, media) {
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['library','audio'],'readwrite');
    let result, failure;
    const store=tx.objectStore('library');
    const get=store.get('main');
    get.onsuccess=()=>{
      try {
        result=mergeMaterialRows(get.result || structuredClone(fallback),rows,media);
        for (const entry of result.audio) tx.objectStore('audio').put(entry.blob,entry.id);
        store.put(result.library,'main');
      } catch(error) { failure=error;tx.abort(); }
    };
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(failure || new Error(tx.error?.name==='QuotaExceededError'
      ? '기기 저장 공간이 부족합니다. 공간을 확보한 뒤 다시 적용해 주세요.'
      : '수업 자료를 저장하지 못했습니다. 원본이 유지되었습니다. 다시 시도해 주세요.'));
  });
}
