import { reconcileWeekMarkers, validWeekMarkers } from './week-markers.js';
import { usablePracticeCuts, fitsPracticeEnd } from './playback-plan.js';
import { trackFileTitle, coverFileIdentity } from './track-identity.js';
import { validManualCover } from './manual-cover.js';

// A teacher prefix is a filing convention, not an artist. Remember it if a class is later renamed.
export function rememberFileTeacher(song, teacherName) {
  if (!teacherName || song.fileTeacher || !song.fileName) return false;
  const raw=trackFileTitle(song.fileName);
  if (raw===trackFileTitle(song.fileName,teacherName,song.fileTags)) return false;
  song.fileTeacher=teacherName;
  return true;
}

// Earlier compact names used the last dash after the teacher, or the first dash without a teacher.
function priorCompactArtist(raw,teacher) {
  const stem=raw.normalize('NFC').trim(), owner=String(teacher||'').normalize('NFC').trim();
  if (/\s[-–—]\s/u.test(stem)) return '';
  if (owner && stem.slice(0,owner.length).toLowerCase()===owner.toLowerCase()) {
    const suffix=stem.slice(owner.length);
    const prefix=/^(?:\s*[-_–—]+\s*|\s+)/u.exec(suffix)?.[0];
    if (prefix) {
      const remaining=suffix.slice(prefix.length);
      if (!prefix.trim() && /\s/u.test(remaining)) return remaining.split(/\s/u,1)[0];
      const last=remaining.lastIndexOf('-');
      return last>0 ? remaining.slice(0,last).replace(/-/gu,' ').trim() : '';
    }
  }
  const first=stem.indexOf('-');
  return first>0 ? stem.slice(0,first).trim() : '';
}

export function updateFilenameTitle(song,owner) {
  if (!song) return false;
  let changed=false;
  if (!song.fileName && song.hasAudio && song.expectedFile) {song.fileName=song.expectedFile;changed=true;}
  if (!song.fileName) return changed;
  const hadFileTeacher=!!song.fileTeacher;
  if (rememberFileTeacher(song,owner)) changed=true;
  const raw=trackFileTitle(song.fileName);
  const teacher=song.fileTeacher || owner;
  const title=trackFileTitle(song.fileName,teacher,song.fileTags);
  const oldTitle=song.title;
  if (title && title!==oldTitle && song.titleEdited!==true) {song.title=title;changed=true;}
  const {artist}=coverFileIdentity(song.fileName,teacher,song.fileTags);
  if (!artist || song.artistEdited===true || song.artist===artist) return changed;
  // Explicit per-field edits from 1.6.4 and unmarked artist edits from 1.6.3 survive reparsing.
  const wasRaw=oldTitle===raw;
  const migratingOldTags=!hadFileTeacher && oldTitle!==title && !wasRaw && !song.titleEdited;
  const priorGuess=coverFileIdentity(song.fileName).artist;
  if (!song.artist || migratingOldTags || (wasRaw && song.artist===priorGuess) ||
      String(song.artist).normalize('NFC')===priorCompactArtist(raw,teacher)) {
    song.artist=artist;
    return true;
  }
  if (hadFileTeacher || wasRaw || song.titleEdited===true) {
    song.artistEdited=true;
    return true;
  }
  return changed;
}

/** Return whether any filename-based fields changed, so startup writes only an actual repair. */
export function repairFilenameTitles(library) {
  let changed=false;
  for (const teacher of library.teachers || []) {
    for (const song of teacher.tracks || []) if (updateFilenameTitle(song,teacher.name)) changed=true;
  }
  for (const song of library.warmupTracks || []) if (updateFilenameTitle(song,'')) changed=true;
  return changed;
}

export function useFilenameTitles(library) {
  repairFilenameTitles(library);
  return library;
}

/** Older libraries and new songs play at their original level until adjusted. */
export function getTrackVolumePercent(song) {
  const value = song?.volumePercent;
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : 100;
}

