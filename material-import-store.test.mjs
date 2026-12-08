import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMaterialRows, commitMaterialImport } from './next/material-import-store.js';
import { changedWeekRecordFields } from './next/library-model.js';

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

const chosen = {teacherId:'tue',trackId:'track',title:'리듬'};

test('a practice edit writes just its week, retains markers, and weekly time changes reconcile only retired cuts',()=>{
  const lib=existingLibrary(), song=lib.teachers[0].tracks[0], media=new Map();
  song.weeks[0].stopMarkers=[8];song.weeks[0].stopAt=8;song.weeks[0].stopEnabled=false;
  const edit={teacherId:'tue',trackId:'track',practiceIndex:0,practiceCuts:[2.75,15]};
  const result=mergeMaterialRows(lib,[edit],media);
  assert.deepEqual([...result.touched],['track']);assert.deepEqual(result.audio,[]);
  assert.deepEqual(song.weeks[0],{start:0,end:20,stopMarkers:[8],stopAt:8,stopEnabled:false,practiceCuts:[2.75,15]});
  mergeMaterialRows(lib,[{...chosen,weeks:[{start:4,end:18},null,null,{start:54,end:78}]}],media);
  assert.deepEqual(song.weeks[0].practiceCuts,[15]);assert.deepEqual(song.weeks[0].stopMarkers,[8]);
  assert.equal(song.weeks[3].practiceCuts,undefined);
  for(const points of [[4],[18],[3,6],[7,6],[7,7.02],{},'10']){
    assert.throws(()=>mergeMaterialRows(lib,[{...edit,practiceCuts:points}],media),/경계/);
    assert.deepEqual(song.weeks[0].practiceCuts,[15]);
  }
  assert.throws(()=>mergeMaterialRows(lib,[{...edit,practiceIndex:4}],media),/주차/);
  const wrong={warmup:true,trackId:'warm',practiceIndex:0,practiceCuts:[6]};
  assert.throws(()=>mergeMaterialRows(lib,[wrong],media),/주차/);
  mergeMaterialRows(lib,[{...edit,practiceCuts:null}],media);assert.equal(song.weeks[0].practiceCuts,undefined);
  assert.deepEqual(song.weeks[0].stopMarkers,[8]);
});

test('one-marker edits materialize legacy marks once, merge against other edits, and retain disabled and out-of-end marks',()=>{
  const lib=existingLibrary(), song=lib.teachers[0].tracks[0], week=song.weeks[0];
  Object.assign(week,{stopMarkers:[5,9],stopAt:9,stopEnabled:false});song.recordingId='original';
  const row={teacherId:'tue',trackId:song.id,practiceIndex:0,expectedRecordingId:'original'};
  const save=(values,source=row)=>mergeMaterialRows(lib,[{...source,...values}],new Map());
  const mark=(action,time,options={})=>save({practiceMarker:{action,time,...options}});
  mark('add',7);mark('add',12);mark('toggle',7,{enabled:false});mark('toggle',5,{enabled:false});
  mark('move',7,{to:6});assert.deepEqual(week.practiceDisabledCuts,[5,6]);assert.deepEqual(week.practiceCuts,[5,6,9,12]);
  save({practiceEnd:10});assert.equal(week.end,20);assert.equal(week.practiceEnd,10);
  assert.throws(()=>mark('add',11),/시작점/);assert.deepEqual(week.practiceCuts,[5,6,9,12]);
  assert.throws(()=>mark('move',9,{to:6.05}),/간격/);assert.deepEqual(week.practiceCuts,[5,6,9,12]);
  mark('toggle',12,{enabled:false});mark('delete',5);mark('add',6);
  assert.deepEqual(week.practiceCuts,[6,9,12]);assert.deepEqual(week.practiceDisabledCuts,[12]);
  save({practiceEnd:null});assert.equal(week.practiceEnd,undefined);
  assert.throws(()=>save({practiceEnd:20.1}),/끝점/);assert.throws(()=>save({practiceEnd:.51}),/끝점/);
  assert.throws(()=>save({practiceMarker:{action:'delete',time:9}},{...row,expectedRecordingId:'replaced'}),/음원/);
  for(const point of [12,9,6])mark('delete',point);
  assert.deepEqual(week.practiceCuts,[]);assert.equal(week.practiceDisabledCuts,undefined);
  assert.deepEqual(week.stopMarkers,[5,9]);assert.equal(week.stopAt,9);assert.equal(week.stopEnabled,false);
  mark('add',4);assert.deepEqual(week.practiceCuts,[4]);assert.equal(song.weeks[1].practiceCuts,undefined);
});

