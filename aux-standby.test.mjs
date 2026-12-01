import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuxStandby, AUX_INTERVAL_MS } from './next/aux-standby.js';
import { BOOP_DURATION_SECONDS } from './next/boop-sample.js';

const idle = { playing:false, transportState:'stopped', volume:1 };
const period = AUX_INTERVAL_MS / 1000;
const peakFrame = 313;
const peakTime = peakFrame / 48_000;

function node(fields = {}) {
  return Object.assign({
    outputs:new Set(),
    get output() { return this.outputs.values().next().value ?? null; },
    connect(target) { this.outputs.add(target); return target; },
    disconnect(target) { if (target) this.outputs.delete(target); else this.outputs.clear(); }
  }, fields);
}

class VirtualGainParam {
  value = 1;
  targets = [];
  setTargetAtTime(value, start, timeConstant) {
    this.targets.push({ value, start, timeConstant, from:this.at(start) });
  }
  at(time) {
    const target = this.targets.findLast(event => event.start <= time);
    if (!target) return this.value;
    return target.value + (target.from - target.value) * Math.exp((target.start - time) / target.timeConstant);
  }
}

class VirtualContext extends EventTarget {
  state = 'running';
  currentTime = 21;
  sampleRate = 48_000;
  destination = {};
  sources = [];
  buffers = [];
  setState(value) { this.state = value; this.dispatchEvent(new Event('statechange')); }
  async close() { this.setState('closed'); }
  async resume() { this.setState('running'); }
  createGain() { return node({ gain:new VirtualGainParam() }); }
  createBuffer(channels, length, rate) {
    const pcm = Array.from({length:channels}, () => new Float32Array(length));
    const buffer = {
      sampleRate:rate, length, numberOfChannels:channels, duration:length/rate,
      getChannelData:channel => pcm[channel],
      copyToChannel:(data, channel) => pcm[channel].set(data)
    };
    this.buffers.push(buffer);
    return buffer;
  }
  createBufferSource() {
    const source = node({
      playbackRate:{value:1}, startAt:null, stopped:false,
      start(at) { this.startAt = at; },
      stop() { this.stopped = true; },
      sampleAt(time, channel) {
        if (this.stopped || this.startAt === null || time < this.startAt) return 0;
        const frame = (time - this.startAt) * this.playbackRate.value * this.buffer.sampleRate;
        const index = Math.floor(frame + 1e-6);
        return this.buffer.getChannelData(channel)[this.loop ? index % this.buffer.length : index] ?? 0;
      }
    });
    this.sources.push(source);
    return source;
  }
  get carrier() { return this.sources.findLast(source => source.buffer?.numberOfChannels === 2); }
  get control() { return this.sources.findLast(source => source.buffer?.numberOfChannels === 1); }
  sampleAt(time = this.currentTime, channel = 0) {
    let value = 0;
    for (const carrier of this.sources.filter(source => source.buffer?.numberOfChannels === 2)) {
      const gate = carrier.output;
      if (!gate || gate.output?.output !== this.destination) continue;
      const control = this.sources.find(source => source.output === gate.gain);
      value += carrier.sampleAt(time, channel) * (gate.gain.value + control.sampleAt(time, 0)) * gate.output.gain.at(time);
    }
    return value;
  }
}

function harness(createContext = () => new VirtualContext()) {
  const timers = new Map(), contexts = [], completed = [];
  let now = 0;
  const unit = createAuxStandby({
    now:() => now,
    onPulse:time => completed.push(time),
    createContext() {
      const ctx = createContext();
      contexts.push(ctx);
      return ctx;
    },
    setTimer(callback, delay) { timers.set(callback, now + delay); return callback; },
    clearTimer(callback) { timers.delete(callback); }
  });
  function advance(ms, runTimers = true) {
    now += ms;
    for (const ctx of contexts) if (ctx.state === 'running') ctx.currentTime += ms / 1000;
    if (!runTimers) return;
    for (const [callback, deadline] of [...timers]) {
      if (deadline <= now) { timers.delete(callback); callback(); }
    }
  }
  async function arm(volume = 1) {
    unit.setPlayback({ ...idle, volume });
    unit.setEnabled(true);
    await unit.activate();
    return contexts.at(-1);
  }
  return { unit, timers, contexts, completed, advance, arm };
}

