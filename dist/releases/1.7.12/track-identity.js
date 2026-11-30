// Read song text or artwork separately, skipping unrequested chunks and encoded audio by offset.
const tagTextLimit = 64 * 1024;
const tagBudget = 2 * 1024 * 1024;
const pictureLimit = 8 * 1024 * 1024;
const pictureTagLimit = pictureLimit + 128 * 1024;
const pictureCommentLimit = Math.ceil(pictureTagLimit / 3) * 4 + 64 * 1024;

// Preserve the exact file-picker spelling for a literal title, including decomposed Korean.
function literalFileStem(filename) {
  const name=String(filename ?? '').split('/').at(-1);
  const stem=/^(?:[A-Za-z]:\\|\\\\)/u.test(name) ? name.split('\\').at(-1) : name;
  const dot=stem.lastIndexOf('.');
  return dot>0 && dot<stem.length-1 ? stem.slice(0,dot) : stem;
}

// Some class files encode every space with a dash. A known artist's full name
// establishes the boundary even in an untagged file, independently of its song.
function knownFileArtist(stem,allowFilingLabel) {
  const artistAndSong=/^(allday[\s_-]*project|올데이[\s_-]*프로젝트)(\s*[-_–—]+\s*|\s+)(.+)$/iu;
  const match=artistAndSong.exec(stem) || (allowFilingLabel &&
    artistAndSong.exec(stem.replace(/^[^\s_-]+[-_]/u,'')));
  if (!match) return null;
  const [,artist,boundary,song]=match;
  const wordSeparator=/[-_]/u.test(artist) && /^[-_]$/u.test(boundary);
  return {artist:artist.replace(/[-_]+/gu,' '),title:(wordSeparator?song.replace(/[-_]+/gu,' '):song).trim()};
}

function compactTagSplit(stem,candidate) {
  if (!candidate || typeof candidate.artist!=='string' || typeof candidate.title!=='string' ||
      candidate.artist.length>300 || candidate.title.length>300) return null;
  const key=value=>value.normalize('NFKC').toLowerCase().replace(/[\s_-]/gu,'');
  const artist=key(candidate.artist),title=key(candidate.title),words=stem.split('-');
  if (!artist || !title || key(stem)!==artist+title) return null;
  for (let i=1;i<words.length;i++) {
    const before=words.slice(0,i).join(' '),after=words.slice(i).join(' ');
    if (key(before)===artist && key(after)===title) return {artist:before,title:after};
  }
  return null;
}

function parseFileName(filename,teacherName,candidate) {
  const literal=literalFileStem(filename);
  let stem=literal.normalize('NFC').trim();
  const teacher=String(teacherName || '').normalize('NFC').trim();
  let prefix='';
  if (teacher && stem.slice(0,teacher.length).toLowerCase()===teacher.toLowerCase()) {
    prefix=/^(?:\s*[-_–—]+\s*|\s+)/u.exec(stem.slice(teacher.length))?.[0] || '';
    const rest=stem.slice(teacher.length+prefix.length).trim();
    if (prefix && rest) stem=rest;
    else prefix='';
  }
  const known=knownFileArtist(stem,!prefix);
  if (known) return {...known,displayTitle:teacher?known.title:literal};
  const ambiguous=Boolean(prefix && /^[^\s_-]+(?:-[^\s_-]+){2,}$/u.test(stem));
  const matched=ambiguous && compactTagSplit(stem,candidate);
  if (matched) return {...matched,displayTitle:matched.title,matched};
  // A spaced separator, tab or double space preserves multi-word artists and titles.
  // In a compact teacher-artist-title name the last dash precedes the title.
  const separator=/\s+[-–—]\s+|\s*[–—]\s*/u.exec(stem) ||
    (prefix ? /\s*_+\s*|\s{2,}|\t/u.exec(stem) : null);
  // A whitespace teacher prefix establishes the single-space "teacher artist title" form.
  // Once the artist ends at that space, any hyphens in the remaining song title are literal.
  const space=prefix && !prefix.trim() ? stem.search(/\s/u) : -1;
  const at=separator?separator.index:space>=0?space:prefix?stem.lastIndexOf('-'):stem.indexOf('-');
  let title=stem,artist='';
  if (at>0) {
    const before=stem.slice(0,at).trim();
    const after=stem.slice(at+(separator?.[0].length || 1)).trim();
    if (/^\d+$/u.test(before)) title=after || stem;
    else if (before && after && (separator || !/^\d+$/u.test(after))) {
      title=after;
      artist=prefix && !separator && stem[at]==='-' ? before.replace(/-/gu,' ') : before;
    }
  }
  return {title,artist,displayTitle:prefix ? title : literal,ambiguous};
}

