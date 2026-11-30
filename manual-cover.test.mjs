import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchManualCover, manualCoverBlob, validManualCover } from './next/manual-cover.js';
import { normalizeLibrary, validateBackup } from './next/library-model.js';
import { mergeMaterialRows } from './next/material-import-store.js';

const artUrl='https://images.example/album.jpg';
const sample=Uint8Array.of(255,216,255,224,0,1,2,3,255,217);
const record={url:artUrl,stamp:'80439e79-2700-4a48-8047-172599bf7d13',data:'data:image/jpeg;base64,'+Buffer.from(sample).toString('base64')};
const fileName='test.wav';
const source=()=>({teachers:[{id:'t',name:'A',tracks:[{id:'s',title:'test',fileName,hasAudio:true,
  manualCover:{...record},weeks:Array.from({length:4},()=>({start:0,end:null}))}]}],warmupTracks:[{id:'w',title:'Warm',manualCover:{...record}}]});
function mockGlobal(t,key,value) {
  const previous=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{value,configurable:true});
  t.after(()=>{if(previous) Object.defineProperty(globalThis,key,previous);else delete globalThis[key];});
}
function decodedImage(width,height) {
  return class {
    naturalWidth=width;
    naturalHeight=height;
    async decode(){assert.match(this.src,/^blob:/);}
    removeAttribute(){}
  };
}

test('only valid HTTPS image links are requested, without credentials or referrer',async t=>{
  const requests=t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,artUrl);assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');assert.equal(options.mode,'cors');
    return new Response(sample,{headers:{'content-type':'application/octet-stream'}});
  });
  for(const invalid of ['data:image/jpeg;base64,/9j/','file:///music/cover.jpg','http://images.example/cover','//images.example/cover','https://user:password@example.org/cover','https://images.example/foo bar']) {
    await assert.rejects(fetchManualCover(invalid),/https/);
  }
  assert.equal(requests.mock.callCount(),0);
  mockGlobal(t,'Image',decodedImage(400,400));
  const saved=await fetchManualCover('  '+artUrl+'#art  ');
  assert.equal(requests.mock.callCount(),1);assert.equal(saved.url,artUrl);
  assert.ok(validManualCover(saved));assert.equal(saved.data,record.data);
  assert.deepEqual(new Uint8Array(await manualCoverBlob(saved).arrayBuffer()),sample);
});

test('failed, oversized, non-image and canceled previews cannot become persisted covers',async t=>{
  let body=()=>new Response('<html>not an image</html>',{headers:{'content-type':'image/jpeg'}});
  const fetch=t.mock.method(globalThis,'fetch',async()=>body());
  await assert.rejects(fetchManualCover(artUrl),/이미지 파일/);
  body=()=>new Response('missing',{status:404});await assert.rejects(fetchManualCover(artUrl),/주소/);
  body=()=>new Response(sample,{headers:{'content-length':16*1024*1024}});await assert.rejects(fetchManualCover(artUrl),/8MB/);
  body=()=>new Response(new Uint8Array(8*1024*1024+1));await assert.rejects(fetchManualCover(artUrl),/8MB/);
  body=()=>Promise.reject(new TypeError('CORS'));await assert.rejects(fetchManualCover(artUrl),/외부 저장/);
  const calls=fetch.mock.callCount();await assert.rejects(fetchManualCover(artUrl,{signal:AbortSignal.abort()}),{name:'AbortError'});assert.equal(fetch.mock.callCount(),calls);
});

test('larger raster covers are scaled proportionally and stored in the library as compact JPEGs',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(sample));
  mockGlobal(t,'Image',decodedImage(2048,1024));
  const canvas={getContext(){return {fillRect(){},drawImage(){}};},toDataURL(type){assert.equal(type,'image/jpeg');return record.data;}};
  mockGlobal(t,'document',{createElement(tag){assert.equal(tag,'canvas');return canvas;}});
  const cover=await fetchManualCover(artUrl);
  assert.deepEqual([canvas.width,canvas.height],[640,320]);assert.equal(cover.data,record.data);
});

test('manual art survives a JSON backup and is validated for both types of tracks',()=>{
  const restored=JSON.parse(JSON.stringify({type:'lessonloop-backup',version:1,library:source()}));
  const library=normalizeLibrary(validateBackup(restored).library);
  assert.deepEqual(library.teachers[0].tracks[0].manualCover,record);assert.deepEqual(library.warmupTracks[0].manualCover,record);
  const bad=[{url:'javascript:alert(1)'},{stamp:'broken'},{data:'data:image/svg+xml;base64,PHN2Zz4='},{data:record.data+'@'},{data:record.data+'A'.repeat(250000)}];
  for(const parts of bad){
    const broken={...record,...parts};assert.equal(manualCoverBlob(broken),null);
    for(const track of [library.teachers[0].tracks[0],library.warmupTracks[0]]){
      track.manualCover=broken;assert.throws(()=>validateBackup(restored),/앨범 커버/);track.manualCover={...record};
    }
  }
});

test('renaming preserves the chosen cover, replacing a connected original clears only its cover, and relinking a matching missing original retains it',()=>{
  const library=source(),song=library.teachers[0].tracks[0];
  const row={teacherId:'t',trackId:'s',title:'custom',titleEdited:true};
  mergeMaterialRows(library,[row],new Map());assert.deepEqual(song.manualCover,record);
  const original=new File(['audio'],fileName),other=new File(['replacement'],'different.wav');
  const media=new Map([[original,{duration:80,audioInfo:{}}],[other,{duration:95,audioInfo:{}}]]);
  song.hasAudio=false;
  mergeMaterialRows(library,[{...row,file:original}],media);assert.deepEqual(song.manualCover,record);
  mergeMaterialRows(library,[{...row,file:other}],media);assert.equal(song.manualCover,undefined);assert.deepEqual(library.warmupTracks[0].manualCover,record);
});