test('standby requires enablement, an unmuted idle transport and browser permission', async () => {
  for (const initial of ['running', 'suspended']) {
    const ctx = new VirtualContext();
    ctx.state = initial;
    let resumes = 0;
    ctx.resume = async () => { resumes++; ctx.setState('running'); };
    const { unit, advance, contexts } = harness(() => ctx);
    unit.setPlayback(idle);
    assert.equal(await unit.activate(), 'off');
    assert.equal(contexts.length, 0);
    unit.setEnabled(true);
    assert.equal(unit.status, 'needs-gesture');
    await unit.activate({ resume:false });
    assert.equal(resumes, 0);
    if (initial === 'suspended') {
      assert.equal(unit.needsActivation, true);
      advance(AUX_INTERVAL_MS);
      assert.equal(ctx.sources.length, 0);
      assert.equal(await unit.activate(), 'waiting');
      assert.equal(resumes, 1);
    }
    assert.equal(contexts.length, 1);
    assert.equal(unit.status, 'waiting');
    assert.equal(unit.remainingSeconds, 900);
    unit.setPlayback({ playing:true, volume:0 });
    assert.equal(unit.status, 'playing');
    assert.equal(unit.remainingSeconds, null);
    advance(AUX_INTERVAL_MS);
    assert.equal(ctx.sampleAt(), 0);
    unit.setPlayback({ playing:false, volume:0 });
    assert.equal(unit.status, 'muted');
    unit.dispose();
    assert.equal(unit.needsActivation, false);
  }
});

test('the calibrated stereo sample plays exactly once every 900 audio-clock seconds even with stalled page timers', async () => {
  const { unit, arm, advance, completed, timers } = harness();
  const audio = await arm(0.5);
  const first = audio.currentTime + 900;
  assert.equal(AUX_INTERVAL_MS, 900000);
  assert.equal(BOOP_DURATION_SECONDS, 27077/48000);
  assert.equal(audio.carrier.startAt, first);
  assert.equal(audio.control.startAt, first);
  const sample = audio.carrier.buffer;
  assert.equal(sample.sampleRate, 48_000);
  assert.equal(sample.duration, 1);
  assert.equal(audio.control.buffer.duration / audio.control.playbackRate.value, 900);
  assert.ok(audio.control.buffer.length < 100_000);
  assert.equal(audio.sampleAt(first - 0.001), 0);
  for (let channel = 0; channel < 2; channel++) {
    const expected = sample.getChannelData(channel);
    let peak = 0;
    for (const level of expected) peak = Math.max(peak, Math.abs(level));
    assert.ok(Math.abs(20*Math.log10(peak) + 38.766) < 0.001);
    assert.ok(Math.abs(expected[peakFrame]) > peak * 0.999);
    assert.ok(expected.subarray(27077).every(level => level === 0));
    for (let pulse = 0; pulse < 2; pulse++) {
      const start = first + pulse * 900;
      for (let frame = 0; frame < expected.length; frame++) {
        assert.equal(audio.sampleAt(start + frame / sample.sampleRate, channel), expected[frame] * .5);
      }
      for (let second = 1; second < 900; second++) {
        assert.equal(audio.sampleAt(start + second + peakTime, channel), 0);
      }
    }
  }
  advance(4 * AUX_INTERVAL_MS + 700, false);
  assert.deepEqual(completed, []);
  assert.equal(audio.sources.length, 2);
  assert.equal(unit.remainingSeconds, 900);
  advance(0);
  assert.deepEqual(completed, [4 * AUX_INTERVAL_MS + Math.round(BOOP_DURATION_SECONDS * 1000)]);
  assert.equal(timers.size, 1);
  unit.dispose();
});

test('song start and all transport transitions cancel output until another full idle interval', async () => {
  const { unit, advance, arm, timers } = harness();
  const ctx = await arm();
  advance(32_400);
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 868);
  advance(AUX_INTERVAL_MS - 32_400 - 1);
  assert.equal(unit.remainingSeconds, 1);
  const stale = [...timers.keys()][0];
  unit.setPlayback({ ...idle, playing:true });
  assert.ok(ctx.sources.every(source => source.stopped && !source.output));
  assert.equal(unit.remainingSeconds, null);
  assert.equal(timers.size, 0);
  for (const transportState of ['starting','playing','changing-rate','pausing','stopping']) {
    unit.setPlayback({ ...idle, transportState });
    assert.equal(unit.preview(), false);
    advance(AUX_INTERVAL_MS);
    assert.equal(ctx.sampleAt(), 0);
    stale();
  }
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 900);
  advance(AUX_INTERVAL_MS - 1);
  assert.equal(ctx.sampleAt(), 0);
  advance(1 + peakTime * 1000);
  assert.ok(Math.abs(ctx.sampleAt()) > .01);
  assert.equal(ctx.buffers.length, 2);
  unit.dispose();
});

