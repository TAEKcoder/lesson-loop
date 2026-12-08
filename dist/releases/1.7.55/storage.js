import { allLibraryTracks } from './library-model.js';

// Audio is kept as its original Blob. Nothing is transcoded or uploaded.
const DB_NAME = 'classroom-player-v1';
export const pendingRepeatKey=DB_NAME+':pending-repeat:';
let dbPromise;

function storageError(error) {
  const message = error?.name === 'QuotaExceededError'
    ? '기기 저장 공간이 부족합니다. 사용하지 않는 곡을 지우거나 저장 공간을 확보해 주세요.'
    : error?.name === 'SecurityError' || error?.name === 'InvalidStateError'
      ? '이 브라우저에서 기기 저장소를 사용할 수 없습니다. 일반 브라우저 창에서 다시 열어 주세요.'
      : '기기에 저장하지 못했습니다. 브라우저의 저장 공간과 설정을 확인해 주세요.';
  return new Error(message, { cause: error });
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(storageError({ name: 'SecurityError' }));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    let finished = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('library')) db.createObjectStore('library');
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
    };
    request.onsuccess = () => {
      const db = request.result;
      if (finished) { db.close(); return; }
      finished = true;
      db.onversionchange = () => { db.close(); dbPromise = undefined; };
      resolve(db);
    };
    request.onerror = () => {
      if (finished) return;
      finished = true;
      reject(storageError(request.error));
    };
    request.onblocked = () => {
      if (finished) return;
      finished = true;
      reject(new Error('다른 창에서 저장소를 사용 중입니다. 플레이어의 다른 창을 닫고 다시 시도해 주세요.'));
    };
  }).catch(error => { dbPromise = undefined; throw error; });
  return dbPromise;
}

async function transaction(storeName, mode, operation) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let tx;
    let request;
    try {
      tx = db.transaction(storeName, mode);
      request = operation(tx.objectStore(storeName));
    } catch (error) {
      reject(storageError(error));
      return;
    }
    // Resolve only once the transaction commits, not merely when the request succeeds.
    tx.oncomplete = () => resolve(request?.result ?? null);
    tx.onabort = () => reject(storageError(tx.error || request?.error));
    tx.onerror = () => { /* The error aborts the transaction, handled above. */ };
  });
}

export function readLibrary(repair) {
  return transaction('library', repair ? 'readwrite' : 'readonly', store => {
    const request=store.get('main');
    if (repair) request.onsuccess=()=>{
      const library=request.result;
      if (library?.version===1 && Array.isArray(library.teachers) && repair(library)) store.put(library,'main');
    };
    return request;
  });
}
// A tab can still hold an older copy of a record edited in another window.
export function withStoredWeekRecords(library, stored) {
  if (!stored?.teachers) return library;
  const latest = new Map(stored.teachers.map(teacher => [teacher.id, teacher]));
  const teachers = library.teachers.map(teacher => {
    const owner = latest.get(teacher.id);
    if (!owner || (owner.weekRecords === undefined && teacher.weekRecords === undefined)) return teacher;
    const updated = {...teacher};
    if (owner.weekRecords === undefined) delete updated.weekRecords;
    else updated.weekRecords = owner.weekRecords;
    return updated;
  });
  return {...library, teachers};
}
// File imports, source edits and week bounds/cuts commit atomically in the material transaction.
// A later playback-settings save from an older window must keep those values.
export function withStoredTrackSettings(library, stored, editedTrackId) {
  if (!stored) return library;
  const tracks = new Map(allLibraryTracks(stored).map(song => [song.id, song]));
  function merge(song) {
    const latest = tracks.get(song.id);
    if (!latest) return song;
    const keys = ['sourceUrl', 'sourceCredit', 'recordingId'];
    if (song.id !== editedTrackId) keys.push('volumePercent');
    let copy = song;
    for (const key of keys) {
      if (latest[key] === song[key]) continue;
      if (copy === song) copy = {...song};
      if (latest[key] === undefined) delete copy[key];
      else copy[key] = latest[key];
    }
    if (Array.isArray(song.weeks) && Array.isArray(latest.weeks)) {
      const weeks = song.weeks.map((week, i) => {
        const saved = latest.weeks[i];
        if (!week || !saved) return week;
        // A marker or playback save from an older tab may know different week bounds.
        if (week.start !== saved.start || week.end !== saved.end) return saved;
        let merged = week;
        for (const key of ['practiceCuts','practiceDisabledCuts','practiceEnd']) {
          const a = week[key], b = saved[key];
          if (a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, n) => v === b[n]))) continue;
          if (merged === week) merged = {...week};
          if (b === undefined) delete merged[key];
          else merged[key] = b;
        }
        return merged;
      });
      if (weeks.some((week, i) => week !== song.weeks[i])) copy = {...copy, weeks};
    }
    return copy;
  }
  const result = {...library, teachers:library.teachers.map(t => t.tracks ? {...t, tracks:t.tracks.map(merge)} : t)};
  if (library.warmupTracks) result.warmupTracks = library.warmupTracks.map(merge);
  return result;
}
export const withStoredTrackVolumes = withStoredTrackSettings;
export async function saveLibrary(library, editedTrackId) {
  await transaction('library', 'readwrite', store => {
    const request = store.get('main');
    request.onsuccess = () => {
      const merged = withStoredWeekRecords(library, request.result);
      store.put(withStoredTrackSettings(merged, request.result, editedTrackId), 'main');
    };
    return request;
  });
  return 'main';
}
// Some WebKit stores accept ArrayBuffers but reject Blob/File writes at commit.
// Retry the complete transaction, retaining the original bytes, type and name.
let storeAudioAsBytes=false;
export async function writeOriginalAudio(blobs, commit) {
  if (!blobs.length) return commit(blob=>blob);
  if (!storeAudioAsBytes) {
    try { return await commit(blob=>blob); }
    catch (error) {
      const cause=error.cause || error;
      if (!(cause.name==='UnknownError' && /blob|file data/i.test(cause.message)) && cause.name!=='DataCloneError') throw error;
    }
  }
  const values=new Map();
  for (const blob of new Set(blobs)) {
    const bytes=await blob.arrayBuffer();
    values.set(blob,{originalBytes:bytes,type:blob.type,name:blob.name,lastModified:blob.lastModified});
  }
  const result=await commit(blob=>values.get(blob));
  storeAudioAsBytes=true;
  return result;
}
export const putAudio = (id, blob) => writeOriginalAudio([blob], value =>
  transaction('audio', 'readwrite', store => store.put(value(blob), id)));
