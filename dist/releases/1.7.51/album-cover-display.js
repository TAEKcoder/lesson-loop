import { applyAlbumPalette, resetAlbumPalette } from './art-palette.js';
import { artworkIdentity } from './track-identity.js';
import { getCoverCredit } from './online-cover.js';
import { manualCoverBlob } from './manual-cover.js';

// The old sleeve is decorative during the insertion. Its URL stays alive only
// until the record is inside; the interactive cover always describes the selected track.
function createSleeveExchange(container) {
  const disc=container.querySelector('.vinyl');
  const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
  let motion=null, inserted=null, outgoing='', fallbackTimer;

  function releaseSleeve() {
    if (!outgoing) return;
    container.style.removeProperty('--outgoing-sleeve');
    URL.revokeObjectURL(outgoing);
    outgoing='';
  }
  function reset() {
    clearTimeout(fallbackTimer);
    container.removeAttribute('data-disc-inserted');
    inserted=null;
    motion?.cancel();
    motion=null;
    releaseSleeve();
  }
  function move(to,duration) {
    // Individual translate composes with the spinning record's own rotation.
    const from=getComputedStyle(disc).translate;
    motion?.cancel();
    motion=disc.animate([{translate:from},{translate:to}],{
      duration,easing:'cubic-bezier(.25,.65,.25,1)',fill:'both'
    });
    return motion;
  }
  function emerge() {
    if (!inserted) return;
    container.removeAttribute('data-disc-inserted');
    clearTimeout(fallbackTimer);
    inserted=null;
    releaseSleeve();
    if (reduce.matches) {reset();return;}
    const emerging=move('0px',280);
    emerging.finished.then(()=>{
      if (motion===emerging) {emerging.cancel();motion=null;}
    },()=>{});
  }
  function insert(oldUrl) {
    if (oldUrl) {
      releaseSleeve();
      outgoing=oldUrl;
      container.style.setProperty('--outgoing-sleeve','url("'+oldUrl+'")');
    }
    if (reduce.matches || !disc?.animate) {reset();return;}
    if (inserted) return;
    container.setAttribute('data-disc-inserted','');
    const gate=move('-40%',180).finished.catch(()=>{});
    inserted=gate;
    gate.then(()=>{
      if (inserted!==gate) return;
      releaseSleeve();
      // A remote search may take seconds. Give the neutral jacket a record
      // in the meantime; late artwork gets a fresh exchange of its own.
      fallbackTimer=setTimeout(emerge,1400);
    });
  }
  reduce.addEventListener?.('change',()=>{if (reduce.matches) reset();});
  return {insert,emerge,reset,get inserted(){return inserted;}};
}

