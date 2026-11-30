import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLessonText, matchLessonAudio } from './next/classify-materials.js';

test('separates teachers, source times, overlaps and numbers in chat notes', () => {
  const rows=parseLessonText([
    '가온 화요일 7시', '새벽밴드 - 노을', '1주차 0:00 ~ 0:30', '2주차 0:30 ~ 0:44  15',
    '3주차 0:44 ~ 0:59', '4주차 0:59 ~ 1:14', '', '다온 화요일 8시', '밤소리 - 기타',
    '1/ 0:00~0:18', '2/ 0:13~0:35 31', '3/ 0:30~0:52 37 채팅 확인', '4/ 0:47~1:01',
    '하람 월요일 8시','SIX - A','1주차 1:24~1:43','2주차 1:43~2:01  27','3주차 2:01~2:20 33','4주차 2:20~2:39  28'
  ].join('\n'));
  assert.deepEqual(rows.map(r=>[r.teacher,r.schedule,r.artist,r.title]),[
    ['가온','화요일 7시','새벽밴드','노을'],['다온','화요일 8시','밤소리','기타'],['하람','월요일 8시','SIX','A']
  ]);
  assert.deepEqual(rows.map(r=>r.weeks.map(w=>[w.start,w.end])),[
    [[0,30],[30,44],[44,59],[59,74]],[[0,18],[13,35],[30,52],[47,61]],[[84,103],[103,121],[121,140],[140,159]]
  ]);
});

test('preserves empty or conflicting fields for review instead of inventing dates and ranges',()=>{
  const rows=parseLessonText('가온쌤\n곡명: Slow Waves\n2주차 00:03~00:08\n2주차 00:03~00:09\n3주차 00:18~00:10\n4주차 00:78~01:43');
  assert.deepEqual(rows,[{teacher:'가온',schedule:'',title:'Slow Waves',artist:'',weeks:[null,null,null,null]}]);
  assert.deepEqual(parseLessonText('오늘도 수고 많으셨어요!'),[]);
  const [partial]=parseLessonText('3/ 0:30~0:52');
  assert.equal(partial.teacher,'');
  assert.deepEqual(partial.weeks,[null,null,{start:30,end:52},null]);
});

test('reads multi-line OCR, spaced markers, fullwidth characters and duplicate agreeing ranges',()=>{
  const [row]=parseLessonText('[전달] [오후 3:40] 담당 선생님: 여름\n수업곡: City Band – Sun-Kiss\n①\nＯ：00 〜 0：18\n제 2 주 차 00:15.5-0:31.25\nWeek 3 1:00 - 1:22\nWeek 3 1:00 - 1:22\n④ 2:00~2:09');
  assert.deepEqual([row.teacher,row.artist,row.title],['여름','City Band','Sun-Kiss']);
  assert.deepEqual(row.weeks,[{start:0,end:18},{start:15.5,end:31.25},{start:60,end:82},{start:120,end:129}]);
});

test('groups multiple weeks on one line, leaving a missing endpoint for review',()=>{
  const [row]=parseLessonText('선생님: 해솔\n1주차 0:00~0:13 2주차 0:12~0:29 3주차 0:19~ 4주차 0:52~1:01');
  assert.deepEqual(row.weeks,[{start:0,end:13},{start:12,end:29},null,{start:52,end:61}]);
});

test('bilingual filenames can match a unique teacher, while conflicts require review',()=>{
  const lesson={teacher:'다온',artist:'밤소리',title:'기타'};
  const files=['가온-SunSet.WAV','다온-night-sound-guitar.MP3'];
  assert.equal(matchLessonAudio(lesson,files).index,1);
  assert.equal(matchLessonAudio(lesson,files).reason,'teacher-prefix');
  assert.equal(matchLessonAudio(lesson,[...files,'다온-night-sound-piano.mp3']).index,null);
  assert.equal(matchLessonAudio(lesson,['다온-밤소리-피아노.mp3']).index,null);
  assert.equal(matchLessonAudio(lesson,['다른곡.mp3']).index,null);
});

test('known filenames and artist/title tokens match independently of punctuation and case',()=>{
  const song={title:'빛',artist:'별',expectedFile:'가온-Star-StarLight.mp3'};
  const library={teachers:[{name:'가온',tracks:[song]}]};
  assert.equal(matchLessonAudio({teacher:'가온',artist:'별',title:'빛'},[{name:'가온-Star-StarLight.FLAC'.normalize('NFD')}],library).reason,'file');
  assert.equal(matchLessonAudio({artist:'SIX',title:'A'},['SIX-Again.mp3','SIX-A.mp3']).index,1);
  assert.equal(matchLessonAudio({artist:'SIX',title:'A'},['SIX-Again.mp3']).index,null);
  assert.equal(matchLessonAudio({artist:'D.O.',title:'Free Style'},['D O Free-Style.wav']).index,0);
});

