import assert from 'node:assert/strict';
import test from 'node:test';
import { readTrackIdentity, trackFileTitle, coverFileIdentity, matchedFilenameTags } from './next/track-identity.js';

const ascii = (s) => Buffer.from(s,'latin1');
const utf8 = (s) => Buffer.from(s,'utf8');
const concat = (...data) => Buffer.concat(data);
function number(value, little=false) {
  const out=Buffer.alloc(4);
  if (little) out.writeUInt32LE(value); else out.writeUInt32BE(value);
  return out;
}
function syncNumber(value) {
  return Buffer.from([value>>>21&127,value>>>14&127,value>>>7&127,value&127]);
}
const file = (name,...parts) => new File(parts,name);

test('a matched teacher prefix yields a clean title for display and lookup; unprefixed display names keep their literal spelling', async () => {
  for (const [name,teacher,title,artist] of [
    ['하늘-달빛 밴드 - 별의 길.flac','하늘','별의 길','달빛 밴드'],
    ['해솔-CITY-COLLECTIVE-MOON.mp3','해솔','MOON','CITY COLLECTIVE'],
    ['TUIDE-SUN-KISS.mp3','','SUN-KISS','TUIDE'],
    ['민우-DO-Guitarist.mp3','민우','Guitarist','DO'], ['서하-GOT7-A.mp3','서하','A','GOT7'],
    ['가온-ALLDAY-PROJECT-CRASH.mp3','가온','CRASH','ALLDAY PROJECT'], ['01 - 연습곡.wav','','연습곡',''],
    ['memo-001.wav','','memo-001',''], ['  솔  -  밤  .WAV','','밤','솔'], ['새 연습곡.m4a','해솔','새 연습곡',''],
    ['MOON – A-B.wav','해솔','A-B','MOON'], ['해솔-맞춤 수업.wav','해솔','맞춤 수업',''],
    ['해솔빛 - 주말.m4a','해솔','주말','해솔빛'],
    ['리듬 수업.wav'.normalize('NFD'),'은솔','리듬 수업','']
  ]) {
    assert.deepEqual(coverFileIdentity(name,teacher),{title,artist},name);
    const prefixed=teacher && name.normalize('NFC').startsWith(teacher+'-');
    const displayTitle=prefixed?title:name.slice(0,name.lastIndexOf('.'));
    assert.deepEqual(await readTrackIdentity(file(name),teacher),{title:displayTitle,artist},name);
    assert.equal(trackFileTitle(name,teacher),displayTitle);

  }
});

test('extension removal preserves whitespace, casing, punctuation and original Korean code points',()=>{
  for (const [name,stem] of [
    ['  가수 - 夜  .MP3','  가수 - 夜  '], ['MA.DE - STAR.v2.m4a','MA.DE - STAR.v2'],
    ['희망.봄.wav'.normalize('NFD'),'희망.봄'.normalize('NFD')], ['.groove','.groove'],
    ['대시–테이크  2','대시–테이크  2'], ['AC\\DC - Stage.WAV','AC\\DC - Stage'],
    ['/collection/first.mp3','first'], ['C:\\Music\\Demo.m4a','Demo'], [null,'']
  ]) assert.equal(trackFileTitle(name),stem);
  assert.deepEqual(coverFileIdentity(null),{title:'',artist:''});
});

