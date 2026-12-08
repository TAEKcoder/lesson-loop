import { getWeekStopMarkers } from './week-markers.js';

/** Pure playback planning. All boundaries are absolute seconds in the untouched source file. */
const MIN_RANGE = 0.1;
const EPSILON = 0.01;

const invalid = (reason, warning) => ({ valid: false, start: null, end: null, warning, reason, trimmed: false, clipped: false });
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function readRange(range, duration) {
  if (!isRecord(range) || typeof range.start !== 'number' || !Number.isFinite(range.start) || range.start < 0 ||
      (range.end !== null && (typeof range.end !== 'number' || !Number.isFinite(range.end)))) return null;
  const end = range.end === null ? duration : range.end;
  if (range.start >= duration || end > duration + EPSILON || Math.min(end, duration) - range.start < MIN_RANGE - 1e-9) return null;
  // Tolerate codec metadata rounding only; out-of-file user input is otherwise rejected.
  return { start: range.start, end: Math.min(end, duration) };
}

/**
 * Return {valid,start,end,warning,reason,trimmed,clipped}.
 * Invalid ranges have null bounds and must not be passed to a player.
 * Lesson ranges intersect the selected week with the trim; warmup ranges use the trim alone.
 */
export function effectivePlaybackRange(song, mode, selectedWeek, duration) {
  if (!isRecord(song)) return invalid('missing-track', '재생할 곡을 선택해 주세요.');
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < MIN_RANGE) {
    return invalid('missing-duration', '음원을 불러온 뒤 재생 구간을 확인해 주세요.');
  }
  const trim = readRange(song.trim === undefined ? { start: 0, end: null } : song.trim, duration);
  if (!trim) return invalid('invalid-trim', '음원 다듬기 구간이 올바르지 않거나 곡 길이를 벗어났습니다. 다듬기 시간을 확인해 주세요.');
  const trimmed = trim.start > 0 || trim.end < duration;
  if (mode === 'warmup') return { valid: true, ...trim, warning: '', reason: null, trimmed, clipped: false };
  if (mode !== 'lesson') return invalid('invalid-mode', '재생할 수업 또는 준비운동곡을 선택해 주세요.');
  if (!Number.isInteger(selectedWeek) || selectedWeek < 0 || selectedWeek > 3 || !Array.isArray(song.weeks)) {
    return invalid('invalid-week', '1~4주차 중 재생할 주차를 선택해 주세요.');
  }
  const source = readRange(song.weeks[selectedWeek], duration);
  if (!source) return invalid('invalid-week', '이 주차의 구간이 올바르지 않거나 곡 길이를 벗어났습니다. 주차 시간을 확인해 주세요.');
  const start = Math.max(source.start, trim.start), end = Math.min(source.end, trim.end);
  if (end - start < MIN_RANGE - 1e-9) {
    return invalid('outside-trim', '이 주차 구간과 음원 다듬기 구간이 겹치지 않습니다. 주차 시간이나 다듬기 시간을 확인해 주세요.');
  }
  const clipped = start !== source.start || end !== source.end;
  return { valid: true, start, end, warning: clipped ? '다듬기 범위와 겹치는 구간만 재생합니다. 주차 시간은 원본 기준으로 유지됩니다.' : '', reason: null, trimmed, clipped };
}

// Both sides of every cut must be long enough for the transport to cue.
export function usablePracticeCuts(cuts, start, end) {
  const usable = [];
  if (!Array.isArray(cuts) || !Number.isFinite(start) || !(end > start)) return usable;
  let previous = start;
  for (const cut of cuts) {
    if (!Number.isFinite(cut) || cut - previous < MIN_RANGE - 1e-9 || end - cut < MIN_RANGE - 1e-9) continue;
    usable.push(cut);
    previous = cut;
  }
  return usable;
}

/** The explicit empty list means all legacy suggestions were deleted. */
export function getWeekPracticeCuts(week) {
  if (!week) return [];
  const cuts = Array.isArray(week.practiceCuts) ? week.practiceCuts : getWeekStopMarkers(week);
  return usablePracticeCuts(cuts, week.start, week.end ?? Infinity);
}

export function fitsPracticeEnd(value, start, end) {
  return Number.isFinite(value) && value - start >= MIN_RANGE - 1e-9 && value <= end + 1e-9;
}

/** Markers past a shortened repeat endpoint remain visible inside the nominal trimmed week for editing. */
export function lessonPracticeMarkers(song, index, duration) {
  const range = effectivePlaybackRange(song, 'lesson', index, duration);
  if (!range.valid) return [];
  const week = song.weeks[index], disabled = new Set(Array.isArray(week.practiceDisabledCuts) ? week.practiceDisabledCuts : []);
  return usablePracticeCuts(getWeekPracticeCuts(week), range.start, range.end)
    .map(time => ({time, enabled:!disabled.has(time)}));
}

