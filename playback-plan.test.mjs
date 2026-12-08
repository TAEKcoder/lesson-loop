import test from 'node:test';
import assert from 'node:assert/strict';
import { effectivePlaybackRange, effectiveLessonStop, effectiveLessonPracticeRange, lessonPracticeParts, lessonPracticeMarkers, nextWarmup, rangesBeyondDuration } from './next/playback-plan.js';

const song = () => ({id:'song',trim:{start:2,end:88},weeks:[{start:0,end:20},{start:20,end:40},{start:40,end:60},{start:60,end:null}]});

test('review plays one continuous source range across overlapping weeks and gaps, then clips to trim',()=>{
 const s={weeks:[{start:4,end:12},{start:9,end:20},{start:30,end:40},{start:42,end:null}]};
 const bounds=(i,mode)=>{const p=effectiveLessonPracticeRange(s,i,50,mode);assert.equal(p.valid,true);return [p.start,p.end];};
 assert.deepEqual(bounds(1,'normal'),[9,20]);assert.deepEqual(bounds(1,'review'),[4,20]);
 assert.deepEqual(bounds(2,'review'),[4,40]);assert.deepEqual(bounds(3,'review'),[4,50]);
 s.trim={start:16,end:25};
 assert.deepEqual(bounds(2,'review'),[16,25]);
 assert.equal(effectiveLessonPracticeRange(s,2,50,'normal').reason,'outside-trim');
 assert.equal(effectiveLessonPracticeRange(s,0,50,'review').reason,'outside-trim');
 s.weeks[0].end=90;assert.equal(effectiveLessonPracticeRange(s,1,50,'review').valid,false);
 assert.equal(effectiveLessonPracticeRange(s,1,50,'normal').valid,true);
});

test('parts use only explicit interior marks and prior saved stops; an unmarked week has no fabricated parts',()=>{
 const s={weeks:[{start:10,end:20,stopMarkers:[20,16,14,10,17],stopAt:16,stopEnabled:false}]};
 const bounds=()=>lessonPracticeParts(s,0,30).map(p=>[p.start,p.end]);
 assert.deepEqual(bounds(),[[10,14],[14,16],[16,17],[17,20]]);
 assert.equal(effectiveLessonStop(s,0,30),null);
 const w=s.weeks[0];w.practiceCuts=[13.125,18.8];w.stopEnabled=true;
 assert.deepEqual(bounds(),[[10,13.125],[13.125,18.8],[18.8,20]]);
 assert.equal(effectiveLessonStop(s,0,30),16);
 assert.equal(effectiveLessonPracticeRange(s,0,30,'part',1).end,18.8);
 s.trim={start:15,end:19.11};
 assert.deepEqual(bounds(),[[15,18.8],[18.8,19.11]]);assert.deepEqual(w.practiceCuts,[13.125,18.8]);
 assert.equal(effectiveLessonPracticeRange(s,0,30,'part',2).valid,false);
 delete s.trim;delete w.practiceCuts;delete w.stopMarkers;
 assert.deepEqual(bounds(),[[10,16],[16,20]]);
 w.practiceCuts=[];assert.deepEqual(bounds(),[]);
 delete w.practiceCuts;delete w.stopAt;assert.deepEqual(bounds(),[]);
 w.end=10.2;w.practiceCuts=[10.1];assert.deepEqual(bounds(),[[10,10.1],[10.1,10.2]]);
 w.end=10.19;assert.deepEqual(bounds(),[]);assert.equal(effectiveLessonPracticeRange(s,0,30,'part').valid,false);
 assert.equal(effectiveLessonPracticeRange(s,0,30).valid,true);
});