test('manual preview uses the same calibrated sample, rejects overlap and reseeds the 15-minute deadline', async () => {
  const { unit, advance, arm, completed, timers } = harness();
  const ctx = await arm();
  const previous = ctx.carrier;
  advance(AUX_INTERVAL_MS - 12);
  const stale = [...timers.keys()][0];
  assert.equal(unit.preview(), true);
  assert.equal(unit.preview(), false);
  assert.equal(unit.remainingSeconds, 900);
  assert.equal(previous.stopped, true);
  assert.equal(ctx.carrier.buffer, previous.buffer);
  assert.equal(ctx.carrier.startAt, ctx.currentTime);
  stale();
  const start = ctx.currentTime;
  advance(BOOP_DURATION_SECONDS * 1000 + 1);
  assert.ok(Math.abs(completed[0] - (AUX_INTERVAL_MS - 12 + BOOP_DURATION_SECONDS * 1000)) <= 1);
  assert.equal(ctx.sampleAt(), 0);
  advance(AUX_INTERVAL_MS - BOOP_DURATION_SECONDS * 1000 - 1 + peakTime * 1000, false);
  assert.equal(ctx.sampleAt(), ctx.sampleAt(start + peakTime));
  assert.ok(Math.abs(ctx.sampleAt()) > .01);
  assert.equal(unit.preview(), false);
  unit.dispose();
});

test('mute, music, a suspended context and switching off cancel scheduled and active output', async () => {
  for (const interrupt of ['mute','music','suspend','off']) {
    for (const active of [false, true]) {
      const { unit, advance, arm, timers, completed } = harness();
      const ctx = await arm();
      advance(AUX_INTERVAL_MS + (active ? peakTime * 1000 : -1), false);
      assert.equal(Math.abs(ctx.sampleAt()) > .01, active);
      const stale = [...timers.keys()][0];
      if (interrupt === 'mute') unit.setPlayback({ ...idle, volume:0 });
      if (interrupt === 'music') unit.setPlayback({ ...idle, playing:true });
      if (interrupt === 'suspend') ctx.setState('suspended');
      if (interrupt === 'off') unit.setEnabled(false);
      assert.equal(unit.preview(), false);
      assert.equal(ctx.carrier.stopped, true);
      assert.equal(ctx.control.stopped, true);
      assert.equal(unit.remainingSeconds, null);
      assert.equal(ctx.sampleAt(), 0);
      assert.equal(timers.size, 0);
      advance(1_800_000);
      stale();
      assert.deepEqual(completed, []);
      if (interrupt === 'off') unit.setEnabled(true);
      unit.setPlayback(idle);
      await unit.activate();
      assert.equal(unit.remainingSeconds, 900);
      unit.dispose();
    }
  }
});

test('lowering the master cuts an active Boop and sets the lower level for the next one', async () => {
  const { unit, arm, advance, completed } = harness();
  const ctx = await arm(4);
  advance(AUX_INTERVAL_MS + peakTime * 1000);
  const full = ctx.sampleAt();
  assert.ok(Math.abs(full) > .01);
  unit.setPlayback({ ...idle, volume:0.2 });
  assert.equal(ctx.sampleAt(), 0);
  assert.equal(unit.remainingSeconds, 900);
  assert.deepEqual(completed, []);
  advance(AUX_INTERVAL_MS);
  assert.equal(ctx.sampleAt(), full * .2);
  unit.dispose();
});

test('a master change during silence keeps the original deadline and completed output time survives interruptions', async () => {
  const { unit, arm, advance, completed, timers } = harness();
  const ctx = await arm();
  advance(45_000);
  unit.setPlayback({ ...idle, volume:0.3 });
  assert.equal(unit.remainingSeconds, 855);
  advance(855_000 + peakTime * 1000);
  assert.equal(ctx.sampleAt(), ctx.carrier.buffer.getChannelData(0)[peakFrame] * .3);
  advance(1000, false);
  const stale = [...timers.keys()][0];
  unit.setPlayback({ ...idle, playing:true });
  assert.ok(Math.abs(unit.lastPulseAt - (AUX_INTERVAL_MS + BOOP_DURATION_SECONDS * 1000)) <= 1);
  stale();
  assert.equal(completed.length, 1);
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 900);
  unit.setEnabled(false);
  assert.equal(unit.lastPulseAt, null);
});

