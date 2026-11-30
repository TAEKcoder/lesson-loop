import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from './next/audio-engine.js';

function setup({ duration = 30, prepareAudio } = {}) {
  let now = 0, id = 0, preparations = 0;
  const jobs = new Map(), frames = new Map();
  class AudioDouble extends EventTarget {
    paused = true; ended = false; error = null; readyState = 4; duration = duration; volume = 0; muted = false; base = 0; began = 0; rate = 1; defaultPlaybackRate = 1; plays = 0;
    get currentTime() { return this.base + (this.paused ? 0 : (now - this.began) / 1000 * this.rate); }
    set currentTime(value) { this.base = value; this.began = now; }
    get playbackRate() { return this.rate; }
    set playbackRate(value) { const position = this.currentTime; this.rate = value; this.currentTime = position; }
    play() { this.began = now; this.paused = false; this.ended = false; this.plays++; return Promise.resolve(); }
    pause() { const playing = !this.paused, position = this.currentTime; this.paused = true; this.base = position; if (playing) this.dispatchEvent(new Event('pause')); }
    removeAttribute(name) { if (name === 'src') { this.src = ''; this.currentTime = 0; this.readyState = 0; } }
    load() { this.playbackRate = this.defaultPlaybackRate; if (this.src) queueMicrotask(() => { this.readyState = 4; this.dispatchEvent(new Event('loadedmetadata')); this.dispatchEvent(new Event('canplay')); }); }
    finish() { this.base = this.duration; this.paused = true; this.ended = true; this.dispatchEvent(new Event('ended')); }
  }
  const audio = new AudioDouble();
  const engine = new AudioEngine({ audio, outputMode: 'native', nativeNow: () => now,
    prepareAudio: prepareAudio || (blob => { preparations++; return { blob, mode: 'decoded-pcm', precise: true }; }),
    requestAnimationFrame: callback => { frames.set(++id, callback); return id; }, cancelAnimationFrame: key => frames.delete(key),
    setTimeout: (callback, delay) => { jobs.set(++id, { callback, at: now + delay }); return id; }, clearTimeout: key => jobs.delete(key),
    urls: { createObjectURL: () => 'blob:range-fixture', revokeObjectURL() {} },
  });
  const advance = milliseconds => {
    const until = now + milliseconds;
    for (let guard = 0; guard < 10000; guard++) {
      const due = [...jobs].filter(([, job]) => job.at <= until).sort((a,b) => a[1].at-b[1].at);
      if (!due.length) break;
      const [key, job] = due[0]; jobs.delete(key); now = job.at; job.callback();
    }
    now = until;
    for (const [key, callback] of [...frames]) if (frames.has(key)) { frames.delete(key); callback(now); }
  };
  const load = options => engine.load(new Blob(['source'], { type: 'audio/wav' }), options);
  const ready = async (start=2,end=10,fade=1) => { await load(); engine.setVolume(.8); engine.setFade(1); engine.setPlaybackRange(start,end,{fadeOutSeconds:fade}); await engine.preparePosition(start); };
  return { engine, audio, advance, ready, load, get preparations() { return preparations; } };
}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7, `${a} != ${b}`);

test('trim completion fades before its source end, pauses at the trim endpoint, and emits once', async () => {
  const s=setup();await s.ready();let events=0,detail;s.engine.on('segmentend',value=>{events++;detail=value;});
  await s.engine.play();s.advance(6000);assert.equal(s.engine.segmentEnding,false);close(s.audio.volume,.8);
  s.advance(1000);assert.equal(s.engine.segmentEnding,true);close(s.engine.currentTime,9);
  s.advance(500);close(s.audio.volume,.4);assert.equal(events,0);
  s.advance(500);assert.equal(events,1);assert.equal(s.engine.state,'segment-ended');assert.equal(s.audio.paused,true);close(s.engine.currentTime,10);assert.equal(s.audio.volume,0);
  assert.equal(detail.reason,'playback-range');assert.equal(detail.range.start,2);assert.equal(detail.range.end,10);
  s.audio.finish();s.advance(5000);assert.equal(events,1);s.engine.dispose();
});

test('manual stop cancels auto-next but retains the configured trim for a later manual play', async()=>{
  const s=setup();await s.ready();let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(7300);
  const stopped=s.engine.stop();s.advance(1000);await stopped;s.advance(20000);assert.equal(events,0);close(s.engine.currentTime,2);assert.equal(s.engine.playbackRange.enabled,true);
  await s.engine.play();s.advance(8000);assert.equal(events,1);s.engine.dispose();
});

