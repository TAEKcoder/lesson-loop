import { readEmbeddedLyrics, coverFileIdentity } from './track-identity.js';

const cacheName='lesson-loop-lyrics-v1';
const client='Lesson Loop 1.7.18 (https://github.com/TAEKcoder/lesson-loop)';
const memory=new Map();
let nextLookupAt=0, lookupQueue=Promise.resolve();
const keyText=text=>String(text || '').normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();

export function parseLyricText(value) {
  const text=String(value || '').slice(0,65536).replace(/\r\n?/gu,'\n').trim();
  const offset=Number(/^\s*\[offset:\s*([+-]?\d+)\s*\]/imu.exec(text)?.[1] || 0)/1000;
  const lines=[];
  for (const row of text.split('\n')) {
    const stamps=/^\s*((?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*)+)/u.exec(row);
    if (!stamps) continue;
    const words=row.slice(stamps[0].length).trim();
    for (const match of stamps[1].matchAll(/\[(\d+):(\d{2})(?:[.:](\d+))?\]/gu)) {
      if (Number(match[2])>=60) continue;
      const time=Number(match[1])*60+Number(match[2])+Number('0.'+(match[3] || '0'))-offset;
      lines.push({time:Math.max(0,time),text:words});
    }
  }
  return {text,lines:lines.some(line=>line.text)?lines.sort((a,b)=>a.time-b.time):[]};
}

export function matchLyricRecord(records, title, artist, duration) {
  if (!Array.isArray(records) || !Number.isFinite(duration) || duration<=0 || !title || !artist) return null;
  const matches=records.filter(item=>item && keyText(item.trackName)===keyText(title) &&
    keyText(item.artistName)===keyText(artist) && Number.isFinite(item.duration) && Math.abs(item.duration-duration)<=2 &&
    (item.instrumental===true || item.syncedLyrics || item.plainLyrics));
  matches.sort((a,b)=>Math.abs(a.duration-duration)-Math.abs(b.duration-duration) || Number(Boolean(b.syncedLyrics))-Number(Boolean(a.syncedLyrics)));
  if (!matches.length) return null;
  const best=matches[0];
  if (best.instrumental) return {status:'instrumental',source:'LRCLIB'};
  const lyrics=parseLyricText(best.syncedLyrics || best.plainLyrics);
  return lyrics.text ? {...lyrics,status:'ready',source:'LRCLIB'} : null;
}

function remember(key,value) {
  memory.set(key,value);
  if (memory.size>60) memory.delete(memory.keys().next().value);
}
async function readCached(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    const cache=await globalThis.caches.open(cacheName), response=await cache.match(key);
    if (response) {const value=await response.json();remember(key,value);return value;}
  } catch { /* Cache storage can be disabled in private windows. */ }
  return null;
}
async function cacheResult(key,value) {
  remember(key,value);
  try {
    const cache=await globalThis.caches.open(cacheName);
    await cache.put(key,Response.json(value));
    const keys=await cache.keys();
    await Promise.all(keys.slice(0,Math.max(0,keys.length-120)).map(item=>cache.delete(item)));
  } catch { /* Local playback is independent of lyrics caching. */ }
}

