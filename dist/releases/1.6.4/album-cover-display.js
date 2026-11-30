import { applyAlbumPalette, resetAlbumPalette } from './art-palette.js';
import { coverFileIdentity } from './track-identity.js';

// Covers are optional. Keep network and image decoding outside the audio transport.
export function createAlbumCoverDisplay(container, readEmbedded, findOnline, onAppearanceChange) {
  const image=container.querySelector('img');
  const button=container.querySelector('#refresh-cover');
  const card=container.closest('#player-card');
  const background=card.querySelector('.player-art-background img');
  const themeMeta=document.querySelector('meta[name="theme-color"]');
  const defaultThemeColor=themeMeta?.content;
  function repaint() {
    if (themeMeta) themeMeta.content=document.documentElement.style.getPropertyValue('--album-bg') || defaultThemeColor;
    onAppearanceChange?.();
  }
  let current=null;
  let objectUrl='';

  function clear() {
    current?.controller.abort();
    current=null;
    container.classList.remove('has-cover');
    container.removeAttribute('data-cover-source');
    container.removeAttribute('title');
    button.disabled=true;
    button.removeAttribute('aria-busy');
    image.removeAttribute('src');
    background.removeAttribute('src');
    card.classList.remove('has-album-backdrop');
    resetAlbumPalette();
    repaint();
    image.alt='';
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl='';
  }

  async function show(blob, source, request) {
    if (!blob || current !== request) return false;
    const url=URL.createObjectURL(blob);
    try {
      const probe=new Image();
      probe.src=url;
      await probe.decode();
      if (current !== request || (source==='file' && container.dataset.coverSource==='online')) return false;
      const previous=objectUrl;
      objectUrl=url;
      image.alt=request.title+' 앨범 커버';
      image.src=url;
      background.src=url;
      card.classList.add('has-album-backdrop');
      if (previous) URL.revokeObjectURL(previous);
      container.removeAttribute('aria-hidden');
      container.dataset.coverSource=source;
      container.title=source==='file' ? '음원에 포함된 앨범 커버' : '앨범 커버 · Cover Art Archive';
      container.classList.add('has-cover');
      applyAlbumPalette(probe);
      repaint();
      return true;
    } catch { return false; }
    finally { if (url!==objectUrl) URL.revokeObjectURL(url); }
  }

  async function load(request) {
    const signal=request.controller.signal;
    const embedded=readEmbedded(request.blob,request.identity)
      .then(cover=>show(cover,'file',request));
    const {title,artist}=request.identity;
    const online=title ? findOnline(title,artist,{signal}).then(cover=>show(cover,'online',request)) : null;
    await Promise.allSettled([embedded,online]);
  }

  function update(song,blob,teacherName='') {
    if (!song || !blob) { if (current) clear(); return; }
    const filename=song.fileName || blob.name || '';
    teacherName=song.fileTeacher || teacherName;
    if (current?.id===song.id && current.blob===blob && current.filename===filename && current.teacherName===teacherName) return;
    clear();
    const identity=coverFileIdentity(filename,teacherName);
    current={id:song.id,blob,filename,teacherName,identity,title:identity.title || '음원',controller:new AbortController()};
    button.disabled=false;
    void load(current);
  }
  async function refresh() {
    if (!current || button.disabled) return;
    current.controller.abort();
    const request={...current,controller:new AbortController()};
    current=request;
    button.disabled=true;
    button.setAttribute('aria-busy','true');
    try {
      if (!objectUrl) void readEmbedded(request.blob,request.identity).then(cover=>show(cover,'file',request)).catch(()=>{});
      if (navigator.onLine===false) return '인터넷에 연결한 뒤 커버를 다시 검색해 주세요.';
      const {title,artist}=request.identity;
      const cover=await findOnline(title,artist,{signal:request.controller.signal,refresh:true});
      const shown=await show(cover,'online',request);
      if (current===request) return shown?'앨범 커버와 배경을 업데이트했습니다.':'일치하는 새 앨범 커버를 찾지 못했어요.';
    } catch {
      if (current===request) return '앨범 커버를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
    } finally {
      if (current===request) {button.disabled=false;button.removeAttribute('aria-busy');}
    }
  }
  return {update,clear,refresh};
}
