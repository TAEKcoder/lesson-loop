import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuxStandby, AUX_STANDBY_LEVEL, AUX_STANDBY_PROFILES } from './next/aux-standby.js';

const idle = { playing:false, transportState:'stopped', volume:1 };
const fifteenMinutes = 900_000;
const expectedPeak = 0.001; // −60 dBFS with the master at 100%, for either signal.

function node(fields = {}) {
  return Object.assign({
    output:null,
    connect(target) { this.output = target; },
    disconnect() { this.output = null; }
  }, fields);
}
function source(fields) {
  return node({
    ...fields, startAt:null, stopped:false,
    start(at) { this.startAt = at; },
    stop() { this.stopped = true; }
  });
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
  destination = {};
  carriers = [];
  controls = [];
  buffers = [];
  setState(value) { this.state = value; this.dispatchEvent(new Event('statechange')); }
  async close() { this.setState('closed'); }
  async resume() { this.setState('running'); }
  createGain() { return node({ gain:new VirtualGainParam() }); }
  createBuffer(channels, length, rate) {
    assert.equal(channels, 1);
    const samples = new Float32Array(length);
    const buffer = { sampleRate:rate, getChannelData: () => samples };
    this.buffers.push(buffer);
    return buffer;
  }
  createOscillator() {
    const carrier = source({ frequency:{value:440} });
    this.carriers.push(carrier);
    return carrier;
  }
  createBufferSource() {
    const control = source({ playbackRate:{value:1} });
    this.controls.push(control);
    return control;
  }
  gainAt(time = this.currentTime) {
    let level = 0;
    for (const [i, carrier] of this.carriers.entries()) {
      const control = this.controls[i], gate = carrier.output;
      if (carrier.stopped || control.stopped || !gate || gate.output?.output !== this.destination ||
          control.output !== gate.gain || time < control.startAt || time < carrier.startAt) continue;
      const samples = control.buffer.getChannelData(0);
      const index = Math.floor((time - control.startAt) * control.playbackRate.value * control.buffer.sampleRate);
      level += (gate.gain.value + samples[control.loop ? index % samples.length : index]) * gate.output.gain.at(time);
    }
    return level;
  }
}

function harness(createContext = () => new VirtualContext()) {
  const timers = new Map(), contexts = [], completed = [], statuses = [];
  let now = 0;
  const unit = createAuxStandby({
    now:() => now,
    onPulse:time => completed.push(time),
    onStatus:status => statuses.push(status),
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
  async function arm(profile = 'standard', volume = 1) {
    unit.setProfile(profile);
    unit.setPlayback({ ...idle, volume });
    unit.setEnabled(true);
    await unit.activate();
    return contexts.at(-1);
  }
  return { unit, timers, contexts, completed, statuses, advance, arm };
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
      advance(fifteenMinutes);
      assert.equal(ctx.carriers.length, 0);
      assert.equal(await unit.activate(), 'waiting');
      assert.equal(resumes, 1);
    }
    assert.equal(contexts.length, 1);
    assert.equal(ctx.controls.length, 1);
    assert.equal(unit.needsActivation, false);
    assert.equal(unit.remainingSeconds, 900);
    unit.setPlayback({ playing:true, volume:0 });
    assert.equal(unit.status, 'playing');
    assert.equal(unit.remainingSeconds, null);
    advance(fifteenMinutes);
    assert.equal(ctx.gainAt(), 0);
    unit.setPlayback({ playing:false, volume:0 });
    assert.equal(unit.status, 'muted');
    unit.dispose();
    assert.equal(unit.needsActivation, false);
  }
});

test('both profiles render every bounded pulse with soft edges while all page timers are stalled', async () => {
  for (const [id, profile] of Object.entries(AUX_STANDBY_PROFILES)) {
    const h = harness(), audio = await h.arm(id, 0.5);
    assert.equal(h.unit.profile, id);
    const first = audio.currentTime + profile.intervalMs / 1000;
    const [carrier] = audio.carriers, [control] = audio.controls;
    assert.equal(control.startAt, first);
    assert.equal(carrier.startAt, first);
    assert.equal(carrier.type, 'sine');
    assert.equal(carrier.frequency.value, profile.frequencyHz);
    assert.equal(control.loop, true);
    const peak = expectedPeak * 0.5;
    for (let i = 0; i < 5; i++) {
      const start = first + i * profile.intervalMs / 1000;
      for (const [offset, expected] of [[-0.25,0],[0,0],[0.25,peak/2],[0.5,peak],[1,peak],
        [profile.durationSeconds - 0.25,peak/2],[profile.durationSeconds,0],[profile.durationSeconds + 1,0]]) {
        assert.equal(audio.gainAt(start + offset), expected);
      }
    }
    h.advance(4 * profile.intervalMs + profile.durationSeconds * 1000 + 500, false);
    assert.equal(h.completed.length, 0);
    assert.equal(audio.controls.length, 1);
    assert.equal(h.unit.remainingSeconds, Math.ceil(profile.intervalMs / 1000 - profile.durationSeconds - 0.5));
    h.advance(0);
    assert.deepEqual(h.completed, [4 * profile.intervalMs + profile.durationSeconds * 1000]);
    assert.equal(audio.controls.length, 1);
    assert.equal(h.timers.size, 1);
    h.unit.dispose();
  }
});

