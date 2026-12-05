import { groupClassesByDay } from './class-schedule.js';
import { getAudio } from './storage.js';
import { readAlbumArt, artworkIdentity } from './track-identity.js';
import { readCachedOnlineCover } from './online-cover.js';
import { manualCoverBlob } from './manual-cover.js';

const escapeHomeText=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const homeIcon=name=>`<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;

export function createClassHome(container,openTeacher,addClass){
 const groups=container.querySelector('#class-home-groups');
 let generation=0,signature='',pending=[],workers=0;
 const sources=new Map(),visibleImages=new Map(),objectUrls=new Set();

 function reset(){
   generation++;signature='';observer?.disconnect();pending=[];sources.clear();visibleImages.clear();
   for(const url of objectUrls)URL.revokeObjectURL(url);
   objectUrls.clear();
 }
 async function loadCover(item){
   // Only read tag slices for a visible track. This never creates an audio player or starts a network lookup.
   const {song,teacherName}=item;
   if(song.manualCover){
     const blob=manualCoverBlob(song.manualCover);
     return blob?{blob,source:'manual'}:null;
   }
   let original=null;
   if(!song.fileName)original=await getAudio(song.id);
   const identity=artworkIdentity(song,song.fileName||original?.name||'',teacherName);
   if(identity.title){
     const cached=await readCachedOnlineCover(identity.title,identity.artist).catch(()=>null);
     if(cached)return {blob:cached,source:'cache'};
   }
   original??=await getAudio(song.id);
   const embedded=original?await readAlbumArt(original,identity):null;
   return embedded?{blob:embedded,source:'file'}:null;
 }
 function pump(){
   while(workers<2 && pending.length){
     const item=pending.shift(),stamp=generation;
     workers++;
     loadCover(item).then(result=>{
       if(stamp!==generation||!result)return;
       const url=URL.createObjectURL(result.blob);objectUrls.add(url);
       for(const image of visibleImages.get(item.song.id)||[]){
         image.onload=()=>{if(stamp===generation){image.hidden=false;image.parentElement.dataset.coverSource=result.source;}};
         image.onerror=()=>{image.hidden=true;};
         image.src=url;
       }
     }).catch(()=>{}).finally(()=>{workers--;pump();});
   }
 }
 function queue(image){
   const songId=image.dataset.homeArt,item=sources.get(songId);
   if(!item || item.queued)return;
   item.queued=true;pending.push(item);pump();
 }
 const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
   for(const entry of entries)if(entry.isIntersecting){observer.unobserve(entry.target);queue(entry.target.querySelector('img'));}
 },{rootMargin:'96px'}):null;

 function render(teachers,revisions,isExampleClass){
   const samples=new Set(teachers.filter(isExampleClass).map(t=>t.id));
   const firstClass=samples.size===teachers.length;
   const next=JSON.stringify(teachers.map(t=>[t.id,t.name,t.schedule,samples.has(t.id),t.tracks.filter(song=>song.hasAudio).map(song=>[song.id,song.title,song.artist,song.fileName,song.manualCover?.stamp,song.manualCover?.url,revisions.get(song.id)||0])]));
   if(next===signature)return;
   const focus=groups.contains(document.activeElement)?[document.activeElement.dataset.homeTeacher,document.activeElement.dataset.homeSong]:null;
   reset();signature=next;
   container.querySelector('#home-add-teacher').classList.toggle('first-class-action',firstClass);
   container.querySelector('#home-add-teacher span').textContent=firstClass?'내 첫 수업 만들기':'선생님 추가';
   container.querySelector('#home-instruction').textContent=firstClass?
     '수업을 만들고 음원을 연결하세요. 예시 수업에서는 테스트 음원으로 연습할 수 있어요.':'선생님을 선택하거나 수업 카드에 음원을 놓으세요.';
   // Faded add buttons: a card closing each weekday (that day preselected) and a row below for any other day.
   const addTeacher=group=>{
     const undecided=group.label==='요일 미정',day=undecided?'':group.label.slice(0,1);
     return `<button type="button" class="home-add home-add-teacher" data-home-add-day="${escapeHomeText(day)}" aria-label="${escapeHomeText(undecided?'선생님 추가':group.label+'에 선생님 추가')}">${homeIcon('plus')}<span>선생님 추가</span></button>`;
   };
   const addAnyDay=firstClass?'':`<button type="button" class="home-add home-add-class" data-home-add-day="">${homeIcon('plus')}<span>수업 추가</span><small>다른 요일과 시간으로 새 수업을 만들어요</small></button>`;
   groups.innerHTML=groupClassesByDay(teachers).map(group=>`<section class="home-day"><h2>${escapeHomeText(group.label)}</h2><div class="home-classes">${group.teachers.map(teacher=>{
     const owner=escapeHomeText(teacher.id),connected=teacher.tracks.filter(song=>song.hasAudio);
     const songs=connected.map(song=>{
       sources.set(song.id,{song,teacherName:teacher.name});
       return `<button type="button" class="home-song" data-home-song="${escapeHomeText(song.id)}" data-song-owner="${owner}"><span class="home-sleeve">${homeIcon('music')}<img hidden alt="" decoding="async" data-home-art="${escapeHomeText(song.id)}"></span><span class="home-song-info"><strong>${escapeHomeText(song.title)}</strong>${song.artist?`<small>${escapeHomeText(song.artist)}</small>`:''}</span></button>`;
     }).join('');
     return `<article class="home-class" data-drop-teacher="${owner}"><button type="button" class="home-class-open" data-home-teacher="${owner}"><span><strong>${escapeHomeText(teacher.name)} 선생님${samples.has(teacher.id)?'<b class="sample-class-label">예시</b>':''}</strong><small>${escapeHomeText(teacher.schedule||'일정 미정')}</small></span>${homeIcon('chevron')}</button><div class="home-class-songs">${songs||'<span class="home-unconnected">음원 연결 전</span>'}</div></article>`;
   }).join('')}${firstClass?'':addTeacher(group)}</div></section>`).join('')+addAnyDay;
   const images=groups.querySelectorAll('[data-home-art]');
   for(const image of images){
     const id=image.dataset.homeArt;
     if(!visibleImages.has(id))visibleImages.set(id,[]);
     visibleImages.get(id).push(image);
   }
   for(const image of images){
     const sleeve=image.parentElement;
     if(observer)observer.observe(sleeve);else if(sleeve.getBoundingClientRect().top<innerHeight+100)queue(image);
   }
   if(focus){
     const [teacher,song]=focus;
     const selector=teacher?`[data-home-teacher="${CSS.escape(teacher)}"]`:song?`[data-home-song="${CSS.escape(song)}"]`:'';
     if(selector)groups.querySelector(selector)?.focus({preventScroll:true});
   }
 }
 groups.onclick=event=>{
   const add=event.target.closest('[data-home-add-day]');
   if(add){addClass?.(add.dataset.homeAddDay);return;}
   const button=event.target.closest('button');
   if(button)openTeacher(button.dataset.homeTeacher||button.dataset.songOwner,button.dataset.homeSong);
 };
 return {render,reset};
}