export function trackFileTitle(filename,teacherName='',fileTags) {
  return parseFileName(filename,teacherName,fileTags).displayTitle;
}

/** Request artwork using the artist and song identified within the filename. */
export function coverFileIdentity(filename,teacherName='',fileTags) {
  const {title,artist}=parseFileName(filename,teacherName,fileTags);
  return {title,artist};
}

export function matchedFilenameTags(filename,teacherName,candidate) {
  return parseFileName(filename,teacherName,candidate).matched || null;
}

/** The player and home screen must query the same recording after an edit. */
export function artworkIdentity(song, filename, teacherName='') {
  const identity=coverFileIdentity(filename, song?.fileTeacher || teacherName, song?.fileTags);
  const title=song?.title?.trim() || '', artist=song?.artist?.trim() || '';
  return {
    title:song?.titleEdited===true ? title : identity.title || title,
    artist:song?.artistEdited===true ? artist : identity.artist || artist
  };
}

function readerFor(file, picture=false) {
  let chunk = new Uint8Array(), start = 0;
  let remaining = picture ? 3 * pictureCommentLimit : tagBudget;
  let operations = picture ? 98304 : 32768;
  return async (at, count) => {
    if (!Number.isSafeInteger(at) || at < 0 || count < 0 || count > file.size-at || --operations < 0)
      throw new RangeError('Invalid metadata range');
    if (at < start || at+count > start+chunk.length) {
      const size = Math.min(file.size-at, Math.max(count, 4096));
      remaining -= size;
      if (remaining < 0) throw new RangeError('Metadata read limit');
      chunk = new Uint8Array(await file.slice(at,at+size).arrayBuffer());
      if (chunk.length < count) throw new RangeError('Truncated metadata');
      start = at;
    }
    return chunk.subarray(at-start,at-start+count);
  };
}

const identifier = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at,at+length));
const uint = (bytes, offset, little=false) =>
  new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(offset,little);
const synchsafe = (b, i) => (((b[i]*128+b[i+1])*128+b[i+2])*128+b[i+3]);
const textValue = string => string.replace(/^\uFEFF/u,'').split('\0',1)[0].trim();
const decode = (bytes, encoding='utf-8') => new TextDecoder(encoding).decode(bytes);

function legacyText(bytes) {
  // Many local files use UTF-8 or CP949 in older byte-string fields.
  for (const encoding of ['utf-8','euc-kr']) {
    try { return new TextDecoder(encoding,{fatal:true}).decode(bytes); } catch { /* Try the next encoding. */ }
  }
  return decode(bytes,'windows-1252');
}

function decodeId3(encoding, body, bigEndian=false) {
  switch (encoding) {
    case 0: return legacyText(body);
    case 1: return decode(body,(body[0]===0xfe && body[1]===0xff) || (bigEndian && !(body[0]===0xff && body[1]===0xfe))?'utf-16be':'utf-16le');
    case 2: return decode(body,'utf-16be');
    case 3: return decode(body);
    default: return '';
  }
}

function id3Text(bytes) {
  return decodeId3(bytes[0],bytes.subarray(1));
}

function lyricFrame(bytes, timed, lyrics) {
  const encoding=bytes[0], width=encoding===1 || encoding===2 ? 2 : 1;
  if (encoding>3 || bytes.length<(timed?7:5)) return;
  if (timed && (bytes[4]!==2 || ![0,1].includes(bytes[5]))) return;
  let pos=timed?6:4;
  const bigEndian=bytes[pos]===0xfe && bytes[pos+1]===0xff;
  const nextString=()=>{
    const start=pos;
    while (pos+width<=bytes.length && (bytes[pos]!==0 || (width===2 && bytes[pos+1]!==0))) pos+=width;
    const text=decodeId3(encoding,bytes.subarray(start,pos),bigEndian);
    pos+=width;
    return text;
  };
  nextString(); // Description, followed by the actual lyric text.
  if (pos>=bytes.length) return;
  if (!timed) {
    lyrics.text ||= textValue(decodeId3(encoding,bytes.subarray(pos),bigEndian));
    return;
  }
  const lines=[];
  while (pos<bytes.length && lines.length<4096) {
    const text=nextString().trim();
    if (pos+4>bytes.length) return;
    const time=uint(bytes,pos)/1000;
    if (text) lines.push({time,text});
    pos+=4;
  }
  if (lines.length && !lyrics.lines) lyrics.lines=lines.sort((a,b)=>a.time-b.time);
}