function frame(name,body,version=3,flags=0) {
  if (version===2) return concat(ascii(name),number(body.length).subarray(1),body);
  return concat(ascii(name),version===4?syncNumber(body.length):number(body.length),Buffer.from([0,flags]),body);
}
function id3(version,...frames) {
  const body=concat(...frames);
  return concat(ascii('ID3'),Buffer.from([version,0,0]),syncNumber(body.length),body);
}
test('a known compound artist keeps every word of the song in compact class filenames', async()=>{
  const name='가온-ALLDAY-PROJECT-DO-IT-LIKE-THIS.mp3';
  const expected={artist:'ALLDAY PROJECT',title:'DO IT LIKE THIS'};
  for (const teacher of ['가온','다른 반']) {
    assert.deepEqual(await readTrackIdentity(file(name),teacher),expected);
    assert.equal(trackFileTitle(name,teacher),expected.title);
    assert.deepEqual(coverFileIdentity(name,teacher),expected);
    assert.deepEqual(coverFileIdentity(name,teacher,{artist:'ALLDAY PROJECT DO IT LIKE',title:'THIS'}),expected);
  }
  assert.deepEqual(coverFileIdentity(name),expected);
  assert.equal(trackFileTitle(name),name.slice(0,-4));
  for (const [stem,artist,title] of [
    ['가온 올데이 프로젝트-두잇라잇디스','올데이 프로젝트','두잇라잇디스'],
    ['가온 올데이프로젝트 두 잇 라이크 디스','올데이프로젝트','두 잇 라이크 디스'],
    ['올데이 프로젝트-두잇라잇디스','올데이 프로젝트','두잇라잇디스'],
    ['가온 - ALLDAY PROJECT - Side-B','ALLDAY PROJECT','Side-B'],
    ['가온-ALLDAY-PROJECT-ONE-MORE-TIME','ALLDAY PROJECT','ONE MORE TIME']
  ]) {
    assert.deepEqual(await readTrackIdentity(file(stem+'.wav'),'가온'),{artist,title});
    assert.deepEqual(coverFileIdentity(stem+'.wav','가온'),{artist,title});
  }
});

