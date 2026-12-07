import test from 'node:test';
import assert from 'node:assert/strict';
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

function player({navigator, storage = new Map()} = {}){
 class Element extends EventTarget{
  dataset={};focus(){} setAttribute(){} removeAttribute(){} reset(){} showModal(){this.open=true;} close(){this.open=false;this.dispatchEvent(new Event('close'));}
 }
 const elements=new Map(),el=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 const win=new EventTarget(),windows=[],added=[],finished=[];
 Object.assign(win,{location:{origin:'https://taekcoder.github.io',protocol:'https:'},crypto:globalThis.crypto,navigator,
   localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
   setInterval:()=>1,clearInterval(){},open(url){const popup={url,postMessage(msg,dest){finished.push([msg,dest]);}};windows.push(popup);return popup;}});
 let selected=true;
 const open=createYouTubeImport({doc:{defaultView:win,getElementById:el},capture:()=>({label:'준비운동 재생목록'}),current:()=>selected,
   add:async(file,target,current)=>{assert(current());added.push(file)}});
 const launch=()=>{el('youtube-url').value='https://youtu.be/'+id;el('youtube-import-form').onsubmit({preventDefault(){}});
   const popup=windows.at(-1),hash=new URLSearchParams(new URL(popup.url).hash.slice(1));return {popup,request:hash.get('request'),hash};};
 const send=(ticket,patch={})=>{const e=new Event('message');Object.assign(e,{origin,source:ticket.popup,data:{...sample(),request:ticket.request},...patch});win.dispatchEvent(e);};
 return {open,el,win,added,finished,launch,send,deselect:()=>{selected=false;}};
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
