import { coverFileIdentity } from './track-identity.js';

// Covers are optional. Keep network and image decoding outside the audio transport.
export function createAlbumCoverDisplay(container, readEmbedded, findOnline) {
  const image=container.querySelector('img');
  const card=container.closest('#player-card');
  const background=card.querySelector('.player-art-background img');
  let current=null;
  let objectUrl='';

  function clear() {
    current?.controller.abort();
    current=null;
    container.classList.remove('has-cover');
    container.removeAttribute('data-cover-source');
    container.removeAttribute('title');
    container.setAttribute('aria-hidden','true');
    image.removeAttribute('src');
    background.removeAttribute('src');
    card.classList.remove('has-album-backdrop');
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
    void load(current);
  }
  return {update,clear};
}
