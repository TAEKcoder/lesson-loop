// The test track lets a teacher try the player before connecting class music. It is an
// instrumental shipped as a shared asset (see assets/test-track-v1/SOURCES.txt); when that
// file cannot be loaded, a practice beat generated on this device takes its place.
export const TEST_TRACK_TITLE = '테스트 음원';
export const TEST_TRACK_ARTIST = 'Lesson Loop';
export const TEST_TRACK_FILE_NAME = `${TEST_TRACK_TITLE}.wav`;
export const TEST_TRACK_SAMPLE_RATE = 44_100;

const BEAT = 0.5; // 120 BPM
const BAR = BEAT * 4;
const BARS = 40;
export const TEST_TRACK_DURATION_SECONDS = BARS * BAR;
// About −6 dBFS: quieter than typical mastered music, so a first try never startles the room.
export const TEST_TRACK_PEAK = 0.5;
// Week ranges in seconds, set when the track is added so the week cards show how ranges work.
// They follow the sections below: intro and groove, build-up, break into the drop, drop and outro.
export const TEST_TRACK_WEEKS = [
  { start: 0, end: 24 },
  { start: 24, end: 40 },
  { start: 40, end: 56 },
  { start: 56, end: 80 },
];

// i–VI–III–VII in A minor (MIDI notes). Pads stay in one octave; the bass plays roots.
const CHORDS = [
  { pad: [57, 60, 64], bass: 45 },
  { pad: [53, 57, 60], bass: 41 },
  { pad: [55, 60, 64], bass: 48 },
  { pad: [55, 59, 62], bass: 43 },
];
// Layers enter and leave by section so the waveform has a visible shape to practise with.
const SECTIONS = [
  { to: 4, layers: ['pad'] },
  { to: 12, layers: ['pad', 'kick', 'hat'] },
  { to: 20, layers: ['pad', 'kick', 'hat', 'bass', 'snare'] },
  { to: 24, layers: ['pad', 'hat'] },
  { to: 36, layers: ['pad', 'kick', 'hat', 'bass', 'snare', 'lead'] },
  { to: 38, layers: ['pad', 'kick'] },
  { to: 40, layers: ['pad'] },
];

const TABLE_SIZE = 4096;
const SINE = Float32Array.from({ length: TABLE_SIZE }, (_, i) => Math.sin(2 * Math.PI * i / TABLE_SIZE));
const sine = (phase) => SINE[((phase - Math.floor(phase)) * TABLE_SIZE) | 0];
const frequency = (note) => 440 * 2 ** ((note - 69) / 12);

// Deterministic noise, so every generated copy is identical.
function noiseSource(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

function layersAt(bar) {
  return new Set(SECTIONS.find((section) => bar < section.to).layers);
}

// Add one voice into the mix, starting at `start` seconds for `length` seconds.
function addVoice(out, rate, start, length, voice) {
  const first = Math.round(start * rate);
  const last = Math.min(out.length, first + Math.round(length * rate));
  for (let i = first; i < last; i++) out[i] += voice((i - first) / rate);
}

function addPad(out, rate, start, notes) {
  const length = BAR + 0.35;
  for (const note of notes) {
    const f = frequency(note);
    addVoice(out, rate, start, length, (t) => {
      const attack = Math.min(1, t / 0.25);
      const release = t > BAR ? Math.exp(-(t - BAR) / 0.1) : 1;
      return 0.07 * attack * release * (sine(f * t) + 0.25 * sine(2 * f * t) + 0.5 * sine(f * 1.003 * t));
    });
  }
}

function addKick(out, rate, start) {
  let phase = 0;
  addVoice(out, rate, start, 0.35, (t) => {
    phase += (50 + 100 * Math.exp(-t / 0.03)) / rate;
    return 0.55 * Math.exp(-t / 0.12) * sine(phase);
  });
}

function addSnare(out, rate, start, noise) {
  addVoice(out, rate, start, 0.25, (t) =>
    Math.min(1, t / 0.002) * (0.22 * noise() * Math.exp(-t / 0.07) + 0.14 * sine(185 * t) * Math.exp(-t / 0.04)));
}

function addHat(out, rate, start, noise) {
  let previous = 0;
  addVoice(out, rate, start, 0.06, (t) => {
    const value = noise(), edge = value - previous;
    previous = value;
    return 0.05 * Math.min(1, t / 0.002) * Math.exp(-t / 0.018) * edge;
  });
}

function addBass(out, rate, start, note) {
  const f = frequency(note);
  addVoice(out, rate, start, 0.22, (t) =>
    0.24 * Math.min(1, t / 0.005) * Math.exp(-t / 0.12) * (sine(f * t) + 0.35 * sine(2 * f * t)));
}

function addLead(out, rate, start, note) {
  const f = frequency(note);
  addVoice(out, rate, start, 0.12, (t) =>
    0.07 * Math.min(1, t / 0.003) * Math.exp(-t / 0.06) * (sine(f * t) + 0.3 * sine(3 * f * t)));
}

export function renderTestTrack(rate = TEST_TRACK_SAMPLE_RATE) {
  const out = new Float32Array(Math.round(TEST_TRACK_DURATION_SECONDS * rate));
  const noise = noiseSource(0x1e55);
  for (let bar = 0; bar < BARS; bar++) {
    const layers = layersAt(bar), chord = CHORDS[bar % CHORDS.length], start = bar * BAR;
    if (layers.has('pad')) addPad(out, rate, start, chord.pad);
    for (let beat = 0; beat < 4; beat++) {
      const at = start + beat * BEAT;
      if (layers.has('kick')) addKick(out, rate, at);
      if (layers.has('snare') && beat % 2 === 1) addSnare(out, rate, at, noise);
      if (layers.has('hat')) addHat(out, rate, at + BEAT / 2, noise);
      if (layers.has('bass')) for (const half of [0, BEAT / 2]) addBass(out, rate, at + half, chord.bass);
      if (layers.has('lead')) for (let step = 0; step < 4; step++)
        addLead(out, rate, at + step * BEAT / 4, chord.pad[[0, 1, 2, 1][step]] + 12);
    }
  }
  // Fade in over the first two bars and out over the last four, then set the peak level.
  const fadeIn = 2 * BAR * rate, fadeOut = 4 * BAR * rate;
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] *= Math.min(1, i / fadeIn, (out.length - 1 - i) / fadeOut);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const gain = peak ? TEST_TRACK_PEAK / peak : 0;
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}

