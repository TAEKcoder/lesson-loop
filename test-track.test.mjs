import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  createTestTrackFile, encodeWav, loadTestTrack, renderTestTrack,
  RECORDED_TEST_TRACK_DURATION_SECONDS, RECORDED_TEST_TRACK_FILE_NAME, RECORDED_TEST_TRACK_URL, RECORDED_TEST_TRACK_WEEKS,
  TEST_TRACK_ARTIST, TEST_TRACK_DURATION_SECONDS, TEST_TRACK_FILE_NAME, TEST_TRACK_FILE_NAMES, TEST_TRACK_PEAK,
  TEST_TRACK_SAMPLE_RATE, TEST_TRACK_TITLE, TEST_TRACK_WEEKS,
} from './next/test-track.js';
import { readTrackIdentity } from './next/track-identity.js';

const rate = TEST_TRACK_SAMPLE_RATE;
const samples = renderTestTrack();
const rmsDb = (from, to) => {
  let sum = 0;
  for (let i = from * rate; i < to * rate; i++) sum += samples[i] ** 2;
  return 10 * Math.log10(sum / ((to - from) * rate));
};

test('the generated beat lasts 80 seconds and peaks at −6 dBFS without invalid samples', () => {
  assert.equal(samples.length, TEST_TRACK_DURATION_SECONDS * rate);
  let peak = 0;
  for (const value of samples) {
    assert.ok(Number.isFinite(value));
    peak = Math.max(peak, Math.abs(value));
  }
  assert.ok(Math.abs(peak - TEST_TRACK_PEAK) < 1e-6);
});

test('every generated copy is identical, so repeated additions match', () => {
  assert.deepEqual(renderTestTrack(), samples);
});

test('sections change level, so the waveform has a visible shape', () => {
  const intro = rmsDb(0, 8), groove = rmsDb(8, 24), breakdown = rmsDb(40, 48), drop = rmsDb(48, 72);
  assert.ok(groove > intro + 3, `groove ${groove} vs intro ${intro}`);
  assert.ok(drop > breakdown + 3, `drop ${drop} vs break ${breakdown}`);
  assert.equal(samples[0], 0);
  assert.equal(samples.at(-1), 0);
});

test('the WAV file is 16-bit mono PCM with matching chunk sizes', () => {
  const wav = encodeWav(samples, rate, { title: TEST_TRACK_TITLE, artist: TEST_TRACK_ARTIST });
  const view = new DataView(wav.buffer);
  const text = (at, length) => String.fromCharCode(...wav.subarray(at, at + length));
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(view.getUint32(4, true), wav.length - 8);
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(text(12, 4), 'fmt ');
  assert.deepEqual([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)], [1, 1, rate, 16]);
  let at = 36;
  assert.equal(text(at, 4), 'LIST');
  at += 8 + view.getUint32(at + 4, true);
  assert.equal(text(at, 4), 'data');
  assert.equal(view.getUint32(at + 4, true), samples.length * 2);
  assert.equal(at + 8 + samples.length * 2, wav.length);
});

test('the added file is named and tagged as the Lesson Loop test track', async () => {
  const file = createTestTrackFile();
  assert.equal(file.name, TEST_TRACK_FILE_NAME);
  assert.equal(file.type, 'audio/wav');
  assert.deepEqual(await readTrackIdentity(file, '서하'), { title: TEST_TRACK_TITLE, artist: TEST_TRACK_ARTIST });
});

test('preset week ranges are four back-to-back sections covering the whole track', () => {
  assert.equal(TEST_TRACK_WEEKS.length, 4);
  assert.equal(TEST_TRACK_WEEKS[0].start, 0);
  assert.equal(TEST_TRACK_WEEKS.at(-1).end, TEST_TRACK_DURATION_SECONDS);
  TEST_TRACK_WEEKS.forEach((week, i) => {
    assert.ok(week.end - week.start >= 8, `week ${i + 1} is long enough to practise`);
    if (i) assert.equal(week.start, TEST_TRACK_WEEKS[i - 1].end);
    // Bars are two seconds long at 120 BPM, so ranges start on a downbeat.
    assert.equal(week.start % 2, 0);
  });
});

const recordedAsset = new URL('./dist/assets/test-track-v1/test-track.mp3', import.meta.url);

test('the recorded test track resolves to the shared asset two folders above a release', () => {
  assert.match(RECORDED_TEST_TRACK_URL, /\/assets\/test-track-v1\/test-track\.mp3$/);
  assert.equal(new URL('../../assets/test-track-v1/test-track.mp3', 'https://example.test/lesson-loop/releases/1.7.38/test-track.js').pathname,
    '/lesson-loop/assets/test-track-v1/test-track.mp3');
});

test('a loaded recording is added as the mp3 test track with its own week ranges', async () => {
  const bytes = await readFile(recordedAsset);
  const requested = [];
  const result = await loadTestTrack({ fetchFile: async (url) => { requested.push(url); return new Response(bytes); } });
  assert.deepEqual(requested, [RECORDED_TEST_TRACK_URL]);
  assert.equal(result.recorded, true);
  assert.equal(result.file.name, RECORDED_TEST_TRACK_FILE_NAME);
  assert.equal(result.file.type, 'audio/mpeg');
  assert.equal(result.file.size, bytes.length);
  assert.equal(result.weeks, RECORDED_TEST_TRACK_WEEKS);
  assert.deepEqual(await readTrackIdentity(result.file, '서하'), { title: TEST_TRACK_TITLE, artist: TEST_TRACK_ARTIST });
});

test('without the recording, the generated beat and its weeks are used instead', async () => {
  for (const fetchFile of [async () => { throw new TypeError('offline'); }, async () => new Response('', { status: 404 }), async () => new Response(new Uint8Array(0))]) {
    const result = await loadTestTrack({ fetchFile });
    assert.equal(result.recorded, false);
    assert.equal(result.file.name, TEST_TRACK_FILE_NAME);
    assert.equal(result.weeks, TEST_TRACK_WEEKS);
  }
});

test('recorded week ranges run back to back inside the recording', () => {
  assert.equal(RECORDED_TEST_TRACK_WEEKS.length, 4);
  assert.equal(RECORDED_TEST_TRACK_WEEKS[0].start, 0);
  RECORDED_TEST_TRACK_WEEKS.forEach((week, i) => {
    assert.ok(week.end - week.start >= 8);
    assert.ok(week.end <= RECORDED_TEST_TRACK_DURATION_SECONDS);
    if (i) assert.equal(week.start, RECORDED_TEST_TRACK_WEEKS[i - 1].end);
    // Whole seconds keep the week cards free of decimals.
    assert.ok(Number.isInteger(week.start) && Number.isInteger(week.end));
  });
});

test('both test track names are recognised, so an older copy is reopened rather than duplicated', () => {
  assert.deepEqual(TEST_TRACK_FILE_NAMES, [RECORDED_TEST_TRACK_FILE_NAME, TEST_TRACK_FILE_NAME]);
});