test('manual pause cancels a pending auto completion; resumed playback completes only its new pass', async()=>{
  const s=setup();await s.ready();let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(7200);
  const paused=s.engine.pause();s.advance(1000);assert.equal(await paused,true);s.advance(10000);assert.equal(events,0);assert.equal(s.audio.paused,true);
  await s.engine.play();close(s.engine.currentTime,2);s.advance(8001);assert.equal(events,1);s.engine.dispose();
});

test('manual pause and stop cap their long fade at the remaining trim time without auto-next', async()=>{
  for (const action of ['pause','stop']) for (const rate of [1,.8]) {
    const s=setup();await s.ready();s.engine.setRate(rate);let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();
    s.advance(7.95/rate*1000);const position=s.engine.currentTime,stopped=s.engine[action]();
    close(s.engine._ramp.endAt-s.engine._ramp.startAt,(10-position)/rate);
    s.advance(70);assert.equal(s.audio.paused,true);assert.ok(s.engine.currentTime<=10+1e-7);assert.equal(await stopped,true);assert.equal(s.audio.volume,0);assert.equal(events,0);
    if(action==='stop')close(s.engine.currentTime,2);else close(s.engine.currentTime,10);
    s.advance(2000);assert.equal(events,0);s.engine.dispose();
  }
});

test('seeking past a trim endpoint silences immediately and does not turn a manual pause into auto-next', async()=>{
  for (const pausing of [false,true]) {
    const s=setup();await s.ready();let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(5000);
    const paused=pausing?s.engine.pause():null;s.engine.seek(20);
    assert.equal(s.audio.paused,true);assert.equal(s.audio.volume,0);close(s.engine.currentTime,10);assert.equal(events,pausing?0:1);
    s.advance(1000);if(paused)assert.equal(await paused,true);assert.equal(events,pausing?0:1);s.engine.dispose();
  }
});

test('a rate-change fade that reaches the trim endpoint completes once instead of replaying its head', async()=>{
  const s=setup();await s.ready();let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(7980);
  const changed=s.engine.changeRate(.8);s.advance(30);assert.equal(await changed,true);assert.equal(events,1);assert.equal(s.engine.state,'segment-ended');close(s.engine.currentTime,10);assert.equal(s.audio.paused,true);assert.equal(s.audio.volume,0);assert.equal(s.audio.plays,1);s.engine.dispose();
});

test('replay after a trimmed native file end starts at the head trim even before the ended flag clears', async()=>{
  const s=setup({duration:3});await s.ready(2,3,0);await s.engine.play();s.audio.finish();assert.equal(s.engine.state,'segment-ended');
  await s.engine.play();close(s.engine.currentTime,2);assert.equal(s.engine.isPlaying,true);s.engine.dispose();
});

test('seeking cancels an old fade completion and reschedules the same trim at the new position', async()=>{
  const s=setup();await s.ready();let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(7300);assert.equal(s.engine.segmentEnding,true);
  s.engine.seek(4);s.advance(700);assert.equal(events,0);close(s.engine.currentTime,4.7);s.advance(5300);assert.equal(events,1);close(s.engine.currentTime,10);s.engine.dispose();
});

test('0.8x rate changes recalculate pre-end fade in wall seconds without losing the trim', async()=>{
  const s=setup();await s.ready();let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(5000);
  const changed=s.engine.changeRate(.8);s.advance(50);assert.equal(await changed,true);close(s.engine.currentTime,7.05);
  s.advance(2687.5);assert.equal(s.engine.segmentEnding,true);close(s.engine.currentTime,9.2);s.advance(500);close(s.audio.volume,.4);assert.equal(events,0);s.advance(500);assert.equal(events,1);s.engine.dispose();
});

test('range fade is capped at half the trimmed wall duration and native file end cannot duplicate completion', async()=>{
  const s=setup({duration:3});await s.ready(2,3,5);let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(499);assert.equal(s.engine.segmentEnding,false);s.advance(1);assert.equal(s.engine.segmentEnding,true);
  close(s.engine._ramp.endAt-s.engine._ramp.startAt,.5);s.audio.finish();assert.equal(events,1);s.advance(500);assert.equal(events,1);s.engine.dispose();
});

test('single-track loop takes priority, while disabled range leaves ordinary lesson playback unchanged', async()=>{
  const s=setup();await s.ready();let events=0;s.engine.on('segmentend',()=>events++);s.engine.setLoop(2,10,true);await s.engine.play();s.advance(8000);assert.equal(events,0);assert.equal(s.engine.segmentEnding,false);close(s.engine.currentTime,2);
  s.engine.setLoop(2,10,false);s.engine.clearPlaybackRange();s.advance(10000);assert.equal(events,0);assert.equal(s.engine.isPlaying,true);s.engine.dispose();
});

