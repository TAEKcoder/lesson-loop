// The OCR transcript is processed locally. Source times are never shifted to remove overlaps.
const weekMarker = /(?:week\s*([1-4])\b|(?:제[ \t]*)?([1-4])[ \t]*주[ \t]*(?:차)?|([1-4])\s*[/).번](?=\s*[\dOo])|^주\s*차(?=\s*[:\dOo]))/gimu;
const timePart = '([0-9Oo]{1,3})\\s*:\\s*([0-9Oo]{1,2}(?:[.,]\\d{1,3})?)';
const rangePattern = new RegExp('^\\s*[\\]】):./\\-]*\\s*' + timePart +
  '\\s*(?:[~〜∼～˜–—−→-]+|부터)\\s*' + timePart + '(?![\\d:.,]\\d|\\d)', 'u');
const schedulePattern = /((?:(?:매주|격주)\s*)?[월화수목금토일](?:\s*요\s*일)?(?:\s*[·,\/~–-]?\s*[월화수목금토일](?:\s*요\s*일)?)*(?:반)?\s*(?:[·,]\s*)?(?:(?:오전|오후|저녁|아침)\s*)?\d{1,2}\s*(?:시(?:\s*(?:반|\d{1,2}\s*분))?|:\s*\d{2}))/u;
const songSeparator = /\s+[-–—−]\s*|\s*[-–—−]\s+|(?<=[가-힣])[-–—−]|[-–—−](?=[가-힣])/u;

function cleanTeacher(name) {
  return String(name||'').replace(/^\s*(?:담당\s*)?(?:선생님(?:\s*이름)?|강사(?:명)?|쌤)\s*[:：]\s*/u, '')
    .replace(/\s*(?:선생님|쌤|강사님)\s*$/u, '').replace(/^[\s·:|/[(]+|[\s·:|/)\]]+$/gu, '').trim();
}

function meaningfulLines(text) {
  return text.normalize('NFKC')
    .split(/\r?\n/u).map(line => line.trim()
      .replace(/^(?:\[[^\]\n]{1,30}\]\s*)?\[(?:오전|오후)\s*\d{1,2}:\d{2}\]\s*/u, '')
      .replace(/^[|•·▶▷]\s*/u, '').trim())
    .filter(line => line && !/^(?:오전|오후)\s*\d{1,2}:\d{2}$|^\d{4}년\s*\d+월|^카카오톡$|^읽음$/u.test(line));
}

function heading(lines) {
  const result = { teacher: '', schedule: '', artist: '', title: '' };
  const plain = [];
  for (const line of lines) {
    const schedule = schedulePattern.exec(line);
    if (schedule) {
      const tail=line.slice(schedule.index+schedule[0].length);
      const full=schedulePattern.test(tail)?line.slice(schedule.index):schedule[1];
      result.schedule=full.replace(/\s*요\s*일/gu,'요일').trim();
      const name = cleanTeacher(line.slice(0, schedule.index));
      if (name && name.length <= 30) result.teacher = name;
      continue;
    }
    const teacher = /^(?:담당\s*)?(?:선생님(?:\s*이름)?|강사(?:명)?|쌤)\s*[:：]\s*(.+)$|^(.{1,25}?)(?:\s*선생님|쌤|강사님)$/u.exec(line);
    if (teacher) { result.teacher = cleanTeacher(teacher[1] || teacher[2]); continue; }
    const artist = /^(?:아티스트|가수|artist)\s*[:：]\s*(.+)$/iu.exec(line);
    if (artist) { result.artist = artist[1].trim(); continue; }
    const taggedTitle = /^(?:수업곡|곡명|노래(?:\s*제목)?|곡|title)\s*[:：]\s*(.+)$/iu.exec(line);
    const song = taggedTitle ? taggedTitle[1].trim() : line;
    const separator = songSeparator.exec(song);
    if (separator && separator.index > 0 && !song.includes('://')) {
      result.artist = song.slice(0,separator.index).trim();
      result.title = song.slice(separator.index+separator[0].length).trim();
    } else if (taggedTitle) {
      result.title = song;
    } else if (line.length <= 90 && /[\p{L}]/u.test(line) && !/[~:]/u.test(line)) {
      plain.push(line);
    }
  }
  if (!result.teacher && (result.title || result.schedule || plain.length===2)) {
    const candidate = plain.find(line=>/^[가-힣]{1,8}$/u.test(line));
    if (candidate) { result.teacher = candidate; plain.splice(plain.indexOf(candidate),1); }
  }
  if (!result.title && result.teacher && plain.length===1) result.title=plain[0];
  return result;
}

