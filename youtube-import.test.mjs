import test from 'node:test';
import assert from 'node:assert/strict';
import {createMp3Service, mp3ServiceOrigin} from './next/mp3-service.js';
import {youtubeVideoId,readHelperMp3,isHelperReply,createYouTubeImport} from './next/youtube-import.js';

const id='A-b_1234xyz',origin='http://127.0.0.1:47831';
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
const sample=()=>({type:'lesson-loop:mp3',name:'아티스트 - 곡.mp3',buffer:Uint8Array.from([0x49,0x44,0x33,4,0,0,0,0,0,1,0]).buffer});
test('MP3 delivery requires the correct window, exact local origin and current request',()=>{
 const attempt={request:'ticket',popup:{}};
 const event={origin,data:{request:'ticket'},source:attempt.popup};
 assert.equal(isHelperReply(event,attempt),true);
 for(const patch of [{source:{}},{origin:'http://localhost:47831'},{origin:'https://example.com'},{data:{request:'stale'}},{data:null}])
   assert.equal(isHelperReply({...event,...patch},attempt),false);
 assert.equal(isHelperReply(event,null),false);
});
test('transfer only accepts bounded MP3 data and a clean MP3 filename',()=>{
 const ok=readHelperMp3(sample());assert.equal(ok.name,'아티스트 - 곡.mp3');assert.equal(ok.type,'audio/mpeg');
 assert.equal(readHelperMp3({...sample(),buffer:Uint8Array.from([0xff,0xfb,0x90,0]).buffer}).size,4);
 for(const patch of [{type:'other'},{name:'../song.mp3'},{name:'a\\b.mp3'},{name:'song.wav'},{name:'.mp3'},
   {name:'title\n.mp3'},{buffer:new ArrayBuffer(64*1024*1024+1)},{buffer:new ArrayBuffer(0)},
   {buffer:Uint8Array.from([0,1,2,3]).buffer},{buffer:Uint8Array.from([0xff,0x1a,0x01,0xaf]).buffer}])
   assert.throws(()=>readHelperMp3({...sample(),...patch}));
});

function player({navigator, storage = new Map(), tab = new Map(), fetch, capture = () => ({label:'준비운동 재생목록'})} = {}){
 let focused;
 class Element extends EventTarget{
  dataset={};value='';focus(){focused=this;} setAttribute(){} removeAttribute(){} reset(){} showModal(){this.open=true;} close(){this.open=false;this.dispatchEvent(new Event('close'));}
 }
 const elements=new Map(),el=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 const win=new EventTarget(),windows=[],added=[],finished=[];
 Object.assign(win,{location:{origin:'https://taekcoder.github.io',protocol:'https:'},crypto:globalThis.crypto,navigator,
   URL, fetch, localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
   sessionStorage:{getItem:key=>tab.get(key),setItem:(key,value)=>tab.set(key,value),removeItem:key=>tab.delete(key)},
   setInterval:()=>1,clearInterval(){},open(url){const popup={url,postMessage(msg,dest){finished.push([msg,dest]);}};windows.push(popup);return popup;}});
 let selected=true;
 const open=createYouTubeImport({doc:{defaultView:win,getElementById:el},capture,current:()=>selected,
   add:async(file,target,current)=>{assert(current());added.push(file)}});
 const launch=()=>{el('youtube-url').value='https://youtu.be/'+id;el('youtube-launch').onclick();
   const popup=windows.at(-1),hash=new URLSearchParams(new URL(popup.url).hash.slice(1));return {popup,request:hash.get('request'),hash};};
 const send=(ticket,patch={})=>{const e=new Event('message');Object.assign(e,{origin,source:ticket.popup,data:{...sample(),request:ticket.request},...patch});win.dispatchEvent(e);};
 return {open,el,win,added,finished,launch,send,deselect:()=>{selected=false;},focused:()=>focused};
}
test('first-time setup shows the installer for this computer; only a verified ready message collapses it for later visits',()=>{
 for (const [navigator, installer] of [
   [{userAgentData:{platform:'Windows'}},'Install-Windows.cmd'],
   [{platform:'MacIntel',maxTouchPoints:0},'Install-macOS.command'],
 ]) {
   const storage = new Map();
   const x = player({navigator, storage});
   x.open();
   assert.equal(x.el('youtube-setup').open,true);
   assert.equal(x.el('youtube-installer-name').textContent,installer);
   const ticket = x.launch();
   const ready = {type:'lesson-loop:ready', request:ticket.request};
   x.send(ticket,{origin:'https://example.com',data:ready});
   assert.equal(x.el('youtube-setup').open,true);
   x.send(ticket,{data:ready});
   assert.equal(x.el('youtube-setup').open,false);
   x.el('youtube-import-dialog').close();
   const later=player({navigator,storage});
   later.open();
   assert.equal(later.el('youtube-setup').open,false);
   assert.equal(later.el('youtube-status').textContent,'');
 }
});
test('helper is launched by user submit; repeated launches invalidate old windows and exactly one success is acknowledged',async()=>{
 const x=player();x.open();const a=x.launch(),b=x.launch();assert.notEqual(a.request,b.request);
 assert.equal(b.hash.get('video'),id);assert.equal(b.hash.get('origin'),'https://taekcoder.github.io');
 x.send(a);x.send(b,{origin:'https://example.com'});x.send(b,{source:{}});assert.equal(x.added.length,0);
 x.send(b);x.send(b);await Promise.resolve();assert.equal(x.added.length,1);assert.equal(x.finished.length,1);
 assert.deepEqual(x.finished[0],[{type:'lesson-loop:mp3-result',request:b.request,ok:true,reason:undefined},origin]);
 assert.equal(x.el('youtube-import-dialog').open,false);
});
test('leaving destination or dismissing the modal cannot attach an old transfer',async()=>{
 const x=player();x.open();const a=x.launch();x.deselect();x.send(a);assert.equal(x.finished[0][0].ok,false);assert.equal(x.added.length,0);
 const y=player();y.open();const b=y.launch();y.el('youtube-import-dialog').close();y.send(b);assert.equal(y.added.length,0);
});