// 16-bit mono PCM WAV with a RIFF INFO title and artist.
export function encodeWav(samples, rate, { title = '', artist = '' } = {}) {
  const text = new TextEncoder();
  const fields = [['INAM', title], ['IART', artist]].filter(([, value]) => value)
    .map(([id, value]) => [id, text.encode(value + '\0')]);
  const infoSize = 4 + fields.reduce((sum, [, bytes]) => sum + 8 + bytes.length + (bytes.length % 2), 0);
  const listSize = fields.length ? 8 + infoSize : 0;
  const dataSize = samples.length * 2;
  const bytes = new Uint8Array(12 + 24 + listSize + 8 + dataSize);
  const view = new DataView(bytes.buffer);
  let at = 0;
  const id = (value) => { for (const ch of value) bytes[at++] = ch.charCodeAt(0); };
  const u32 = (value) => { view.setUint32(at, value, true); at += 4; };
  const u16 = (value) => { view.setUint16(at, value, true); at += 2; };
  id('RIFF'); u32(bytes.length - 8); id('WAVE');
  id('fmt '); u32(16); u16(1); u16(1); u32(rate); u32(rate * 2); u16(2); u16(16);
  if (fields.length) {
    id('LIST'); u32(infoSize); id('INFO');
    for (const [name, value] of fields) {
      id(name); u32(value.length); bytes.set(value, at); at += value.length + (value.length % 2);
    }
  }
  id('data'); u32(dataSize);
  for (const sample of samples) {
    view.setInt16(at, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true);
    at += 2;
  }
  return bytes;
}

export function createTestTrackFile() {
  const wav = encodeWav(renderTestTrack(), TEST_TRACK_SAMPLE_RATE, { title: TEST_TRACK_TITLE, artist: TEST_TRACK_ARTIST });
  return new File([wav], TEST_TRACK_FILE_NAME, { type: 'audio/wav' });
}

// Releases live in releases/<version>/, so the shared asset sits two folders up.
export const RECORDED_TEST_TRACK_URL = new URL('../../assets/test-track-v1/test-track.mp3', import.meta.url).href;
export const RECORDED_TEST_TRACK_FILE_NAME = `${TEST_TRACK_TITLE}.mp3`;
export const RECORDED_TEST_TRACK_DURATION_SECONDS = 138.744;
// Weeks follow where the arrangement changes (1:03, 1:37 and 2:00). Whole seconds keep the
// week cards readable; each start lands under half a second before its 8-count downbeat.
export const RECORDED_TEST_TRACK_WEEKS = [
  { start: 0, end: 34 },
  { start: 34, end: 63 },
  { start: 63, end: 97 },
  { start: 97, end: 120 },
];
// Both names, so a test track added by an earlier version is reopened instead of duplicated.
export const TEST_TRACK_FILE_NAMES = [RECORDED_TEST_TRACK_FILE_NAME, TEST_TRACK_FILE_NAME];

export async function loadTestTrack({ fetchFile = globalThis.fetch } = {}) {
  try {
    const response = await fetchFile(RECORDED_TEST_TRACK_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    if (!blob.size) throw new Error('Empty test track');
    return { file: new File([blob], RECORDED_TEST_TRACK_FILE_NAME, { type: 'audio/mpeg' }), weeks: RECORDED_TEST_TRACK_WEEKS, recorded: true };
  } catch {
    // Offline, or a standalone copy without the shared asset.
    return { file: createTestTrackFile(), weeks: TEST_TRACK_WEEKS, recorded: false };
  }
}