function unsync(bytes) {
  return bytes.filter((byte,index)=>byte!==0 || !index || bytes[index-1]!==255);
}

// Identify raster data itself: URL pictures, mislabeled SVG/HTML or unknown formats
// must never become a remote image, even if their tags claim image/jpeg.
function imageMime(bytes) {
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'image/jpeg';
  if (bytes[0]===137 && identifier(bytes,1,3)==='PNG' && uint(bytes,4)===0x0d0a1a0a) return 'image/png';
  if (['GIF87a','GIF89a'].includes(identifier(bytes,0,6))) return 'image/gif';
  if (identifier(bytes,0,4)==='RIFF' && identifier(bytes,8,4)==='WEBP') return 'image/webp';
  return null;
}

function considerPicture(art, kind, bytes) {
  // 3 is front cover; 0 is a general illustration. Prefer full pictures over file icons.
  const rank = kind===3 ? 4 : kind===0 ? 3 : kind===1 || kind===2 ? 1 : 2;
  if (rank<=art.rank || bytes.length<12 || bytes.length>pictureLimit) return;
  const type=imageMime(bytes);
  if (type) {art.blob=new Blob([bytes],{type});art.rank=rank;}
}

function id3Picture(art, bytes, legacy) {
  const encoding=bytes[0];
  if (encoding>3 || bytes.length<6) return;
  let at=4;
  if (legacy) {
    if (identifier(bytes,1,3)==='-->') return;
  } else {
    const end=bytes.indexOf(0,1);
    if (end<1 || end+2>=bytes.length || identifier(bytes,1,Math.min(3,end-1))==='-->') return;
    at=end+1;
  }
  const kind=bytes[at++];
  const wide=encoding===1 || encoding===2;
  while (at<bytes.length && (bytes[at]!==0 || (wide && bytes[at+1]!==0))) at+=wide?2:1;
  at+=wide?2:1;
  considerPicture(art,kind,bytes.subarray(at));
}

function flacPicture(art, bytes) {
  if (bytes.length<32) return;
  const mimeLength=uint(bytes,4);
  if (mimeLength>bytes.length-32 || (mimeLength===3 && identifier(bytes,8,3)==='-->')) return;
  const descriptionLength=uint(bytes,8+mimeLength);
  const metadataEnd=12+mimeLength+descriptionLength+16;
  if (metadataEnd+4>bytes.length) return;
  const length=uint(bytes,metadataEnd), at=metadataEnd+4;
  if (length<=bytes.length-at) considerPicture(art,uint(bytes,0),bytes.subarray(at,at+length));
}

function base64Picture(art, bytes) {
  try {
    const text=decode(bytes,'utf-8');
    const data=typeof Uint8Array.fromBase64==='function' ? Uint8Array.fromBase64(text)
      : Uint8Array.from(atob(text),c=>c.charCodeAt(0));
    flacPicture(art,data);
  } catch { /* Ignore individual malformed pictures; a later cover may be usable. */ }
}