test('countdown follows rendering time and briefly playing a song restarts the entire idle interval', async () => {
  const { unit, advance, arm, timers } = harness();
  const ctx = await arm();
  advance(32_400);
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 868);
  advance(fifteenMinutes - 32_400 - 1);
  assert.equal(unit.remainingSeconds, 1);
  const stale = [...timers.keys()][0];
  unit.setPlayback({ ...idle, playing:true });
  assert.equal(ctx.controls[0].output, null);
  assert.equal(ctx.carriers[0].output, null);
  assert.equal(unit.remainingSeconds, null);
  assert.equal(timers.size, 0);
  for (const transportState of ['starting','playing','changing-rate','pausing','stopping']) {
    unit.setPlayback({ ...idle, transportState });
    assert.equal(unit.preview(), false);
    advance(fifteenMinutes);
    assert.equal(ctx.gainAt(), 0);
    stale();
  }
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 900);
  advance(fifteenMinutes - 1);
  assert.equal(ctx.gainAt(), 0);
  advance(1001);
  assert.equal(ctx.gainAt(), expectedPeak);
  assert.equal(ctx.buffers.length, 1);
  unit.dispose();
});

test('manual preview renders the same profile immediately, rejects overlap and reseeds idle timing', async () => {
  for (const id of ['standard', 'stage320']) {
    const { unit, advance, arm, completed, timers } = harness();
    const profile = AUX_STANDBY_PROFILES[id], ctx = await arm(id);
    advance(profile.intervalMs - 12);
    const stale = [...timers.keys()][0];
    assert.equal(unit.preview(), true);
    assert.equal(unit.preview(), false);
    assert.equal(unit.remainingSeconds, profile.intervalMs / 1000);
    assert.equal(ctx.controls[0].stopped, true);
    stale();
    advance(1000);
    assert.equal(ctx.gainAt(), expectedPeak);
    advance(profile.durationSeconds * 1000 - 1000);
    assert.deepEqual(completed, [profile.intervalMs - 12 + profile.durationSeconds * 1000]);
    assert.equal(ctx.gainAt(), 0);
    advance(profile.intervalMs - profile.durationSeconds * 1000 + 1000, false);
    assert.equal(ctx.gainAt(), expectedPeak);
    assert.equal(unit.preview(), false);
    unit.dispose();
  }
});

test('mute, music, a suspended context and switching off cancel scheduled and active output', async () => {
  for (const interrupt of ['mute','music','suspend','off']) {
    for (const active of [false, true]) {
      const { unit, advance, arm, timers, completed } = harness();
      const ctx = await arm('stage320');
      advance(active ? 601_000 : 599_999, false);
      assert.equal(ctx.gainAt(), active ? expectedPeak : 0);
      const stale = [...timers.keys()][0];
      if (interrupt === 'mute') unit.setPlayback({ ...idle, volume:0 });
      if (interrupt === 'music') unit.setPlayback({ ...idle, playing:true });
      if (interrupt === 'suspend') ctx.setState('suspended');
      if (interrupt === 'off') unit.setEnabled(false);
      assert.equal(unit.preview(), false);
      assert.equal(ctx.controls.at(-1).stopped, true);
      assert.equal(ctx.carriers.at(-1).stopped, true);
      assert.equal(unit.remainingSeconds, null);
      assert.equal(ctx.gainAt(), 0);
      assert.equal(timers.size, 0);
      advance(1_800_000);
      stale();
      assert.deepEqual(completed, []);
      if (interrupt === 'off') unit.setEnabled(true);
      unit.setPlayback(idle);
      await unit.activate();
      assert.equal(unit.remainingSeconds, 600);
      unit.dispose();
    }
  }
});

test('lowering the master cuts an active pulse and applies the lower level to future pulses', async () => {
  const { unit, arm, advance, completed } = harness();
  const ctx = await arm('standard', 4);
  advance(fifteenMinutes + 1000);
  assert.equal(ctx.gainAt(), expectedPeak);
  unit.setPlayback({ ...idle, volume:0.2 });
  assert.equal(ctx.gainAt(), 0);
  assert.equal(unit.remainingSeconds, 899);
  assert.deepEqual(completed, []);
  advance(fifteenMinutes);
  assert.equal(ctx.gainAt(), expectedPeak * 0.2);
  unit.dispose();
});