test('explicitly resetting lesson ranges while replacing audio drops previous cuts and markers in the file transaction',()=>{
  const lib=existingLibrary(), song=lib.teachers[0].tracks[0];
  Object.assign(song.weeks[0],{practiceCuts:[6,12],practiceDisabledCuts:[6],practiceEnd:13,stopMarkers:[9],stopAt:9,stopEnabled:true});
  const file=new File(['other'],'replacement.wav');
  mergeMaterialRows(lib,[{...chosen,file,resetLessonRanges:true}],new Map([[file,{duration:100,audioInfo:{}}]]));
  assert.deepEqual(song.weeks,Array.from({length:4},()=>({start:0,end:null})));
});

test('the file and its credit commit together, survive a relink and clear on ordinary replacement', () => {
  const library = existingLibrary(), song=library.teachers[0].tracks[0];
  const file = new File(['audio'],'리듬.wav');
  const media = new Map([[file,{duration:95,audioInfo:{}}]]);
  const source = {sourceUrl:'https://example.org/artist',sourceCredit:'  작곡가 · CC BY  '};
  mergeMaterialRows(library,[{...chosen,file,...source}],media);
  assert.equal(song.sourceCredit,'작곡가 · CC BY');assert.equal(song.sourceUrl,source.sourceUrl);
  const originalRecording=song.recordingId;
  mergeMaterialRows(library,[{...chosen,expectedRecordingId:originalRecording,sourceCredit:'새 표기'}],new Map());
  assert.equal(song.sourceUrl,source.sourceUrl);
  song.hasAudio=false;
  mergeMaterialRows(library,[{...chosen,file}],media);
  assert.equal(song.sourceCredit,'새 표기');assert.equal(song.recordingId,originalRecording);
  const replacement=new File(['different'],file.name);
  mergeMaterialRows(library,[{...chosen,file:replacement}],new Map([[replacement,{duration:95,audioInfo:{}}]]));
  assert.notEqual(song.recordingId,originalRecording);
  assert.equal(song.sourceUrl,undefined);assert.equal(song.sourceCredit,undefined);
  assert.throws(()=>mergeMaterialRows(library,[{...chosen,expectedRecordingId:originalRecording,...source}],new Map()),/바뀌었습니다/);
  const added=mergeMaterialRows(library,[{warmup:true,createNew:true,title:'준비운동',file,...source}],media);
  assert.equal(added.audio[0].blob,file);
  assert.equal(library.warmupTracks[1].sourceUrl,source.sourceUrl);
  assert.equal(library.warmupTracks[0].sourceUrl,undefined);
});

test('a user file with the same name replaces the built-in practice designation', () => {
  const library=existingLibrary(), song=library.teachers[0].tracks[0];
  const practice=new File(['demo'],'테스트 음원.wav'), userFile=new File(['class'],'테스트 음원.wav');
  const info={duration:95,audioInfo:{}};
  mergeMaterialRows(library,[{...chosen,file:practice,builtInPractice:true}],new Map([[practice,info]]));
  assert.equal(song.builtInPractice,true);
  mergeMaterialRows(library,[{...chosen,file:userFile}],new Map([[userFile,info]]));
  assert.equal(song.builtInPractice,undefined);
});

