const days = [...'월화수목금토일'];

// Calendar weekdays, including compact schedules such as "월·수·금" and "화목반".
function dayMarkers(schedule) {
  const tokens = /([월화수목금토일])(?:요일|욜)|(?<![\p{L}\d])(?:매주|격주)?([월화수목금토일]+)(?=반|수업|오전|오후|저녁|아침|[\s·,\/&+()~〜–\d-]|$)/gu;
  const found = [];
  for (const match of schedule.matchAll(tokens)) {
    const letters = match[1] || match[2];
    const prefix = schedule.slice(0,match.index);
    // OCR often separates date suffixes: "11 월 24 일". Parenthesized "(화)" is a weekday.
    if (match[2] && /^[월일]$/u.test(letters) && /(?:^|[^\d:])\d{1,2}\s*$/u.test(prefix)) continue;
    const previous = found.at(-1);
    if (previous && letters.length===1 && /^\s*[~〜]\s*$/u.test(schedule.slice(previous.end,match.index))) {
      const span = (days.indexOf(letters)-days.indexOf(previous.day)+7)%7;
      for (let offset=1;offset<span;offset++) {
        found.push({day:days[(days.indexOf(previous.day)+offset)%7],index:match.index,end:match.index});
      }
    }
    for (const day of letters) found.push({day,index:match.index,end:match.index+match[0].length});
  }
  return found;
}

function readClock(text) {
  const match=text.match(/(오전|오후|저녁|밤|아침|낮|새벽|am|pm)?\s*(\d{1,2})\s*(?::\s*(\d{1,2})|시\s*(?:(반)|(\d{1,2})\s*분)?)\s*(am|pm)?/i);
  if(!match) return null;
  let hour=Number(match[2]);
  const minute=Number(match[3] || (match[4]?'30':match[5]) || 0);
  const period=match[1]||match[6];
  if(hour>23 || minute>59 || (period && hour>12)) return null;
  if(period){
    hour%=12;
    if(/오후|저녁|밤|낮|pm/i.test(period)) hour+=12;
  }
  const sortMinute=hour*60+minute;
  // An unqualified "7시" can refer to either 07:00 or 19:00.
  const options=!period && hour>=1 && hour<=12
    ? [(hour%12)*60+minute,(hour%12+12)*60+minute] : [sortMinute];
  return {sortMinute,options};
}

function daySlots(schedule) {
  const markers=dayMarkers(schedule);
  const byDay=new Map();
  let following=[];
  for(let i=markers.length-1;i>=0;i--){
    const marker=markers[i];
    const segment=schedule.slice(marker.end,markers[i+1]?.index);
    // Share the time following a compact list such as "월·수·금 19시".
    // A written "미정" stays unspecified even if the next day has a time.
    const slots=/^[\s·,/&+()~-]*$/u.test(segment)
      ? following : segment.split(/[,/·]|및/u).map(readClock).filter(Boolean);
    const day=byDay.get(marker.day)||[];
    day.push(...(slots.length?slots:[null]));
    byDay.set(marker.day,day);
    following=slots;
  }
  return byDay;
}

function scheduleText(value) {
  return String(value||'').normalize('NFKC');
}

// Compare recurring day/start times. Missing times and overlaps between an explicit
// time and ambiguous AM/PM notation remain unknown and can be resolved at review.
export function compareClassSchedules(left,right) {
  const a=daySlots(scheduleText(left)), b=daySlots(scheduleText(right));
  if(!a.size || !b.size) return 'unknown';
  if(a.size!==b.size || [...a.keys()].some(day=>!b.has(day))) return 'different';
  let incomplete=false;
  for(const [day,slots] of a){
    const other=b.get(day);
    if(slots.includes(null)||other.includes(null)){incomplete=true;continue;}
    const key=list=>[...new Set(list.map(slot=>slot.options.join(',')))].sort().join('|');
    if(key(slots)===key(other)) continue;
    const compatible=(slot,list)=>list.some(pair=>slot.options.some(value=>pair.options.includes(value)));
    if(!slots.every(slot=>compatible(slot,other)) || !other.every(slot=>compatible(slot,slots))) return 'different';
    incomplete=true;
  }
  return incomplete?'unknown':'same';
}

/** Suggested controls for editing. Always retain the original free-form value until a control changes. */
export function schedulePickerValues(value) {
  const slots=daySlots(scheduleText(value));
  const weekdays=days.filter(day=>slots.has(day));
  const times=[...slots.values()].flat();
  const first=times[0];
  const common=first && times.every(slot=>slot && slot.sortMinute===first.sortMinute);
  const clock=common ? first.sortMinute : null;
  return {weekdays, hour:clock===null ? '' : String(Math.floor(clock/60)%12 || 12),
    minute:clock===null ? 0 : clock%60, period:clock!==null && clock<720 ? '오전' : '오후'};
}

export function groupClassesByDay(teachers) {
  const groups = new Map([...days,''].map(day=>[day,[]]));
  for (const teacher of teachers) {
    const schedule=scheduleText(teacher.schedule);
    const times=daySlots(schedule);
    if(!times.size){groups.get('').push({teacher,minute:readClock(schedule)?.sortMinute??Infinity});continue;}
    for(const [day,slots] of times){
      groups.get(day).push({teacher,minute:Math.min(...slots.map(slot=>slot?.sortMinute??Infinity))});
    }
  }
  return [...groups].filter(([,entries])=>entries.length).map(([day,entries])=>({
    label:day ? day+'요일' : '요일 미정',
    teachers:entries.sort((a,b)=>a.minute-b.minute || a.teacher.name.localeCompare(b.teacher.name,'ko')).map(item=>item.teacher)
  }));
}