export async function getAudio(id) {
  const stored=await transaction('audio', 'readonly', store => store.get(id));
  if (!(stored?.originalBytes instanceof ArrayBuffer)) return stored;
  const options={type:stored.type,lastModified:stored.lastModified};
  return typeof stored.name==='string' ? new File([stored.originalBytes],stored.name,options) : new Blob([stored.originalBytes],options);
}
export const deleteAudio = id => transaction('audio', 'readwrite', store => store.delete(id));

/** Restore settings and embedded originals together; quota errors roll back every overwrite. */
export async function restoreLibrary(library, audioEntries = []) {
  if (!library || !Array.isArray(audioEntries)) throw new TypeError('백업 데이터가 올바르지 않습니다.');
  for (const entry of audioEntries) {
    if (!entry || typeof entry.id !== 'string' || !entry.id || !entry.blob || typeof entry.blob.arrayBuffer !== 'function') {
      throw new TypeError('백업 음원 데이터가 올바르지 않습니다.');
    }
  }
  const db = await openDB();
  return writeOriginalAudio(audioEntries.map(entry=>entry.blob), value => new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(['library', 'audio'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(storageError(tx.error));
      tx.onerror = () => { /* Do not prevent the default abort: both stores must roll back. */ };
      const audioStore = tx.objectStore('audio');
      for (const { id, blob } of audioEntries) audioStore.put(value(blob), id);
      // Keep existing blobs so settings-only backups can reconnect on this device.
      tx.objectStore('library').put(library, 'main');
    } catch (error) {
      try { tx?.abort(); } catch { /* It may already have aborted. */ }
      reject(storageError(error));
    }
  }));
}

/** Parse seconds, m:ss(.sss), or h:mm:ss(.sss). Empty or invalid input returns null. */
export function parseTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    const seconds = Number(text);
    return Number.isSafeInteger(seconds) ? seconds : null;
  }
  const parts = text.split(':');
  if (parts.length !== 2 && parts.length !== 3) return null;
  if (!/^\d+$/.test(parts[0]) || !/^\d{1,2}(?:\.\d{1,3})?$/.test(parts.at(-1))) return null;
  const seconds = Number(parts.at(-1));
  if (seconds >= 60) return null;
  let total;
  if (parts.length === 2) {
    total = Number(parts[0]) * 60 + seconds;
  } else {
    if (!/^\d{1,2}$/.test(parts[1]) || Number(parts[1]) >= 60) return null;
    total = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + seconds;
  }
  return Number.isFinite(total) && total <= Number.MAX_SAFE_INTEGER ? total : null;
}