test('source load/disposal cancels a pending trim completion and preprepared PCM avoids another decode', async()=>{
  const s=setup();await s.ready();let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(7200);
  const count=s.preparations,prepared={blob:new Blob(['prepared-pcm'],{type:'audio/wav'}),mode:'decoded-pcm',precise:true};
  await s.load({prepared});assert.equal(s.preparations,count);assert.equal(s.engine.sourcePreparation.mode,'decoded-pcm');assert.equal(s.engine.playbackRange.enabled,false);s.advance(2000);assert.equal(events,0);
  s.engine.setPlaybackRange(2,10,{fadeOutSeconds:1});await s.engine.preparePosition(2);await s.engine.play();s.advance(7200);s.engine.dispose();s.advance(10000);assert.equal(events,0);
});

test('capturing a live marker starts its post-cue fade on this pass and repeats it from the week start',async()=>{
 for(const rate of [1,.8]){
  const s=setup(), start=3.2, trimEnd=12, fade=.4;
  await s.ready(start,trimEnd,fade);
  s.engine.setRate(rate);
  let reset, ends=0;
  s.engine.on('segmentend',()=>{ends++;reset=s.engine.stop(start);});
  await s.engine.play();s.advance(1837);
  const marker=Math.floor(s.engine.currentTime*1000)/1000;
  assert.ok(marker<trimEnd);close(s.audio.volume,.8);
  assert.equal(s.engine.setPlaybackRange(start,marker,{fadeOutSeconds:fade,fadeTailLimit:trimEnd}),true);
  assert.equal(s.engine.segmentEnding,true);close(s.audio.volume,.8);
  const remaining=(marker+fade*rate-s.engine.currentTime)/rate;
  s.advance(remaining*500);close(s.audio.volume,.4);assert.equal(ends,0);
  s.advance(remaining*500+1);
  assert.equal(await reset,true);assert.equal(ends,1);close(s.engine.currentTime,start);assert.ok(s.audio.paused);
  await s.engine.play();s.advance((marker-start)/rate*1000-1);
  assert.equal(s.engine.segmentEnding,false);close(s.audio.volume,.8);
  s.advance(2);assert.equal(s.engine.segmentEnding,true);
  s.advance(fade*1000);
  assert.equal(await reset,true);assert.equal(ends,2);assert.ok(s.audio.paused);close(s.engine.currentTime,start);
  s.advance(1000);assert.equal(s.audio.plays,2);assert.equal(ends,2);
  assert.equal(s.engine.setPlaybackRange(7,7.1,{fadeOutSeconds:fade,fadeTailLimit:trimEnd}),true,'a decimal 0.1-second cue must be representable');
  s.engine.dispose();
 }
});

test('a week holds normal gain through its cue, then fades for real seconds at either playback speed',async()=>{
 for(const rate of [1,.8]){
  const s=setup(), start=2, cue=4, fade=1;
  await s.ready(start,cue,fade);s.engine.setRate(rate);
  assert.equal(s.engine.setPlaybackRange(start,cue,{fadeOutSeconds:fade,fadeTailLimit:20}),true);
  let ends=0, reset;
  s.engine.on('segmentend',detail=>{
   ends++;close(detail.range.end,cue);close(s.engine.currentTime,cue+fade*rate);
   reset=s.engine.stop(start);
  });
  await s.engine.play();
  s.advance((cue-start)/rate*1000-1);
  assert.equal(s.engine.segmentEnding,false);close(s.audio.volume,.8);
  s.advance(1);assert.equal(s.engine.segmentEnding,true);close(s.engine.currentTime,cue);close(s.audio.volume,.8);
  s.advance(500);close(s.audio.volume,.4);close(s.engine.currentTime,cue+.5*rate);
  s.advance(500);assert.equal(ends,1);assert.equal(await reset,true);close(s.engine.currentTime,start);assert.ok(s.audio.paused);
  s.advance(2000);assert.equal(ends,1);assert.equal(s.audio.plays,1);s.engine.dispose();
 }
});

