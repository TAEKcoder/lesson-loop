import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLibrary, allLibraryTracks, getTrackVolumePercent, validateBackup, repairFilenameTitles, readWeekRecords, parseWeekRecord, readTrackSource, sameSourceRecording } from './next/library-model.js';
import { artworkIdentity } from './next/track-identity.js';

const lesson = () => ({id:'song',title:'수업곡',weeks:Array.from({length:4},(_,i)=>({start:i*10,end:(i+1)*10}))});
const legacy = () => ({version:1,selectedTeacher:'teacher',selectedTrack:'song',selectedWeek:2,
 settings:{rate:.8,volume:0,fade:2,repeat:true},teachers:[{id:'teacher',name:'쏠라',schedule:'화요일',tracks:[lesson()]}]});
const backup = library => ({type:'lessonloop-backup',version:1,library,audio:[]});
const audio = id => ({id,data:'data:audio/mpeg;base64,YXVkaW8=',type:'audio/mpeg',name:'음원.mp3'});

test('absolute practice cuts round-trip in both backup forms even beyond a temporary trim',()=>{
  const lib=legacy(), song=lib.teachers[0].tracks[0];
  const week=song.weeks[0];Object.assign(week,{practiceCuts:[2,3.3,6.25,9],practiceEnd:7,practiceDisabledCuts:[2,9],stopEnabled:false});song.trim={start:5,end:20};
  for(const audioEntries of [[],[audio('song')]]){
    const b=JSON.parse(JSON.stringify({...backup(lib),audio:audioEntries}));
    const restored=normalizeLibrary(validateBackup(b).library);
    const saved=restored.teachers[0].tracks[0].weeks[0];assert.deepEqual(saved.practiceCuts,[2,3.3,6.25,9]);
    assert.equal(saved.practiceEnd,7);assert.deepEqual(saved.practiceDisabledCuts,[2,9]);
  }
  for(const invalid of [[0],[10],[1,1],[2,1],[1,1.05],[9.95],['1'],{},null]){
    song.weeks[0].practiceCuts=invalid;assert.throws(()=>validateBackup(backup(lib)),/파트/);
  }
  week.practiceCuts=[2,9];
  for(const invalid of [null,7,[8],[2,2],['9']]){
    week.practiceDisabledCuts=invalid;assert.throws(()=>validateBackup(backup(lib)),/마커/);
  }
  delete week.practiceDisabledCuts;week.practiceCuts=[];assert.doesNotThrow(()=>validateBackup(backup(lib)));
  for(const invalid of [0,.05,10.1,NaN,null,'6']){
    week.practiceEnd=invalid;assert.throws(()=>validateBackup(backup(lib)),/끝점/);
  }
  delete week.practiceEnd;delete week.practiceCuts;assert.doesNotThrow(()=>validateBackup(backup(lib)));
  Object.assign(week,{start:3,practiceCuts:[2,8],practiceDisabledCuts:[2,8],practiceEnd:2.5});
  normalizeLibrary(lib);assert.deepEqual(week.practiceCuts,[8]);assert.deepEqual(week.practiceDisabledCuts,[8]);assert.equal(week.practiceEnd,undefined);
});