/** Display total minutes so classroom inputs have the same m:ss format at any length. */
export function formatTime(seconds, withFraction = false) {
  const safe = Number.isFinite(Number(seconds)) ? Math.max(0, Number(seconds)) : 0;
  if (withFraction) {
    const hundredths = Math.round(safe * 100);
    const minutes = Math.floor(hundredths / 6000);
    const rest = Math.floor(hundredths / 100) % 60;
    return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}.${String(hundredths % 100).padStart(2, '0')}`;
  }
  const whole = Math.floor(safe);
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
}

function ascii(bytes, offset, length) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

/** Read source metadata, never AudioContext's output sample rate. */
export async function inspectAudio(file) {
  const extension = String(file.name || '').split('.').at(-1)?.toUpperCase();
  const formats = new Set(['WAV', 'WAVE', 'FLAC', 'MP3', 'M4A', 'AAC', 'OGG', 'OPUS', 'AIFF', 'AIF', 'WEBM']);
  const info = { format: formats.has(extension) ? (extension === 'WAVE' ? 'WAV' : extension) : 'AUDIO' };
  const buffer = await file.slice(0, 1024 * 1024).arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const magic = ascii(bytes, 0, 4);
  if (['RIFF', 'RIFX', 'RF64'].includes(magic) && ascii(bytes, 8, 4) === 'WAVE') {
    info.format = 'WAV';
    const little = magic !== 'RIFX';
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const type = ascii(bytes, offset, 4);
      const length = view.getUint32(offset + 4, little);
      if (type === 'fmt ' && length >= 16 && offset + 24 <= bytes.length) {
        const channels = view.getUint16(offset + 10, little);
        const sampleRate = view.getUint32(offset + 12, little);
        const bitDepth = view.getUint16(offset + 22, little);
        if (channels) info.channels = channels;
        if (sampleRate) info.sampleRate = sampleRate;
        if (bitDepth) info.bitDepth = bitDepth;
        break;
      }
      const next = offset + 8 + length + (length % 2);
      if (next <= offset) break;
      offset = next;
    }
  } else if (magic === 'fLaC') {
    info.format = 'FLAC';
    for (let offset = 4; offset + 4 <= bytes.length;) {
      const type = bytes[offset] & 0x7f;
      const last = !!(bytes[offset] & 0x80);
      const length = (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
      const start = offset + 4;
      if (type === 0 && length >= 34 && start + 34 <= bytes.length) {
        const sampleRate = (bytes[start + 10] << 12) | (bytes[start + 11] << 4) | (bytes[start + 12] >> 4);
        if (sampleRate) info.sampleRate = sampleRate;
        info.channels = ((bytes[start + 12] >> 1) & 7) + 1;
        info.bitDepth = (((bytes[start + 12] & 1) << 4) | (bytes[start + 13] >> 4)) + 1;
        break;
      }
      if (last || !length) break;
      offset = start + length;
    }
  } else if (ascii(bytes, 0, 3) === 'ID3' || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    if (!['AAC', 'M4A'].includes(info.format)) info.format = 'MP3';
  } else if (ascii(bytes, 0, 4) === 'OggS') {
    info.format = 'OGG';
  }
  return info;
}

const WAVEFORM_VERSION = 2;
const MAX_WAVEFORM_BINS = 8192;

export function hasDetailedWaveform(waveform) {
  return waveform?.version === WAVEFORM_VERSION &&
    Array.isArray(waveform.peaks) && waveform.peaks.length > 0 && waveform.peaks.length <= MAX_WAVEFORM_BINS &&
    Array.isArray(waveform.rms) && waveform.rms.length === waveform.peaks.length;
}

// Three decimals exceed the display resolution and keep backups compact.
const waveformLevel = amplitude => Math.round(Math.min(1, amplitude) * 1000) / 1000;
const waveformBinCount = (frames, rate) => Math.min(frames, MAX_WAVEFORM_BINS, Math.ceil(frames / rate * 50));

/** Measure energy and momentary peaks separately; hard-limited music can have identical maxima. */
export async function measureWaveform(buffer, signal) {
  const frames = buffer.length;
  const channels = Array.from({length:buffer.numberOfChannels}, (_, i) => buffer.getChannelData(i));
  if (!frames || !channels.length || !(buffer.sampleRate > 0)) return null;
  const count = waveformBinCount(frames, buffer.sampleRate);
  const peaks = new Array(count), rms = new Array(count);
  let processed = 0;
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * frames / count);
    const end = Math.floor((i + 1) * frames / count);
    let peak = 0, squares = 0;
    for (const channel of channels) {
      for (let f = start; f < end; f++) {
        const sample = channel[f];
        squares += sample * sample;
        peak = Math.max(peak, Math.abs(sample));
      }
    }
    const samples = (end - start) * channels.length;
    if (!Number.isFinite(squares)) return null;
    peaks[i] = waveformLevel(peak);
    rms[i] = waveformLevel(Math.sqrt(squares / samples));
    processed += samples;
    if (processed >= 524288 && i + 1 < count) {
      processed = 0;
      await new Promise(resolve => setTimeout(resolve, 0));
      if (signal?.aborted) return null;
    }
  }
  return {version:WAVEFORM_VERSION, peaks, rms};
}

// Uncompressed high-resolution WAV files often exceed the whole-file decoder budget.
// Read only chunk headers first, skipping album art / metadata without loading them.
async function pcmWaveLayout(blob, signal) {
  const riff = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (ascii(riff, 0, 4) !== 'RIFF' || ascii(riff, 8, 4) !== 'WAVE') return null;
  let format, sampleRate, channels, blockAlign, bits;
  for (let chunk = 0, at = 12; chunk < 256 && at + 8 <= blob.size && !signal?.aborted; chunk++) {
    const header = new Uint8Array(await blob.slice(at, at + 48).arrayBuffer());
    const view = new DataView(header.buffer);
    const id = ascii(header, 0, 4), length = view.getUint32(4, true), start = at + 8;
    if (start + length > blob.size) return null;
    if (id === 'fmt ' && length >= 16) {
      format = view.getUint16(8, true);
      channels = view.getUint16(10, true);
      sampleRate = view.getUint32(12, true);
      blockAlign = view.getUint16(20, true);
      bits = view.getUint16(22, true);
      if (format === 0xfffe && length >= 40 && view.getUint16(24, true) >= 22) {
        // Standard PCM/IEEE-float extensible GUID: xxxxxxxx-0000-0010-8000-00aa00389b71.
        if (view.getUint32(36, true) !== 0x00100000 || view.getUint32(40) !== 0x800000aa ||
            view.getUint32(44) !== 0x00389b71) return null;
        format = view.getUint32(32, true);
      }
    } else if (id === 'data') {
      if (!channels || !sampleRate || blockAlign !== channels * bits / 8 || !length) return null;
      if (!(format === 1 && [8,16,24,32].includes(bits)) && !(format === 3 && [32,64].includes(bits))) return null;
      const frames = Math.floor(length / blockAlign);
      return frames ? {start, frames, sampleRate, channels, blockAlign, bits, format} : null;
    }
    at = start + length + (length % 2);
  }
  return null;
}

function pcmSampleReader(view, format, bits) {
  if (format === 3) return bits === 32 ? at => view.getFloat32(at, true) : at => view.getFloat64(at, true);
  if (bits === 8) return at => (view.getUint8(at) - 128) / 128;
  if (bits === 16) return at => view.getInt16(at, true) / 32768;
  if (bits === 24) return at => (view.getInt8(at + 2) * 65536 + view.getUint16(at, true)) / 8388608;
  return at => view.getInt32(at, true) / 2147483648;
}

async function measureLargePcmWave(blob, signal) {
  const layout = await pcmWaveLayout(blob, signal);
  if (!layout) return null;
  const {frames, sampleRate, channels, blockAlign, bits, format, start} = layout;
  const count = waveformBinCount(frames, sampleRate), peaks = new Array(count), rms = new Array(count);
  const chunkFrames = Math.max(1, Math.floor(1024 * 1024 / blockAlign));
  let bin = 0, binStart = 0, binEnd = Math.floor(frames / count), peak = 0, squares = 0;
  for (let first = 0; first < frames; first += chunkFrames) {
    const last = Math.min(first + chunkFrames, frames);
    const slice = await blob.slice(start + first * blockAlign, start + last * blockAlign).arrayBuffer();
    if (signal?.aborted) return null;
    const read = pcmSampleReader(new DataView(slice), format, bits);
    for (let frame = first; frame < last;) {
      const end = Math.min(last, binEnd);
      for (let offset = (frame - first) * blockAlign; offset < (end - first) * blockAlign; offset += bits / 8) {
        const value = read(offset);
        peak = Math.max(peak, Math.abs(value));
        squares += value * value;
      }
      frame = end;
      if (frame === binEnd) {
        if (!Number.isFinite(squares)) return null;
        peaks[bin] = waveformLevel(peak);
        rms[bin] = waveformLevel(Math.sqrt(squares / ((binEnd - binStart) * channels)));
        bin++;
        binStart = binEnd;
        binEnd = Math.floor((bin + 1) * frames / count);
        squares = peak = 0;
      }
    }
  }
  return {version:WAVEFORM_VERSION, peaks, rms};
}

/** Display analysis has no real-time output and never blocks native playback. */
export async function makeWaveform(blob, signal) {
  if (!blob?.size || signal?.aborted) return null;
  const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  try {
    if (blob.size > 70 * 1024 * 1024) return await measureLargePcmWave(blob, signal);
    if (!OfflineContext) return null;
    const context = new OfflineContext(1, 1, 22050);
    const input = await blob.arrayBuffer();
    if (signal?.aborted) return null;
    const decoded = await context.decodeAudioData(input);
    return signal?.aborted ? null : await measureWaveform(decoded, signal);
  } catch {
    return null;
  }
}