/** With no enabled interior mark there are no user-defined parts. */
export function lessonPracticeParts(song, index, duration) {
  const range = effectiveLessonPracticeRange(song, index, duration);
  if (!range.valid || range.end - range.start < 2 * MIN_RANGE - 1e-9) return [];
  const week = song.weeks[index], {start, end} = range;
  const disabled = new Set(Array.isArray(week.practiceDisabledCuts) ? week.practiceDisabledCuts : []);
  const cuts = usablePracticeCuts(getWeekPracticeCuts(week).filter(cut => !disabled.has(cut)), start, end);
  if (!cuts.length) return [];
  return [...cuts, end].map((boundary, i) => ({start:i === 0 ? start : cuts[i-1], end:boundary}));
}

export function effectiveLessonPracticeRange(song, index, duration, mode = 'normal', part = 0) {
  const week = effectivePlaybackRange(song, 'lesson', index, duration);
  if (mode === 'free' || (!week.valid && week.reason !== 'outside-trim')) return week;
  const saved = song.weeks[index];
  const end = fitsPracticeEnd(saved.practiceEnd, saved.start, saved.end ?? duration) ? saved.practiceEnd : saved.end;
  if (mode === 'normal') {
    if (end === saved.end) return week;
    return effectivePlaybackRange({...song, weeks:[{start:saved.start, end}]}, 'lesson', 0, duration);
  }
  if (mode === 'review') {
    // Intersect the continuous review span with the trim once. Its first or last week can be outside the trim.
    const first = readRange(song.weeks[0], duration);
    if (!first) return invalid('invalid-week', '1주차 시간을 확인해 주세요.');
    const review = {start:first.start, end};
    return effectivePlaybackRange({...song, weeks:[review]}, 'lesson', 0, duration);
  }
  if (mode !== 'part') return invalid('invalid-mode', '연습 방식을 다시 선택해 주세요.');
  if (!week.valid) return week;
  const parts = lessonPracticeParts(song, index, duration);
  if (!Number.isInteger(part) || !parts[part]) return invalid('invalid-part', '이 주차에서 재생할 파트를 다시 선택해 주세요.');
  return {...week, ...parts[part]};
}

/** Return a usable, explicitly enabled source-time stop for this week. */
export function effectiveLessonStop(song, selectedWeek, duration) {
  const week=song?.weeks?.[selectedWeek];
  if (week?.stopEnabled!==true || !Number.isFinite(week.stopAt)) return null;
  if (week.stopMarkers!==undefined && (!Array.isArray(week.stopMarkers) || !week.stopMarkers.includes(week.stopAt))) return null;
  const range=effectivePlaybackRange(song,'lesson',selectedWeek,duration);
  if (!range.valid || week.stopAt-range.start<MIN_RANGE-1e-9 || week.stopAt>range.end+1e-9) return null;
  return Math.min(week.stopAt,range.end);
}

/**
 * Select a different connected warmup track in saved list order; null means stop.
 * connectedIds (Set or array), when supplied, is authoritative over stale hasAudio flags.
 * Auto-next is a caller policy; this helper also serves manual next/previous buttons.
 * Repeat-all intentionally returns the current track when it is the only connected song.
 */
export function nextWarmup(library, currentId, direction = 1, { connectedIds } = {}) {
  const tracks = Array.isArray(library?.warmupTracks) ? library.warmupTracks : [];
  if (!tracks.length) return null;
  const step = direction === 'previous' || direction === 'prev' || direction === -1 ? -1
    : direction === 'next' || direction === 1 ? 1 : 0;
  if (!step) return null;
  const connected = connectedIds instanceof Set ? connectedIds : Array.isArray(connectedIds) ? new Set(connectedIds) : null;
  const playable = track => isRecord(track) && typeof track.id === 'string' && track.id !== currentId &&
    (connected ? connected.has(track.id) : track.hasAudio === true);
  const current = tracks.findIndex(track => track?.id === currentId);
  if (current === -1) {
    const candidates = step > 0 ? tracks : [...tracks].reverse();
    return candidates.find(playable) || null;
  }
  const wrap = library?.settings?.warmupListRepeat === true;
  for (let distance = 1; distance < tracks.length; distance++) {
    let index = current + distance * step;
    if (index < 0 || index >= tracks.length) {
      if (!wrap) return null;
      index = (index % tracks.length + tracks.length) % tracks.length;
    }
    if (playable(tracks[index])) return tracks[index];
  }
  if (wrap) {
    const connectedTracks = tracks.filter(track => isRecord(track) && typeof track.id === 'string' &&
      (connected ? connected.has(track.id) : track.hasAudio === true));
    if (connectedTracks.length === 1 && connectedTracks[0].id === currentId) return connectedTracks[0];
  }
  return null;
}

// Ranges that a replacement recording of `duration` seconds would not reach: week ranges
// (class songs only) and the trim. Used to warn before the audio is swapped.
export function rangesBeyondDuration(song, duration, { warmup = false } = {}) {
  const outside = (start, end) => start >= duration || (end !== null && end > duration + 0.01);
  const late = warmup ? [] : (song.weeks || []).flatMap((week, i) => week && outside(week.start, week.end) ? [`${i + 1}주차`] : []);
  if (song.trim && outside(song.trim.start, song.trim.end)) late.push('앞뒤 자르기');
  return late;
}