test('source credits follow each recording through settings and full backups', () => {
  const original = legacy();
  Object.assign(original.teachers[0].tracks[0], {sourceCredit:'작곡가 · CC BY', sourceUrl:'https://artist.example/work', recordingId:'studio'});
  original.warmupTracks = [{id:'warm',title:'준비',sourceCredit:'연주자'}];
  const snapshot = backup(original);
  for (const audioEntries of [[], [audio('song'), audio('warm')]]) {
    snapshot.audio = audioEntries;
    const restored = normalizeLibrary(validateBackup(JSON.parse(JSON.stringify(snapshot))).library);
    assert.deepEqual(allLibraryTracks(restored).map(readTrackSource), [
      {sourceUrl:'https://artist.example/work',sourceCredit:'작곡가 · CC BY'},
      {sourceUrl:'',sourceCredit:'연주자'}
    ]);
  }
  assert.deepEqual(readTrackSource(lesson()),{sourceUrl:'',sourceCredit:''});
  for(const invalid of ['javascript:alert(1)','//artist.example/x','https://pw@example.com/x','https://example.org\\@example.com/x',42]){
    original.warmupTracks[0].sourceUrl=invalid;
    assert.throws(()=>validateBackup(snapshot), /원본 링크/);
  }
  original.warmupTracks[0].sourceUrl='';
  original.warmupTracks[0].sourceCredit={};
  assert.throws(()=>validateBackup(snapshot),/출처/);
});

test('settings-only restore identifies the actual recording under a reused track ID', () => {
  const saved={id:'track',recordingId:'first',fileName:'연습곡.mp3',duration:32};
  assert.equal(sameSourceRecording(saved,{...saved,recordingId:'replacement'}),false);
  assert.equal(sameSourceRecording(saved,{...saved,fileName:'이름수정.mp3'}),true);
  assert.equal(sameSourceRecording(saved,{fileName:saved.fileName.normalize('NFD'),duration:32.002}),true);
  assert.equal(sameSourceRecording(saved,{fileName:saved.fileName,duration:27}),false);
});

test('track levels round-trip per recording, including zero, independently of the master', () => {
  const library = legacy();
  const song = library.teachers[0].tracks[0];
  library.warmupTracks = [{id:'warm',title:'준비운동',volumePercent:0}];
  assert.equal(getTrackVolumePercent(song),100);
  song.volumePercent = 67;
  const restored = normalizeLibrary(validateBackup(JSON.parse(JSON.stringify(backup(library)))).library);
  assert.deepEqual(allLibraryTracks(restored).map(getTrackVolumePercent),[67,0]);
  assert.equal(restored.settings.volume,0);
  for (const invalid of [-1,101,'44',null,50.5]) {
    song.volumePercent = invalid;
    assert.throws(() => validateBackup(backup(library)),/곡 음량/);
    assert.equal(getTrackVolumePercent(normalizeLibrary(library).teachers[0].tracks[0]),100);
  }
});

test('week records distinguish absent counts from zero, preserve notes, and validate local calendar dates',()=>{
 const empty={date:'',attendance:'',memo:''};
 assert.equal(parseWeekRecord(empty),null);
 const record=parseWeekRecord({date:'2028-02-29',attendance:'00',memo:'준비\n  다음 시간'});
 assert.deepEqual(record,{date:'2028-02-29',attendance:0,memo:'준비\n  다음 시간'});
 assert.deepEqual(parseWeekRecord({...empty,memo:'안무'}),{date:'',attendance:null,memo:'안무'});
 for(const date of ['2026-02-29','2026-04-31','0000-01-01','26-1-1']) {
  assert.throws(()=>parseWeekRecord({...empty,date}),/날짜/);
 }
 for(const attendance of ['3.2','-1','1e2','NaN','9007199254740992']) {
  assert.throws(()=>parseWeekRecord({...empty,attendance}),/참석/);
 }
});

test('teacher records survive backups independently of songs; legacy libraries need no migration',()=>{
 const original=legacy(),teacher=original.teachers[0];
 assert.deepEqual(readWeekRecords(teacher),[null,null,null,null]);
 assert.equal(Object.hasOwn(teacher,'weekRecords'),false);
 teacher.tracks=[];
 const record={date:'2026-11-30',attendance:null,memo:'추가 연습'};
 teacher.weekRecords=[null,record,null,null];
 const saved=validateBackup(JSON.parse(JSON.stringify(backup(original))));
 const restored=normalizeLibrary(saved.library).teachers[0];
 const draft=readWeekRecords(restored);
 assert.deepEqual(draft,teacher.weekRecords);
 draft[1].memo='취소할 수정';
 assert.equal(restored.weekRecords[1].memo,record.memo);
 for(const records of [{},[],[null,null,null],[null,null,null,{...record,date:'2026-11-31'}],
    [null,null,null,{...record,attendance:'0'}],[null,null,null,{...record,memo:42}]]) {
  restored.weekRecords=records;
  assert.throws(()=>validateBackup(saved),/주차별 수업 기록/);
 }
});

