import test from 'node:test';
import assert from 'node:assert/strict';
import { readEmbeddedLyrics } from './next/track-identity.js';
import { parseLyricText, matchLyricRecord, resolveTrackLyrics } from './next/track-lyrics.js';

function frame(name,data) {
  const header=Buffer.alloc(10);
  header.write(name);
  header.writeUInt32BE(data.length,4);
  return Buffer.concat([header,data]);
}
function id3(...frames) {
  const body=Buffer.concat(frames), header=Buffer.from('ID3\x03\0\0\0\0\0\0','latin1');
  for (let i=0;i<4;i++) header[9-i]=body.length>>>(7*i)&127;
  return new Blob([header,body]);
}
const file=(...extra)=>id3(frame('TIT2',Buffer.from('\x03Test')),frame('TPE1',Buffer.from('\x03Artist')),...extra);
const lang=Buffer.from('\x03eng','latin1');

test('local unsynchronized Korean lyrics read after the title and artist frames', async()=>{
  const audio=file(frame('USLT',Buffer.concat([lang,Buffer.from('가사\0손뼉 하나\n발걸음 둘')])));
  const result=await resolveTrackLyrics({fileName:'Artist - Test.mp3'},audio,'',84,new AbortController().signal);
  assert.deepEqual(result,{status:'ready',source:'음원 파일',text:'손뼉 하나\n발걸음 둘',lines:[]});
});

test('ID3 synchronized lyrics preserve millisecond times and reject unrelated time units',async()=>{
  const timed=unit=>Buffer.concat([lang,Buffer.from([unit,1,0]),Buffer.from('First\0'),Buffer.from([0,0,3,232]),Buffer.from('Second\0'),Buffer.from([0,0,7,208])]);
  assert.deepEqual((await readEmbeddedLyrics(file(frame('SYLT',timed(2))))).lines,[{time:1,text:'First'},{time:2,text:'Second'}]);
  assert.deepEqual((await readEmbeddedLyrics(file(frame('SYLT',timed(1))))).lines,[]);
});
test('UTF-16 USLT skips a wide description and preserves line breaks',async()=>{
  const wide=Buffer.concat([Buffer.from([1]),Buffer.from('kor'),Buffer.from('\ufeff설명\0\ufeff하나\n둘','utf16le')]);
  assert.equal((await readEmbeddedLyrics(file(frame('USLT',wide)))).text,'하나\n둘');
});
test('M4A and FLAC expose their local lyric metadata',async()=>{
  const uint=(n,little=false)=>{const b=Buffer.alloc(4);if(little)b.writeUInt32LE(n);else b.writeUInt32BE(n);return b;};
  const atom=(id,...data)=>Buffer.concat([uint(8+data.reduce((sum,x)=>sum+x.length,0)),Buffer.from(id,'latin1'),...data]);
  const text='나의 연습 가사';
  const m4a=new Blob([atom('ftyp',Buffer.from('M4A ')),atom('moov',atom('udta',atom('meta',uint(0),atom('ilst',atom('©lyr',atom('data',uint(1),uint(0),Buffer.from(text)))))))]);
  assert.equal((await readEmbeddedLyrics(m4a)).text,text);
  const comment=Buffer.from('LYRICS='+text),comments=Buffer.concat([uint(0,true),uint(1,true),uint(comment.length,true),comment]);
  const flac=new Blob(['fLaC',Buffer.from([132]),uint(comments.length).subarray(1),comments]);
  assert.equal((await readEmbeddedLyrics(flac)).text,text);
});
test('LRC repeats, metadata, offsets and empty instrumental gaps have ordered real source times',()=>{
  const {lines}=parseLyricText('[ar:Example]\n[offset:500]\n[00:05.25][00:09.55]Two\n[00:01.3]One\n[00:03.00]\n[00:77]bad');
  assert.deepEqual(lines,[{time:.8,text:'One'},{time:2.5,text:''},{time:4.75,text:'Two'},{time:9.05,text:'Two'}]);
});
test('online lyrics reject a different artist, recording version, or duration',()=>{
  const record={trackName:'Test',artistName:'Artist',duration:85,plainLyrics:'Example text'};
  const candidates=[{...record,artistName:'Other'},{...record,trackName:'Test (Live)'},{...record,duration:30}];
  assert.equal(matchLyricRecord(candidates,'Test','Artist',84),null);
  assert.equal(matchLyricRecord([...candidates,record],' Test ','ARTIST',84)?.text,'Example text');
  assert.equal(matchLyricRecord([{...record,instrumental:true}],'Test','Artist',84)?.status,'instrumental');
});
