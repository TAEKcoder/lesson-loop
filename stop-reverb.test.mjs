import test from 'node:test';
import assert from 'node:assert/strict';
import {createStopReverb,STOP_TOTAL_SECONDS,STOP_DRY_SECONDS} from './next/stop-reverb.js';
import {encodeFloat32Wave} from './next/audio-source.js';

function buffer(channels,frames,rate) {
  const data=Array.from({length:channels},()=>new Float32Array(frames));
  return {length:frames,sampleRate:rate,numberOfChannels:channels,duration:frames/rate,getChannelData:i=>data[i]};
}

function silentContext() {
  const sources=[],gains=[],impulses=[];
  const node=()=>({connect(){},disconnect(){this.disconnected=true;}});
  return {currentTime:0,state:'running',sampleRate:48000,destination:node(),sources,gains,impulses,
    createBuffer:buffer,
    createBufferSource(){
      const voice={...node(),start(when,offset,duration){this.startTime=when;this.offset=offset;this.duration=duration;},stop(){this.stopped=true;}};
      sources.push(voice);return voice;
    },
    createGain(){
      const gain={...node(), gain:{events:[],setValueAtTime(v,t){this.events.push([v,t]);},linearRampToValueAtTime(v,t){this.events.push([v,t]);}}};
      gains.push(gain);return gain;
    },
    createConvolver(){const convolver=node();impulses.push(convolver);return convolver;}
  };
}

function music(frequency=440) {
  const b=buffer(1,48000,48000),d=b.getChannelData(0);
  for (let i=0;i<d.length;i++) d[i]=.55*Math.sin(2*Math.PI*frequency*i/48000);
  return b;
}

const rms=(data,start,end)=>Math.sqrt(data.slice(start,end).reduce((v,x)=>v+x*x,0)/Math.max(1,end-start));

test('native wet tail is made from a bounded section of original PCM and decays after zero-fade stop',async()=>{
  const wave=await encodeFloat32Wave(music()),ctx=silentContext(),reads=[];
  const wrapped={size:wave.size,slice(a,b){reads.push([a,b]);return wave.slice(a,b);},
    arrayBuffer(){throw Error('original PCM should never be loaded in full');}};
  const wet=createStopReverb({contextFactory:()=>ctx});
  assert.equal(await wet.prepare(wrapped,{native:true,duration:1}),true);
  assert.equal(await wet.start({position:.8,rate:.8,gain:.6,fadeSeconds:0}),true);
  const voice=ctx.sources[0],samples=voice.buffer.getChannelData(0),at=Math.round(voice.offset*voice.buffer.sampleRate);
  assert.ok(voice.offset>=.159 && voice.offset<=.161);
  const early=rms(samples,at,at+2400),middle=rms(samples,at+14400,at+16800),late=rms(samples,at+40800,at+43200);
  assert.ok(early>.01 && early>middle*2 && middle>late*8 && late>1e-6,'a real decaying tail follows the dry cutoff');
  assert.equal(voice.duration,STOP_TOTAL_SECONDS);
  assert.deepEqual(ctx.gains.at(-1).gain.events.at(-1),[0,STOP_TOTAL_SECONDS]);
  assert.notDeepEqual(samples,voice.buffer.getChannelData(1));
  assert.ok(reads.every(([a,b])=>b-a<=48000*.161*4),'only a short PCM slice plus chunk headers is read');
  const gate=ctx.gains.at(-1).gain.events;
  assert.equal(gate[0][0],0);assert.ok(gate[1][0]<.6 && gate[1][0]>0);
  wet.cancel();assert.ok(voice.stopped && voice.disconnected);wet.dispose();
});

test('0.8× uses the correct future source cutoff and original-pitch samples, and trim start excludes earlier notes',async()=>{
  const ctx=silentContext(), wet=createStopReverb({getContext:()=>ctx}),data=music();
  const wave=await encodeFloat32Wave(data),spans=[];
  const wrapped={size:wave.size,slice(a,b){spans.push([a,b]);return wave.slice(a,b);}};
  await wet.prepare(wrapped);
  assert.equal(await wet.start({position:.6,rate:.8,gain:1,fadeSeconds:STOP_DRY_SECONDS,sourceLimit:.69,sourceStart:.6}),true);
  const [a,b]=spans.at(-1);
  assert.ok(Math.abs((a-58)/(48000*4)-.6)<.0001);
  assert.ok(Math.abs((b-58)/(48000*4)-.69)<.0001,'source window ends at bounded playback position');
  assert.ok(Math.abs(ctx.sources[0].startTime-(.09/.8-.09))<.0002);
  assert.equal(ctx.sources[0].offset,0);
  data.getChannelData(0).fill(0);await wet.prepare(await encodeFloat32Wave(data));
  await wet.start({position:.7,rate:.8,gain:1,fadeSeconds:0});
  assert.ok(ctx.sources.at(-1).buffer.getChannelData(0).every(x=>x===0),'silence cannot excite a room');
  assert.equal(await wet.start({position:.7,gain:0,fadeSeconds:1}),false);wet.dispose();
});

test('replacing a track while its PCM slice is being read cannot start a stale tail',async()=>{
  const ctx=silentContext(), wet=createStopReverb({getContext:()=>ctx}),wave=await encodeFloat32Wave(music());
  let resolveRead,delay=false;
  const wrapped={size:wave.size,slice(a,b){const section=wave.slice(a,b);return !delay ? section : {arrayBuffer:()=>new Promise(resolve=>{resolveRead=async()=>resolve(await section.arrayBuffer());})};}};
  assert.equal(wet.hasNativeBacking(),false);
  await wet.prepare(wrapped);assert.equal(wet.hasNativeBacking(),true);delay=true;
  const starting=wet.start({position:.9,gain:1});
  const switching=wet.prepare(null);assert.equal(wet.hasNativeBacking(),false);
  await switching;await resolveRead();
  assert.equal(await starting,false);assert.equal(ctx.sources.length,0);wet.dispose();
});

