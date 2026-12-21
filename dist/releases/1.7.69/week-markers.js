// Markers are positions in the original recording, in seconds. Turning a stop off retains its selection.
function fitsMarkerRange(seconds, start, end) {
  return Number.isFinite(seconds) && Number.isFinite(start) && start >= 0 &&
    seconds - start >= 0.1 - 1e-9 && seconds <= end + 1e-9;
}

export function getWeekStopMarkers(week) {
  if (!week) return [];
  // Older backups store just the selected position. An explicit list is authoritative.
  const values = Array.isArray(week.stopMarkers) ? week.stopMarkers : [week.stopAt];
  return [...new Set(values.filter(value => fitsMarkerRange(value, week.start, week.end ?? Infinity)))]
    .sort((a, b) => a - b);
}

export function selectWeekStopMarker(week, seconds) {
  if (!week || !fitsMarkerRange(seconds, week.start, week.end ?? Infinity)) return false;
  const markers = getWeekStopMarkers(week);
  if (!markers.includes(seconds)) {
    markers.push(seconds);
    markers.sort((a, b) => a - b);
  }
  week.stopMarkers = markers;
  week.stopAt = seconds;
  week.stopEnabled = true;
  return true;
}

export function moveWeekStopMarker(week, from, to) {
  if (!week || !fitsMarkerRange(to, week.start, week.end ?? Infinity)) return false;
  const markers = getWeekStopMarkers(week);
  const index = markers.indexOf(from);
  if (index === -1) return false;
  if (from === to) return true;
  if (markers.some(value => value !== from && Math.round(value * 1000) === Math.round(to * 1000))) return false;
  markers[index] = to;
  week.stopMarkers = markers.sort((a, b) => a - b);
  if (week.stopAt === from) week.stopAt = to;
  return true;
}

export function removeWeekStopMarker(week, seconds) {
  const markers = getWeekStopMarkers(week);
  const index = markers.indexOf(seconds);
  if (index === -1) return false;
  markers.splice(index, 1);
  week.stopMarkers = markers;
  if (week.stopAt === seconds) {
    delete week.stopAt;
    week.stopEnabled = false;
  }
  return true;
}

/** Reconcile saved positions after migration, editing week bounds, trimming or replacing a file. */
export function reconcileWeekMarkers(song) {
  for (const week of song.weeks || []) {
    if (!week || typeof week !== 'object' || !('stopMarkers' in week || 'stopAt' in week || 'stopEnabled' in week)) continue;
    const start = Math.max(week.start, song.trim?.start ?? 0);
    const duration = Number.isFinite(song.duration) && song.duration > 0 ? song.duration : Infinity;
    const end = Math.min(week.end ?? Infinity, song.trim?.end ?? Infinity, duration);
    const markers = getWeekStopMarkers(week).filter(value => fitsMarkerRange(value, start, end));
    if (markers.length) week.stopMarkers = markers;
    else delete week.stopMarkers;
    if (markers.includes(week.stopAt)) {
      week.stopEnabled = week.stopEnabled === true;
    } else {
      delete week.stopAt;
      if (markers.length) week.stopEnabled = false;
      else delete week.stopEnabled;
    }
  }
}

/** Inspect a backup without mutation. Valid legacy stops, and lists in any order, can be restored. */
export function validWeekMarkers(week) {
  if (week.stopEnabled !== undefined && typeof week.stopEnabled !== 'boolean') return false;
  const selected = week.stopAt !== undefined && week.stopAt !== null;
  if (week.stopEnabled && !selected) return false;
  const inWeek = seconds => fitsMarkerRange(seconds, week.start, week.end ?? Infinity);
  if (selected && !inWeek(week.stopAt)) return false;
  if (week.stopMarkers === undefined) return true;
  if (!Array.isArray(week.stopMarkers)) return false;
  for (const seconds of week.stopMarkers) if (!inWeek(seconds)) return false;
  return !selected || week.stopMarkers.includes(week.stopAt);
}