test('the repeat end belongs to the selected week only, including review and manual parts; free playback retains the original range',()=>{
 const s=song(), week=s.weeks[1];Object.assign(week,{practiceEnd:34,practiceCuts:[22,24,30,36],practiceDisabledCuts:[24]});
 const bounds=(i,mode,part)=>{const r=effectiveLessonPracticeRange(s,i,100,mode,part);return [r.start,r.end];};
 assert.deepEqual(bounds(1,'normal'),[20,34]);assert.deepEqual(bounds(1,'free'),[20,40]);
 assert.deepEqual(bounds(1,'review'),[2,34]);assert.deepEqual(bounds(2,'review'),[2,60]);
 assert.deepEqual(bounds(1,'part',1),[22,30]);assert.deepEqual(bounds(1,'part',2),[30,34]);
 assert.deepEqual(lessonPracticeMarkers(s,1,100),[
   {time:22,enabled:true},{time:24,enabled:false},{time:30,enabled:true},{time:36,enabled:true}
 ]);
 s.trim={start:25,end:32};assert.deepEqual(bounds(1,'normal'),[25,32]);
 assert.deepEqual(lessonPracticeParts(s,1,100),[{start:25,end:30},{start:30,end:32}]);
 s.trim={start:35,end:38};assert.deepEqual(bounds(1,'normal'),[null,null]);assert.deepEqual(bounds(1,'review'),[null,null]);
 assert.deepEqual(bounds(1,'free'),[35,38]);assert.equal(week.practiceEnd,34);
 delete s.trim;delete week.practiceEnd;
 assert.deepEqual(lessonPracticeParts(s,1,100).at(-1),{start:36,end:40});
 week.practiceDisabledCuts=[...week.practiceCuts];assert.deepEqual(lessonPracticeParts(s,1,100),[]);
 assert.equal(effectiveLessonPracticeRange(s,1,100,'part',0).valid,false);
});

test('trimmed playback uses absolute original timestamps and explicitly reports clipped lesson edges',()=>{
 const track=song(),originalWeeks=structuredClone(track.weeks);
 const first=effectivePlaybackRange(track,'lesson',0,100);
 assert.equal(first.valid,true);assert.equal(first.start,2);assert.equal(first.end,20);assert.equal(first.clipped,true);assert.match(first.warning,/원본/);
 assert.deepEqual(effectivePlaybackRange(track,'lesson',1,100),{valid:true,start:20,end:40,warning:'',reason:null,trimmed:true,clipped:false});
 const final=effectivePlaybackRange(track,'lesson',3,100);assert.equal(final.start,60);assert.equal(final.end,88);assert.equal(final.clipped,true);
 assert.deepEqual(track.weeks,originalWeeks);
 assert.deepEqual(effectivePlaybackRange(track,'warmup',0,100),{valid:true,start:2,end:88,warning:'',reason:null,trimmed:true,clipped:false});
});

test('untrimmed old tracks play original ranges, including an open-ended final week',()=>{
 const track=song();delete track.trim;
 const warmup=effectivePlaybackRange(track,'warmup',0,100);
 assert.equal(warmup.start,0);assert.equal(warmup.end,100);assert.equal(warmup.trimmed,false);
 const lesson=effectivePlaybackRange(track,'lesson',3,100);assert.equal(lesson.start,60);assert.equal(lesson.end,100);
});

test('invalid, out-of-source, and nonoverlapping ranges produce a warning and no playable bounds',()=>{
 for(const trim of [null,{start:-1,end:30},{start:30,end:20},{start:0,end:101},{start:100,end:null},{start:2,end:2.01},{start:99.905,end:100.005}]){
  const track=song();track.trim=trim;
  const result=effectivePlaybackRange(track,'lesson',0,100);
  assert.equal(result.valid,false);assert.equal(result.start,null);assert.equal(result.end,null);assert.ok(result.warning);
 }
 const track=song();track.trim={start:40,end:60};
 assert.equal(effectivePlaybackRange(track,'lesson',0,100).reason,'outside-trim');
 track.weeks[1]={start:20,end:200};assert.equal(effectivePlaybackRange(track,'lesson',1,100).reason,'invalid-week');
 assert.equal(effectivePlaybackRange(song(),'lesson',9,100).valid,false);
 assert.equal(effectivePlaybackRange(song(),'warmup',0,NaN).valid,false);
});