function clockSeconds(minutes, seconds) {
  const sec = Number(seconds.replace(/[Oo]/g,'0').replace(',','.'));
  return sec < 60 ? Number(minutes.replace(/[Oo]/g,'0'))*60 + sec : NaN;
}

function parseClassSection(lines) {
  const lessons = [];
  let current=null, seen=new Set(), unnumbered=[], interrupted=false;
  function finishClass() {
    if(!current) return;
    // OCR can lose all four left-edge digits. Limit the fallback to one complete,
    // uninterrupted, identified class and mark the positional assignment for review.
    if(!seen.size && !interrupted && current.teacher && current.title &&
        unnumbered.length===4 && unnumbered.every(Boolean)){
      current.weeks=unnumbered;
      current.inferredWeekOrder=true;
    }
    lessons.push(current);
  }
  const input=lines.join('\n');
  let lastEnd=0;
  for(const marker of input.matchAll(weekMarker)){
    const index=marker.index;
    if(index<lastEnd || (index>0 && /\d/u.test(input[index-1]))) continue;
    const before=input.slice(lastEnd,index);
    // A note after an already-read interval belongs to that week, not to the next teacher.
    const headerPart=current && lastEnd>0 ? before.slice(before.includes('\n') ? before.indexOf('\n')+1 : before.length) : before;
    const headerLines=meaningfulLines(headerPart);
    const meta=heading(headerLines);
    if(!current || meta.teacher || meta.artist || meta.title){
      finishClass();
      current={...meta,weeks:Array(4).fill(null)};
      seen=new Set();
      unnumbered=[];
      interrupted=false;
    } else if(headerLines.length) interrupted=true;
    const contentStart=index+marker[0].length;
    const range=rangePattern.exec(input.slice(contentStart));
    lastEnd=contentStart+(range?.[0].length||0);
    let interval=null;
    if(range){
      const start=clockSeconds(range[1],range[2]), end=clockSeconds(range[3],range[4]);
      if(Number.isFinite(start) && Number.isFinite(end) && end-start>=.1) interval={start,end};
    }
    const number=marker[1]||marker[2]||marker[3];
    if(!number){unnumbered.push(interval);continue;}
    const week=Number(number)-1;
    const previous=current.weeks[week];
    if(seen.has(week) && (previous?.start!==interval?.start || previous?.end!==interval?.end)) interval=null;
    current.weeks[week]=interval;
    seen.add(week);
  }
  finishClass();
  if (!lessons.length) {
    const meta=heading(meaningfulLines(input));
    if (meta.title && (meta.teacher || meta.artist)) lessons.push({...meta,weeks:Array(4).fill(null)});
  }
  return lessons;
}

const warmupHeading = /^(?:준비\s*운동(?:\s*(?:곡|음악|플레이리스트))?|워밍\s*업(?:\s*곡)?|warm[ -]?up(?:\s*(?:tracks?|songs?|playlist))?)(?:\s*[:：]\s*|\s+|$)/iu;

function parseWarmupSection(lines) {
  const tracks=[];
  let artist='';
  for (const line of lines) {
    const namedArtist=/^(?:아티스트|가수|artist)\s*:\s*(.+)$/iu.exec(line);
    if(namedArtist){artist=namedArtist[1].trim();continue;}
    const entry=line.replace(/^\d+[.)]\s*/u,'');
    const meta=heading([entry]);
    const title=meta.title||entry;
    if(!/[\p{L}\p{N}]/u.test(title))continue;
    tracks.push({kind:'warmup',teacher:'',schedule:'',artist:meta.artist||artist,title,weeks:Array(4).fill(null)});
    artist='';
  }
  return tracks;
}

export function parseLessonText(text) {
  if (typeof text!=='string') return [];
  const lines=meaningfulLines(text.replace(/[①②③④]/gu,mark=>String('①②③④'.indexOf(mark)+1)+'주차'));
  const lessons=[];
  let warmup=false, section=[];
  const flush=()=>lessons.push(...(warmup?parseWarmupSection(section):parseClassSection(section)));
  for(const line of lines) {
    const warmupHeader=warmupHeading.exec(line);
    if(warmupHeader){
      flush();
      warmup=true;
      const song=line.slice(warmupHeader[0].length).trim();
      section=song?[song]:[];
    } else if(warmup && (schedulePattern.test(line) || /^(?:선생님|강사명)\s*:|(?:선생님|쌤)$/u.test(line))) {
      flush();
      warmup=false;
      section=[line];
    } else section.push(line);
  }
  flush();
  return lessons;
}