export function readTrackSource({sourceUrl = '', sourceCredit = ''} = {}) {
  if (typeof sourceCredit !== 'string' || sourceCredit.trim().length > 1024)
    throw new Error('음원 출처 표기를 1024자 이내로 입력해 주세요.');
  if (typeof sourceUrl !== 'string') throw new Error('원본 링크를 확인해 주세요.');
  const address = sourceUrl.trim();
  if (address) {
    let url;
    try { url = new URL(address); } catch { /* Report the same error for every invalid link. */ }
    if (!url || !/^https?:\/\//iu.test(address) || !['https:', 'http:'].includes(url.protocol) ||
        url.username || url.password || address.length > 4096 || /[\s\\\u0000-\u001f\u007f]/u.test(address))
      throw new Error('원본 링크에 http 또는 https로 시작하는 주소를 입력해 주세요.');
  }
  return {sourceUrl:address, sourceCredit:sourceCredit.trim()};
}

export function setTrackSource(song, source) {
  const {sourceUrl, sourceCredit} = readTrackSource(source);
  if (sourceUrl) song.sourceUrl = sourceUrl;
  else delete song.sourceUrl;
  if (sourceCredit) song.sourceCredit = sourceCredit;
  else delete song.sourceCredit;
}

// Settings-only backups can keep a local recording under the same track ID.
export function sameSourceRecording(a, b) {
  if (!a || !b) return false;
  if (a.recordingId && b.recordingId) return a.recordingId === b.recordingId;
  const filename = song => (song.fileName || song.expectedFile || '').normalize('NFC');
  return Boolean(filename(a)) && filename(a) === filename(b) &&
    (!a.duration || !b.duration || Math.abs(a.duration - b.duration) < 0.05);
}

/** Library migrations are additive. Existing lesson tracks, ranges and audio IDs stay intact. */
export function normalizeLibrary(library) {
  if (!isRecord(library)) throw new Error('수업 정보를 읽을 수 없습니다.');
  if (!Array.isArray(library.warmupTracks)) library.warmupTracks = [];
  if (!['lesson', 'warmup'].includes(library.playbackMode)) library.playbackMode = 'lesson';
  const selected = library.warmupTracks.find(track => track?.id === library.selectedWarmupTrack);
  library.selectedWarmupTrack = selected?.id ?? library.warmupTracks[0]?.id ?? null;
  if (!isRecord(library.settings)) library.settings = {};
  library.settings.warmupRepeat = library.settings.warmupRepeat === true;
  library.settings.warmupAutoNext = library.settings.warmupAutoNext !== false;
  library.settings.warmupListRepeat = library.settings.warmupListRepeat === true;
  const outputGain = Number(library.settings.outputGainDb);
  library.settings.outputGainDb = [0, 1, 2, 3].includes(outputGain) ? outputGain : 0;
  // Speed changes are session controls: reopening or restoring always starts at original speed.
  library.settings.rate = 1;
  // Older repeat flags do not opt a teacher into the new one-pass week mode.
  library.settings.repeat = false;
  // Trims use original-source timestamps. In particular, never subtract the head trim from weeks.
  for (const track of allLibraryTracks(library)) {
    if (!isRecord(track)) continue;
    if (track.volumePercent !== undefined) track.volumePercent = getTrackVolumePercent(track);
    if (track.manualCover!=null && !validManualCover(track.manualCover)) delete track.manualCover;
    if (track.sourceUrl !== undefined || track.sourceCredit !== undefined) {
      try { setTrackSource(track, track); }
      catch { setTrackSource(track, {}); }
    }
    if (track.trim === undefined) track.trim = { start: 0, end: null };
    else if (isRecord(track.trim)) {
      if (track.trim.start === undefined) track.trim.start = 0;
      if (track.trim.end === undefined) track.trim.end = null;
    }
    if (Array.isArray(track.weeks)) reconcileWeekStops(track);
    // Explicitly malformed stored trims remain detectable by effectivePlaybackRange.
  }
  return useFilenameTitles(library);
}

/** A retained stop belongs to a playable position in this week of the original file. */
export function reconcileWeekStops(song) {
  reconcileWeekMarkers(song);
  for (const week of song.weeks || []) {
    if (!week) continue;
    // Trim is non-destructive. Only a change to the original week's limits retires its cuts.
    const end = week.end ?? Infinity;
    if (week.practiceEnd !== undefined && !fitsPracticeEnd(week.practiceEnd, week.start, end)) delete week.practiceEnd;
    if (Array.isArray(week.practiceCuts)) week.practiceCuts = usablePracticeCuts(week.practiceCuts, week.start, end);
    else delete week.practiceCuts;
    if (week.practiceDisabledCuts !== undefined) {
      const disabled = new Set(Array.isArray(week.practiceDisabledCuts) ? week.practiceDisabledCuts : []);
      const kept = (week.practiceCuts || []).filter(cut => disabled.has(cut));
      if (kept.length) week.practiceDisabledCuts = kept;
      else delete week.practiceDisabledCuts;
    }
  }
}