test('ambiguous compact filenames accept a tag-informed boundary only when the full artist and song match',async()=>{
  const name='가온-NIGHT-ORBIT-INTO-THE-SEA.mp3', owner='가온';
  const makeTagged=(artist,title)=>file(name,id3(3,
    frame('TIT2',concat(Buffer.from([3]),utf8(title))),
    frame('TPE1',concat(Buffer.from([3]),utf8(artist)))));
  const fileTags={artist:'Night Orbit',title:'Into the Sea'};
  const pair={artist:'NIGHT ORBIT',title:'INTO THE SEA'};
  assert.deepEqual(await readTrackIdentity(makeTagged(fileTags.artist,fileTags.title),owner),{...pair,fileTags});
  assert.equal(trackFileTitle(name,owner,fileTags),pair.title);
  assert.deepEqual(coverFileIdentity(name,owner,fileTags),pair);
  assert.equal(matchedFilenameTags(name,owner,{artist:'Ni',title:'ght Orbit Into the Sea'}),null);
  assert.equal(matchedFilenameTags(name,'다른 반',fileTags),null);
  assert.deepEqual(await readTrackIdentity(makeTagged('Different band','Into the Sea'),owner),{artist:'NIGHT ORBIT INTO THE',title:'SEA'});
  assert.deepEqual(await readTrackIdentity(makeTagged('Night Orbit','Into the Sea (remix)'),owner),{artist:'NIGHT ORBIT INTO THE',title:'SEA'});
});
test('ID3v2.2, v2.3, v2.4 supply the Korean artist only when the filename leaves it unclear', async () => {
  for (const version of [2,3,4]) {
    const artist=concat(Buffer.from([1,0xff,0xfe]),Buffer.from('별빛 밴드\0','utf16le'));
    const tagged=id3(version,frame(version===2?'TT2':'TIT2',concat(Buffer.from([3]),utf8('별의 길')),version),
      frame(version===2?'TP1':'TPE1',artist,version));
    const unnamed=file('연습곡-001.mp3',tagged);
    const original=await unnamed.arrayBuffer();
    assert.deepEqual(await readTrackIdentity(unnamed),{title:'연습곡-001',artist:'별빛 밴드'});
    assert.deepEqual(await unnamed.arrayBuffer(),original);
    assert.deepEqual(await readTrackIdentity(file('New Band - New Song.mp3',tagged)),{title:'New Band - New Song',artist:'New Band'});
  }
});
test('missing ID3v2 artist falls back to ID3v1; old embedded titles never change the visible filename',async()=>{
  const v2=id3(3,frame('TIT2',concat(Buffer.from([0]),ascii('new title'))));
  const v1=Buffer.alloc(128);v1.write('TAGold title');v1.write('trailing artist',33);
  assert.deepEqual(await readTrackIdentity(file('new file.mp3',v2,v1)),{title:'new file',artist:'trailing artist'});
  assert.deepEqual(await readTrackIdentity(file('prefix - name.mp3',v2)),{title:'prefix - name',artist:'prefix'});
  assert.deepEqual(await readTrackIdentity(file('name.mp3',v2)),{title:'name',artist:''});
});
test('reads only small slices when tags follow a large cover image or MP4 media atom',async()=>{
  const count=3*1024*1024;
  const cover=frame('APIC',Buffer.alloc(count)), tagged=id3(3,cover,frame('TPE1',concat(Buffer.from([3]),utf8('singer'))));
  for (const original of [file('후렴.mp3',tagged),file('후렴.m4a',atom('ftyp',ascii('M4A ')),atom('mdat',Buffer.alloc(count)),mp4('Late title','singer'))]) {
    let read=0;
    const tracked={name:original.name,size:original.size,slice(a,b){read+=b-a;return original.slice(a,b);}};
    assert.deepEqual(await readTrackIdentity(tracked),{title:'후렴',artist:'singer'});
    assert.ok(read<32768,'Skipped embedded artwork/audio bytes');
  }
});
function comments(title,artist) {
  const vendor=ascii('unit'), fields=[utf8('TITLE='+title),utf8('ARTIST='+artist)];
  return concat(number(vendor.length,true),vendor,number(fields.length,true),
    ...fields.flatMap(field=>[number(field.length,true),field]));
}
test('native FLAC and Ogg (including continued Vorbis and Opus comment packets) decode UTF-8 comments',async()=>{
  const title='파란 새',artist='초록 밴드', metadata=comments(title,artist);
  const flac=concat(ascii('fLaC'),Buffer.from([0,0,0,34]),Buffer.alloc(34),Buffer.from([132]),number(metadata.length).subarray(1),metadata);
  const cases=[file('wrong.flac',flac)];
  for (const [magic,tag] of [[concat(Buffer.from([1]),ascii('vorbis')),concat(Buffer.from([3]),ascii('vorbis'))],[ascii('OpusHead'),ascii('OpusTags')]]) {
    const vendor=ascii('X'.repeat(252));
    const body=concat(tag,number(vendor.length,true),vendor,metadata.subarray(8));
    function page(parts,sizes,flags) {
      const header=Buffer.alloc(27);header.write('OggS');header[5]=flags;header[26]=sizes.length;
      return concat(header,Buffer.from(sizes),...parts);
    }
    cases.push(file('wrong.ogg',page([magic],[magic.length],2),page([body.subarray(0,255)],[255],0),
      page([body.subarray(255)],[body.length-255],1)));
  }
  for (const sample of cases) assert.deepEqual(await readTrackIdentity(sample),{title:'wrong',artist});
});
function atom(name,...parts) {
  const bytes=concat(...parts);
  return concat(number(8+bytes.length),ascii(name),bytes);
}
function mp4(title,artist) {
  const field=(name,value)=>atom(name,atom('data',number(1),number(0),utf8(value)));
  return atom('moov',atom('udta',atom('meta',number(0),
    atom('ilst',field('aART','앨범 이름'),field('©nam',title),field('©ART',artist)))));
}
test('Apple M4A metadata prefers performing artist to album artist', async()=>{
  const media=file('wrong.m4a',atom('ftyp',ascii('M4A ')),mp4('달','경음악단'));
  assert.deepEqual(await readTrackIdentity(media),{title:'wrong',artist:'경음악단'});
});
test('RIFF INFO, embedded WAV ID3, and AIFF text chunks are found even after audio data',async()=>{
  const chunk=(name,body,little=true)=>concat(ascii(name),number(body.length,little),body,Buffer.alloc(body.length%2));
  const riff=(name,data,little=true)=>concat(ascii(name),number(data.length,little),data);
  const pcm=Buffer.alloc(444), title='Sky', artist='Band';
  const info=chunk('LIST',concat(ascii('INFO'),chunk('INAM',utf8(title)),chunk('IART',utf8(artist))));
  const embedded=chunk('id3 ',id3(3,frame('TIT2',concat(Buffer.from([3]),utf8(title))),frame('TPE1',concat(Buffer.from([3]),utf8(artist)))));
  const aiff=riff('FORM',concat(ascii('AIFF'),chunk('SSND',pcm,false),chunk('NAME',utf8(title),false),chunk('AUTH',utf8(artist),false)),false);
  for (const media of [file('unknown.aiff',aiff),...[info,embedded].map(tag=>file('unknown.wav',riff('RIFF',concat(ascii('WAVE'),chunk('data',pcm),tag))))]) {
    assert.deepEqual(await readTrackIdentity(media),{title:'unknown',artist});
  }
});
test('malformed length fields and unreadable files still provide the new filename',async()=>{
  const name='강물.m4a';
  for (const media of [file(name,number(0xffffffff),ascii('ftyp')),file(name,ascii('fLaC'),Buffer.from([132,0,0,4]),number(0xffffffff,true)),
    {name,size:9999,slice(){throw new Error('unreadable')}}]) {
    assert.deepEqual(await readTrackIdentity(media),{title:'강물',artist:''});
  }
});