test('legacy migration preserves lesson references, ranges and preferences while resetting original speed', () => {
 const library=legacy(),teachers=library.teachers,track=library.teachers[0].tracks[0],weeks=structuredClone(track.weeks);
 assert.equal(normalizeLibrary(library),library);
 assert.equal(library.teachers,teachers);
 assert.equal(library.teachers[0].tracks[0],track);
 assert.deepEqual(track.weeks,weeks);
 assert.equal(library.selectedTrack,'song');assert.equal(library.selectedWeek,2);
 assert.deepEqual(library.settings,{rate:1,volume:0,fade:2,repeat:false,warmupRepeat:false,warmupAutoNext:true,warmupListRepeat:false,outputGainDb:0});
 assert.deepEqual(track.trim,{start:0,end:null});
 assert.deepEqual(library.warmupTracks,[]);assert.equal(library.selectedWarmupTrack,null);assert.equal(library.playbackMode,'lesson');
});

test('opening or restoring a class defaults to playing through its weekly end without changing warmup preferences',()=>{
 for (const previous of [undefined,false,true]) {
  const saved=legacy();
  saved.settings.repeat=previous;
  saved.settings.warmupRepeat=true;
  saved.settings.warmupAutoNext=false;
  const library=normalizeLibrary(validateBackup(backup(saved)).library);
  assert.equal(library.settings.repeat,false);
  assert.equal(library.settings.warmupRepeat,true);
  assert.equal(library.settings.warmupAutoNext,false);
 }
});

test('warmup selection and repeat survive migration but reopening resets a saved slow speed', () => {
 const library=legacy();library.warmupTracks=[{id:'warm1',title:'준비운동 1'},{id:'warm2',title:'준비운동 2'}];
 library.playbackMode='warmup';library.selectedWarmupTrack='warm2';library.settings.warmupRepeat=true;
 normalizeLibrary(library);
 assert.equal(library.selectedWarmupTrack,'warm2');assert.equal(library.playbackMode,'warmup');
 assert.equal(library.settings.warmupRepeat,true);assert.equal(library.settings.rate,1);
 library.selectedWarmupTrack='missing';library.settings.rate=.8;
 normalizeLibrary(library);
 assert.equal(library.selectedWarmupTrack,'warm1');assert.equal(library.settings.rate,1);
});

test('warmup tracks without weekly ranges join backups and the flattened audio list', () => {
 const library=legacy(),warmup={id:'warm',title:'준비운동',artist:'Artist'};
 library.warmupTracks=[warmup];const value=backup(library);value.audio=[audio('song'),audio('warm')];
 assert.equal(validateBackup(value),value);
 assert.deepEqual(allLibraryTracks(library),[library.teachers[0].tracks[0],warmup]);
 assert.equal('weeks' in warmup,false);
 assert.equal(validateBackup(backup(legacy())).library.settings.rate,.8,'validation alone does not mutate backups');
});

test('backup audio must reference song IDs and cannot collide across lesson and warmup tracks', () => {
 const teacherAudio=backup(legacy());teacherAudio.audio=[audio('teacher')];
 assert.throws(()=>validateBackup(teacherAudio),/음원 데이터/);
 const collision=backup(legacy());collision.library.warmupTracks=[{id:'song',title:'준비운동'}];
 assert.throws(()=>validateBackup(collision),/준비운동곡/);
 const duplicateAudio=backup(legacy());duplicateAudio.audio=[audio('song'),audio('song')];
 assert.throws(()=>validateBackup(duplicateAudio),/음원 데이터/);
 const teacherCollision=backup(legacy());teacherCollision.library.warmupTracks=[{id:'teacher',title:'준비운동'}];
 assert.throws(()=>validateBackup(teacherCollision),/준비운동곡/);
});

