import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {youtubeVideoId,createYouTubeImport} from './next/youtube-import.js';

const id='A-b_1234xyz';
test('only a single YouTube video ID is extracted from supported links; other query data is never forwarded',()=>{
 for(const text of [`youtu.be/${id}?si=private`,`https://www.youtube.com/watch?v=${id}&list=private&t=32`,
   `https://youtube.com/shorts/${id}`,`http://m.youtube.com/live/${id}`,`https://music.youtube.com/watch?v=${id}`,`https://youtube.com/embed/${id}`])
   assert.equal(youtubeVideoId(text),id,text);
 for(const text of [id,'https://youtube.com/playlist?list=abc','https://youtube.com/@lesson',
   `https://youtu.be.example.com/${id}`,`https://example.com/@youtu.be/${id}`,`https://user@youtube.com/watch?v=${id}`,
   `https://youtube.com:1000/watch?v=${id}`,`https://youtube.com/watch?v=${id}&v=${id}`,`file://youtu.be/${id}`,`https://youtu.be/${id}/lesson`,
   'ftp://youtube.com/watch?v='+id,'https://youtu.be/tooshort','javascript:alert(1)',null,''])
   assert.equal(youtubeVideoId(text),null,text);
});

function harness(fetch) {
  let focus, selected=true, kind='lesson';
  const elements=new Map(), opened=[], added=[];
  class Element extends EventTarget {
    dataset={}; value=''; files=[];
    focus(){focus=this;}
    setAttribute(name,value){this[name]=value;}
    removeAttribute(name){delete this[name];}
    reset(){for(const id of ['youtube-url','youtube-direct-url','youtube-source-url','youtube-source-credit'])get(id).value='';get('youtube-file').files=[];}
    click(){if(this===get('youtube-provider-link'))opened.push(this.href);else this.clicks=(this.clicks||0)+1;}
    showModal(){this.open=true;}
    close(){this.open=false;this.dispatchEvent(new Event('close'));}
  }
  function get(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id);}
  const doc={getElementById:get,defaultView:{URL,fetch}};
  const open=createYouTubeImport({doc,
    capture:()=>({kind,label:kind==='download'?'':'선생님 곡 목록'}),
    current:()=>selected,
    add:async(recording,target,canCommit)=>{assert.ok(canCommit());added.push({recording,target});}
  });
  function type(value){get('youtube-url').value=value;get('youtube-url').oninput();}
  function submit(){let prevented=false;const pending=get('youtube-import-form').onsubmit({preventDefault(){prevented=true;}});assert.ok(prevented);return pending;}
  async function choose(recording){get('youtube-file').files=[recording];await get('youtube-file').onchange();}
  return {get,opened,added,open,type,submit,choose,focus:()=>focus,deselect:()=>{selected=false;},
    setKind:value=>{kind=value;},close:()=>get('youtube-import-dialog').close()};
}
const raw=Uint8Array.from([0x49,0x44,0x33,4,0,0,0,0,0,1,0]);
const mp3=()=>new File([raw],'선생님 - 곡.mp3',{type:'audio/mpeg'});