test('relinking the same recording retains its level and replacing it resets only that recording', () => {
  const library = existingLibrary(), song = library.teachers[0].tracks[0];
  song.volumePercent = 60;
  library.warmupTracks[0].volumePercent = 32;
  song.hasAudio = false;
  for (const name of [song.fileName.normalize('NFD'),'다른 음원.wav']) {
    const file = new File(['audio'],name);
    mergeMaterialRows(library,[{...chosen,file}],new Map([[file,{duration:95,audioInfo:{}}]]));
    assert.equal(song.volumePercent,name.normalize('NFC')==='리듬.wav'?60:undefined);
  }
  assert.equal(library.warmupTracks[0].volumePercent,32);
  assert.equal(library.settings.volume,0);
});

test('a stale class editor and inline attendance edit preserve each other’s fields in the same week',()=>{
 const library=existingLibrary(),teacher=library.teachers[0];
 const save=fields=>mergeMaterialRows(library,[],new Map(),{
  classProfile:{id:teacher.id,weekRecordChanges:[{index:2,fields}]}
 });
 const opened={date:'2026-11-30',attendance:10,memo:'원래 메모'};
 save(opened);
 save({attendance:0});
 const changed=changedWeekRecordFields(opened,{...opened,date:'2026-12-01',memo:'다음 연습'});
 assert.deepEqual(changed,{date:'2026-12-01',memo:'다음 연습'});
 save(changed);
 assert.deepEqual(teacher.weekRecords[2],{date:'2026-12-01',attendance:0,memo:'다음 연습'});
 save({attendance:null});
 assert.deepEqual(teacher.weekRecords[2],{date:'2026-12-01',attendance:null,memo:'다음 연습'});
 assert.throws(()=>save({attendance:'2'}),/주차별/);
 assert.throws(()=>save({attendance:-1}),/주차별/);
 assert.deepEqual(changedWeekRecordFields(null,{date:'',attendance:0,memo:''}),{attendance:0});
 const before=teacher.weekRecords[2];
 save({attendance:5});
 save(changedWeekRecordFields(before,null));
 assert.deepEqual(teacher.weekRecords[2],{date:'',attendance:5,memo:''});
 save({attendance:null});
 assert.equal(teacher.weekRecords,undefined);
});

test('class record commits merge just the edited weeks even when no song is connected',()=>{
 const library=existingLibrary(),other=library.teachers[1],media=new Map();
 const userRecord={date:'2026-11-30',attendance:0,memo:'휴강'};
 const second={date:'',attendance:8,memo:''};
 const update=(index,record)=>mergeMaterialRows(library,[],media,{
  classProfile:{id:other.id,weekRecordChanges:[{index,record}]}
 });
 const first=update(0,userRecord);
 assert.deepEqual(first.audio,[]);assert.equal(first.touched.size,0);
 const oldProfile=structuredClone(other);
 update(1,second);
 mergeMaterialRows(library,[],media,{classProfile:{...oldProfile,name:'이름 변경'}});
 assert.deepEqual(other.weekRecords,[userRecord,second,null,null]);
 update(0,null);
 assert.equal(other.name,'이름 변경');assert.deepEqual(other.weekRecords,[null,second,null,null]);
 assert.equal(library.teachers[0].weekRecords,undefined);
 assert.throws(()=>update(4,second),/주차별 수업 기록/);
 assert.throws(()=>update(1,{...second,attendance:-1}),/주차별 수업 기록/);
 assert.deepEqual(other.weekRecords,[null,second,null,null]);
 update(1,null);
 assert.equal(other.weekRecords,undefined);
});