test('short weeks can use the full post-cue fade, limited by source or trim without fading before the cue',async()=>{
 for(const [fade,limit,expectedTail] of [[1,8,1],[1,2.5,.25],[1,2.25,0],[0,8,0]]){
  const s=setup({duration:8});await s.ready(2,2.25,fade);
  assert.equal(s.engine.setPlaybackRange(2,2.25,{fadeOutSeconds:fade,fadeTailLimit:limit}),true);
  let events=0;s.engine.on('segmentend',()=>events++);
  await s.engine.play({fadeIn:false});s.advance(249);close(s.audio.volume,.8);assert.equal(s.engine.segmentEnding,false);
  s.advance(1+expectedTail*500);
  if(expectedTail){assert.equal(s.engine.segmentEnding,true);close(s.audio.volume,.4);s.advance(expectedTail*500);}
  assert.ok(s.audio.paused);close(s.engine.currentTime,2.25+expectedTail);assert.equal(events,1);
  s.audio.finish();s.advance(2000);assert.equal(events,1);s.engine.dispose();
 }
 const s=setup({duration:3});await s.ready(2,2.9,.5);
 assert.equal(s.engine.setPlaybackRange(2,2.9,{fadeOutSeconds:.5,fadeTailLimit:10}),true);
 await s.engine.play({fadeIn:false});s.advance(950);close(s.audio.volume,.4);
 s.audio.finish();close(s.engine.currentTime,3);assert.equal(s.engine.state,'segment-ended');s.engine.dispose();
});

test('a manual stop in the tail continues the remaining fade then resets; seek and disabling cancel the old finish',async()=>{
 const s=setup();await s.ready(2,4,1);const opts={fadeOutSeconds:1,fadeTailLimit:20};
 s.engine.setPlaybackRange(2,4,opts);let events=0;s.engine.on('segmentend',()=>events++);
 await s.engine.play();s.advance(2400);close(s.audio.volume,.48);
 const stopped=s.engine.stop(2);s.advance(300);close(s.audio.volume,.24);assert.ok(!s.audio.paused);
 s.advance(300);assert.equal(await stopped,true);close(s.engine.currentTime,2);assert.equal(events,0);
 await s.engine.play();s.advance(2200);s.engine.seek(2.5);s.advance(900);assert.equal(events,0);close(s.audio.volume,.8);
 s.advance(800);assert.equal(s.engine.segmentEnding,true);s.engine.setPlaybackRange(0,30,{fadeOutSeconds:1});
 s.advance(1500);assert.equal(events,0);assert.ok(!s.audio.paused);close(s.audio.volume,.8);s.engine.dispose();
});

test('switching speed in the last decoder block or in the week tail preserves this fade and applies the new speed to the next play',async()=>{
 for(const position of [3.98,4.3]){
  const s=setup();await s.ready(2,4,1);s.engine.setPlaybackRange(2,4,{fadeOutSeconds:1,fadeTailLimit:10});
  await s.engine.play();s.advance((position-2)*1000);
  const changed=s.engine.changeRate(.8);
  s.advance((4.5-position)*1000);close(s.audio.playbackRate,1);close(s.audio.volume,.4);
  s.advance(500);assert.equal(await changed,true);close(s.audio.playbackRate,.8);close(s.engine.currentTime,5);assert.equal(s.audio.plays,1);
  await s.engine.play();close(s.engine.currentTime,2);s.advance(3500);close(s.engine.currentTime,4.8);assert.equal(s.engine.state,'segment-ended');s.engine.dispose();
 }
});

test('manual pause supersedes a deferred tail speed change; source replacement cannot finish the old week',async()=>{
 const s=setup();await s.ready(2,4,.7);s.engine.setPlaybackRange(2,4,{fadeOutSeconds:.7,fadeTailLimit:5});
 let events=0;s.engine.on('segmentend',()=>events++);await s.engine.play();s.advance(2200);
 const changed=s.engine.changeRate(.8), paused=s.engine.pause();
 assert.equal(await changed,false);s.advance(500);assert.equal(await paused,true);close(s.engine.currentTime,4.7);assert.equal(events,0);
 await s.engine.play();close(s.engine.currentTime,2);s.advance(2100);
 const other=s.engine.changeRate(.8);await s.load();assert.equal(await other,false);s.advance(1000);assert.equal(events,0);assert.equal(s.engine.playbackRange.enabled,false);
 s.engine.dispose();
});

test('canceling a post-cue fade while muted restores the display envelope and keeps the actual output silent',async()=>{
 for(const cancel of ['seek','range','clear']){
  const s=setup();await s.ready(2,4,1);s.engine.setVolume(0);
  s.engine.setPlaybackRange(2,4,{fadeOutSeconds:1,fadeTailLimit:20});
  await s.engine.play();s.advance(2500);close(s.engine.visualState.envelopeLevel,.5);
  if(cancel==='seek')s.engine.seek(2.5);
  else if(cancel==='range')s.engine.setPlaybackRange(0,30,{fadeOutSeconds:1});
  else s.engine.clearPlaybackRange();
  s.advance(50);close(s.engine.visualState.envelopeLevel,1);close(s.engine.visualState.masterGain,0);assert.ok(s.audio.muted);
  s.engine.dispose();
 }
});
