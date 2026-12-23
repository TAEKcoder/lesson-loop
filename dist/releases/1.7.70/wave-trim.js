import { parseTime } from './storage.js';

const minimumRange=.1;

function clock(seconds) {
  const ms=Math.round(seconds*1000);
  const minutes=Math.floor(ms/60000), whole=Math.floor(ms/1000)%60;
  const fraction=String(ms%1000).padStart(3,'0').replace(/0+$/u,'');
  return minutes+':'+String(whole).padStart(2,'0')+(fraction?'.'+fraction:'');
}

function fieldSeconds(text) {
  const value=text.trim().replace(',','.');
  if (/^\d+(?:\.\d{1,3})?$/u.test(value)) return Number(value);
  return parseTime(value);
}

/** Inline source-time trim editor. The caller owns the current track, transport and committed trim. */
export function createWaveTrim({wave,toolbar,onOpen,onSave,onChange,onError}) {
  const doc=wave.ownerDocument, card=wave.closest('#player-card');
  const open=doc.createElement('button');
  open.id='wave-trim-open';open.type='button';open.textContent='앞뒤 자르기';open.disabled=true;
  open.setAttribute('aria-expanded','false');open.setAttribute('aria-controls','wave-trim-form');
  toolbar.append(open);
  const layer=doc.createElement('div');
  layer.id='wave-trim-layer';layer.hidden=true;
  layer.innerHTML='<div class="wave-trim-region" aria-hidden="true"></div>'+
    ['start','end'].map(side=>{
      const label=side==='start'?'시작':'끝';
      return '<button id="wave-trim-'+side+'-handle" class="wave-trim-handle" data-side="'+side+'" type="button" role="slider" aria-orientation="horizontal" aria-label="재생 '+label+'점 조절"><span aria-hidden="true">'+label+'</span></button>';
    }).join('');
  wave.append(layer);
  const form=doc.createElement('form');
  form.id='wave-trim-form';form.hidden=true;form.noValidate=true;form.setAttribute('aria-label','원본 파형에서 재생 범위 편집');
  form.innerHTML='<div class="wave-trim-times"><label>시작 <input id="wave-trim-start" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="재생 시작 시간"></label><label>끝 <input id="wave-trim-end" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="재생 끝 시간"></label></div>'+
    '<div class="wave-trim-actions"><button type="button" id="wave-trim-reset">전체 범위</button><button type="button" id="wave-trim-cancel">취소</button><button type="submit" id="wave-trim-save">저장</button></div><p id="wave-trim-error" role="alert" hidden></p>';
  wave.after(form);
  const item=id=>form.querySelector('#wave-trim-'+id);
  const fields={start:item('start'),end:item('end')};
  const handles={start:layer.querySelector('[data-side="start"]'),end:layer.querySelector('[data-side="end"]')};
  const error=item('error'), inactive=new Map();
  let source=null,duration=0,session=null,drag=null;

  function showError(message='') {error.textContent=message;error.hidden=!message;}
  function syncButton() {open.disabled=!source || duration<minimumRange || Boolean(session);}
  function checkedFields() {
    const start=fieldSeconds(fields.start.value), text=fields.end.value.trim();
    const end=text ? fieldSeconds(text) : duration;
    if (start===null || !Number.isFinite(start) || start<0 || start>=duration) return {bad:'start'};
    if (end===null || !Number.isFinite(end) || end>duration+.0005) return {bad:'end'};
    // The displayed end rounds to a millisecond; keep an untouched file endpoint exact.
    const exactEnd=Math.abs(end-duration)<=.0005 ? duration : end;
    if (exactEnd-start<minimumRange-1e-9) return {bad:'end'};
    return {start,end:exactEnd};
  }
  function paint() {
    const {start,end}=session;
    layer.style.setProperty('--cut-start',start/duration*100+'%');
    layer.style.setProperty('--cut-end',end/duration*100+'%');
    for (const side of ['start','end']) {
      const handle=handles[side],v=session[side];
      handle.setAttribute('aria-valuemin',String(side==='start'?0:start+minimumRange));
      handle.setAttribute('aria-valuemax',String(side==='start'?end-minimumRange:duration));
      handle.setAttribute('aria-valuenow',String(v));
      handle.setAttribute('aria-valuetext',clock(v));
    }
    onChange?.();
  }
  function assign(start,end) {
    session.start=start;session.end=end;
    fields.start.value=clock(start);fields.end.value=clock(end);
    fields.start.removeAttribute('aria-invalid');fields.end.removeAttribute('aria-invalid');
    showError();paint();
  }
  function setSide(side,value) {
    const low=side==='start'?0:session.start+minimumRange;
    const high=side==='start'?session.end-minimumRange:duration;
    let next=Math.max(low,Math.min(high,Math.round(value*1000)/1000));
    if (side==='end' && value>=duration-.0005) next=duration;
    assign(side==='start'?next:session.start,side==='end'?next:session.end);
  }
  function cancel({focus=false}={}) {
    if (!session) return;
    session=null;drag=null;
    layer.hidden=form.hidden=true;layer.inert=form.inert=false;
    card.classList.remove('wave-trim-active');
    for (const [node,original] of inactive) node.inert=original;
    inactive.clear();
    open.setAttribute('aria-expanded','false');showError();syncButton();onChange?.();
    if (focus && !open.disabled) open.focus({preventScroll:true});
  }
  open.onclick=async()=>{
    if (session || !source || duration<minimumRange) return;
    const task={id:source.id,ready:false,saving:false};
    session=task;syncButton();
    try {
      const proceed=await onOpen?.(task.id);
      if (session!==task) return;
      if (proceed===false) {cancel({focus:true});return;}
      const stored=source.trim || {},draftEnd=stored.end??duration;
      const valid=Number.isFinite(stored.start) && Number.isFinite(draftEnd) && stored.start>=0 &&
        draftEnd<=duration+.0005 && draftEnd-stored.start>=minimumRange-1e-9;
      task.ready=true;
      card.classList.add('wave-trim-active');open.setAttribute('aria-expanded','true');
      layer.hidden=form.hidden=false;
      for (const node of card.querySelectorAll('#seek,#stop-marker-layer,#add-stop-marker,#edit-week-stop,.transport,#loop')) {
        inactive.set(node,node.inert);node.inert=true;
      }
      assign(valid?stored.start:0,valid?Math.min(draftEnd,duration):duration);
      handles.start.focus({preventScroll:true});
    } catch (err) {if (session===task) {cancel({focus:true});onError?.(err);}}
  };
  for (const side of ['start','end']) {
    const handle=handles[side],field=fields[side];
    handle.title='방향키로 0.1초, Shift와 방향키로 0.01초씩 조절';
    field.title='분:초 또는 초 단위로 입력';
    field.oninput=()=>{
      if (!session?.ready || session.saving) return;
      fields.start.removeAttribute('aria-invalid');fields.end.removeAttribute('aria-invalid');showError();
      const next=checkedFields();
      if (next.bad) {fields[next.bad].setAttribute('aria-invalid','true');return;}
      session.start=next.start;session.end=next.end;paint();
    };
    handle.onkeydown=e=>{
      if (!session?.ready || session.saving || e.ctrlKey || e.metaKey || e.altKey) return;
      const step=e.shiftKey ? .01 : .1;
      const offsets={ArrowLeft:-step,ArrowDown:-step,ArrowRight:step,ArrowUp:step,PageDown:-1,PageUp:1};
      if (e.key!=='Home' && e.key!=='End' && !(e.key in offsets)) return;
      e.preventDefault();e.stopPropagation();
      setSide(side,e.key==='Home'?0:e.key==='End'?duration:session[side]+offsets[e.key]);
    };
    handle.onpointerdown=e=>{
      if (!session?.ready || session.saving || drag || !e.isPrimary || e.button!==0) return;
      drag={side,id:e.pointerId,x:e.clientX,time:session[side],width:Math.max(1,wave.getBoundingClientRect().width)};
      e.preventDefault();handle.focus({preventScroll:true});handle.setPointerCapture(e.pointerId);
    };
    handle.onpointermove=e=>{
      if (!drag || drag.side!==side || e.pointerId!==drag.id) return;
      setSide(side,drag.time+(e.clientX-drag.x)/drag.width*duration);
    };
    handle.onlostpointercapture=handle.onpointercancel=handle.onpointerup=()=>{drag=null;};
  }
  doc.addEventListener('keydown',e=>{
    if (session && e.key==='Escape' && !session.saving && !doc.querySelector('dialog[open]')) {
      e.preventDefault();e.stopPropagation();cancel({focus:true});
    }
  });
  item('reset').onclick=()=>{ if (session?.ready && !session.saving) assign(0,duration); };
  item('cancel').onclick=()=>{ if (!session?.saving) cancel({focus:true}); };
  form.onsubmit=async e=>{
    e.preventDefault();
    const task=session;
    if (!task?.ready || task.saving) return;
    const value=checkedFields();
    if (value.bad) {
      const field=fields[value.bad];field.setAttribute('aria-invalid','true');field.focus();
      showError('원본 길이 '+clock(duration)+' 안에서 시작과 끝을 0.1초 이상 띄워 주세요.');return;
    }
    const trim={start:value.start,end:value.end===duration?null:value.end};
    task.saving=true;form.inert=layer.inert=true;
    try {
      const saved=await onSave(task.id,trim);
      if (session!==task) return;
      if (saved===false) throw new Error('재생 범위를 저장하지 못했어요. 다시 시도해 주세요.');
      cancel({focus:true});
    } catch (err) {
      if (session!==task) return;
      task.saving=false;form.inert=layer.inert=false;showError(err?.message || '재생 범위를 저장하지 못했어요.');
      item('save').focus();
    }
  };
  return {
    sync(song,seconds) {
      const length=Number.isFinite(seconds) && seconds>0 ? seconds : 0;
      if (session && (song?.id!==source?.id || Math.abs(length-duration)>.0005)) cancel();
      source=song;duration=length;syncButton();
    },
    cancel,
    get active(){return Boolean(session);},
    get range(){return session?.ready?{start:session.start,end:session.end}:null;}
  };
}