test('source-confirmed tag boundaries survive edits and reset on a different original file',()=>{
  const library=existingLibrary(), song=library.teachers[0].tracks[1];
  const file=new File(['original'],'수빈-NORTH-STUDIO-THE-FIRST-FLIGHT.mp3');
  const fileTags={artist:'NORTH STUDIO',title:'THE FIRST FLIGHT'};
  const row={teacherId:'tue',trackId:song.id,file,...fileTags,fileTags,titleEdited:false,artistEdited:false};
  const info={duration:100,audioInfo:{}};
  mergeMaterialRows(library,[row],new Map([[file,info]]));
  assert.deepEqual(song.fileTags,fileTags);
  assert.deepEqual([song.artist,song.title],[fileTags.artist,fileTags.title]);
  mergeMaterialRows(library,[{teacherId:'tue',trackId:song.id,title:'연습용',titleEdited:true,artist:song.artist}],new Map());
  assert.deepEqual(song.fileTags,fileTags);assert.equal(song.title,'연습용');
  const replacement=new File(['replacement'],'수빈-ALLDAY-PROJECT-DO-IT-LIKE-THIS.mp3');
  mergeMaterialRows(library,[{...row,file:replacement,artist:'ALLDAY PROJECT',title:'DO IT LIKE THIS'}],new Map([[replacement,info]]));
  assert.equal(song.fileTags,undefined);assert.equal(song.titleEdited,undefined);
  assert.deepEqual([song.artist,song.title],['ALLDAY PROJECT','DO IT LIKE THIS']);
});

test('changing one week by teacher and track ID leaves every other record and the original file intact', () => {
  const library=existingLibrary(), expected=structuredClone(library);
  expected.teachers[0].tracks[0].weeks[1]={start:15.25,end:null};
  const result=mergeMaterialRows(library,[{...chosen,weeks:[null,{start:15.25,end:null}]}],new Map());
  assert.deepEqual(result.library,expected);
  assert.deepEqual([...result.touched],['track']);
  assert.deepEqual(result.audio,[]);
});

test('a range-only mini player edit preserves the latest song name, markers and other weeks', () => {
  const library=existingLibrary(), song=library.teachers[0].tracks[0];
  song.title='수업용 편집본';
  song.titleEdited=true;
  song.weeks[3].stopMarkers=[65];
  song.weeks[3].stopEnabled=false;
  const expected=structuredClone(song);
  expected.weeks[3].end=75;
  const weeks=[];
  weeks[3]={start:54,end:75};
  const row={teacherId:'tue',trackId:song.id,weeks};
  mergeMaterialRows(library,[row],new Map(),{keepSavedRanges:true});
  assert.deepEqual(song,expected);
  weeks[3].end=100;
  assert.throws(()=>mergeMaterialRows(library,[row],new Map(),{keepSavedRanges:true}),/음원 길이/);
});

test('a matching name, schedule, song title or filename cannot substitute for the selected IDs', () => {
  const library=existingLibrary();
  library.teachers.push({id:'another',name:'수빈',schedule:'화요일 19:00',tracks:[]});
  const names={teacher:'수빈',schedule:'화요일 19:00',title:'리듬',file:new File(['test'],'리듬.wav')};
  for (const owner of [undefined,'missing']) {
    assert.throws(()=>mergeMaterialRows(structuredClone(library),[{...names,teacherId:owner,trackId:'track'}],new Map()),/선생님/);
  }
  for (const target of [{teacherId:'tue'},{teacherId:'tue',trackId:'missing'},{teacherId:'another',trackId:'track'}]) {
    assert.throws(()=>mergeMaterialRows(structuredClone(library),[{...names,...target}],new Map()),/곡을 다시 선택/);
  }
  assert.throws(()=>mergeMaterialRows(library,[{...names,createNew:true}],new Map()),/선생님/);
});

