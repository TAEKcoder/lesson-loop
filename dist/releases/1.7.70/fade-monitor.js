/** The cap and the illuminated rail follow the transport's linear gain envelope. */
export function createFadeMonitor(monitor, label = monitor.querySelector('#fade-status')) {
  const cap=monitor.querySelector('.fade-fader-carriage'),fill=monitor.querySelector('#fade-fill');
  const number=monitor.querySelector('#fade-value');
  const motionPreference=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  let ramp=null, animations=[];

  function cancel() {
    for (const animation of animations) animation.cancel();
    animations=[];ramp=null;
  }
  function sync(visual,timing) {
    if (!timing || visual.phase==='idle' || motionPreference?.matches || !cap.animate || !fill.animate) {
      if (ramp) cancel();
      return;
    }
    // AudioContext.currentTime advances in render quanta. Let the compositor interpolate
    // the same endpoints between observations, instead of stepping the handle per quantum.
    const elapsed=timing.duration*visual.progress;
    if (timing!==ramp) {
      if (ramp) cancel();
      // Some decoders hold the first audio block while starting. Wait for an advancing
      // audio clock before handing the remainder of the ramp to the compositor.
      if (elapsed<12) return;
      ramp=timing;
      const options={duration:timing.duration,easing:'linear',fill:'both'};
      const levels=[timing.from,timing.to];
      animations=[
        cap.animate(levels.map(n=>({transform:`translate3d(${n*100}%,0,0)`})),options),
        fill.animate(levels.map(n=>({transform:`scaleX(${n})`})),options)
      ];
    } else {
      const position=animations[0].currentTime ?? elapsed;
      if (animations[0].playState==='paused') {
        if (elapsed<position) return;
        for (const animation of animations) animation.play();
      } else if (position-elapsed>36) {
        // A decoder can take a few frames to wake. Hold until the audio clock catches up;
        // seeking the animation backward here would visibly reverse a one-way fade.
        for (const animation of animations) {animation.pause();animation.currentTime=position;}
        return;
      } else if (elapsed-position<36) return;
    }
    // Correct a genuinely drifting or resumed document timeline, but keep ordinary
    // audio-quantum jitter out of the visible motion. A canceled/reversed ramp gets a new anchor.
    const now=monitor.ownerDocument.timeline?.currentTime;
    for (const animation of animations) {
      if (Number.isFinite(now)) animation.startTime=now-elapsed;
      else animation.currentTime=elapsed;
    }
  }
  return (visual,timing,playing)=>{
    const level=visual.envelopeLevel.toFixed(4), percent=String(Math.round(visual.envelopeLevel*100));
    if (monitor.style.getPropertyValue('--fade-level')!==level) monitor.style.setProperty('--fade-level',level);
    sync(visual,timing);
    if (monitor.dataset.phase!==visual.phase) monitor.dataset.phase=visual.phase;
    if (monitor.dataset.muted!==String(visual.muted)) monitor.dataset.muted=String(visual.muted);
    const status=visual.phase==='in'?'페이드 인':visual.phase==='out'?'페이드 아웃':playing?'유지':'대기';
    if (label.textContent!==status) label.textContent=status;
    if (number.textContent!==percent+'%') number.textContent=percent+'%';
    if (monitor.getAttribute('aria-valuenow')!==percent) monitor.setAttribute('aria-valuenow',percent);
    const description=percent+'%'+(visual.muted?' · 음소거':'');
    if (monitor.getAttribute('aria-valuetext')!==description) monitor.setAttribute('aria-valuetext',description);
  };
}