function compact(text) {
  return String(text||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
}

function fileParts(file) {
  const name=(typeof file==='string'?file:file?.name)||'';
  const stem=name.normalize('NFKC').replace(/^.*[\\/]/u,'').replace(/\.[a-z0-9]{1,6}$/iu,'');
  const words=stem.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
  return {name:name.normalize('NFC').toLowerCase(),stem:compact(stem),words};
}

function libraryAliases(lesson,library) {
  const names=[lesson.fileName,lesson.expectedFile];
  const wantedTeacher=compact(cleanTeacher(String(lesson.teacher||'')));
  const wantedTitle=compact(lesson.title), wantedArtist=compact(lesson.artist);
  if (wantedTitle) {
    const owners=(library?.teachers||[]).filter(t=>wantedTeacher && compact(cleanTeacher(t.name))===wantedTeacher);
    const pool=wantedTeacher ? owners.flatMap(t=>t.tracks||[]) : library?.warmupTracks||[];
    for (const song of pool) {
      if (compact(song.title)===wantedTitle && (!wantedArtist || !song.artist || compact(song.artist)===wantedArtist)) {
        names.push(song.fileName,song.expectedFile);
      }
    }
  }
  return names.filter(Boolean).map(fileParts);
}

function includesName(parts, search) {
  if (!search) return false;
  // Require a whole token or token sequence: e.g. title A must never match Artist.
  return parts.words.some((word,index)=>{
    let joined=word;
    for (let next=index+1;joined.length<search.length && next<parts.words.length;next++) joined+=parts.words[next];
    return joined===search;
  });
}

// candidates are indices in score order. A tie or weak evidence has no preselected file.
export function matchLessonAudio(lesson, files, library={}) {
  const aliases=libraryAliases(lesson,library);
  const teacher=compact(cleanTeacher(String(lesson.teacher||'')));
  const title=compact(lesson.title),artist=compact(lesson.artist);
  const owners=(library?.teachers||[]).map(t=>compact(cleanTeacher(t.name))).filter(Boolean);
  const ranked=[];
  Array.from(files||[]).forEach((file,index)=>{
    const parts=fileParts(file);
    if (!parts.stem) return;
    const owner=parts.words[0];
    const byTeacher=Boolean(teacher && owner===teacher);
    const otherTeacher=owners.includes(owner) && teacher && owner!==teacher;
    let score=0;
    if (aliases.some(alias=>alias.name===parts.name)) score=120;
    else if (aliases.some(alias=>alias.stem===parts.stem)) score=110;
    else if (!otherTeacher) {
      const byTitle=includesName(parts,title) || Boolean(title && parts.stem===title);
      const byArtist=includesName(parts,artist);
      if (byTitle && byArtist) score=byTeacher?105:95;
      else if (byTitle && byTeacher) score=90;
      else if (byTitle && (parts.stem===title || (!artist && title.length>=3))) score=76;
      else if (byTeacher) {
        // Strong enough for a unique, teacher-prefixed bilingual file only. Same-language
        // title conflicts and generic teacher-only names remain available for review.
        const rest=parts.words.slice(1).join('');
        const differentScript=(/[가-힣]/u.test(title)&&/^[a-z0-9]+$/u.test(rest))||
          (/^[a-z0-9]+$/u.test(title)&&/[가-힣]/u.test(rest));
        score=differentScript?65:35;
      } else if (byArtist || byTitle) score=30;
      const versionMarkers=['remix','instrumental','inst','cover','slowed','sped','반주','커버','리믹스'];
      if (versionMarkers.some(marker=>parts.words.includes(marker) && !title.includes(marker))) score=Math.min(score,35);
    }
    if (score) ranked.push({index,score});
  });
  ranked.sort((a,b)=>b.score-a.score||a.index-b.index);
  const [best,second]=ranked;
  const selected=best && best.score>=65 && (!second || best.score-second.score>=8);
  const reasons={120:'file',110:'file',105:'artist-title',95:'artist-title',90:'teacher-title',76:'title',65:'teacher-prefix'};
  return {index:selected?best.index:null,reason:selected?reasons[best.score]:null,candidates:ranked.map(entry=>entry.index)};
}