test('adding a new same-named song twice creates separate tracks only in the selected class', () => {
  const library=existingLibrary();
  const before=structuredClone(library);
  const row={teacherId:'tue',createNew:true,title:'리듬',artist:'밴드',weeks:[{start:1,end:20}]};
  const first=mergeMaterialRows(library,[row],new Map());
  const [id]=first.touched;
  const second=mergeMaterialRows(first.library,[row],new Map());
  const [otherId]=second.touched;
  assert.equal(second.library.teachers[0].tracks.length,4);
  assert.deepEqual(second.library.teachers[0].tracks.map(t=>t.id),['track','other-song',id,otherId]);
  assert.equal(new Set(['track',id,otherId]).size,3);
  assert.deepEqual(second.library.teachers[0].tracks.slice(0,2),before.teachers[0].tracks);
  assert.deepEqual(second.library.teachers.slice(1),before.teachers.slice(1));
  assert.deepEqual(second.library.teachers[0].tracks[2].weeks,[{start:1,end:20},...Array.from({length:3},()=>({start:0,end:null}))]);
});

test('reconnecting by stable track ID applies the new original file, title and explicitly blank artist', () => {
  const library=existingLibrary();
  library.teachers[0].tracks[0].waveform={version:2,peaks:[.9],rms:[.25]};
  const before=structuredClone(library);
  const file=new File(['new original'],'다른 곡.flac');
  const info={duration:105,audioInfo:{format:'FLAC',sampleRate:192000}};
  const row={...chosen,teacher:'무관',title:' 다른 곡 ',artist:' ',file};
  const media=new Map([[file,info]]);
  const result=mergeMaterialRows(library,[row],media);
  const expected={...before.teachers[0].tracks[0],title:'다른 곡',artist:'',fileName:file.name,
    expectedFile:file.name,duration:info.duration,audioInfo:info.audioInfo,recordingId:result.library.teachers[0].tracks[0].recordingId};
  assert.equal(typeof expected.recordingId,'string');
  delete expected.peaks;
  delete expected.waveform;
  before.teachers[0].tracks[0]=expected;
  assert.deepEqual(result.library,before);
  assert.deepEqual([...result.touched],['track']);
  assert.equal(result.audio[0].id,'track');
  assert.equal(result.audio[0].blob,file);
  assert.deepEqual(mergeMaterialRows(result.library,[row],media).library,before);
});

test('warmup tracks are explicitly added or replaced without touching classroom music or its selection', () => {
  const library=existingLibrary(), original=structuredClone(library);
  assert.throws(()=>mergeMaterialRows(library,[{warmup:true,title:'스트레칭'}],new Map()),/곡을 다시 선택/);
  const created=mergeMaterialRows(library,[{warmup:true,createNew:true,title:'아침',artist:'새벽'}],new Map());
  const [id]=created.touched;
  const updated=mergeMaterialRows(library,[{warmup:true,trackId:id,title:'새 아침',artist:''}],new Map());
  assert.deepEqual(updated.library.teachers,original.teachers);
  assert.equal(updated.library.selectedWarmupTrack,'warm');
  assert.deepEqual(updated.library.warmupTracks.map(song=>song.id),['warm',id]);
  assert.deepEqual(updated.library.warmupTracks[1],{id,title:'새 아침',artist:'',trim:{start:0,end:null}});
});

test('rejects duplicate explicit update targets in a batch, absent file metadata, and invalid partial ranges', () => {
  assert.throws(()=>mergeMaterialRows(existingLibrary(),[chosen,chosen],new Map()),/두 번/);
  assert.throws(()=>mergeMaterialRows(existingLibrary(),[{...chosen,file:new File(['?'],'unknown.mp3')}],new Map()),/파일을 다시 선택/);
  for(const range of [{start:-1,end:null},{start:0,end:96},{start:95,end:null},{start:10,end:9},{start:2,end:2.01},{start:NaN,end:20}]){
    assert.throws(()=>mergeMaterialRows(existingLibrary(),[{...chosen,weeks:[null,null,range]}],new Map()),/3주차/);
  }
});