test('WebM segment title and Matroska text tags can name a local track',async()=>{
  const element=(id,...parts)=>{
    const bytes=concat(...parts);
    assert.ok(bytes.length<127);
    return concat(Buffer.from(id,'hex'),Buffer.from([128+bytes.length]),bytes);
  };
  const info=element('1549a966',element('7ba9',utf8('커튼콜')));
  const artist=element('67c8',element('45a3',ascii('ARTIST')),element('4487',utf8('테스트 밴드')));
  const tags=element('1254c367',element('7373',artist));
  const sample=file('wrong.webm',element('1a45dfa3'),element('18538067',info,tags));
  assert.deepEqual(await readTrackIdentity(sample),{title:'wrong',artist:'테스트 밴드'});
});

test('space-separated teacher artist and title names work with Korean text, compound artists and hyphenated song titles',async()=>{
 for (const [name,owner,title,artist] of [
   ['바다 새벽프로젝트 붉은노을.mp3','바다','붉은노을','새벽프로젝트'],
   ['바다 새벽밴드 달의 뒷면.wav','바다','달의 뒷면','새벽밴드'],
   ['바다 Daybreak Sun-Kiss.mp3','바다','Sun-Kiss','Daybreak'],
   ['바다 Bright Midnight  On My Mind.flac','바다','On My Mind','Bright Midnight'],
   ['바다 Bright Midnight - On My Mind.flac','바다','On My Mind','Bright Midnight'],
   ['바다_Bright Midnight_On My Mind.flac','바다','On My Mind','Bright Midnight'],
   ['해솔 반 새벽길.mp3','해솔 반','새벽길',''],
   ['바다빛 새벽프로젝트 붉은노을.mp3','바다','바다빛 새벽프로젝트 붉은노을',''],
   ['바다 - 민트 밴드 - 별 헤는 밤.m4a','바다','별 헤는 밤','민트 밴드']
 ]) {
   assert.deepEqual(await readTrackIdentity(file(name),owner),{title,artist},name);
   assert.deepEqual(coverFileIdentity(name,owner),{title,artist},name);
 }
});