test('unsupported, denied or late browser activation never revives a disabled session', async () => {
  const ctx = new VirtualContext();
  ctx.state = 'suspended';
  let supported = false;
  ctx.resume = () => Promise.reject(new DOMException('Gesture needed', 'NotAllowedError'));
  const { unit, timers } = harness(() => {
    if (!supported) throw new TypeError('No AudioContext constructor');
    return ctx;
  });
  unit.setPlayback(idle);
  unit.setEnabled(true);
  assert.equal(await unit.activate(), 'unavailable');
  supported = true;
  assert.equal(await unit.activate(), 'needs-gesture');
  assert.equal(timers.size, 0);
  let settle;
  ctx.resume = () => new Promise(resolve => { settle = resolve; });
  const pending = unit.activate();
  unit.setEnabled(false);
  settle();
  assert.equal(await pending, 'off');
  assert.equal(timers.size, 0);
  assert.equal(ctx.sources.length, 0);
});

test('AUX meter samples the post-gain branch without starting playback or duplicating the output route', async () => {
  const {unit, arm, contexts} = harness();
  assert.equal(unit.readOutputPeak(), 0);
  assert.deepEqual(contexts, []);
  const ctx = await arm();
  const analysers = [];
  let measured = 0;
  ctx.createAnalyser = () => {
    const analyser = node({
      getFloatTimeDomainData(data) { data.fill(0); data[data.length-1] = -measured; }
    });
    analysers.push(analyser);
    return analyser;
  };
  const output = ctx.carrier.output.output;
  assert.deepEqual([...output.outputs], [ctx.destination]);
  assert.equal(unit.readOutputPeak(), 0);
  assert.equal(unit.remainingSeconds, 900);
  assert.deepEqual([...output.outputs], [ctx.destination, analysers[0]]);
  assert.equal(analysers[0].outputs.size, 0);
  measured = .013;
  assert.equal(unit.readOutputPeak(), Math.fround(measured));
  assert.equal(analysers.length, 1);
  unit.releaseOutputMeter(); unit.releaseOutputMeter();
  assert.deepEqual([...output.outputs], [ctx.destination]);
  unit.readOutputPeak();
  assert.equal(unit.preview(), true);
  assert.equal(output.outputs.size, 0);
  const previewOutput = ctx.carrier.output.output;
  assert.equal(unit.readOutputPeak(), Math.fround(measured));
  assert.deepEqual([...previewOutput.outputs], [ctx.destination, analysers[2]]);
  unit.setPlayback({...idle, volume:0});
  assert.equal(previewOutput.outputs.size, 0);
  assert.equal(unit.readOutputPeak(), 0);
  unit.dispose();
  assert.equal(unit.readOutputPeak(), 0);
});

test('an unavailable AUX analyser leaves scheduled output connected and playable', async () => {
  const {unit, arm, advance} = harness();
  const ctx = await arm();
  assert.equal(unit.readOutputPeak(), null);
  ctx.createAnalyser = () => node({ getFloatTimeDomainData(){ throw Error('No float measurement'); } });
  assert.equal(unit.preview(), true);
  assert.equal(unit.readOutputPeak(), null);
  const previewOutput = ctx.carrier.output.output;
  assert.deepEqual([...previewOutput.outputs], [ctx.destination]);
  assert.equal(unit.status, 'waiting');
  advance(peakTime * 1000);
  assert.ok(Math.abs(ctx.sampleAt()) > .01);
  unit.dispose();
});

test('a pre-armed Boop meter is connected before the hit and re-arms only while requested', async () => {
  const ctx = new VirtualContext();
  const analysers = [];
  ctx.createAnalyser = () => {
    assert.equal(ctx.control.startAt, null);
    assert.equal(ctx.carrier.startAt, null);
    const analyser = node({getFloatTimeDomainData() {}});
    analysers.push(analyser);
    return analyser;
  };
  const { unit, arm, contexts } = harness(() => ctx);
  assert.equal(unit.readOutputPeak(), 0);
  assert.equal(contexts.length, 0);
  await arm();
  assert.equal(analysers.length, 1);
  assert.equal(unit.preview(), true);
  assert.equal(analysers.length, 2);
  assert.ok(analysers[1].fftSize / ctx.sampleRate >= 0.2);
  assert.deepEqual([...ctx.carrier.output.output.outputs], [ctx.destination, analysers[1]]);
  unit.releaseOutputMeter();
  assert.deepEqual([...ctx.carrier.output.output.outputs], [ctx.destination]);
  unit.setPlayback({...idle, playing:true});
  unit.setPlayback(idle);
  assert.equal(analysers.length, 2);
  unit.dispose();
});