/** Shared warmup songs participate in the same original-blob backup as lesson songs. */
export function allLibraryTracks(library) {
  const lessons = Array.isArray(library?.teachers)
    ? library.teachers.flatMap(teacher => Array.isArray(teacher?.tracks) ? teacher.tracks : [])
    : [];
  return [...lessons, ...(Array.isArray(library?.warmupTracks) ? library.warmupTracks : [])];
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function optionalText(value) {
  return value === undefined || value === null || typeof value === 'string';
}

function validLessonDate(date) {
  if (date === '') return true;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function validWeekRecord(record) {
  return record === null || (isRecord(record) && validLessonDate(record.date) &&
    (record.attendance === null || (Number.isSafeInteger(record.attendance) && record.attendance >= 0)) &&
    typeof record.memo === 'string');
}

const emptyWeekRecord = Object.freeze({date:'', attendance:null, memo:''});

export function changedWeekRecordFields(original, draft) {
  const before = original ?? emptyWeekRecord;
  const after = draft ?? emptyWeekRecord;
  const fields = {};
  for (const key of Object.keys(emptyWeekRecord)) {
    if (before[key] !== after[key]) fields[key] = after[key];
  }
  return fields;
}

export function mergeWeekRecordFields(record, fields) {
  const message = '주차별 수업 기록을 확인해 주세요.';
  if (!isRecord(fields) || Object.keys(fields).some(key => !Object.hasOwn(emptyWeekRecord, key))) {
    throw new Error(message);
  }
  const merged = {...(record ?? emptyWeekRecord), ...fields};
  if (!validWeekRecord(merged)) throw new Error(message);
  return merged.date || merged.attendance !== null || merged.memo.trim() ? merged : null;
}

export function readWeekRecords(teacher) {
  return Array.from({length:4}, (_, index) => {
    const record = teacher?.weekRecords?.[index];
    return record && validWeekRecord(record) ? {...record} : null;
  });
}

export function parseWeekRecord({date, attendance, memo}) {
  if (!validLessonDate(date)) throw new Error('올바른 수업 날짜를 선택해 주세요.');
  const count = String(attendance ?? '').trim();
  const number = count === '' ? null : Number(count);
  if (count !== '' && (!/^\d+$/.test(count) || !Number.isSafeInteger(number))) {
    throw new Error('참석 인원은 0 이상의 정수로 입력해 주세요.');
  }
  const note = memo.trim() ? memo : '';
  return date || number !== null || note ? {date, attendance:number, memo:note} : null;
}

/** Validate old and new version-1 backups without changing their data. */
export function validateBackup(value) {
  if (!isRecord(value) || value.type !== 'lessonloop-backup' || value.version !== 1 ||
      !isRecord(value.library) || !Array.isArray(value.library.teachers) ||
      !value.library.teachers.length || value.library.teachers.length > 200) {
    throw new Error('Lesson Loop 백업 파일이 아닙니다.');
  }
  const ids = new Set();
  const songIds = new Set();
  const claimId = (id, message) => {
    if (typeof id !== 'string' || !id.trim() || ids.has(id)) throw new Error(message);
    ids.add(id);
  };
  const checkSong = (song, isWarmup = false) => {
    const message = isWarmup ? '백업의 준비운동곡 정보를 확인해 주세요.' : '백업의 곡 정보를 확인해 주세요.';
    if (!isRecord(song) || typeof song.title !== 'string' || !optionalText(song.artist) ||
        !optionalText(song.fileName) || !optionalText(song.expectedFile)) throw new Error(message);
    if (song.manualCover!=null && !validManualCover(song.manualCover)) throw new Error('백업의 앨범 커버를 확인해 주세요.');
    readTrackSource(song);
    if (song.recordingId !== undefined && (typeof song.recordingId !== 'string' || !song.recordingId || song.recordingId.length > 80))
      throw new Error('백업의 음원 정보를 확인해 주세요.');
    if (song.volumePercent !== undefined && song.volumePercent !== getTrackVolumePercent(song)) {
      throw new Error('백업의 곡 음량을 확인해 주세요.');
    }
    claimId(song.id, message);
    songIds.add(song.id);
    if (song.trim !== undefined && (!isRecord(song.trim) ||
        typeof song.trim.start !== 'number' || !Number.isFinite(song.trim.start) || song.trim.start < 0 ||
        (song.trim.end !== null && (typeof song.trim.end !== 'number' || !Number.isFinite(song.trim.end) ||
        song.trim.end - song.trim.start < 0.1 - 1e-9)))) {
      throw new Error('백업의 음원 다듬기 구간을 확인해 주세요.');
    }
    if (isWarmup) return;
    if (!Array.isArray(song.weeks) || song.weeks.length !== 4) throw new Error(message);
    for (const week of song.weeks) {
      if (!isRecord(week) || typeof week.start !== 'number' || !Number.isFinite(week.start) ||
          week.start < 0 || (week.end !== null && (typeof week.end !== 'number' ||
          !Number.isFinite(week.end) || week.end - week.start < 0.1 - 1e-9))) {
        throw new Error('백업의 주차 구간을 확인해 주세요.');
      }
      if (!validWeekMarkers(week)) throw new Error('백업의 주차별 자동 정지 시간을 확인해 주세요.');
      const end = week.end ?? Infinity;
      if (week.practiceEnd !== undefined && !fitsPracticeEnd(week.practiceEnd, week.start, end))
        throw new Error('백업의 주차별 반복 끝점을 확인해 주세요.');
      if (week.practiceCuts !== undefined && (!Array.isArray(week.practiceCuts) ||
          usablePracticeCuts(week.practiceCuts, week.start, week.end ?? Infinity).length !== week.practiceCuts.length))
        throw new Error('백업의 주차별 파트 경계를 확인해 주세요.');
      if (week.practiceDisabledCuts !== undefined) {
        const cuts = new Set(week.practiceCuts);
        const disabled = week.practiceDisabledCuts;
        if (!Array.isArray(disabled) || new Set(disabled).size !== disabled.length || disabled.some(cut => !cuts.has(cut)))
          throw new Error('백업의 비활성 파트 마커를 확인해 주세요.');
      }
    }
  };
  for (const teacher of value.library.teachers) {
    if (!isRecord(teacher) || typeof teacher.name !== 'string' || !optionalText(teacher.schedule) ||
        (teacher.weekRepeat!==undefined && typeof teacher.weekRepeat!=='boolean') ||
        (teacher.weekOnly!==undefined && typeof teacher.weekOnly!=='boolean') ||
        !Array.isArray(teacher.tracks) || teacher.tracks.length > 500) {
      throw new Error('백업의 수업 정보를 확인해 주세요.');
    }
    claimId(teacher.id, '백업의 수업 정보를 확인해 주세요.');
    if (teacher.weekRecords !== undefined && (!Array.isArray(teacher.weekRecords) ||
        teacher.weekRecords.length !== 4 || !Array.from(teacher.weekRecords).every(validWeekRecord))) {
      throw new Error('백업의 주차별 수업 기록을 확인해 주세요.');
    }
    for (const song of teacher.tracks) checkSong(song);
  }
  if (value.library.warmupTracks !== undefined) {
    if (!Array.isArray(value.library.warmupTracks) || value.library.warmupTracks.length > 500) {
      throw new Error('백업의 준비운동곡 정보를 확인해 주세요.');
    }
    for (const song of value.library.warmupTracks) checkSong(song, true);
  }
  if (value.audio !== undefined && !Array.isArray(value.audio)) {
    throw new Error('백업 음원 정보가 올바르지 않습니다.');
  }
  const embeddedIds = new Set();
  for (const audio of value.audio || []) {
    if (!isRecord(audio) || !songIds.has(audio.id) || embeddedIds.has(audio.id) ||
        typeof audio.data !== 'string' || !/^data:[^,]*;base64,[A-Za-z0-9+/=]+$/.test(audio.data) ||
        !optionalText(audio.name) || !optionalText(audio.type)) {
      throw new Error('백업 음원 데이터를 확인해 주세요.');
    }
    embeddedIds.add(audio.id);
  }
  return value;
}