async function id3Tags(read, start, end, tags) {
  if (end-start < 10) return;
  const header=await read(start,10), version=header[3];
  if (identifier(header,0,3)!=='ID3' || version<2 || version>4) return;
  const size=synchsafe(header,6);
  let at=start+10;
  end=Math.min(end,at+size);
  if (version===2 && (header[5]&0x40)) return; // Compressed v2.2 tag.
  if (version<4 && (header[5]&0x80)) {
    if (end-at > (tags.art ? pictureCommentLimit : tagBudget/2)) return;
    const body=unsync(await read(at,end-at));
    read=async (offset,count)=>body.subarray(offset,offset+count);
    at=0;end=body.length;
  }
  if (version>=3 && (header[5]&0x40)) {
    if (at+4>end) return;
    const extended=await read(at,4);
    at+=version===4?synchsafe(extended,0):4+uint(extended,0);
  }
  const frameHeader=version===2?6:10;
  const fields={TT2:'title',TIT2:'title',TP1:'artist',TPE1:'artist'};
  while (at+frameHeader<=end && (tags.lyrics || !(tags.title && tags.artist)) && tags.art?.rank!==4) {
    const frame=await read(at,frameHeader);
    const id=identifier(frame,0,version===2?3:4);
    if (!/^[A-Z0-9]{3,4}$/u.test(id)) return;
    const length=version===2 ? (frame[3]*256+frame[4])*256+frame[5] :
      version===3 ? uint(frame,4) : synchsafe(frame,4);
    at+=frameHeader;
    if (length>end-at) return;
    const field=fields[id], flags=frame[9] || 0;
    const unsupported=version===4 ? flags&0x0c : flags&0xc0;
    const picture=tags.art && (id==='APIC' || id==='PIC') && length<=pictureTagLimit;
    const text=!tags.art && field && !tags[field] && length<=tagTextLimit;
    const lyric=tags.lyrics && ['USLT','ULT','SYLT','SLT'].includes(id) && length<=tagTextLimit;
    if ((picture || text || lyric) && length>0 && !unsupported) {
      let bytes=await read(at,length);
      if (version===4 && ((flags&2) || (header[5]&0x80))) bytes=unsync(bytes);
      const grouped=(version===4 && (flags&0x40)) || (version===3 && (flags&0x20));
      const offset=(grouped ? 1 : 0)+(version===4 && (flags&1) ? 4 : 0);
      if (picture) id3Picture(tags.art,bytes.subarray(offset),version===2);
      else if (lyric) lyricFrame(bytes.subarray(offset),id==='SYLT' || id==='SLT',tags.lyrics);
      else tags[field]=textValue(id3Text(bytes.subarray(offset)));
    }
    at+=length;
  }
}

function vorbisTags(bytes, tags) {
  let at=4+uint(bytes,0,true);
  const fields=uint(bytes,at,true);
  at+=4;
  for (let i=0;i<fields && at+4<=bytes.length;i++) {
    const length=uint(bytes,at,true);
    at+=4;
    if (length>bytes.length-at) return;
    const prefix='METADATA_BLOCK_PICTURE=';
    if (tags.art && length>prefix.length && length<=pictureCommentLimit &&
        identifier(bytes,at,prefix.length).toUpperCase()===prefix) {
      base64Picture(tags.art,bytes.subarray(at+prefix.length,at+length));
      if (tags.art.rank===4) return;
    } else if (!tags.art && length<=tagTextLimit) {
      const comment=decode(bytes.subarray(at,at+length));
      const divider=comment.indexOf('=');
      const name=comment.slice(0,divider).toLowerCase();
      if (tags.lyrics && divider>=0 && ['lyrics','unsyncedlyrics','syncedlyrics'].includes(name)) {
        const key=name==='syncedlyrics'?'synced':'text';
        tags.lyrics[key] ||= textValue(comment.slice(divider+1));
      }
      if (divider>=0 && (name==='artist' || name==='title') && !tags[name])
        tags[name]=textValue(comment.slice(divider+1));
    }
    at+=length;
  }
}

async function flacTags(read, end, tags) {
  for (let at=4;at+4<=end;) {
    const header=await read(at,4);
    const size=(header[1]*256+header[2])*256+header[3];
    at+=4;
    if (size>end-at) return;
    const kind=header[0]&127;
    if (kind===6 && tags.art && size<=pictureTagLimit) flacPicture(tags.art,await read(at,size));
    if (kind===4 && size<=(tags.art ? pictureCommentLimit : tagBudget/2)) {
      vorbisTags(await read(at,size),tags);
      if (!tags.art) return;
    }
    if (tags.art?.rank===4) return;
    if (header[0]&128) return;
    at+=size;
  }
}

