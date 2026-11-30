import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMaterialRows } from './next/material-import-store.js';

function existingLibrary() {
  return {
    teachers: [
      {id:'tue', name:'수빈', schedule:'화요일 19:00', tracks:[
        {id:'track', title:'리듬', artist:'밴드', fileName:'리듬.wav', hasAudio:true,
          weeks:[{start:0,end:20},{start:18,end:40},{start:35,end:58},{start:54,end:80}],
          duration:95, trim:{start:.5,end:90}, audioInfo:{sampleRate:96000}, peaks:[.25,.5]},
        {id:'other-song', title:'다른 곡', weeks:Array.from({length:4},()=>({start:0,end:null}))}
      ]},
      {id:'other-teacher', name:'선우', schedule:'월요일 18:00', tracks:[]}
    ],
    warmupTracks:[{id:'warm',title:'스트레칭',fileName:'스트레칭.flac',hasAudio:true}],
    selectedTeacher:'tue', selectedTrack:'track', selectedWeek:3, selectedWarmupTrack:'warm',
    settings:{volume:0,fade:1.5}, playbackMode:'lesson'
  };
}

test('an image-only partial update preserves original audio metadata, other weeks, selections and other classes', () => {
  const library=existingLibrary();
  const expected=structuredClone(library);
  expected.teachers[0].tracks[0].weeks[1]={start:15.25,end:38.5};
  const result=mergeMaterialRows(library,[{
    teacher:'수빈', title:'리듬', weeks:[null,{start:15.25,end:38.5},null,null]
  }],new Map());
  assert.deepEqual(result.library,expected);
  assert.deepEqual([...result.touched],['track']);
  assert.deepEqual(result.audio,[]);
});

test('importing the same reviewed audio and screenshot twice updates the original IDs and carries the original file', () => {
  const file=new File(['fixture'],'금요일-새벽.wav',{type:'audio/wav'});
  const metadata={duration:45,audioInfo:{sampleRate:96000,channels:2}};
  const media=new Map([[file,metadata]]);
  const row={teacher:'수빈', schedule:'금요일 20:00', artist:'새벽단', title:'새벽',
    weeks:[{start:0,end:15},null,{start:28,end:44},null], file};
  const first=mergeMaterialRows({teachers:[]},[row],media);
  const expected=structuredClone(first.library);
  const id=first.library.teachers[0].tracks[0].id;
  assert.deepEqual(first.library.teachers[0].tracks[0].audioInfo,metadata.audioInfo);
  assert.equal(first.library.teachers[0].tracks[0].duration,45);
  assert.deepEqual(first.library.teachers[0].tracks[0].weeks,[{start:0,end:15},{start:0,end:null},{start:28,end:44},{start:0,end:null}]);
  const again=mergeMaterialRows(first.library,[row],media);
  assert.deepEqual(again.library,expected);
  assert.deepEqual([...again.touched],[id]);
  assert.equal(again.audio.length,1);
  assert.equal(again.audio[0].id,id);
  assert.equal(again.audio[0].blob,file);
});

test('same teacher name with a new schedule creates a separate class and re-import matches that specific class', () => {
  const library=existingLibrary();
  const originals=structuredClone(library.teachers);
  const row={teacher:'수빈',schedule:'목요일 19:00',title:'리듬',weeks:[{start:1,end:9}]};
  const first=mergeMaterialRows(library,[row],new Map());
  assert.equal(first.library.teachers.length,3);
  assert.deepEqual(first.library.teachers.slice(0,2),originals);
  const thursday=first.library.teachers[2];
  assert.equal(thursday.name,'수빈');
  assert.equal(thursday.schedule,'목요일 19:00');
  assert.notEqual(thursday.id,'tue');
  assert.notEqual(thursday.tracks[0].id,'track');
  const expected=structuredClone(first.library);
  const second=mergeMaterialRows(first.library,[row],new Map());
  assert.deepEqual(second.library,expected);
  assert.deepEqual([...second.touched],[thursday.tracks[0].id]);
});

test('a warm-up-only import adds one queue item, leaves the selected class and warm-up intact, and reuses its track ID', () => {
  const library=existingLibrary();
  const before=structuredClone(library);
  const file=new File(['fixture'],'warm-up.wav',{type:'audio/wav'});
  const media=new Map([[file,{duration:63,audioInfo:{channels:2}}]]);
  const row={title:'아침',warmup:true,file};
  const first=mergeMaterialRows(library,[row],media);
  const id=first.library.warmupTracks[1].id;
  assert.deepEqual(first.library.teachers,before.teachers);
  assert.deepEqual(first.library.warmupTracks[0],before.warmupTracks[0]);
  assert.equal(first.library.selectedWarmupTrack,'warm');
  assert.equal(first.library.warmupTracks[1].weeks,undefined);
  const second=mergeMaterialRows(first.library,[row],media);
  assert.deepEqual(second.library.warmupTracks.map(track=>track.id),['warm',id]);
});

test('equivalent time notation resolves a class, and a different hour on the same day gets a new ID', () => {
  const row={teacher:'수빈',title:'리듬',schedule:'화요일 오후 7시'};
  const existing=mergeMaterialRows(existingLibrary(),[row],new Map());
  assert.equal(existing.library.teachers.length,2);
  assert.deepEqual([...existing.touched],['track']);
  const second=mergeMaterialRows(existing.library,[{...row,schedule:'화요일 20:00'}],new Map());
  assert.equal(second.library.teachers.length,3);
  assert.notEqual(second.library.teachers[2].id,'tue');
  assert.equal(second.library.teachers[2].schedule,'화요일 20:00');
});

test('two reviewed rows cannot independently replace the same song', () => {
  const first={teacherId:'tue',teacher:'수빈',trackId:'track',title:'리듬',weeks:[{start:2,end:8}]};
  const second={teacher:'수빈',title:'리듬',weeks:[null,{start:8,end:20}]};
  assert.throws(()=>mergeMaterialRows(existingLibrary(),[first,second],new Map()),/두 번/);
});

test('a replacement audio file cannot truncate a saved week or an existing trim', () => {
  const file=new File(['fixture'],'short.wav',{type:'audio/wav'});
  const row={teacherId:'tue',teacher:'수빈',trackId:'track',title:'리듬',file};
  const apply=duration=>mergeMaterialRows(existingLibrary(),[row],new Map([[file,{duration,audioInfo:{}}]]));
  assert.throws(()=>apply(70),/4주차/);
  assert.throws(()=>apply(86),/자르기/);
});

test('rejects ambiguous saved matches and invalid time ranges during merge', () => {
  const library=existingLibrary();
  library.teachers.push({...library.teachers[0],id:'fri',schedule:'금요일 19:00',tracks:[]});
  const row={teacher:'수빈',title:'리듬'};
  assert.throws(()=>mergeMaterialRows(library,[row],new Map()),/여러 개/);
  for (const invalid of [{start:20,end:10},{start:2,end:2.01},{start:-1,end:15},{start:0,end:120}]){
    assert.throws(()=>mergeMaterialRows(existingLibrary(),[{...row,weeks:[invalid]}],new Map()),/1주차/);
  }
});