test('manual entry checks saved boundaries, while direct audio replacement can keep saved weeks and trim', () => {
  const file=new File(['original'],'short.wav'), row={...chosen,file,title:'짧은 곡',artist:'새 가수'};
  const withDuration=duration=>new Map([[file,{duration,audioInfo:{}}]]);
  assert.throws(()=>mergeMaterialRows(existingLibrary(),[row],withDuration(70)),/4주차/);
  assert.throws(()=>mergeMaterialRows(existingLibrary(),[row],withDuration(86)),/자르기/);
  const library=existingLibrary(), original=structuredClone(library.teachers[0].tracks[0]);
  const result=mergeMaterialRows(library,[row],withDuration(9),{keepSavedRanges:true});
  const song=result.library.teachers[0].tracks[0];
  assert.deepEqual(song.weeks,original.weeks);
  assert.deepEqual(song.trim,original.trim);
  assert.deepEqual([song.title,song.artist,song.duration],['짧은 곡','새 가수',9]);
  assert.throws(()=>mergeMaterialRows(existingLibrary(),[{...row,weeks:[{start:12,end:8}]}],withDuration(9),{keepSavedRanges:true}),/1주차/);
});

test('saving two manual edits from stale snapshots merges against the latest committed class library', async t => {
  const originalDB=globalThis.indexedDB;
  t.after(()=>{globalThis.indexedDB=originalDB;});
  let saved=existingLibrary();
  const firstSnapshot=structuredClone(saved), secondSnapshot=structuredClone(saved);
  globalThis.indexedDB={open(){
    const request={result:{transaction(names,mode){
      assert.deepEqual(names,['library','audio']);
      assert.equal(mode,'readwrite');
      const tx={objectStore(){
        return {get(){
          const read={result:structuredClone(saved)};
          queueMicrotask(()=>read.onsuccess());
          return read;
        },put(library){
          queueMicrotask(()=>{saved=structuredClone(library);tx.oncomplete();});
        }};
      }};
      return tx;
    }}};
    queueMicrotask(()=>request.onsuccess());
    return request;
  }};
  await commitMaterialImport(firstSnapshot,[{...chosen,title:'첫째 곡',artist:''}],new Map());
  await commitMaterialImport(secondSnapshot,[{teacherId:'tue',trackId:'other-song',title:'둘째 곡'}],new Map());
  assert.deepEqual(saved.teachers[0].tracks.map(track=>track.title),['첫째 곡','둘째 곡']);
  assert.equal(saved.teachers[0].tracks[0].artist,'');
  assert.equal(secondSnapshot.teachers[0].tracks[0].title,'리듬');
});

test('manual week edits keep absolute stop cues that still fit and discard only out-of-range cues', () => {
 const library=existingLibrary(), song=library.teachers[0].tracks[0];
 Object.assign(song.weeks[0],{stopAt:12,stopEnabled:true});
 Object.assign(song.weeks[1],{stopAt:23,stopEnabled:false});
 const row={teacherId:'tue',trackId:'track',title:song.title,weeks:[{start:1,end:19},{start:25,end:42}]};
 const result=mergeMaterialRows(library,[row],new Map()).library.teachers[0].tracks[0].weeks;
 assert.deepEqual(result[0],{start:1,end:19,stopAt:12,stopEnabled:true,stopMarkers:[12]});
 assert.deepEqual(result[1],{start:25,end:42});
});

test('manager saves teacher and course data together, or updates just the selected teacher',()=>{
 const library=existingLibrary(),media=new Map();
 const profile={id:'new-class',name:'나리',schedule:'금요일 오후 7:30',createNew:true};
 const row={teacherId:profile.id,title:'연습곡',createNew:true};
 const first=mergeMaterialRows(library,[row],media,{classProfile:profile});
 const teacher=first.library.teachers.at(-1);
 assert.equal(teacher.id,profile.id);assert.equal(teacher.tracks[0].title,row.title);
 const next={...profile,name:'나리 반',createNew:false};
 assert.equal(mergeMaterialRows(library,[],media,{classProfile:next}).library.teachers.at(-1).name,'나리 반');
 assert.throws(()=>mergeMaterialRows(library,[],media,{classProfile:profile}),/이미 저장/);
 assert.throws(()=>mergeMaterialRows(library,[],media,{classProfile:{...next,id:'absent'}}),/다시 열어/);
});

