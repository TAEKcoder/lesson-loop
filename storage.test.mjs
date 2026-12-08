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

test('a volume or ordinary save keeps the latest local attribution and cannot revive a removed credit', async () => {
  const {withStoredTrackSettings} = await import('./next/storage.js');
  const draft = {teachers:[{id:'a',tracks:[{id:'s',sourceUrl:'https://old.example/m',sourceCredit:'old',volumePercent:60}]}],warmupTracks:[{id:'w',sourceCredit:'removed'}]};
  const stored = {teachers:[{id:'a',tracks:[{id:'s',sourceCredit:'latest',recordingId:'new'}]}],warmupTracks:[{id:'w'}]};
  const merged=withStoredTrackSettings(draft,stored,'s');
  assert.deepEqual(merged.teachers[0].tracks[0],{id:'s',sourceCredit:'latest',recordingId:'new',volumePercent:60});
  assert.deepEqual(merged.warmupTracks,[{id:'w'}]);
  assert.equal(draft.teachers[0].tracks[0].sourceCredit,'old');
});

test('stale saves cannot discard or revive another week’s practice edits, and a marker change is independent',async()=>{
  const {withStoredTrackSettings}=await import('./next/storage.js');
  const saved={teachers:[{id:'t',tracks:[{id:'s',weeks:[{start:0,end:12,practiceCuts:[4,6],practiceEnd:9,practiceDisabledCuts:[4]}, {start:12,end:18,practiceCuts:[]}]}]}]};
  const draft=structuredClone(saved), old=draft.teachers[0].tracks[0].weeks;
  delete old[0].practiceCuts;old[0].stopAt=7;old[0].stopEnabled=true;old[1].practiceCuts=[14];
  old[0].practiceEnd=8;old[0].practiceDisabledCuts=[6];old[1].practiceEnd=16;old[1].practiceDisabledCuts=[14];
  let merged=withStoredTrackSettings(draft,saved,'s').teachers[0].tracks[0].weeks;
  assert.deepEqual(merged[0],{start:0,end:12,practiceCuts:[4,6],stopAt:7,stopEnabled:true,practiceEnd:9,practiceDisabledCuts:[4]});
  assert.deepEqual(merged[1],{start:12,end:18,practiceCuts:[]});assert.deepEqual(old[1].practiceCuts,[14]);
  saved.teachers[0].tracks[0].weeks[0]={start:6,end:20,practiceCuts:[15]};
  merged=withStoredTrackSettings(draft,saved).teachers[0].tracks[0].weeks;
  assert.deepEqual(merged[0],{start:6,end:20,practiceCuts:[15]});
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

test('mastered sections with equal peaks retain distinct RMS, including anti-phase stereo and digital silence', async () => {
  const {measureWaveform,hasDetailedWaveform}=await import('./next/storage.js');
  const left=new Float32Array(80);
  left.fill(1,0,20); left[20]=1;
  for(let i=40;i<60;i++)left[i]=(i%2?-.5:.5);
  const right=Float32Array.from(left,s=>-s);
  const waveform=await measureWaveform({length:left.length,sampleRate:1000,numberOfChannels:2,getChannelData:i=>[left,right][i]});
  assert.deepEqual(waveform.peaks,[1,1,.5,0]);
  assert.deepEqual(waveform.rms,[1,.224,.5,0]);
  assert.ok(hasDetailedWaveform(JSON.parse(JSON.stringify(waveform))));
  assert.equal(hasDetailedWaveform({peaks:waveform.peaks}),false);
});

test('waveform analysis includes narrow right-channel transients and stops at a bounded cache size', async () => {
  const {measureWaveform,hasDetailedWaveform}=await import('./next/storage.js');
  const right=new Float32Array(3000);
  right[right.length-1]=-.99;
  const channels=[new Float32Array(3000),right];
  const measured=await measureWaveform({length:3000,sampleRate:150000,numberOfChannels:2,getChannelData:i=>channels[i]});
  assert.deepEqual(measured.peaks,[.99]);
  assert.deepEqual(measured.rms,[.013]);
  const long=new Float32Array(20000).fill(.25);
  const result=await measureWaveform({length:long.length,numberOfChannels:1,sampleRate:2,getChannelData:()=>long});
  assert.equal(result.rms.length,8192);
  assert.ok(result.rms.every(v=>v===.25));
  assert.ok(hasDetailedWaveform(result));
  assert.equal(hasDetailedWaveform({version:2,peaks:[1],rms:[]}),false);
});

test('optional waveform decoding skips oversized or unsupported sources without creating an output', async t => {
  const {makeWaveform}=await import('./next/storage.js');
  const old=Object.getOwnPropertyDescriptor(globalThis,'OfflineAudioContext');
  t.after(()=>{if(old)Object.defineProperty(globalThis,'OfflineAudioContext',old);else delete globalThis.OfflineAudioContext;});
  let attempts=0;
  globalThis.OfflineAudioContext=class {async decodeAudioData(){attempts++;throw new Error('unsupported');}};
  assert.equal(await makeWaveform({size:71*1024*1024,arrayBuffer(){assert.fail('oversized source read');}}),null);
  assert.equal(attempts,0);
  assert.equal(await makeWaveform(new Blob(['not an audio file'])),null);
  assert.equal(attempts,1);
});

test('large 24-bit stereo WAVs use bounded frame-aligned reads and include the final transient', async () => {
  const {makeWaveform}=await import('./next/storage.js');
  const framesPerBlock=32768, block=Buffer.alloc(framesPerBlock*6);
  for(let offset=0;offset<block.length;offset+=6){
    block.writeIntLE(-4194304,offset,3);
    block.writeIntLE(2097152,offset+3,3);
  }
  const part=new Blob([block]), repeats=384;
  const lastFrame=Buffer.alloc(6);
  lastFrame.writeIntLE(-4194304,0,3); lastFrame.writeIntLE(6291456,3,3);
  const dataBytes=repeats*block.length+lastFrame.length;
  const header=Buffer.alloc(80);
  header.write('RIFF');header.writeUInt32LE(header.length+dataBytes-8,4);header.write('WAVE',8);
  header.write('JUNK',12);header.writeUInt32LE(3,16);
  header.write('fmt ',24);header.writeUInt32LE(40,28);header.writeUInt16LE(0xfffe,32);
  header.writeUInt16LE(2,34);header.writeUInt32LE(96000,36);header.writeUInt32LE(96000*6,40);
  header.writeUInt16LE(6,44);header.writeUInt16LE(24,46);header.writeUInt16LE(22,48);header.writeUInt16LE(24,50);
  header.set(Buffer.from('0100000000001000800000aa00389b71','hex'),56);
  header.write('data',72);header.writeUInt32LE(dataBytes,76);
  const original=new Blob([header,...Array(repeats).fill(part),lastFrame]);
  let largestRead=0,reads=0;
  const source={size:original.size,slice(start,end){largestRead=Math.max(largestRead,end-start);reads++;return original.slice(start,end);}};
  const measured=await makeWaveform(source);
  assert.ok(largestRead<=1024*1024);
  assert.ok(reads>70);
  assert.equal(measured.peaks.at(-1),.75);
  assert.ok(measured.peaks.slice(0,-1).every(value=>value===.5));
  assert.ok(measured.rms.every(value=>Math.abs(value-.395)<=.001));
  const controller=new AbortController();
  const cancelled=await makeWaveform({size:source.size,slice(start,end){
    if(end-start>1000)controller.abort();
    return original.slice(start,end);
  }},controller.signal);
  assert.equal(cancelled,null);
});

test('oversized WAVs containing other PCM / float types and large metadata can be read without decoding', async () => {
  const {makeWaveform}=await import('./next/storage.js');
  const paddingSize=71*1024*1024;
  const pad=new Blob(Array(71).fill(new Blob([Buffer.alloc(1024*1024)])));
  for(const [format,bits,encode] of [
    [1,8,(data,i)=>data.writeUInt8(64,i)],
    [1,16,(data,i)=>data.writeInt16LE(-16384,i)],
    [1,32,(data,i)=>data.writeInt32LE(-1073741824,i)],
    [3,32,(data,i)=>data.writeFloatLE(-.5,i)],
    [3,64,(data,i)=>data.writeDoubleLE(-.5,i)]
  ]){
    const bytes=bits/8, samples=Buffer.alloc(bytes*200);
    for(let i=0;i<samples.length;i+=bytes)encode(samples,i);
    const prefix=Buffer.alloc(20),fmt=Buffer.alloc(32);
    prefix.write('RIFF');prefix.writeUInt32LE(12+paddingSize+fmt.length+samples.length,4);prefix.write('WAVEJUNK',8);prefix.writeUInt32LE(paddingSize,16);
    fmt.write('fmt ');fmt.writeUInt32LE(16,4);fmt.writeUInt16LE(format,8);fmt.writeUInt16LE(1,10);
    fmt.writeUInt32LE(8000,12);fmt.writeUInt32LE(8000*bytes,16);fmt.writeUInt16LE(bytes,20);fmt.writeUInt16LE(bits,22);
    fmt.write('data',24);fmt.writeUInt32LE(samples.length,28);
    const measured=await makeWaveform(new Blob([prefix,pad,fmt,samples]));
    assert.deepEqual(measured.peaks,[.5,.5],String(bits));
    assert.deepEqual(measured.rms,[.5,.5],String(bits));
  }
});
