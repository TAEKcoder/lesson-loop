import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTime, formatTime, inspectAudio } from './dist/storage.js';

test('ordinary saves from a stale tab cannot erase a saved week record or revive a cleared one',async t=>{
 const previous=globalThis.indexedDB;
 t.after(()=>{globalThis.indexedDB=previous;});
 let stored={teachers:[{id:'t',name:'이전 이름'}]};
 const stale=structuredClone(stored);
 const records=[null,{date:'2026-11-30',attendance:0,memo:'휴강'},null,null];
 stored.teachers[0].weekRecords=records;
 const db={transaction(storeName,mode){
  assert.equal(storeName,'library');assert.equal(mode,'readwrite');
  const tx={objectStore(){return {
   get(){const read={result:structuredClone(stored)};queueMicrotask(()=>read.onsuccess());return read;},
   put(value){stored=structuredClone(value);queueMicrotask(()=>tx.oncomplete());}
  };}};
  return tx;
 }};
 globalThis.indexedDB={open(){const request={result:db};queueMicrotask(()=>request.onsuccess());return request;}};
 const {saveLibrary}=await import('./next/storage.js?week-record-stale-save');
 stale.teachers[0].name='새 이름';
 assert.equal(await saveLibrary(stale),'main');
 assert.deepEqual(stored.teachers[0],{id:'t',name:'새 이름',weekRecords:records});
 assert.equal(stale.teachers[0].weekRecords,undefined);
 stale.teachers[0].weekRecords=structuredClone(records);
 delete stored.teachers[0].weekRecords;
 await saveLibrary(stale);
 assert.equal(stored.teachers[0].weekRecords,undefined);
});

test('a WebKit Blob rejection retries with identical bytes and file metadata', async () => {
  const {writeOriginalAudio}=await import('./next/storage.js?original-byte-fallback');
  const file=new File([new Uint8Array([0,255,19,8])],'Original.wav',{type:'audio/wav',lastModified:120});
  const writes=[];
  const commit = async value => {
    const stored=value(file);
    writes.push(stored);
    if (stored instanceof Blob) throw new Error('저장 실패',{cause:new DOMException('Error preparing Blob/File data to be stored in object store','UnknownError')});
    return stored;
  };
  const stored=await writeOriginalAudio([file],commit);
  assert.equal(writes.length,2);
  assert.deepEqual([...new Uint8Array(stored.originalBytes)],[0,255,19,8]);
  assert.equal(stored.name,file.name);
  assert.equal(stored.type,file.type);
  assert.equal(stored.lastModified,file.lastModified);
  await writeOriginalAudio([file],commit);
  assert.equal(writes.length,3);
});

test('saving one song level preserves other tabs’ song levels and master edits', async () => {
  const {withStoredTrackVolumes} = await import('./next/storage.js');
  const saved = {teachers:[{id:'a',tracks:[{id:'lesson', volumePercent:0}]}],warmupTracks:[{id:'warm',volumePercent:45}]};
  const draft = {teachers:[{id:'a',tracks:[{id:'lesson', volumePercent:30}]}],warmupTracks:[{id:'warm'}],settings:{volume:.6}};
  const edited = withStoredTrackVolumes(draft,saved,'lesson');
  assert.equal(edited.teachers[0].tracks[0].volumePercent,30);
  assert.equal(edited.warmupTracks[0].volumePercent,45);
  assert.equal(edited.settings.volume,.6);
  const ordinary = withStoredTrackVolumes(draft,saved);
  assert.equal(ordinary.teachers[0].tracks[0].volumePercent,0);
  assert.equal(draft.warmupTracks[0].volumePercent,undefined);
  delete saved.teachers[0].tracks[0].volumePercent;
  assert.equal(withStoredTrackVolumes(draft,saved).teachers[0].tracks[0].volumePercent,undefined);
});

test('quota errors leave the existing library intact without retrying the audio write', async () => {
  const {writeOriginalAudio}=await import('./next/storage.js?original-quota');
  const failure=new DOMException('Quota exceeded','QuotaExceededError');
  let attempts=0;
  await assert.rejects(writeOriginalAudio([new Blob(['x'])],async()=>{attempts++;throw failure;}),error=>error===failure);
  assert.equal(attempts,1);
});

test('parses minute and hour timestamps, fractional seconds, and integer seconds', () => {
  assert.equal(parseTime('01:23'), 83);
  assert.equal(parseTime('1:23.125'), 83.125);
  assert.equal(parseTime('1:02:03.4'), 3723.4);
  assert.equal(parseTime('120:59'), 7259);
  assert.equal(parseTime(' 83 '), 83);
  assert.equal(parseTime('0:00'), 0);
});

test('rejects invalid or ambiguous timestamps instead of silently normalizing', () => {
  for (const input of ['', ' ', '-1', 'NaN', '1:60', '1:99', '1:60:00', '1::2', '1:2:3:4', '1:23abc', '1.5', '1:00.1234', Infinity, -1]) {
    assert.equal(parseTime(input), null, String(input));
  }
});