async function oggTags(read, end, tags) {
  // Reassemble the comment packet across page boundaries. Do not scan audio packets.
  let segments=[], packetSize=0, packets=0, stream;
  for (let at=0;at+27<=end && packets<2;) {
    const page=await read(at,27);
    if (identifier(page,0,4)!=='OggS') return;
    const serial=uint(page,14,true);
    stream??=serial;
    const lengths=await read(at+27,page[26]);
    at+=27+lengths.length;
    for (const size of lengths) {
      if (at+size>end) return;
      if (serial===stream) {
        if (packetSize+size>(tags.art ? pictureCommentLimit : tagBudget/2)) return;
        segments.push(await read(at,size));
        packetSize+=size;
        if (size<255) {
          const packet=new Uint8Array(packetSize);
          let offset=0;
          for (const part of segments) {packet.set(part,offset);offset+=part.length;}
          if (identifier(packet,0,8)==='OpusTags') {vorbisTags(packet.subarray(8),tags);return;}
          if (packet[0]===3 && identifier(packet,1,6)==='vorbis') {vorbisTags(packet.subarray(7),tags);return;}
          packets++;segments=[];packetSize=0;
          if (packets>=2) return;
        }
      }
      at+=size;
    }
  }
}

async function mp4Tags(read,start,end,tags,field='',depth=0) {
  for (let at=start;at+8<=end && depth<=6;) {
    const head=await read(at,8);
    const type=identifier(head,4,4);
    let headerSize=8, size=uint(head,0);
    if (size===1) {
      if (at+16>end) return;
      const extended=await read(at+8,8);
      size=uint(extended,0)*4294967296+uint(extended,4);
      headerSize=16;
    } else if (!size) size=end-at;
    if (size<headerSize || size>end-at) return;
    const value=at+headerSize, next=at+size;
    const key=type==='©lyr' && tags.lyrics ? 'lyricText' : {'©nam':'title','©ART':'artist','aART':'albumArtist'}[type];
    const cover=tags.art && type==='covr';
    if (cover || (!tags.art && key) || ['moov','udta','meta','ilst'].includes(type)) {
      // QuickTime meta is a FullBox with four version/flag bytes.
      await mp4Tags(read,value+(type==='meta'?4:0),next,tags,cover?'cover':key || '',depth+1);
      if (tags.art?.rank===4) return;
    } else if (type==='data' && field==='cover' && next-value>8 && next-value-8<=pictureLimit) {
      considerPicture(tags.art,3,await read(value+8,next-value-8));
      if (tags.art.rank===4) return;
    } else if (type==='data' && field && !tags[field] && next-value>=8 && next-value<=tagTextLimit) {
      const data=await read(value,next-value);
      tags[field]=textValue(decode(data.subarray(8),uint(data,0)===2?'utf-16be':'utf-8'));
    }
    at=next;
  }
}

async function riffTags(read,start,end,tags,little=true,info=false) {
  for (let at=start;at+8<=end;) {
    const chunk=await read(at,8);
    const type=identifier(chunk,0,4), size=uint(chunk,4,little);
    const value=at+8, next=value+size;
    if (next>end) return;
    if (!info && /^id3 $/iu.test(type)) await id3Tags(read,value,next,tags);
    if (tags.art?.rank===4) return;
    if (!tags.art && !info && type==='LIST' && size>=4 && identifier(await read(value,4),0,4)==='INFO')
      await riffTags(read,value+4,next,tags,little,true);
    const key=(info?{INAM:'title',IART:'artist'}:{NAME:'title',AUTH:'artist'})[type];
    if (!tags.art && key && !tags[key] && size<=tagTextLimit) tags[key]=textValue(legacyText(await read(value,size)));
    at=next+(size%2);
  }
}

// EBML uses variable-length IDs and sizes. Walk only the segment and text containers.
function ebmlInteger(bytes, offset, isId) {
  let marker=128, length=1;
  while (marker && !(bytes[offset]&marker)) {marker>>=1;length++;}
  if (!marker || length>(isId?4:8) || offset+length>bytes.length) throw new RangeError('Invalid EBML header');
  let value=isId?bytes[offset]:bytes[offset]-marker;
  let unknown=!isId && value===marker-1;
  for (let i=1;i<length;i++) {
    value=value*256+bytes[offset+i];
    unknown=unknown && bytes[offset+i]===255;
  }
  return {length,value:unknown?Infinity:value};
}