async function lookup(title,artist,duration,signal) {
  const key='https://lesson-loop.invalid/lyrics/'+encodeURIComponent(JSON.stringify([keyText(artist),keyText(title),Math.round(duration)]));
  const cached=await readCached(key);
  if (cached || signal.aborted) return cached;
  const unavailable={status:'unavailable'};
  if (globalThis.navigator?.onLine===false) return unavailable;
  const search=new URL('https://lrclib.net/api/search');
  search.searchParams.set('artist_name',artist);
  search.searchParams.set('track_name',title);
  const controller=new AbortController(), cancel=()=>controller.abort();
  signal.addEventListener('abort',cancel,{once:true});
  const run=async()=>{
    if (signal.aborted) return null;
    const delay=nextLookupAt-Date.now();
    if (delay>1000) return unavailable;
    if (delay>0) await new Promise(resolve=>setTimeout(resolve,delay));
    if (signal.aborted) return null;
    const timer=setTimeout(cancel,8000);
    try {
      const response=await fetch(search,{signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer',headers:{'Lrclib-Client':client}});
      if (response.status===429) {
        const retry=response.headers.get('Retry-After') || '';
        const seconds=/^\d+$/u.test(retry)?Number(retry):Math.ceil((Date.parse(retry)-Date.now())/1000);
        nextLookupAt=Date.now()+1000*Math.max(1,Number.isFinite(seconds)?seconds:60)+300;
      }
      if (response.status===404) return {status:'missing'};
      if (!response.ok) return unavailable;
      const value=matchLyricRecord(await response.json(),title,artist,duration);
      if (value && !signal.aborted) await cacheResult(key,value);
      return value || {status:'missing'};
    } catch {return unavailable;}
    finally {clearTimeout(timer);nextLookupAt=Math.max(nextLookupAt,Date.now()+250);}
  };
  const result=lookupQueue.then(run,run);
  lookupQueue=result.catch(()=>{});
  try {return await result;} finally {signal.removeEventListener('abort',cancel);}
}

export async function resolveTrackLyrics(song,blob,teacherName,duration,signal) {
  const local=await readEmbeddedLyrics(blob);
  if (signal.aborted) return null;
  if (local.text || local.lines.length) {
    const parsed=parseLyricText(local.text);
    return {status:'ready',source:'음원 파일',text:parsed.text,lines:local.lines.length?local.lines:parsed.lines};
  }
  const identity=coverFileIdentity(song.fileName || blob.name,song.fileTeacher || teacherName,song.fileTags);
  const artist=identity.artist || local.artist;
  if (!artist || !identity.title || !duration || [artist,identity.title].some(part=>part.length>220 || /[\\/\u0000-\u001f]/u.test(part)))
    return {status:'missing'};
  return lookup(identity.title,artist,duration,signal);
}

export function createLyricsDisplay({button,showModal,position}) {
  let active=null, currentLine=-1;
  function highlight(time, follow=false) {
    const panel=document.getElementById('lyrics-content');
    if (!panel || !panel.closest('dialog')?.open) return;
    const lines=active?.value?.lines;
    if (!lines?.length) return;
    let start=0,end=lines.length;
    while (start<end) {
      const mid=(start+end)>>>1;
      if (lines[mid].time<=time) start=mid+1; else end=mid;
    }
    const index=start-1;
    if (index===currentLine) return;
    const prev=panel.children[currentLine], next=panel.children[index];
    prev?.classList.remove('is-current');
    prev?.removeAttribute('aria-current');
    next?.classList.add('is-current');
    next?.setAttribute('aria-current','true');
    currentLine=index;
    if (follow && next) next.scrollIntoView({block:'nearest',behavior:'instant'});
  }
  function paint() {
    const title=document.getElementById('lyrics-track-name');
    if (!title || !title.closest('dialog')?.open) return;
    const panel=document.getElementById('lyrics-content'), source=document.getElementById('lyrics-source');
    title.textContent=active?.name || '';
    const value=active?.value;
    source.textContent=value?.source || '';
    currentLine=-1;
    panel.replaceChildren();
    if (value?.status==='ready') {
      if (value.lines.length) {
        const group=document.createDocumentFragment();
        value.lines.forEach(line=>{
          const p=document.createElement('p');p.className='lyric-line';p.textContent=line.text;group.append(p);
        });
        panel.append(group);
        highlight(position(),true);
      } else {
        const pre=document.createElement('pre');pre.textContent=value.text;panel.append(pre);
      }
    } else {
      const status=document.createElement('p');
      status.setAttribute('role','status');
      status.textContent=!active?'음원을 연결하면 가사를 확인할 수 있어요.':({
        loading:'가사를 찾고 있어요…',missing:'이 곡에서 확인할 수 있는 가사가 없어요.',
        instrumental:'가사가 없는 연주곡이에요.',unavailable:'지금은 온라인 가사를 불러올 수 없어요.'
      })[value?.status || 'loading'];
      panel.append(status);
    }
  }
  function load(request) {
    request.value={status:'loading'};
    paint();
    resolveTrackLyrics(request.song,request.blob,request.teacher,request.duration,request.controller.signal)
      .catch(()=>({status:'unavailable'}))
      .then(value=>{if (active===request && value) {request.value=value;paint();}});
  }
  function clear() {
    active?.controller.abort();
    active=null;
    button.disabled=true;
    paint();
  }
  function update(song,blob,teacher,duration) {
    if (!blob || !song || !duration) {if (active) clear();else button.disabled=true;return;}
    if (active?.song.id===song.id && active.blob===blob && active.duration===duration &&
        active.filename===song.fileName && active.teacher===(song.fileTeacher || teacher)) {
      if (active.name!==song.title) {active.name=song.title;paint();}
      return;
    }
    active?.controller.abort();
    active={song,blob,name:song.title,filename:song.fileName,teacher:song.fileTeacher || teacher,duration,controller:new AbortController()};
    button.disabled=false;
    load(active);
  }
  button.onclick=()=>{
    showModal('가사','<section class="track-lyrics"><h3 id="lyrics-track-name"></h3><p id="lyrics-source"></p><div id="lyrics-content"></div></section>','LYRICS');
    if (active?.value?.status==='unavailable' && globalThis.navigator?.onLine!==false) load(active); else paint();
  };
  return {update,clear,highlight};
}