const serviceOrigin='https://classroom.example', code='this-is-a-test-class-code', jobId='1'.repeat(32);
function configure(x) {
  x.el('youtube-server-url').value=serviceOrigin;
  x.el('youtube-server-save').onclick();
  x.el('youtube-access-code').value=code;
  x.el('youtube-url').value='https://youtu.be/'+id+'?si=redacted';
}
function convert(x) {return x.el('youtube-import-form').onsubmit({preventDefault(){}});}
const nextTick=()=>new Promise(resolve=>setImmediate(resolve));
const json = value => Response.json(value);
const health = () => json({ok:true,service:'lesson-loop-mp3',version:1});
const raw = new Uint8Array([0x49,0x44,0x33,4,0,0,0,0,0,1,0]);
function fetchService(calls, {create, status, file}={}) {
  return async(url, options)=>{
    const path=new URL(url).pathname;
    calls.push({path,...options});
    switch(path){
      case '/healthz': return health();
      case '/jobs': return create ? create() : json({id:jobId});
      case '/jobs/'+jobId: return status ? status() : json({stage:'done',name:'곡.mp3',size:raw.length});
      case '/jobs/'+jobId+'/file': return file ? file() : new Response(raw);
      default: throw Error('unexpected URL');
    }
  };
}
test('remote conversion exposes a usable file before optional attachment, remembers the origin separately from the tab code',async()=>{
  const calls=[],storage=new Map(),tab=new Map();
  const x=player({storage,tab,fetch:fetchService(calls)});x.open();await nextTick();
  assert.equal(calls.length,0);configure(x);await convert(x);
  assert.deepEqual(calls.map(c=>c.path),['/healthz','/jobs','/jobs/'+jobId,'/jobs/'+jobId+'/file']);
  assert.equal(calls[0].headers.Authorization,undefined);
  assert.ok(calls.slice(1).every(c=>c.headers.Authorization==='Bearer '+code && c.redirect==='error' && c.credentials==='omit'));
  assert.deepEqual(JSON.parse(calls[1].body),{video:id});
  assert.deepEqual([...storage.values()],[serviceOrigin]);
  assert.equal(JSON.parse([...tab.values()][0]).code,code);
  const result=x.el('youtube-result'),save=x.el('youtube-save'),add=x.el('youtube-add');
  assert.equal(result.hidden,false);assert.equal(save.download,'곡.mp3');assert.deepEqual(x.added,[]);
  const download = await fetch(save.href); assert.deepEqual(new Uint8Array(await download.arrayBuffer()),raw);
  add.onclick();await nextTick();assert.equal(x.added.length,1);assert.deepEqual(new Uint8Array(await x.added[0].arrayBuffer()),raw);
  assert.equal(add.disabled,true);assert.equal(x.el('youtube-import-dialog').open,true);
  assert.equal((await fetch(save.href)).ok,true);x.el('youtube-import-dialog').close();await assert.rejects(fetch(save.href));
});
test('an unavailable server and a rejected job show no download; later submit can retry without duplicate POST',async()=>{
  const calls=[];let reject=true;
  const x=player({fetch:fetchService(calls,{create:()=>reject?new Response(null,{status:401}):json({id:jobId})})});
  x.open();await nextTick();x.el('youtube-url').value='https://youtu.be/'+id;
  await convert(x);assert.match(x.el('youtube-status').textContent,/서버 연결 필요/);assert.deepEqual(calls,[]);
  configure(x);await convert(x);assert.match(x.el('youtube-status').textContent,/수업 코드/);
  assert.equal(x.el('youtube-result').hidden,true);assert.equal(calls.filter(c=>c.path==='/jobs').length,1);
  reject=false;await convert(x);assert.equal(x.el('youtube-result').hidden,false);
  assert.equal(calls.filter(c=>c.path==='/jobs').length,2);x.el('youtube-import-dialog').close();
});
test('home can save a real download but cannot attach via a result, file picker, or helper; reopening for a playlist restores its controls',async()=>{
  let home=true;
  const x=player({fetch:fetchService([]),capture:()=>home?{kind:'download',label:''}:{label:'준비운동 재생목록'}});
  const get=x.el,settings=get('youtube-server-settings'),picker=get('youtube-choose-file'),add=get('youtube-add');
  x.open({connectionSettings:true});
  assert.equal(settings.open,true);assert.equal(x.focused(),get('youtube-server-url'));
  get('youtube-close').focus();await nextTick();assert.equal(x.focused(),get('youtube-close'));
  assert.equal(get('youtube-add-description').hidden,true);
  assert.ok(add.hidden&&add.disabled&&picker.hidden&&picker.disabled&&get('youtube-file').disabled);
  configure(x);await convert(x);
  const save=get('youtube-save');assert.deepEqual(new Uint8Array(await (await fetch(save.href)).arrayBuffer()),raw);
  assert.equal(get('youtube-result').hidden,false);assert.ok(add.hidden&&add.disabled);
  add.onclick();picker.onclick();get('youtube-file').files=[new File([raw],'lesson.mp3')];await get('youtube-file').onchange();
  const helper=x.launch();assert.deepEqual([...helper.hash],[['video',id]]);
  x.send(helper);assert.deepEqual(x.added,[]);
  get('youtube-import-dialog').close();home=false;x.open(new Event('click'));
  assert.equal(settings.open,false);assert.equal(x.focused(),get('youtube-url'));
  assert.equal(get('youtube-result').hidden,true);assert.equal(get('youtube-add-description').hidden,false);
  assert.equal(get('youtube-destination').textContent,'준비운동 재생목록');
  for(const item of [picker,add]){assert.equal(item.hidden,false);assert.equal(item.disabled,false);}
  assert.equal(get('youtube-file').disabled,false);get('youtube-import-dialog').close();
});
test('closing the modal while polling aborts the client and a late response cannot attach or expose a file',async()=>{
  const calls=[];let release;
  const x=player({fetch:fetchService(calls,{status:()=>new Promise(resolve=>{release=resolve;})})});
  x.open();await nextTick();configure(x);const pending=convert(x);
  while(!release) await nextTick();
  x.el('youtube-import-dialog').close();assert.ok(calls.at(-1).signal.aborted);
  release(json({stage:'encode'}));await pending;
  assert.equal(x.el('youtube-result').hidden,true);assert.equal(x.added.length,0);
});
test('a size mismatch or a non-audio response never becomes downloadable',async()=>{
  for(const bytes of [raw.slice(1),new Uint8Array(raw.length)]) {
    const x=player({fetch:fetchService([],{file:()=>new Response(bytes)})});
    x.open();await nextTick();configure(x);await convert(x);
    assert.equal(x.el('youtube-result').hidden,true);assert.equal(x.added.length,0);assert.equal(x.el('youtube-status').dataset.kind,'error');
    x.el('youtube-import-dialog').close();
  }
});

test('release-level settings discover only the same-site public config; credentials never move to a different origin',async()=>{
  const win={location:{href:'https://taekcoder.github.io/lesson-loop/releases/1.7.45/index.html',protocol:'https:'},
    fetch:async(url,options)=>{assert.equal(url.href,'https://taekcoder.github.io/lesson-loop/mp3-service.json');
      assert.equal(options.headers,undefined);return json({endpoint:serviceOrigin});}};
  const service=createMp3Service(win);
  assert.equal(await service.defaultOrigin(new AbortController().signal),serviceOrigin);
  assert.equal(service.codeFor(serviceOrigin),'');
  assert.equal(mp3ServiceOrigin('https://username:secret@foreign.example'),'');
  assert.equal(mp3ServiceOrigin('http://foreign.example'),'');
  assert.equal(mp3ServiceOrigin('https://foreign.example/path?secret=1'),'');
  const calls=[];
  win.fetch=async(url,options)=>{calls.push(options);return json({ok:true,service:'other',version:1});};
  await assert.rejects(service.convert({origin:serviceOrigin,code,video:id,signal:new AbortController().signal,update(){}}),/서버 주소/);
  assert.equal(calls.length,1);assert.equal(calls[0].headers.Authorization,undefined);
});