test('provider opens in an isolated tab only on submit and receives exactly the video id and format',()=>{
  const x=harness();x.open();assert.equal(x.focus(),x.get('youtube-url'));
  x.type('https://www.youtube.com/watch?v='+id+'&t=99&list=private&si=secret');
  assert.deepEqual(x.opened,[]);assert.equal(x.get('youtube-provider-link').href,undefined);
  x.submit();assert.deepEqual(x.opened,['https://ytmp3.gl/#'+id+'/mp3']);
  assert.match(x.get('youtube-status').textContent,/팝업/);assert.deepEqual(x.added,[]);
  x.type('https://youtube.com/playlist?list=secret');x.submit();
  assert.equal(x.get('youtube-provider-link').href,undefined);assert.equal(x.opened.length,1);
  assert.equal(x.get('youtube-url')['aria-invalid'],'true');
  x.type('https://youtu.be/'+id);x.deselect();x.submit();assert.equal(x.opened.length,1);
  const html=readFileSync(new URL('./next/index.html',import.meta.url),'utf8');
  const link=html.match(/<a\b[^>]*\bid="youtube-provider-link"[^>]*>/u)[0];
  assert.match(link,/target="_blank"/u);assert.match(link,/rel="noopener noreferrer"/u);assert.doesNotMatch(link,/href=/u);
});
test('a classroom or warmup can add an already saved MP3 without opening the provider',async()=>{
  for(const kind of ['lesson','warmup']){
    const x=harness();x.setKind(kind);x.open();const song=mp3();
    assert.equal(x.get('youtube-local-import').hidden,false);
    x.get('youtube-choose-file').onclick();assert.equal(x.get('youtube-file').clicks,1);
    await x.choose(song);assert.deepEqual(x.opened,[]);assert.equal(x.added.length,1);
    assert.equal(x.added[0].recording,song);assert.equal(x.added[0].target.kind,kind);
    assert.equal(x.get('youtube-import-dialog').open,false);
  }
});
test('home offers external download only and reopening for class restores the local picker',async()=>{
  const x=harness();x.setKind('download');x.open();
  assert.equal(x.get('youtube-local-import').hidden,true);assert.equal(x.get('youtube-choose-file').disabled,true);
  x.type('https://youtu.be/'+id);x.submit();assert.equal(x.opened.length,1);
  x.get('youtube-choose-file').onclick();await x.choose(mp3());assert.equal(x.get('youtube-file').clicks,undefined);
  assert.deepEqual(x.added,[]);x.close();x.setKind('lesson');x.open();assert.equal(x.get('youtube-choose-file').disabled,false);
  assert.equal(x.get('youtube-destination').textContent,'선생님 곡 목록');assert.equal(x.get('youtube-url').value,'');
});
test('a bad file can be retried and cannot silently enter a class list',async()=>{
  const x=harness();x.open();
  for(const bad of [new File([raw],'lesson.m4a'),new File([new Uint8Array(12)],'lesson.mp3'),new File([],'lesson.mp3')]){
    await x.choose(bad);assert.equal(x.get('youtube-status').dataset.kind,'error');assert.equal(x.get('youtube-import-dialog').open,true);
    assert.equal(x.get('youtube-file').disabled,false);assert.deepEqual(x.added,[]);
  }
  await x.choose(mp3());assert.equal(x.added.length,1);
});
test('selection changes or reopening during a file read cannot attach the old recording',async()=>{
  for(const change of [x=>x.deselect(), x=>{x.close();x.open();}]){
    const x=harness();x.open();let resolveRead;
    const pending=x.choose({size:raw.length,name:'song.mp3',slice:()=>({arrayBuffer:()=>new Promise(resolve=>{resolveRead=resolve;})})});
    assert.equal(x.get('youtube-file').disabled,true);
    change(x);resolveRead(raw.buffer);await pending;assert.deepEqual(x.added,[]);assert.equal(x.get('youtube-import-dialog').open,true);
  }
});