test('malformed warmup records and lesson ranges fail validation before restoration', () => {
 for(const warmupTracks of [null,{},[{id:'warm',title:7}],[{id:' ',title:'준비운동'}]]) {
  const value=backup(legacy());value.library.warmupTracks=warmupTracks;
  assert.throws(()=>validateBackup(value),/준비운동곡/);
 }
 const invalidRange=backup(legacy());invalidRange.library.teachers[0].tracks[0].weeks[0].end=0;
 assert.throws(()=>validateBackup(invalidRange),/주차 구간/);
 assert.deepEqual(allLibraryTracks({warmupTracks:[{id:'warm'}]}),[{id:'warm'}]);
});


test('optional output correction preserves a chosen value, defaults off, and never unmutes the library',()=>{
 const library=legacy();library.settings.outputGainDb=2;normalizeLibrary(library);
 assert.equal(library.settings.outputGainDb,2);assert.equal(library.settings.volume,0);
 for(const value of [undefined,NaN,-1,8,'invalid']){library.settings.outputGainDb=value;normalizeLibrary(library);assert.equal(library.settings.outputGainDb,0);assert.equal(library.settings.volume,0);}
});

test('track trims migrate additively without shifting source-relative lesson times or saved warmup preferences',()=>{
 const library=legacy(),song=library.teachers[0].tracks[0],sourceWeeks=structuredClone(song.weeks);
 song.trim={start:2.5,end:38};library.warmupTracks=[{id:'warm',title:'Warmup'}];
 library.settings.warmupAutoNext=false;library.settings.warmupListRepeat=true;
 normalizeLibrary(library);
 assert.deepEqual(song.trim,{start:2.5,end:38});assert.deepEqual(song.weeks,sourceWeeks);
 assert.deepEqual(library.warmupTracks[0].trim,{start:0,end:null});
 assert.equal(library.settings.warmupAutoNext,false);assert.equal(library.settings.warmupListRepeat,true);
 assert.equal(validateBackup(backup(library)).library,library);
});

test('backup validation rejects malformed trim metadata without removing old backup compatibility',()=>{
 assert.doesNotThrow(()=>validateBackup(backup(legacy())));
 for(const trim of [null,[],{start:-1,end:null},{start:'1',end:2},{start:3,end:2},{start:0,end:Infinity},{start:1,end:1.01}]){
  const library=legacy();library.teachers[0].tracks[0].trim=trim;
  assert.throws(()=>validateBackup(backup(library)),/다듬기/);
 }
 const library=legacy();library.teachers[0].tracks[0].trim={start:-1,end:30};normalizeLibrary(library);
 assert.equal(library.teachers[0].tracks[0].trim.start,-1,'malformed persisted trims stay visible for a user correction');
 const precise=legacy();precise.teachers[0].tracks[0].trim={start:5,end:5.1};
 assert.doesNotThrow(()=>validateBackup(backup(precise)),'a decimal 100ms trim should survive floating-point rounding');
});

test('weekly stop points survive backup/restore and flags are validated before saving', () => {
 const value=backup(legacy());
 const week=value.library.teachers[0].tracks[0].weeks[0];
 Object.assign(week,{start:3,end:7,stopEnabled:true,stopAt:5.25});
 assert.equal(validateBackup(value),value);
 const saved=normalizeLibrary(structuredClone(value.library)).teachers[0].tracks[0].weeks[0];
 assert.deepEqual(saved,{...week,stopMarkers:[5.25]});
 week.stopEnabled=false;
 assert.equal(validateBackup(value),value);
 for (const bad of [{stopEnabled:true,stopAt:null},{stopAt:3},{stopAt:8},{stopAt:'4'},{stopEnabled:'false'}]) {
   const invalid=structuredClone(value);
   Object.assign(invalid.library.teachers[0].tracks[0].weeks[0],bad);
   assert.throws(()=>validateBackup(invalid),/자동 정지/);
 }
});