async function webmTags(read, start, end, tags, simple, depth=0) {
  for (let at=start;at+2<=end && depth<8;) {
    const header=await read(at,Math.min(12,end-at));
    const id=ebmlInteger(header,0,true);
    const size=ebmlInteger(header,id.length,false);
    const value=at+id.length+size.length;
    const next=size.value===Infinity?end:value+size.value;
    if (!Number.isSafeInteger(next) || next>end) return;
    if ([0x18538067,0x1549a966,0x1254c367,0x7373].includes(id.value)) {
      await webmTags(read,value,next,tags,null,depth+1);
    } else if (id.value===0x67c8) {
      const entry={};
      await webmTags(read,value,next,tags,entry,depth+1);
      const field=entry.name?.toLowerCase();
      if (entry.text && (field==='artist' || field==='title')) tags[field] ||= entry.text;
      if (tags.lyrics && field==='lyrics') tags.lyrics.text ||= entry.text;
    } else if (size.value<=tagTextLimit && (id.value===0x7ba9 || (simple && (id.value===0x45a3 || id.value===0x4487)))) {
      const content=textValue(decode(await read(value,size.value)));
      if (id.value===0x7ba9) tags.title ||= content;
      else simple[id.value===0x45a3?'name':'text']=content;
    }
    if (!tags.lyrics && tags.title && tags.artist) return;
    at=next;
  }
}

async function scanTags(read,size,tags) {
  const head=await read(0,Math.min(12,size)), type=identifier(head,0,4);
  if (identifier(head,0,3)==='ID3') await id3Tags(read,0,size,tags);
  else if (type==='fLaC') await flacTags(read,size,tags);
  else if (type==='OggS') await oggTags(read,size,tags);
  else if (!tags.art && uint(head,0)===0x1a45dfa3) await webmTags(read,0,size,tags);
  else if (identifier(head,4,4)==='ftyp') await mp4Tags(read,0,size,tags);
  else if (['RIFF','RF64','RIFX','FORM'].includes(type)) await riffTags(read,12,size,tags,type==='RIFF'||type==='RF64');
  return head;
}

/** Read optional local lyrics without decoding or altering the audio. */
export async function readEmbeddedLyrics(file) {
  const tags={lyrics:{}};
  if (file?.size>=12) {
    try { await scanTags(readerFor(file),file.size,tags); }
    catch { /* Partial or unsupported tags do not affect playback. */ }
  }
  return {text:tags.lyrics.synced || tags.lyrics.text || tags.lyricText || '',lines:tags.lyrics.lines || [],artist:tags.artist || tags.albumArtist || ''};
}

/** Local embedded artwork only. The returned bitmap bytes are separate from the original file. */
export async function readAlbumArt(file, filenameIdentity) {
  if (!file || file.size<12) return null;
  const art={blob:null,rank:0};
  try {
    if (filenameIdentity?.title) {
      const tags={};
      await scanTags(readerFor(file),file.size,tags);
      const key=value=>value.normalize('NFKC').toLowerCase().replace(/[\s.’'-]/gu,'');
      if (tags.title && key(tags.title)!==key(filenameIdentity.title)) return null;
      if (tags.artist && filenameIdentity.artist && key(tags.artist)!==key(filenameIdentity.artist)) return null;
    }
    await scanTags(readerFor(file,true),file.size,{art});
  }
  catch { /* Return the best cover found even if a subsequent tag is corrupt or oversized. */ }
  return art.blob;
}

// Tags can supply a missing artist or confirm which filename words belong to the song.
export async function readTrackIdentity(file, teacherName='') {
  const {displayTitle,artist:fromName,ambiguous}=parseFileName(file?.name,teacherName);
  const title=displayTitle || '제목 없음';
  if ((fromName && !ambiguous) || !file || file.size<4) return {title,artist:fromName};
  const tags=ambiguous?{}:{title};
  try {
    const read=readerFor(file);
    const head=await scanTags(read,file.size,tags);
    if ((!tags.artist || (ambiguous && !tags.title)) && file.size>=128 &&
        (/\.mp3$/iu.test(file.name) || identifier(head,0,3)==='ID3')) {
      const v1=await read(file.size-128,128);
      if (identifier(v1,0,3)==='TAG') {
        tags.artist ||= textValue(legacyText(v1.subarray(33,63)));
        if (ambiguous) tags.title ||= textValue(legacyText(v1.subarray(3,33)));
      }
    }
  } catch { /* Damaged optional tags must never block linking playable audio. */ }
  if (ambiguous) {
    const fileTags={title:tags.title,artist:tags.artist || tags.albumArtist};
    const matched=matchedFilenameTags(file.name,teacherName,fileTags);
    if (matched) return {...matched,fileTags};
  }
  return {title,artist:fromName || tags.artist || tags.albumArtist || ''};
}