test('formats fractional rounding with carry and invalid media duration safely', () => {
  assert.equal(formatTime(83.987), '01:23');
  assert.equal(formatTime(59.999, true), '01:00.00');
  assert.equal(formatTime(3723.4, true), '62:03.40');
  assert.equal(formatTime(NaN), '00:00');
  assert.equal(formatTime(Infinity), '00:00');
  assert.equal(formatTime(-2), '00:00');
});

function namedBlob(buffer, name) {
  const blob = new Blob([buffer]);
  Object.defineProperty(blob, 'name', { value: name });
  return blob;
}

test('reads 96kHz / 24-bit stereo WAV metadata from the original fmt chunk', async () => {
  const b = new ArrayBuffer(60);
  const view = new DataView(b);
  const u = new Uint8Array(b);
  const text = (offset, value) => u.set(new TextEncoder().encode(value), offset);
  text(0, 'RIFF'); text(8, 'WAVE');
  text(12, 'JUNK'); view.setUint32(16, 3, true); // Chunk padding is required.
  text(24, 'fmt '); view.setUint32(28, 16, true);
  view.setUint16(32, 1, true); view.setUint16(34, 2, true);
  view.setUint32(36, 96000, true); view.setUint16(46, 24, true);
  assert.deepEqual(await inspectAudio(namedBlob(b, 'song.wav')), { format: 'WAV', sampleRate: 96000, bitDepth: 24, channels: 2 });
});

test('reads packed FLAC STREAMINFO source metadata', async () => {
  const b = new Uint8Array(42);
  b.set(new TextEncoder().encode('fLaC'));
  b[4] = 0x80; b[7] = 34;
  const rate = 192000, channels = 2, depth = 24;
  b[18] = rate >> 12;
  b[19] = (rate >> 4) & 255;
  b[20] = ((rate & 15) << 4) | ((channels - 1) << 1) | ((depth - 1) >> 4);
  b[21] = ((depth - 1) & 15) << 4;
  assert.deepEqual(await inspectAudio(namedBlob(b, 'song.flac')), { format: 'FLAC', sampleRate: 192000, bitDepth: 24, channels: 2 });
});

test('truncated and compressed files do not invent a sample rate or bit depth', async () => {
  assert.deepEqual(await inspectAudio(namedBlob(new Uint8Array([1, 2]), 'song.m4a')), { format: 'M4A' });
  assert.deepEqual(await inspectAudio(namedBlob(new TextEncoder().encode('RIFF1234WAVEfmt '), 'song.wav')), { format: 'WAV' });
});

test('atomic restore waits for commit, retains unrelated audio, and rolls back a quota failure', async t => {
  const originalIndexedDB = globalThis.indexedDB;
  t.after(() => { globalThis.indexedDB = originalIndexedDB; });
  const oldBlob = new Blob(['old audio']);
  let saved = { library: new Map([['main', { version: 1, name: 'old' }]]), audio: new Map([['song', oldBlob], ['retained', oldBlob]]) };
  let active;
  const db = {
    transaction(names, mode) {
      assert.deepEqual(names, ['library', 'audio']);
      assert.equal(mode, 'readwrite');
      const staged = { library: new Map(saved.library), audio: new Map(saved.audio) };
      const tx = {
        objectStore(name) { return { put(value, key) { staged[name].set(key, value); } }; },
        abort() { queueMicrotask(() => tx.onabort?.()); },
        commitForTest() { saved = staged; tx.oncomplete?.(); },
        failForTest() { tx.error = new DOMException('Full', 'QuotaExceededError'); tx.onabort?.(); }
      };
      active = tx;
      return tx;
    },
    close() {}
  };
  globalThis.indexedDB = {
    open() {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    }
  };
  const { restoreLibrary } = await import('./dist/storage.js?atomic-restore-test');
  const newBlob = new Blob(['replacement audio']);
  let settled = false;
  const success = restoreLibrary({ version: 1, name: 'new' }, [{ id: 'song', blob: newBlob }]).then(() => { settled = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'writes must not report success before transaction commit');
  assert.equal(saved.audio.get('song'), oldBlob);
  active.commitForTest();
  await success;
  assert.deepEqual(saved.library.get('main'), { version: 1, name: 'new' });
  assert.equal(saved.audio.get('song'), newBlob);
  assert.equal(saved.audio.get('retained'), oldBlob, 'settings-only and unrelated audio must remain available');

  const failed = restoreLibrary({ version: 1, name: 'broken' }, [{ id: 'song', blob: oldBlob }]);
  const rejected = assert.rejects(failed, /저장 공간이 부족/);
  await new Promise(resolve => setImmediate(resolve));
  active.failForTest();
  await rejected;
  assert.deepEqual(saved.library.get('main'), { version: 1, name: 'new' });
  assert.equal(saved.audio.get('song'), newBlob, 'a failed restore must preserve the previous original');
});