test('older connected songs and warmups display the original filename while deliberate display titles persist',()=>{
 const library=legacy(), song=library.teachers[0].tracks[0];
 song.fileName='차분한 곡 - First Mix.V2.MP3';song.title='이전 태그 제목';
 library.warmupTracks=[{id:'warm',title:'이전 준비운동곡',fileName:'WARM UP.WAV'}];
 normalizeLibrary(library);
 assert.equal(song.title,'차분한 곡 - First Mix.V2');assert.equal(library.warmupTracks[0].title,'WARM UP');
 song.title='직접 입력';song.titleEdited=true;
 assert.equal(normalizeLibrary(library).teachers[0].tracks[0].title,'직접 입력');
});

test('1.6.3 teacher-prefixed literal stems migrate on reopen and survive subsequent teacher renames',()=>{
 const library=legacy(),teacher=library.teachers[0],song=teacher.tracks[0];
 teacher.name='다슬';song.fileName='다슬 달빛프로젝트 새벽노래.wav';song.title='다슬 달빛프로젝트 새벽노래';song.artist='';
 normalizeLibrary(library);
 assert.equal(song.title,'새벽노래');assert.equal(song.artist,'달빛프로젝트');assert.equal(song.fileTeacher,'다슬');
 teacher.name='다슬 댄스';normalizeLibrary(library);
 assert.equal(song.title,'새벽노래');assert.equal(song.artist,'달빛프로젝트');assert.equal(song.fileName,'다슬 달빛프로젝트 새벽노래.wav');
});

test('a migration preserves manual artist/title, including silent blank overrides and 1.6.3 artist-only edits',()=>{
 const library=legacy(),teacher=library.teachers[0];teacher.name='바다';const filename='바다 새벽밴드 은빛길.mp3';
 const songs=teacher.tracks=[
  {...lesson(),title:'바다 새벽밴드 은빛길',artist:'직접 쓴 가수',fileName:filename},
  {...lesson(),title:'바다 새벽밴드 은빛길',artist:'',artistEdited:true,fileName:filename},
  {...lesson(),title:'연습용 이름',titleEdited:true,artist:'내 가수',artistEdited:true,fileName:filename},
  {...lesson(),title:'바다 달빛 밴드 - 강',artist:'바다 달빛 밴드',fileName:'바다 달빛 밴드 - 강.mp3'}
 ];
 normalizeLibrary(library);normalizeLibrary(library);
 assert.deepEqual(songs.map(s=>[s.title,s.artist]),[['은빛길','직접 쓴 가수'],['은빛길',''],['연습용 이름','내 가수'],['강','달빛 밴드']]);
});

