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

function harness() {
  let focus, selected=true, kind='lesson';
  const elements=new Map(), opened=[], added=[];
  class Element extends EventTarget {
    dataset={}; value=''; files=[];
    focus(){focus=this;}
    setAttribute(name,value){this[name]=value;}
    removeAttribute(name){delete this[name];}
    reset(){get('youtube-url').value='';get('youtube-file').files=[];}
    click(){if(this===get('youtube-provider-link'))opened.push(this.href);else this.clicks=(this.clicks||0)+1;}
    showModal(){this.open=true;}
    close(){this.open=false;this.dispatchEvent(new Event('close'));}
  }
  function get(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id);}
  const doc={getElementById:get};
  const open=createYouTubeImport({doc,
    capture:()=>({kind,label:kind==='download'?'':'선생님 곡 목록'}),
    current:()=>selected,
    add:async(recording,target,canCommit)=>{assert.ok(canCommit());added.push({recording,target});}
  });
  function type(value){get('youtube-url').value=value;get('youtube-url').oninput();}
  function submit(){let prevented=false;get('youtube-import-form').onsubmit({preventDefault(){prevented=true;}});assert.ok(prevented);}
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