test('optional native compressed backing is local, duration/size limited and never required for dry playback',async()=>{
  const ctx=silentContext(),calls=[];
  const wet=createStopReverb({getContext:()=>ctx,decode:async input=>{calls.push(input.byteLength);return music(260);}});
  const encoded=new Blob([new Uint8Array(100)]);
  assert.equal(await wet.prepare(encoded,{native:false,duration:1}),false);
  assert.equal(await wet.prepare(encoded,{native:true,duration:1000}),false);
  const tooBig={size:70*1024*1024,slice:()=>encoded,arrayBuffer(){throw Error('oversized decode');}};
  assert.equal(await wet.prepare(tooBig,{native:true,duration:1}),false);
  assert.deepEqual(calls,[]);
  assert.equal(await wet.prepare(encoded,{native:true,duration:1}),true);
  assert.equal(await wet.prepare(encoded,{native:true,duration:1}),true);
  assert.deepEqual(calls,[100]);assert.equal(wet.hasNativeBacking(),true);
  assert.equal(await wet.start({position:.6,gain:.5}),true);
  wet.dispose();assert.equal(await wet.start({position:.6,gain:1}),false);
});

test('live Web Audio feed is wet-only at current rate, scheduled against the existing fade, and detachable',async()=>{
  const ctx=silentContext(),wet=createStopReverb({getContext:()=>ctx});
  const live={context:ctx,connect(destination){this.send=destination;},disconnect(destination){assert.equal(this.send,destination);this.detached=true;}};
  assert.equal(await wet.start({position:2,rate:.8,gain:.4,fadeSeconds:.5,sourceNode:live}),true);
  assert.equal(ctx.sources.length,0,'no second dry source');
  assert.equal(ctx.impulses[0].normalize,false);assert.equal(ctx.impulses[0].buffer.sampleRate,ctx.sampleRate);
  assert.ok(ctx.impulses[0].buffer.getChannelData(0).slice(0,500).every(x=>x===0));
  assert.deepEqual(live.send.gain.events.at(-1),[0,.16],'the new notes only enter the room early in the dry fade');
  assert.deepEqual(ctx.gains.at(-1).gain.events.at(-1),[0,2]);
  wet.cancel();assert.ok(live.detached && ctx.impulses[0].disconnected);
  wet.dispose();
});

test('suspension drops an active or pending room so resuming a classroom tab cannot play the previous stop',async()=>{
  const events=new EventTarget(),ctx=silentContext();
  ctx.addEventListener=events.addEventListener.bind(events); ctx.removeEventListener=events.removeEventListener.bind(events);
  let resumes=0;ctx.resume=async()=>{resumes++;};
  const wet=createStopReverb({contextFactory:()=>ctx});await wet.prepare(await encodeFloat32Wave(music()));
  ctx.state='interrupted';assert.equal(await wet.start({position:.5,gain:1}),false);
  assert.equal(resumes,1);assert.equal(ctx.sources.length,0);
  ctx.state='running';assert.equal(await wet.start({position:.5,gain:1}),true);
  ctx.state='suspended';events.dispatchEvent(new Event('statechange'));
  assert.ok(ctx.sources[0].stopped && ctx.sources[0].disconnected);
  ctx.state='closed';assert.equal(wet.unlock(),false);wet.dispose();
});

test('a watched original source can supply the real final samples at EOF and is forgotten on a source switch',async()=>{
  const ctx=silentContext(),wet=createStopReverb({getContext:()=>ctx});
  let reads=0,detached=false;
  ctx.createAnalyser=()=>({connect(){},disconnect(){detached=true;},getFloatTimeDomainData(data){
    reads++;for (let i=0;i<data.length;i++) data[i]=Math.sin(2*Math.PI*307*i/ctx.sampleRate)*.5;
  }});
  const external={context:ctx,connect(){},disconnect(){}};
  assert.equal(wet.watch(external),true);
  ctx.currentTime=.5;
  assert.equal(await wet.start({position:5,sourceStart:1,sourceLimit:5,fadeSeconds:0,sourceNode:external}),true);
  const voice=ctx.sources.at(-1);assert.equal(reads,1);assert.equal(voice.startTime,.5);
  assert.ok(voice.offset>.15 && Math.abs(voice.duration-2)<.001);
  assert.ok(rms(voice.buffer.getChannelData(0),35000,37000)>1e-5);
  wet.cancel();wet.watch(null);
  assert.ok(detached && voice.stopped);
  assert.equal(await wet.start({position:5,sourceLimit:5,fadeSeconds:0,sourceNode:external}),false);
  wet.dispose();
});

test('source samples after a trim end never excite the room',async()=>{
  const ctx=silentContext(),wet=createStopReverb({getContext:()=>ctx}),pattern=music();
  pattern.getChannelData(0).fill(0,0,Math.ceil(.3*48000));
  await wet.prepare(await encodeFloat32Wave(pattern));
  await wet.start({position:.29,sourceLimit:.3,fadeSeconds:STOP_DRY_SECONDS});
  assert.ok(ctx.sources[0].buffer.getChannelData(0).every(x=>x===0));
  wet.dispose();
});