test('repairs 1.6.4 compact artist/title pairs on reopen while retaining media, week data, and independent edits',()=>{
 const library=legacy(),teacher=library.teachers[0];
 teacher.name='다슬';
 const fileName='다슬-ALLDAY-PROJECT-DO-IT-LIKE-THIS.mp3'.normalize('NFD');
 const previous={...lesson(),title:'THIS',artist:'ALLDAY PROJECT DO IT LIKE',fileName,hasAudio:true};
 const songs=teacher.tracks=[
  structuredClone(previous),
  {...structuredClone(previous),title:'안무 연습',titleEdited:true},
  {...structuredClone(previous),artist:'내가 입력한 가수',artistEdited:true},
  {...structuredClone(previous),fileName:undefined,expectedFile:fileName},
  {...structuredClone(previous),fileTeacher:teacher.name,artist:'보존할 가수'}
 ];
 assert.equal(repairFilenameTitles(library),true);
 assert.deepEqual(songs.map(s=>[s.title,s.artist]),[
  ['DO IT LIKE THIS','ALLDAY PROJECT'],['안무 연습','ALLDAY PROJECT'],
  ['DO IT LIKE THIS','내가 입력한 가수'],['DO IT LIKE THIS','ALLDAY PROJECT'],
  ['DO IT LIKE THIS','보존할 가수']
 ]);
 assert.ok(songs.every(s=>s.id===previous.id && s.fileName===fileName && s.hasAudio));
 assert.deepEqual(songs[0].weeks,previous.weeks);
 assert.equal(repairFilenameTitles(library),false);
 assert.deepEqual(artworkIdentity(songs[1],fileName,teacher.name),{title:'안무 연습',artist:'ALLDAY PROJECT'});
 assert.deepEqual(artworkIdentity(songs[2],fileName,teacher.name),{title:'DO IT LIKE THIS',artist:'내가 입력한 가수'});
 assert.deepEqual(artworkIdentity({artist:'',artistEdited:true},fileName,teacher.name),{title:'DO IT LIKE THIS',artist:''});
});

test('only a filename-confirmed tag pair from the original source disambiguates further compact filenames',()=>{
 const library=legacy(),teacher=library.teachers[0];teacher.name='하늘';
 const fileName='하늘-NORTH-STUDIO-THE-FIRST-FLIGHT.mp3';
 const tags={title:'THE FIRST FLIGHT',artist:'NORTH STUDIO'};
 const song=teacher.tracks[0];Object.assign(song,{fileName,fileTags:tags,title:'FLIGHT',artist:'NORTH STUDIO THE FIRST'});
 assert.equal(repairFilenameTitles(library),true);
 assert.equal(song.title,tags.title);assert.equal(song.artist,tags.artist);
 assert.deepEqual(artworkIdentity(song,fileName,teacher.name),tags);
 assert.equal(repairFilenameTitles(library),false);
 song.fileTags={title:'unrelated',artist:'someone'};
 assert.notDeepEqual(artworkIdentity(song,fileName,teacher.name),song.fileTags);
});

test('old lesson repeat does not enable week-only playback; new choices round-trip per teacher',()=>{
 const library=legacy();
 const [owner]=library.teachers;
 owner.weekRepeat=true;
 library.settings.warmupRepeat=true;
 assert.equal(normalizeLibrary(library).teachers[0].weekOnly===true,false);
 owner.weekOnly=true;
 library.teachers.push({id:'other',name:'다른 수업',tracks:[],weekOnly:false});
 const restored=normalizeLibrary(validateBackup(backup(structuredClone(library))).library);
 assert.deepEqual(restored.teachers.map(t=>t.weekOnly),[true,false]);
 assert.equal(restored.settings.warmupRepeat,true);
 owner.weekOnly='true';
 assert.throws(()=>validateBackup(backup(library)));
});

test('teacher repeat choices and warmup repeat settings survive backup and reopening independently',()=>{
 const library=legacy(), other={id:'other-teacher',name:'다른 수업',schedule:'',tracks:[]};
 library.teachers[0].weekRepeat=true;
 library.teachers.push(other);
 library.settings.warmupListRepeat=true;library.settings.warmupAutoNext=true;
 const restored=normalizeLibrary(validateBackup(backup(structuredClone(library))).library);
 assert.equal(restored.teachers[0].weekRepeat,true);
 assert.equal(restored.teachers[1].weekRepeat===true,false);
 assert.equal(restored.settings.warmupListRepeat,true);
 restored.teachers[0].weekRepeat=false;
 assert.equal(normalizeLibrary(restored).teachers[0].weekRepeat,false);
 other.weekRepeat='yes';
 assert.throws(()=>validateBackup(backup(library)));
});