test('an explicit filename reconnect resets a display override, and later manual edits can be restored',()=>{
 const library=existingLibrary(),file=new File(['a'],'Storm - SKY-2.MP3');
 const media=new Map([[file,{duration:100,audioInfo:{}}]]);
 const row={teacherId:'tue',trackId:'track',title:'Storm - SKY-2',artist:'Storm',file,titleEdited:false};
 const apply=changes=>mergeMaterialRows(library,[changes],media).library.teachers[0].tracks[0];
 assert.equal(apply(row).title,'Storm - SKY-2');
 assert.equal(apply({...row,file:null,title:'수업용 이름',titleEdited:true}).titleEdited,true);
 assert.equal(apply({teacherId:'tue',trackId:'track',title:'수업용 이름',weeks:[]}).title,'수업용 이름');
 assert.equal(apply(row).titleEdited,undefined);
 assert.equal(library.teachers[0].tracks[0].title,'Storm - SKY-2');
});

test('teacher-prefixed audio uses the clean title while artist and title overrides persist independently',()=>{
 const library=existingLibrary(),teacher=library.teachers[0],file=new File(['audio'],teacher.name+' 음악밴드 강의 노래.mp3');
 const media=new Map([[file,{duration:100,audioInfo:{}}]]),trackId=teacher.tracks[0].id;
 const connect={teacherId:teacher.id,trackId,title:'강의 노래',artist:'음악밴드',titleEdited:false,artistEdited:false,file};
 const apply=row=>mergeMaterialRows(library,[row],media).library.teachers[0].tracks[0];
 const song=apply(connect);
 assert.equal(song.fileName,file.name);assert.equal(song.title,'강의 노래');assert.equal(song.artist,'음악밴드');
 apply({teacherId:teacher.id,trackId,title:'직접 이름',artist:'',titleEdited:true,artistEdited:true});
 apply({teacherId:teacher.id,trackId,title:'직접 이름',weeks:[]});
 assert.equal(song.title,'직접 이름');assert.equal(song.artist,'');assert.equal(song.artistEdited,true);
 apply({teacherId:teacher.id,trackId,title:'강의 노래',artist:'음악밴드',titleEdited:false,artistEdited:false});
 assert.equal(song.titleEdited,undefined);assert.equal(song.artistEdited,undefined);
 apply({teacherId:teacher.id,trackId,title:'강의 노래',artist:'내 가수'});
 apply({teacherId:teacher.id,trackId,title:'강의 노래',weeks:[]});
 assert.equal(song.artist,'내 가수');assert.equal(song.artistEdited,true);
 apply(connect);assert.equal(song.artist,'음악밴드');assert.equal(song.artistEdited,undefined);
});

test('an empty-slot drop appends when another tab has since connected that slot', () => {
  const library=existingLibrary(),original=structuredClone(library.teachers[0].tracks[0]);
  const file=new File(['new audio'],'Drop.webm',{type:'video/webm'});
  const row={teacherId:'tue',trackId:'track',fillIfEmpty:true,title:'Drop',file};
  const result=mergeMaterialRows(library,[row],new Map([[file,{duration:15,audioInfo:{}}]]),{keepSavedRanges:true});
  const songs=result.library.teachers[0].tracks;
  assert.equal(songs[0].fileName,original.fileName);
  assert.deepEqual(songs[0].weeks,original.weeks);
  assert.equal(songs[2].id,result.audio[0].id);
  assert.notEqual(songs[2].id,'track');
  assert.equal(songs[2].fileName,'Drop.webm');
});
