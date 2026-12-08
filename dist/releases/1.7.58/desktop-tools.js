// Keep the original controls wired to the engine and library in every layout.
export function bindDesktopTools(doc, isWarmup) {
  const id = key => doc.getElementById(key);
  const win = doc.defaultView, card = id('player-card'), trigger = id('desktop-tools-toggle');
  const media = win.matchMedia('(min-width:1101px) and (min-height:501px), (min-width:1441px)');
  const sections = [
    ['구간 이동', [
      ['seek-start','시작점으로','cue-start'],
      ['seek-end','끝점으로','cue-end'],
      ['restart','처음부터 재생','reset','R']
    ]],
    ['정지 마커', [
      ['add-stop-marker','지금 위치에 추가','plus','M'],
      ['edit-week-stop','자동 정지 설정','stop']
    ]],
    ['곡 관리', [
      ['wave-trim-open','앞뒤 자르기','trim'],
      ['review-cover','곡 정보 확인','file'],
      ['refresh-cover','커버 새로고침','reset'],
      ['connect-audio','음원 변경','upload'],
      ['edit-teacher','수업 관리','settings']
    ]]
  ];
  const panel = doc.createElement('section');
  panel.id='desktop-tools-panel';panel.hidden=true;
  panel.setAttribute('role','region');panel.setAttribute('aria-labelledby',trigger.id);
  if(typeof panel.showPopover==='function')panel.setAttribute('popover','manual');
  panel.innerHTML=sections.map(([label,items],i)=>'<section class="deck-tool-group"'+(i===1?' data-lesson-only':'')+'><h3>'+label+'</h3><div>'+items.map(([target,title,icon,key])=>
    '<button type="button" data-deck-action="'+target+'"><svg aria-hidden="true"><use href="#i-'+icon+'"></use></svg><span>'+title+'</span>'+
    (target==='edit-week-stop'?'<small></small>':'')+(key?'<kbd aria-hidden="true">'+key+'</kbd>':'')+'</button>').join('')+'</div></section>').join('');
  doc.body.append(panel);
  const buttons=[...panel.querySelectorAll('[data-deck-action]')];
  let open=false;
  function dismiss(restore=false){
    if(!open)return;
    open=false;
    if(panel.hasAttribute('popover')&&panel.matches(':popover-open'))panel.hidePopover();
    panel.hidden=true;trigger.setAttribute('aria-expanded','false');observer.disconnect();
    if(restore&&trigger.getClientRects().length) trigger.focus({preventScroll:true});
  }
  function place(){
    if(!open)return;
    if(!trigger.getClientRects().length){dismiss();return;}
    const r=trigger.getBoundingClientRect(),w=panel.offsetWidth,h=panel.offsetHeight;
    const x=Math.max(8,Math.min(win.innerWidth-w-8,r.right-w));
    const y=Math.max(8,Math.min(win.innerHeight-h-8,r.bottom+8));
    panel.style.left=x+'px';panel.style.top=y+'px';
  }
  function sync(){
    if(!open)return;
    const warm=isWarmup();
    panel.querySelector('[data-lesson-only]').hidden=warm;
    for(const button of buttons){
      const target=button.dataset.deckAction, source=id(target);
      button.disabled=!source || source.disabled || Boolean(source.closest('[inert]'));
      if(target==='edit-week-stop')button.querySelector('small').textContent=id('week-stop-summary').textContent;
      if(target==='edit-teacher')button.querySelector('span').textContent=warm?'준비운동곡 관리':'수업 관리';
    }
    place();
  }
  const observer=new win.MutationObserver(sync);
  trigger.onclick=()=>{
    if(open){dismiss(true);return;}
    if(!media.matches || card.inert || card.classList.contains('is-empty-player'))return;
    open=true;panel.hidden=false;
    if(panel.hasAttribute('popover'))panel.showPopover();
    trigger.setAttribute('aria-expanded','true');
    sync();
    for (const b of buttons) {
      const source=id(b.dataset.deckAction);
      if(source)observer.observe(source,{attributes:true,attributeFilter:['disabled','class','data-active','inert']});
    }
    observer.observe(id('week-stop-summary'),{childList:true,characterData:true,subtree:true});
    panel.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
  };
  panel.addEventListener('click',event=>{
    const button=event.target.closest('button[data-deck-action]');
    if(!button||button.disabled)return;
    const source=id(button.dataset.deckAction);
    dismiss(true);
    if(source&&!source.disabled&&!source.closest('[inert]'))source.click();
  });
  doc.addEventListener('pointerdown',e=>{if(open&&!panel.contains(e.target)&&!trigger.contains(e.target))dismiss();},true);
  doc.addEventListener('focusin',e=>{if(open&&!panel.contains(e.target)&&e.target!==trigger)dismiss();});
  doc.addEventListener('keydown',e=>{
    if(!open)return;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dismiss(true);}
    if(e.key==='Tab'&&panel.contains(e.target)){
      const choices=buttons.filter(b=>!b.disabled&&b.getClientRects().length);
      const i=choices.indexOf(e.target)+(e.shiftKey?-1:1);
      if(i>=0&&i<choices.length){e.preventDefault();choices[i].focus();}
      else {e.preventDefault();dismiss(true);}
    }
  },true);
  media.addEventListener('change',()=>dismiss());
  win.addEventListener('resize',place);
  doc.addEventListener('scroll',e=>{if(open&&!panel.contains(e.target))place();},true);
  return {
    isOpen:()=>open,close:()=>dismiss(),
    update(warm,showSkip){
      card.toggleAttribute('data-show-song-skip',showSkip);
      const text=warm?'곡 도구':'수업 도구';
      if(trigger.lastElementChild.textContent!==text)trigger.lastElementChild.textContent=text;
      if(open) sync();
    }
  };
}
