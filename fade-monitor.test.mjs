import test from 'node:test';
import assert from 'node:assert/strict';
import {createFadeMonitor} from './next/fade-monitor.js';

function monitorFixture() {
  const style=new Map(),attrs=new Map(),animations=[];
  const animated={animate(frames,options){
    const animation={frames,options,currentTime:0,playState:'running',cancel(){this.playState='idle';},pause(){this.playState='paused';},play(){this.playState='running';}};
    animations.push(animation);return animation;
  }};
  const cap={...animated},fill={...animated},number={textContent:''},label={textContent:''};
  const monitor={
    style:{setProperty:(key,value)=>style.set(key,value),getPropertyValue:key=>style.get(key)},dataset:{},
    ownerDocument:{timeline:{currentTime:1200}},getAttribute:key=>attrs.get(key),setAttribute:(key,value)=>attrs.set(key,value),
    querySelector:key=>({'.fade-fader-carriage':cap,'#fade-fill':fill,'#fade-value':number,'#fade-status':label})[key]
  };
  return {render:createFadeMonitor(monitor),monitor,animations,style,attrs,label};
}
const showing=(phase,level,progress)=>({phase,progress,envelopeLevel:level,muted:true});

test('fader motion stays anchored to the audio start, tolerates quantum jitter, and never rewinds a one-way fade',()=>{
  const f=monitorFixture(),ramp={from:0,to:1,duration:1000};
  f.render(showing('in',0,0),ramp,true);assert.equal(f.animations.length,0);
  f.render(showing('in',.1,.1),ramp,true);
  const [cap,fill]=f.animations;
  assert.equal(cap.startTime,1100);assert.equal(fill.startTime,1100);
  assert.deepEqual(cap.frames,[{transform:'translate3d(0%,0,0)'},{transform:'translate3d(100%,0,0)'}]);
  f.monitor.ownerDocument.timeline.currentTime=1250;
  cap.currentTime=155;f.render(showing('in',.14,.14),ramp,true);
  assert.equal(cap.startTime,1100);
  cap.currentTime=210;f.render(showing('in',.15,.15),ramp,true);
  assert.equal(cap.playState,'paused');assert.equal(fill.currentTime,210);
  f.render(showing('in',.19,.19),ramp,true);assert.equal(cap.playState,'paused');
  f.render(showing('in',.22,.22),ramp,true);assert.equal(cap.playState,'running');assert.equal(cap.startTime,1030);
  assert.equal(f.attrs.get('aria-valuetext'),'22% · 음소거');
});

test('reverse, suspend and stop cancel previous animations at the actual current level',()=>{
  const f=monitorFixture(),opening={from:0,to:1,duration:1000},closing={from:.65,to:0,duration:800};
  f.render(showing('in',.65,.65),opening,true);
  f.render(showing('out',.63,.03),closing,true);
  assert.ok(f.animations.slice(0,2).every(a=>a.playState==='idle'));
  assert.deepEqual(f.animations[3].frames,[{transform:'scaleX(0.65)'},{transform:'scaleX(0)'}]);
  f.render(showing('out',.35,.46),null,true);
  assert.ok(f.animations.every(a=>a.playState==='idle'));assert.equal(f.style.get('--fade-level'),'0.3500');
  f.render(showing('out',.35,.46),closing,true);assert.equal(f.animations.length,6);
  f.render(showing('idle',0,1),null,false);assert.ok(f.animations.every(a=>a.playState==='idle'));
  assert.equal(f.attrs.get('aria-valuenow'),'0');assert.equal(f.label.textContent,'대기');
});