// Covers are optional. Keep network and image decoding outside the audio transport.
export function createAlbumCoverDisplay(container, readEmbedded, findOnline, onAppearanceChange, onReviewChange) {
  const exchange=createSleeveExchange(container);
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
  let pendingTrackId=null;
  let reveals=[];

  function setCoverButton(manual) {
    const label=manual?'커버 관리':'커버 새로고침';
    button.querySelector('span').textContent=label;
    button.title='앨범 '+label;
    button.setAttribute('aria-label',button.title);
  }
  function clear(notify=true, nextTrackId=null, exchanging=false) {
    if (!exchanging) exchange.reset();
    current?.controller.abort();
    current=null;
    pendingTrackId=nextTrackId;
    for (const animation of reveals) animation.cancel();
    reveals=[];
    if (notify) onReviewChange?.(null);
    container.classList.remove('has-cover');
    container.removeAttribute('data-cover-source');
    container.removeAttribute('title');
    button.disabled=true;
    setCoverButton(false);
    button.removeAttribute('aria-busy');
    image.removeAttribute('src');
    background.removeAttribute('src');
    card.classList.remove('has-album-backdrop');
    if (!pendingTrackId) {
      resetAlbumPalette();
      repaint();
    }
    image.alt='';
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl='';
  }

  function beginTrackChange(song) {
    exchange.insert(objectUrl);
    objectUrl='';
    clear(true,song?.hasAudio ? song.id : null,true);
  }

  function finishLookup(request) {
    if (current!==request || pendingTrackId!==request.id) return;
    pendingTrackId=null;
    const gate=exchange.inserted;
    if (gate) gate.then(()=>{if(current===request && exchange.inserted===gate) exchange.emerge();});
    resetAlbumPalette();
    repaint();
  }

  async function show(blob, source, request) {
    if (!blob || current !== request || (request.manualCover && source!=='manual')) return false;
    const url=URL.createObjectURL(blob);
    try {
      const probe=new Image();
      probe.src=url;
      await probe.decode();
      if (current !== request || (source==='file' && container.dataset.coverSource==='online')) return false;
      if (pendingTrackId===request.id || objectUrl) {
        exchange.insert(objectUrl);
        objectUrl='';
      }
      const gate=exchange.inserted;
      if (gate) await gate;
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
      request.credit=source==='online' ? getCoverCredit(blob) : null;
      request.source=source;
      container.title=source==='manual' ? '링크로 지정한 앨범 커버' : source==='file' ? '음원에 포함된 앨범 커버' : request.credit ?
        request.credit.artist+' · '+request.credit.title : '온라인 앨범 커버';
      container.classList.add('has-cover');
      applyAlbumPalette(probe);
      repaint();
      pendingTrackId=null;
      if (gate) {
        exchange.emerge();
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && image.animate) {
          for (const animation of reveals) animation.cancel();
          reveals=[image,background].map(node=>node.animate(
            [{opacity:0},{opacity:1}],{duration:210,easing:'ease-out'}));
        }
      }
      onReviewChange?.(request);
      return true;
    } catch { return false; }
    finally { if (url!==objectUrl) URL.revokeObjectURL(url); }
  }

  async function load(request) {
    if (request.manualCover) {
      const shown=await show(manualCoverBlob(request.manualCover),'manual',request);
      if (current===request) {
        request.status=shown?'manual':'manual-missing';
        finishLookup(request);
        onReviewChange?.(request);
      }
      return;
    }
    const signal=request.controller.signal;
    const embedded=readEmbedded(request.blob,request.identity)
      .then(cover=>show(cover,'file',request));
    const {title,artist}=request.identity;
    const online=title ? findOnline(title,artist,{signal}).then(cover=>show(cover,'online',request)) : false;
    const [,result]=await Promise.allSettled([embedded,online]);
    if (current===request) {
      request.status=result.value?'found':navigator.onLine===false?'offline':'missing';
      finishLookup(request);
      onReviewChange?.(request);
    }
  }

  function update(song,blob,teacherName='') {
    if (!song || !blob) {
      if (current || (pendingTrackId && (pendingTrackId!==song?.id || !song.hasAudio))) clear();
      return;
    }
    const filename=song.fileName || blob.name || '';
    teacherName=song.fileTeacher || teacherName;
    const identity=artworkIdentity(song,filename,teacherName);
    const manualCover=song.manualCover || null;
    const sameSource=current?.id===song.id && current.blob===blob && current.filename===filename;
    if (sameSource && current.teacherName===teacherName && current.identity.title===identity.title &&
        current.identity.artist===identity.artist && current.manualCover?.stamp===manualCover?.stamp &&
        current.manualCover?.url===manualCover?.url && current.manualCover?.data===manualCover?.data) return;
    if (objectUrl) beginTrackChange(song);
    const exchanging=pendingTrackId===song.id;
    clear(!sameSource,exchanging ? song.id : null,exchanging);
    current={id:song.id,blob,filename,teacherName,identity,manualCover,title:identity.title || '음원',
      controller:new AbortController(),status:manualCover?'manual-loading':'searching',source:null,credit:null};
    setCoverButton(Boolean(manualCover));
    button.disabled=false;
    onReviewChange?.(current);
    void load(current);
  }
  async function refresh() {
    if (!current || button.disabled) return;
    if (current.manualCover) return;
    current.controller.abort();
    const request={...current,status:'refreshing',controller:new AbortController()};
    current=request;
    button.disabled=true;
    button.setAttribute('aria-busy','true');
    onReviewChange?.(request);
    const embedded=objectUrl ? null : readEmbedded(request.blob,request.identity)
      .then(cover=>show(cover,'file',request)).catch(()=>false);
    try {
      if (navigator.onLine===false) {
        request.status='offline';
        return '인터넷에 연결한 뒤 커버를 다시 검색해 주세요.';
      }
      const {title,artist}=request.identity;
      const cover=await findOnline(title,artist,{signal:request.controller.signal,refresh:true});
      const shown=await show(cover,'online',request);
      if (current===request) {
        request.status=shown?'found':'missing';
        if (shown && request.credit && artist) return request.credit.artist+' · '+request.credit.title+' 확인. 앨범 커버를 업데이트했습니다.';
        return shown?'앨범 커버를 업데이트했습니다.':'일치하는 커버를 찾지 못했어요. 곡 정보 확인에서 가수와 곡명을 확인해 주세요.';
      }
    } catch {
      if (current===request) {
        request.status='missing';
        return '앨범 커버를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
      }
    } finally {
      if (current===request) {
        button.disabled=false;button.removeAttribute('aria-busy');onReviewChange?.(request);
        if (pendingTrackId===request.id) void Promise.resolve(embedded).then(()=>finishLookup(request));
      }
    }
  }
  return {update,clear,beginTrackChange,refresh};
}