const direct='https://artist.example/download/%EB%85%B8%EB%9E%98.mp3';
const signed=direct+'?token=one-time-value';
function audioBytes(){
  const frame=new Uint8Array(417);
  frame.set([0xff,0xfb,0x90,0]);
  return new Blob([raw,frame],{type:'audio/mpeg'});
}
function musicResponse() {return new Response(audioBytes(),{headers:{'Content-Type':'audio/mpeg'}});}
function field(x,id,value){const el=x.get(id);el.value=value;el.oninput();}
function memoUrl(x) {
  let allowed=true;const el=x.get('youtube-credit-save');el.onclick({preventDefault(){allowed=false;}});
  assert.ok(allowed);return el.href;
}
test('a direct MP3 is validated before one automatic save; credit is persisted only on explicit attachment',async()=>{
  const calls=[];
  const x=harness(async(url,options)=>{calls.push({url,...options});return musicResponse();});
  x.open();x.type(signed);field(x,'youtube-source-credit','  작곡가 · CC BY 4.0  ');
  assert.deepEqual(calls,[]);assert.equal(x.get('youtube-provider-note').hidden,true);
  await x.submit();await x.submit();assert.equal(calls.length,1);
  assert.equal(calls[0].url,signed);assert.equal(calls[0].credentials,'omit');assert.equal(calls[0].referrerPolicy,'no-referrer');
  const save=x.get('youtube-save');assert.equal(save.download,'노래.mp3');assert.equal(save.clicks,1);
  assert.deepEqual(await (await fetch(save.href)).arrayBuffer(),await audioBytes().arrayBuffer());
  assert.deepEqual(x.opened,[]);assert.deepEqual(x.added,[]);assert.equal(x.get('youtube-result').hidden,false);
  assert.equal(await (await fetch(memoUrl(x))).text(),'작곡가 · CC BY 4.0\n'+direct+'\n');
  const blobUrl=save.href;
  await Promise.all([x.get('youtube-add').onclick(),x.get('youtube-add').onclick()]);
  assert.equal(x.added.length,1);assert.equal(x.added[0].target.sourceUrl,direct);
  assert.equal(x.added[0].target.sourceCredit,'작곡가 · CC BY 4.0');
  await assert.rejects(fetch(blobUrl));
});
test('provided MP3 takes precedence over an accompanying YouTube link, which becomes the original source',async()=>{
  const calls=[];const x=harness(async url=>{calls.push(url);return musicResponse();});
  x.open();x.type('https://youtu.be/'+id+'?si=private');field(x,'youtube-direct-url',signed);
  assert.deepEqual(calls,[]);await x.submit();
  assert.deepEqual(calls,[signed]);assert.deepEqual(x.opened,[]);
  assert.match(await(await fetch(memoUrl(x))).text(),new RegExp('watch\\?v='+id));
  await x.get('youtube-add').onclick();
  assert.equal(x.added[0].target.sourceUrl,'https://www.youtube.com/watch?v='+id);
});
test('home can save direct MP3 and source memo without exposing an attachment path',async()=>{
  const x=harness(async()=>musicResponse());x.setKind('download');x.open();x.type(direct);
  field(x,'youtube-source-url','https://creator.example/songs/7');await x.submit();
  assert.equal(x.get('youtube-add').hidden,true);assert.equal(x.get('youtube-add').disabled,true);
  assert.equal(await (await fetch(memoUrl(x))).text(),'https://creator.example/songs/7\n');
  await x.get('youtube-add').onclick();assert.deepEqual(x.added,[]);
  const url=x.get('youtube-credit-save').href;x.close();await assert.rejects(fetch(url));
});
test('a picked local MP3 can retain a YouTube source and edited credit; invalid source URLs cannot enter the library',async()=>{
  const x=harness();x.open();x.type('https://youtu.be/'+id+'?list=private');
  field(x,'youtube-source-credit','제작자 · 개인 연습');
  field(x,'youtube-source-url','javascript:alert(1)');await x.choose(mp3());
  assert.equal(x.added.length,0);assert.equal(x.get('youtube-status').dataset.kind,'error');
  field(x,'youtube-source-url','');await x.choose(mp3());
  assert.equal(x.added[0].target.sourceUrl,'https://www.youtube.com/watch?v='+id);
  assert.equal(x.added[0].target.sourceCredit,'제작자 · 개인 연습');
});
test('fetch, HTTP, false ID3 and truncated MPEG responses do not produce a file; fallback requires a click',async()=>{
  const failures=[()=>{throw new TypeError('Failed to fetch');},()=>new Response(null,{status:404}),
    ()=>new Response('<html>song page</html>'),()=>new Response(raw),()=>new Response(Uint8Array.from([0xff,0xfb,0x90,0]))];
  for(const fail of failures){
    const x=harness(fail);x.open();x.type(direct);await x.submit();
    assert.equal(x.get('youtube-result').hidden,true);assert.equal(x.get('youtube-save').clicks,undefined);
    const original=x.get('youtube-original-file');assert.equal(original.href,direct);assert.equal(original.clicks,undefined);
    assert.equal(x.get('youtube-status').dataset.kind,'error');assert.deepEqual(x.opened,[]);x.close();
  }
});
test('a replacement link, a closed modal, and a changed destination each discard late responses',async()=>{
  for(const change of [x=>x.type('https://artist.example/new.mp3'),x=>{x.close();x.open();},x=>x.deselect()]){
    let resolveResponse, options;
    const x=harness((_,o)=>{options=o;return new Promise(resolve=>{resolveResponse=resolve;});});
    x.open();x.type(direct);const pending=x.submit();change(x);resolveResponse(musicResponse());await pending;
    assert.ok(options.signal);assert.equal(x.get('youtube-result').hidden,true);assert.deepEqual(x.added,[]);
    assert.equal(x.get('youtube-save').clicks,undefined);assert.equal(x.get('youtube-original-file').hidden,true);
  }
});
test('external platform endpoints and unsupported URL schemes never become direct requests',async()=>{
  const calls=[];const x=harness(async url=>{calls.push(url);return musicResponse();});x.open();
  for(const unsafe of ['blob:https://example.com/x','file:///song.mp3','https://name:password@artist.example/file.mp3',
    'https://www.youtube-nocookie.com/embed/'+id,'https://video.googlevideo.com/videoplayback','https://youtube.com/playlist?list=private']){
    x.type(unsafe);await x.submit();
  }
  assert.deepEqual(calls,[]);assert.deepEqual(x.opened,[]);
});
test('invalid written source blocks both the external handoff and direct download until corrected',async()=>{
  const calls=[];const x=harness(async url=>{calls.push(url);return musicResponse();});x.open();
  field(x,'youtube-source-url','https://user:secret@artist.example/song');
  x.type('https://youtu.be/'+id);await x.submit();x.type(direct);await x.submit();
  assert.deepEqual(calls,[]);assert.deepEqual(x.opened,[]);assert.equal(x.focus(),x.get('youtube-source-url'));
  assert.equal(x.get('youtube-source-details').open,true);
  field(x,'youtube-source-url','https://artist.example/song');await x.submit();assert.equal(calls.length,1);
});
test('selecting a different YouTube video clears the earlier video’s optional file',async()=>{
  const calls=[];const x=harness(async url=>{calls.push(url);return musicResponse();});x.open();
  x.type('https://youtu.be/'+id);field(x,'youtube-direct-url',direct);x.type('https://youtu.be/ABCDEFGHIJK');
  assert.equal(x.get('youtube-direct-url').value,'');await x.submit();assert.deepEqual(calls,[]);
  assert.deepEqual(x.opened,['https://ytmp3.gl/#ABCDEFGHIJK/mp3']);
});
test('ordinary CDN redirects work, with credentials and referrer omitted, but a redirected video page cannot become a download',async()=>{
  for(const [finalAddress,accepted] of [['https://cdn.artist.example/audio/lesson.mp3',true],['https://www.youtube.com/watch?v='+id,false]]){
    const x=harness(async(_,options)=>{
      assert.equal(options.redirect,'follow');assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');
      const response=musicResponse();Object.defineProperty(response,'url',{value:finalAddress});return response;
    });
    x.open();x.type('https://artist.example/download?id=lesson');await x.submit();
    assert.equal(x.get('youtube-result').hidden,!accepted);
    if(accepted)assert.equal(x.get('youtube-save').download,'lesson.mp3');
    else assert.equal(x.get('youtube-save').clicks,undefined);
    x.close();
  }
});