const playlist=()=>({warmupTracks:[{id:'a',hasAudio:true},{id:'missing'},{id:'b',hasAudio:true},{id:'c',hasAudio:true}],settings:{warmupAutoNext:true,warmupListRepeat:false}});

test('warmup traversal follows saved order, skips missing audio, and stops at either list end',()=>{
 const library=playlist();
 assert.equal(nextWarmup(library,'a').id,'b');
 assert.equal(nextWarmup(library,'c',-1).id,'b');
 assert.equal(nextWarmup(library,'c'),null);assert.equal(nextWarmup(library,'a',-1),null);
 assert.equal(nextWarmup(library,'unknown').id,'a');assert.equal(nextWarmup(library,'unknown','previous').id,'c');
 library.settings.warmupAutoNext=false;
 assert.equal(nextWarmup(library,'a').id,'b','manual navigation works when auto-next is off');
});

test('list repeat wraps, skips disconnected tracks, and intentionally repeats a sole connected track',()=>{
 const library=playlist();library.settings.warmupListRepeat=true;
 assert.equal(nextWarmup(library,'c').id,'a');assert.equal(nextWarmup(library,'a',-1).id,'c');
 assert.equal(nextWarmup(library,'a',1,{connectedIds:new Set(['a'])}).id,'a');
 assert.equal(nextWarmup(library,'a',1,{connectedIds:['missing','c']}).id,'missing','live audio ids override stale flags');
 assert.equal(nextWarmup({warmupTracks:[{id:'a',hasAudio:true}],settings:{warmupListRepeat:true}},'a').id,'a');
 assert.equal(nextWarmup({warmupTracks:[{id:'a',hasAudio:true}],settings:{warmupListRepeat:false}},'a'),null);
 assert.equal(nextWarmup({warmupTracks:[]},'a'),null);
 assert.equal(nextWarmup(library,'a',0),null);
});

test('a stopping cue is opt-in per week and must fit both the week and the current trim',()=>{
 const track={weeks:[{start:0,end:12},{start:5,end:18,stopAt:10,stopEnabled:true},{start:8,end:null,stopAt:14,stopEnabled:false}],trim:{start:7,end:16}};
 assert.equal(effectiveLessonStop(track,0,25),null);
 assert.equal(effectiveLessonStop(track,1,25),10);
 assert.equal(effectiveLessonStop(track,2,25),null);
 for(const stopAt of [undefined,NaN,'10',6,7,7.09,16.1,30]){
   track.weeks[1].stopAt=stopAt;assert.equal(effectiveLessonStop(track,1,25),null);
 }
 for(const stopAt of [7.1,16]){
   track.weeks[1].stopAt=stopAt;assert.equal(effectiveLessonStop(track,1,25),stopAt);
 }
 track.weeks[1].end=12;assert.equal(effectiveLessonStop(track,1,25),null);
 track.trim.end=null;assert.equal(effectiveLessonStop(track,2,9),null);
});

test('a shorter replacement lists the week ranges and trim it would not reach',()=>{
 const track=song();
 assert.deepEqual(rangesBeyondDuration(track,100),[]);
 // 50 s ends inside week 3 (40–60) and before week 4 starts; the trim end (88) is also past it.
 assert.deepEqual(rangesBeyondDuration(track,50),['3주차','4주차','앞뒤 자르기']);
 // An open-ended week only fails when its start is past the new end.
 assert.deepEqual(rangesBeyondDuration({weeks:[{start:0,end:null}],trim:{start:0,end:null}},10),[]);
 assert.deepEqual(rangesBeyondDuration({weeks:[{start:30,end:null}],trim:{start:0,end:null}},10),['1주차']);
});

test('warmup songs are checked only for their trim when the audio is replaced',()=>{
 assert.deepEqual(rangesBeyondDuration({trim:{start:5,end:80}},60,{warmup:true}),['앞뒤 자르기']);
 assert.deepEqual(rangesBeyondDuration({trim:{start:0,end:null}},60,{warmup:true}),[]);
});
