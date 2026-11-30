// Covers are optional. Keep network and image decoding outside the audio transport.
export function createAlbumCoverDisplay(container, readEmbedded, findOnline) {
  const image=container.querySelector('img');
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
      if (current !== request) return false;
      objectUrl=url;
      image.alt=request.title+' 앨범 커버';
      image.src=url;
      container.removeAttribute('aria-hidden');
      container.dataset.coverSource=source;
      container.title=source==='file' ? '음원에 포함된 앨범 커버' : '앨범 커버 · Cover Art Archive';
      container.classList.add('has-cover');
      return true;
    } catch { return false; }
    finally { if (url!==objectUrl) URL.revokeObjectURL(url); }
  }

  async function load(request) {
    try {
      if (await show(await readEmbedded(request.blob),'file',request)) return;
      if (current !== request || !request.title || !request.artist) return;
      const cover=await findOnline(request.title,request.artist,{signal:request.controller.signal});
      await show(cover,'online',request);
    } catch { /* A missing cover leaves the default record visible. */ }
  }

  function update(song,blob) {
    if (!song || !blob) { if (current) clear(); return; }
    const title=(song.title || '').trim(),artist=(song.artist || '').trim();
    if (current?.id===song.id && current.blob===blob && current.title===title && current.artist===artist) return;
    clear();
    current={id:song.id,blob,title,artist,controller:new AbortController()};
    void load(current);
  }
  return {update,clear};
}
