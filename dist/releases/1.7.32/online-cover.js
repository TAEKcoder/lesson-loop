// A background lookup uses only the supplied filename-derived title and artist. No audio is sent.
const coverCacheName='lesson-loop-covers-v1';
const imageLimit=1024*1024, searchLimit=2*1024*1024;
const recent=new Map(), pending=new Map();
const creditsByCover=new WeakMap();
const creditHeader='X-Lesson-Loop-Credit';
let searchGate=Promise.resolve(), nextSearch=0;

const searchText=value=>typeof value==='string'?value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/gu,' ').replace(/\s+/gu,' ').trim():'';
const comparable=value=>searchText(value).toLowerCase().replace(/[\s.'’ʻ\-‐‑–—]/gu,'');
const quoted=value=>'"'+value.replace(/[+\-=&|><!(){}\[\]^"~*?:\\/]/gu,'\\$&')+'"';
const uuid=value=>typeof value==='string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/iu.test(value);
const options=signal=>({signal,credentials:'omit',referrerPolicy:'no-referrer'});

function catalogIdentity(title,artist) {
  title=searchText(title);artist=searchText(artist);
  // Local phonetic spellings of the track listed on THEBLACKLABEL's CRASH EP.
  if (['alldayproject','올데이프로젝트'].includes(comparable(artist)) &&
      ['doitlikethis','두잇라잇디스','두잇라이크디스','두잇라익디스'].includes(comparable(title))) {
    return {title:'DO IT LIKE THIS',artist:'ALLDAY PROJECT'};
  }
  return {title,artist};
}

/** The recording's actual credit; title-only lookups have no supplied artist to compare. */
export function getCoverCredit(blob) {
  return creditsByCover.get(blob) || null;
}

function remember(key,blob,ttl=Infinity) {
  recent.delete(key);
  recent.set(key,{blob,expires:Date.now()+ttl});
  if (recent.size>32) recent.delete(recent.keys().next().value);
}
function cacheKey(key) {
  // This is a Cache Storage key only; it is never passed to fetch.
  return 'https://lesson-loop.invalid/cover/'+encodeURIComponent(key);
}
async function storedCover(key) {
  try {
    const cache=await globalThis.caches.open(coverCacheName);
    const hit=await cache.match(cacheKey(key));
    if (hit) {
      const blob=await hit.blob();
      if (blob.size && blob.size<=imageLimit && ['image/jpeg','image/png','image/webp'].includes(blob.type)) {
        try {
          const saved=JSON.parse(decodeURIComponent(hit.headers.get(creditHeader) || 'null'));
          if (saved?.key===key && saved.source==='MusicBrainz' && typeof saved.title==='string' &&
              typeof saved.artist==='string' && saved.artist && searchable(saved.title,saved.artist)) {
            creditsByCover.set(blob,Object.freeze({title:saved.title,artist:saved.artist,source:saved.source}));
          }
        } catch { /* Older covers have no catalog credit. */ }
        return blob;
      }
      await cache.delete(cacheKey(key));
    }
  } catch { /* Private browsing and file URLs may disallow persistent cache. */ }
  return null;
}
async function storeCover(key,blob) {
  try {
    const cache=await globalThis.caches.open(coverCacheName);
    const credit=getCoverCredit(blob);
    const headers=credit ? {[creditHeader]:encodeURIComponent(JSON.stringify({key,...credit}))} : {};
    await cache.put(cacheKey(key),new Response(blob,{headers}));
    const keys=await cache.keys();
    await Promise.all(keys.slice(0,Math.max(0,keys.length-120)).map(old=>cache.delete(old)));
  } catch { /* The in-memory result is still usable if the device storage is full. */ }
}

function waitForSlot(signal) {
  const turn=searchGate.then(async()=>{
    if (signal.aborted) return;
    while (!signal.aborted && nextSearch>Date.now()) await new Promise(resolve=>{
      const finish=()=>{clearTimeout(timer);signal.removeEventListener('abort',finish);resolve();};
      const timer=setTimeout(finish,nextSearch-Date.now());
      signal.addEventListener('abort',finish,{once:true});
    });
    if (!signal.aborted) nextSearch=Date.now()+1000;
  });
  searchGate=turn.catch(()=>{});
  return turn;
}

async function boundedBytes(response,limit) {
  const length=Number(response.headers.get('Content-Length'));
  if (!response.ok || length>limit || !response.body) { await response.body?.cancel();return null; }
  const reader=response.body.getReader(), chunks=[];
  let total=0;
  while (true) {
    const {done,value}=await reader.read();
    if (done) break;
    total+=value.length;
    if (total>limit) { await reader.cancel();return null; }
    chunks.push(value);
  }
  const bytes=new Uint8Array(total);
  let at=0;
  for (const chunk of chunks) {bytes.set(chunk,at);at+=chunk.length;}
  return bytes;
}

function artistMatches(wanted,credits) {
  if (!Array.isArray(credits)||!credits.length) return false;
  const normalized=comparable(wanted);
  const combined=field=>credits.map(c=>String(c?.[field] || c?.artist?.name || '')+(c?.joinphrase || '')).join('');
  if (normalized===comparable(combined('name'))) return true;
  const parts=credits.length===1?[wanted]:wanted.split(/\s*(?:,|&|;|×|\bfeat(?:uring)?\.?\s+|\bwith\s+|\band\s+|\s+x\s+)\s*/iu);
  return parts.length===credits.length && credits.every((credit,i)=>{
    const artist=credit?.artist;
    const names=[credit?.name,artist?.name,artist?.['sort-name'],...(artist?.aliases || []).map(alias=>alias?.name)];
    return names.some(value=>comparable(value)===comparable(parts[i]));
  });
}

function searchable(title,artist) {
  if (!comparable(title) || title.length>220 || artist.length>220 || (artist && !comparable(artist))) return false;
  // Reject directories, URLs, obvious disk filenames, numbered exports and anonymous capture IDs.
  const pathLike=value=>/^(?:[a-z]:[\\/]|[~./]*\/)|\\|:\/\/|\/.*\/|%2f|%5c|\/(?:[^/]+\.(?:mp3|wav|flac|m4a|aiff?|ogg|opus|webm))$/iu.test(value);
  if (title.includes('/') || pathLike(title) || pathLike(artist) || /\.(?:mp3|wav|flac|m4a|aiff?|ogg|opus|webm)$/iu.test(title)) return false;
  if (/^(?:(?:track|audio|recording|untitled|트랙|오디오|녹음|수업곡)[\s._-]*)?[\d\s.:_()#-]+$/iu.test(title) || uuid(title)) return false;
  if (artist) return true;
  const letters=title.match(/\p{L}/gu) || [];
  if (letters.length<3) return false;
  return !/^(?:untitled|unknown(?:[ _-]+title)?|new recording|track|audio|demo|intro|outro|instrumental|remix|love|home|hello|녹음|무제|제목\s*없음|준비운동(?:곡)?|수업곡|연습곡|새로운 녹음)$/iu.test(title) &&
    !/^[a-z]{1,3}$/iu.test(title) && !/^[a-f\d]{16,}$/iu.test(title);
}

function titleOnlyMatches(data,title) {
  const records=data.recordings;
  // A later page could contain a different performer of the exact same title.
  if (!Array.isArray(records) || !records.length || data.count!==records.length || (data.offset??0)!==0) return [];
  const exact=records.filter(record=>searchText(record.title).toLowerCase()===title.toLowerCase());
  let artistId;
  for (const record of exact) {
    const credits=record['artist-credit'];
    if (!Array.isArray(credits) || credits.length!==1) return [];
    const artist=credits[0]?.artist;
    const name=searchText(artist?.name || credits[0]?.name);
    if (!name || /^(?:various artists|\[?(?:unknown(?: artist)?|anonymous|no artist)\]?|아티스트 미상)$/iu.test(name) ||
        !uuid(artist?.id) || (artistId && artistId!==artist.id.toLowerCase())) return [];
    artistId=artist.id.toLowerCase();
  }
  return exact;
}

function coverCandidates(data,title,artist) {
  const ranked=[];
  const matches=artist
    ? (data.recordings || []).filter(rec=>comparable(rec.title)===comparable(title) && artistMatches(artist,rec['artist-credit']))
    : titleOnlyMatches(data,title);
  if (artist) {
    // Distinct artists can share both a credited name and a song title.
    const performers=new Set();
    for (const rec of matches) {
      const ids=rec['artist-credit'].map(c=>c.artist?.id);
      if (ids.every(uuid)) performers.add(ids.join(',').toLowerCase());
    }
    if (performers.size>1) return [];
  }
  for (const rec of matches) {
    const performer=artist || rec['artist-credit'][0].artist.name || rec['artist-credit'][0].name;
    const creditedArtists=rec['artist-credit'].map(c=>(c.name || c.artist.name)+(c.joinphrase || '')).join('');
    const credit=Object.freeze({title:rec.title,artist:creditedArtists,source:'MusicBrainz'});
    for (const release of rec.releases || []) {
      if (release.status && release.status!=='Official') continue;
      const group=release['release-group'] || {};
      // Original, artist-credited issues rank ahead of collections, live versions and reissues.
      const secondary=group['secondary-types'] || [];
      const penalty=(release.status==='Official'?0:4) + (secondary.length?8:0)
        + (artistMatches(performer,release['artist-credit'])?0:2)
        + (/live|karaoke|remix|instrumental|re-record/iu.test(rec.disambiguation || '')?4:0);
      const date=/^\d{4}(?:-\d{2}){0,2}$/u.test(release.date)?release.date:'9999';
      ranked.push({penalty,date,group:group.id,release:release.id,credit});
    }
  }
  ranked.sort((a,b)=>a.penalty-b.penalty || a.date.localeCompare(b.date));
  const urls=new Map();
  for (const item of ranked) {
    for (const [type,id] of [['release',item.release],['release-group',item.group]]) {
      if (!uuid(id)) continue;
      const url='https://coverartarchive.org/'+type+'/'+id+'/front-250';
      if (!urls.has(url)) urls.set(url,item.credit);
    }
    if (urls.size>=8) break;
  }
  return [...urls].slice(0,8);
}

function rasterType(bytes) {
  if (bytes?.length>=4 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'image/jpeg';
  if (bytes?.length>=8 && bytes[0]===137 && bytes[1]===80 && bytes[2]===78 && bytes[3]===71 &&
      bytes[4]===13 && bytes[5]===10 && bytes[6]===26 && bytes[7]===10) return 'image/png';
  if (bytes?.length>=12 && String.fromCharCode(...bytes.subarray(0,4))==='RIFF' &&
      String.fromCharCode(...bytes.subarray(8,12))==='WEBP') return 'image/webp';
  return '';
}

async function lookup(key,title,artist,signal,refresh) {
  const cached=refresh ? null : await storedCover(key);
  if (signal.aborted) return null;
  // Earlier releases cached the image alone. Recover its actual recording
  // credit online; allow the saved image to remain available offline.
  if (cached && getCoverCredit(cached)) {remember(key,cached);return cached;}
  if (globalThis.navigator?.onLine===false) return cached;
  const search=new URL('https://musicbrainz.org/ws/2/recording/');
  search.searchParams.set('query','recording:'+quoted(title)+(artist?' AND artist:'+quoted(artist):''));
  search.searchParams.set('fmt','json');search.searchParams.set('limit',artist?'12':'25');
  let response;
  for (let attempt=0;attempt<2;attempt++) {
    if (nextSearch-Date.now()>4000) return null;
    await waitForSlot(signal);
    if (signal.aborted) return null;
    response=await fetch(search,{...options(signal),cache:'no-store'});
    if (![429,502,503,504].includes(response.status)) break;
    await response.body?.cancel();
    const retry=response.headers.get('Retry-After');
    const delay=retry && /^\d+$/u.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now();
    const backoff=Math.min(86400000,Math.max(2000,Number.isFinite(delay)?delay:0));
    nextSearch=Math.max(nextSearch,Date.now()+backoff);
    if (attempt || backoff>4000) return null;
  }
  const json=await boundedBytes(response,searchLimit);
  if (!json) return null;
  const urls=coverCandidates(JSON.parse(new TextDecoder().decode(json)),title,artist);
  for (const [url,credit] of urls) {
    if (signal.aborted) return null;
    const candidate=new AbortController();
    const cancel=()=>candidate.abort();
    signal.addEventListener('abort',cancel,{once:true});
    const timeout=setTimeout(cancel,5000);
    try {
      const image=await fetch(url,{...options(candidate.signal),cache:refresh?'reload':'default'});
      const bytes=await boundedBytes(image,imageLimit);
      const type=rasterType(bytes);
      if (type && !signal.aborted) {
        const blob=new Blob([bytes],{type});
        creditsByCover.set(blob,credit);
        remember(key,blob);await storeCover(key,blob);
        return blob;
      }
    } catch { /* Another indexed edition may have its own front cover. */ }
    finally {clearTimeout(timeout);signal.removeEventListener('abort',cancel);}
  }
  return null;
}

/** Thumbnails on the class home use local cache entries only. */
export async function readCachedOnlineCover(title,artist) {
  ({title,artist}=catalogIdentity(title,artist));
  if (!searchable(title,artist)) return null;
  const key=JSON.stringify([title.toLowerCase(),artist.toLowerCase()]);
  return recent.get(key)?.blob || await storedCover(key);
}

/** Fetch a small original-album cover in the background. Abort returns null. */
export function findOnlineCover(title,artist,{signal,refresh=false}={}) {
  ({title,artist}=catalogIdentity(title,artist));
  if (!searchable(title,artist) || signal?.aborted) return Promise.resolve(null);
  const key=JSON.stringify([title.toLowerCase(),artist.toLowerCase()]);
  const hit=recent.get(key);
  if (!refresh && hit && hit.expires>Date.now()) return Promise.resolve(hit.blob);
  const jobKey=(refresh?'refresh:':'normal:')+key;
  let job=pending.get(jobKey);
  if (!job) {
    const controller=new AbortController();
    job={controller,subscribers:0};
    pending.set(jobKey,job);
    const timeout=setTimeout(()=>controller.abort(),16000);
    const canceled=new Promise(resolve=>controller.signal.addEventListener('abort',()=>resolve(null),{once:true}));
    job.result=Promise.race([lookup(key,title,artist,controller.signal,refresh).catch(()=>null),canceled]).then(blob=>{
      if (!refresh && !blob && !controller.signal.aborted && job.subscribers && globalThis.navigator?.onLine!==false) remember(key,null,120000);
      return blob;
    }).finally(()=>{
      clearTimeout(timeout);
      if (pending.get(jobKey)===job) pending.delete(jobKey);
    });
  }
  job.subscribers++;
  return new Promise(resolve=>{
    let active=true;
    const finish=blob=>{
      if (!active) return;
      active=false;signal?.removeEventListener('abort',abort);job.subscribers--;
      resolve(blob);
    };
    const abort=()=>{
      finish(null);
      if (!job.subscribers) {
        job.controller.abort();
        if (pending.get(jobKey)===job) pending.delete(jobKey);
      }
    };
    signal?.addEventListener('abort',abort,{once:true});
    job.result.then(finish);
  });
}