test('a volume change during silence keeps the original deadline and the saved completion survives interruptions', async () => {
  const { unit, arm, advance, completed, timers } = harness();
  const ctx = await arm();
  advance(45_000);
  unit.setPlayback({ ...idle, volume:0.3 });
  assert.equal(unit.remainingSeconds, 855);
  advance(856_000);
  assert.equal(ctx.gainAt(), expectedPeak * 0.3);
  advance(2000, false);
  const stale = [...timers.keys()][0];
  unit.setPlayback({ ...idle, playing:true });
  assert.equal(unit.lastPulseAt, fifteenMinutes + 3000);
  stale();
  assert.deepEqual(completed, [fifteenMinutes + 3000]);
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 900);
  unit.setEnabled(false);
  assert.equal(unit.lastPulseAt, null);
});

test('the peak setting is bounded, shared across profiles, and never starts a signal', async () => {
  const { unit, arm, contexts, advance } = harness();
  assert.deepEqual(AUX_STANDBY_LEVEL, { minDb:-80, maxDb:-30, defaultDb:-60 });
  assert.equal(unit.peakDb, -60);
  assert.equal(unit.setPeakDb(-100), -80);
  assert.equal(unit.setPeakDb(0), -30);
  assert.equal(unit.setPeakDb(-56.8), -57);
  for (const invalid of [undefined, null, '', '-50', NaN, Infinity]) assert.equal(unit.setPeakDb(invalid), -57);
  assert.equal(contexts.length, 0);
  const ctx = await arm('stage320');
  advance(540_000);
  assert.equal(unit.setPeakDb(-40), -40);
  assert.equal(unit.remainingSeconds, 60);
  assert.equal(ctx.gainAt(), 0);
  assert.equal(ctx.carriers.length, 1);
  advance(61_000);
  assert.equal(ctx.gainAt(), .01);
  unit.setProfile('standard');
  assert.equal(unit.peakDb, -40);
  assert.equal(ctx.gainAt(), 0);
  assert.equal(unit.preview(), true);
  advance(1000);
  assert.equal(ctx.gainAt(), .01);
  unit.setEnabled(false);
  unit.setPeakDb(-49);
  assert.equal(ctx.gainAt(), 0);
  assert.equal(unit.enabled, false);
});

test('rapid level changes during a preview stay continuous and set the next automatic peak at the current master', async () => {
  const { unit, arm, advance } = harness();
  const ctx = await arm('standard', .5);
  assert.equal(unit.preview(), true);
  advance(1000);
  const original = ctx.gainAt(), nextSignal = ctx.carriers.at(-1);
  unit.setPeakDb(-40);
  assert.ok(Math.abs(ctx.gainAt() - original) < 1e-12);
  advance(8);
  const rising = ctx.gainAt();
  assert.ok(original < rising && rising < .005);
  unit.setPeakDb(-80);
  assert.ok(Math.abs(ctx.gainAt() - rising) < 1e-12);
  advance(8);
  assert.ok(ctx.gainAt() > .00005 && ctx.gainAt() < rising);
  advance(200);
  assert.ok(Math.abs(ctx.gainAt() - .00005) < 1e-12);
  assert.equal(ctx.carriers.at(-1), nextSignal);
  assert.equal(unit.remainingSeconds, 899);
  advance(10_000);
  assert.equal(ctx.gainAt(), 0);
  unit.setPlayback(idle);
  advance(fifteenMinutes - 10_000);
  assert.ok(Math.abs(ctx.gainAt() - .0001) < 1e-12);
  unit.dispose();
});

test('switching profiles cancels the old pulse and starts a fresh interval without changing the enabled choice', async () => {
  const { unit, arm, advance, completed, timers } = harness();
  const ctx = await arm('standard');
  advance(fifteenMinutes + 1000);
  const stale = [...timers.keys()][0];
  assert.equal(unit.setProfile('stage320'), 'stage320');
  assert.equal(unit.enabled, true);
  assert.equal(unit.remainingSeconds, 600);
  assert.equal(ctx.gainAt(), 0);
  stale();
  advance(10_000);
  unit.setProfile('stage320');
  assert.equal(unit.remainingSeconds, 590);
  assert.deepEqual(completed, []);
  assert.equal(unit.setProfile('unknown'), 'standard');
  assert.equal(unit.remainingSeconds, 900);
  unit.setEnabled(false);
  unit.setProfile('stage320');
  assert.equal(unit.status, 'off');
  assert.equal(unit.profile, 'stage320');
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
  assert.equal(ctx.carriers.length, 0);
});
