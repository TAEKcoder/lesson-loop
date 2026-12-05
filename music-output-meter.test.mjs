import test from 'node:test';
import assert from 'node:assert/strict';
import {monitorMusicOutput, monitorAuxOutput} from './next/music-output-meter.js';

function fixture(group) {
  const el = () => ({textContent:'', hidden:false, style:{}, setAttribute(k,v) {this[k]=v;}});
  const level=el(), readout=el(), held=el(), display=el(), note=el();
  level.firstElementChild=el();
  const elements={
    [`#${group}-output-level`]:level,[`#${group}-output-db`]:readout,
    '#aux-output-peak':held, '.music-meter-display':display,'#music-output-note':note
  };
  const section={isConnected:true,querySelector:id=>elements[id]};
  const win=new EventTarget(), doc=new EventTarget(), dialog=new EventTarget();
  let tick;
  Object.assign(win,{setInterval(cb){tick=cb;return 1;},clearInterval(){tick=undefined;}});
  Object.assign(doc,{defaultView:win,hidden:false});
  Object.assign(dialog,{ownerDocument:doc,open:true,querySelector:()=>section});
  return {dialog,level,readout,held,display,tick:()=>tick()};
}

test('music output fills upward in dB from silence to full scale',()=>{
  const {dialog,level,readout,tick}=fixture('music');
  let db=-Infinity;
  const engine={readMusicOutputPeak:()=>10**(db/20),releaseMusicOutputMeter(){}};
  const stop=monitorMusicOutput(dialog,()=>engine);
  for(const [v,fill] of [[-Infinity,0],[-30,.5],[0,1]]){
    db=v;tick();
    assert.equal(level.firstElementChild.style.transform,`scaleY(${fill})`);
  }
  assert.equal(readout.textContent,'0.0 dBFS');stop();
});

test('AUX uses its own meter range and retains the measured peak',()=>{
  const {dialog,level,held,tick}=fixture('aux');
  let signal=10**(-48/20);
  const {dispose}=monitorAuxOutput(dialog,{readOutputPeak:()=>signal,releaseOutputMeter(){}});
  assert.equal(level.firstElementChild.style.transform,'scaleY(0.5)');
  assert.equal(held.textContent,'−48.0 dBFS');
  signal=0;tick();assert.equal(level.firstElementChild.style.transform,'scaleY(0)');
  assert.equal(held.textContent,'−48.0 dBFS');dispose();
});