test('equally ranked files, even duplicate expected filenames, are displayed as ambiguous',()=>{
  const lesson={artist:'Loop Lab',title:'Moonlight',fileName:'moon.wav'};
  assert.deepEqual(matchLessonAudio(lesson,[{name:'moon.wav'},{name:'MOON.WAV'}]),
    {index:null,reason:null,candidates:[0,1]});
  assert.equal(matchLessonAudio(lesson,['LoopLab-Moonlight.wav','LoopLab-Moonlight.flac']).index,null);
});

test('explicit warmup headings route multiple songs to the shared queue even after a lesson',()=>{
  const rows=parseLessonText('해솔 수요일 6시\n별 - 빛\n1주차 0:00~0:10\n준비운동곡: Moon Band - City Lights\nStar Duo - Twilight\n다솔쌤\n새벽 - 여름\n1주차 0:00~0:08');
  assert.deepEqual(rows.map(r=>[r.kind||'lesson',r.teacher,r.artist,r.title]),[
    ['lesson','해솔','별','빛'],['warmup','','Moon Band','City Lights'],['warmup','','Star Duo','Twilight'],['lesson','다솔','새벽','여름']
  ]);
});

test('does not drop a bare source timestamp when OCR breaks an interval across lines',()=>{
  const [row]=parseLessonText('1주차\n0:20\n~\n0:45');
  assert.deepEqual(row.weeks[0],{start:20,end:45});
});

test('an alternate arrangement or unrelated artist is suggested for review, not preselected',()=>{
  const song={artist:'Silver',title:'Orbit'};
  assert.equal(matchLessonAudio(song,['Another Artist - Orbit.mp3']).index,null);
  assert.equal(matchLessonAudio(song,['Silver-Orbit (Instrumental).flac']).index,null);
  assert.equal(matchLessonAudio(song,['Silver - Orbit.mp3','Silver-Orbit (Remix).wav']).index,0);
  assert.equal(matchLessonAudio(song,['Orbit.mp3']).index,0);
});

test('identifies four consecutive unnumbered OCR ranges and flags positional assignment',()=>{
  const header='누리 화요일 7시\n마루 - Slow Dance\n';
  const ranges=['주차 0:00 ~ 0:02','주차 0:02 ~ 0:05','주차 0:05 ~ 0:08','주차 0:08 ~ 0:10'];
  const [row]=parseLessonText(header+ranges.join('\n'));
  assert.equal(row.inferredWeekOrder,true);
  assert.deepEqual(row.weeks.map(w=>[w.start,w.end]),[[0,2],[2,5],[5,8],[8,10]]);
  for (const batch of [ranges.slice(1),[...ranges,ranges[0]],[ranges[0],'직전 내용 확인',...ranges.slice(1)]]) {
    assert.equal(parseLessonText(header+batch.join('\n'))[0].inferredWeekOrder,undefined);
  }
  assert.equal(parseLessonText(ranges.join('\n'))[0].inferredWeekOrder,undefined);
  const mixed=parseLessonText(header+'1'+ranges.join('\n'))[0];
  assert.deepEqual(mixed.weeks,[{start:0,end:2},null,null,null]);
});

test('keeps all OCR weekday schedules together for the sidebar weekday groups',()=>{
  for(const schedule of ['월·수·금 19시','화요일 19:00 / 목요일 20:00','매주화목반 오후 7시 반']){
    const [row]=parseLessonText('누리 '+schedule+'\n마루 - 바람\n1주차 0:00~0:15');
    assert.equal(row.teacher,'누리');
    assert.equal(row.schedule,schedule);
  }
});

test('remembered aliases resolve two bilingual tracks by the same teacher',()=>{
  const library={teachers:[{name:'하온',tracks:[
    {title:'푸른빛',artist:'아침',fileName:'하온-Morning-BlueLight.mp3'},
    {title:'여름밤',artist:'마루',fileName:'하온-Maru-SummerNight.mp3'}
  ]}]};
  const files=library.teachers[0].tracks.map(t=>t.fileName);
  assert.equal(matchLessonAudio({teacher:'하온',title:'여름밤',artist:'마루'},files,library).index,1);
  assert.equal(matchLessonAudio({teacher:'하온',title:'신곡',artist:'도담'},files,library).index,null);
});
