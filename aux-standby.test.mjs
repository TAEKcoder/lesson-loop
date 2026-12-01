import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuxStandby } from './next/aux-standby.js';

const fifteenMinutes = 900_000;

function fakeParam() {
  return {
    events: [],
    setValueAtTime(...args) { this.events.push(['set', ...args]); },
    linearRampToValueAtTime(...args) { this.events.push(['ramp', ...args]); }
  };
}

function fakeNode(fields) {
  return {
    ...fields,
    output: null,
    connect(node) { this.output = node; },
    disconnect() { this.output = null; }
  };
}

class VirtualContext extends EventTarget {
  state = 'running';
  currentTime = 21;
  destination = {};
  oscillators = [];
  setState(value) {
    this.state = value;
    this.dispatchEvent(new Event('statechange'));
  }
  async close() { this.setState('closed'); }
  async resume() { this.setState('running'); }
  createGain() { return fakeNode({ gain: fakeParam() }); }
  createOscillator() {
    const osc = fakeNode({
      frequency: fakeParam(),
      start(time) { this.startTime = time; },
      stop(time = 'now') { this.stopTime = time; }
    });
    this.oscillators.push(osc);
    return osc;
  }
}

function harness(createContext = () => new VirtualContext(), onPulse) {
  const timers = new Map();
  const contexts = [];
  let now = 0;
  const unit = createAuxStandby({
    now: () => now,
    elapsedNow: () => now,
    onPulse,
    createContext() {
      const ctx = createContext();
      contexts.push(ctx);
      return ctx;
    },
    setTimer(callback, delay) {
      timers.set(callback, now + delay);
      return callback;
    },
    clearTimer(callback) { timers.delete(callback); }
  });
  function advance(elapsed, runTimers = true) {
    now += elapsed;
    if (!runTimers) return;
    for (const [callback, deadline] of [...timers]) {
      if (deadline <= now) {
        timers.delete(callback);
        callback();
      }
    }
  }
  return { unit, timers, contexts, advance };
}

test('on startup a permitted context counts automatically and a restricted one waits for a gesture', async () => {
  for (const initial of ['running', 'suspended']) {
    const ctx = new VirtualContext();
    ctx.state = initial;
    let resumes = 0;
    ctx.resume = async () => { resumes++; ctx.setState('running'); };
    const { unit, advance, contexts } = harness(() => ctx);
    unit.setPlayback({ playing:false, volume:0.6 });
    unit.setEnabled(true);
    await unit.activate({ resume:false });
    assert.equal(resumes, 0);
    const restricted = initial === 'suspended';
    assert.equal(unit.needsActivation, restricted);
    if (restricted) {
      assert.equal(unit.status, 'needs-gesture');
      advance(fifteenMinutes);
      assert.equal(ctx.oscillators.length, 0);
      assert.equal(await unit.activate(), 'waiting');
      assert.equal(resumes, 1);
    }
    assert.equal(contexts.length, 1);
    assert.equal(unit.needsActivation, false);
    assert.equal(unit.remainingSeconds, 900);
    unit.setPlayback({ playing:true, volume:0 });
    assert.equal(unit.status, 'playing');
    assert.equal(unit.remainingSeconds, null);
    advance(fifteenMinutes);
    assert.equal(ctx.oscillators.length, 0);
    unit.setPlayback({ playing:false, volume:0 });
    assert.equal(unit.status, 'muted');
    unit.dispose();
    assert.equal(unit.needsActivation, false);
  }
});

test('the countdown reports the next scheduled signal and resets only when that timer changes', async () => {
  const { unit, contexts, advance } = harness();
  const idle = { playing:false, transportState:'stopped', volume:1 };
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, null);
  unit.setEnabled(true);
  assert.equal(unit.remainingSeconds, null);
  await unit.activate();
  assert.equal(unit.remainingSeconds, 900);
  advance(32_400);
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 868);
  for (const transportState of ['playing', 'stopping']) {
    unit.setPlayback({ ...idle, transportState });
    assert.equal(unit.remainingSeconds, null);
  }
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 900);
  advance(fifteenMinutes - 1);
  assert.equal(unit.remainingSeconds, 1);
  // The clock can redraw before a throttled pulse callback is dispatched.
  advance(20_000, false);
  assert.equal(unit.remainingSeconds, 0);
  advance(0);
  assert.equal(contexts[0].oscillators.length, 1);
  assert.equal(unit.remainingSeconds, 900);
  advance(3000);
  contexts[0].oscillators[0].onended();
  assert.equal(unit.remainingSeconds, 897);
  assert.equal(unit.preview(), true);
  assert.equal(unit.remainingSeconds, 900);
  contexts[0].setState('suspended');
  assert.equal(unit.remainingSeconds, null);
  await unit.activate();
  assert.equal(unit.remainingSeconds, 900);
  unit.setPlayback({ ...idle, volume:0 });
  assert.equal(unit.remainingSeconds, null);
  unit.setPlayback(idle);
  assert.equal(unit.remainingSeconds, 900);
  unit.dispose();
  assert.equal(unit.remainingSeconds, null);
});

test('AUX stays off until enabled and activated, then emits one softly edged 80 Hz pulse per fifteen idle minutes', async () => {
  const { unit, timers, contexts, advance } = harness();
  const transport = { playing:false, volume:0.5 };
  unit.setPlayback(transport);
  assert.equal(await unit.activate(), 'off');
  assert.equal(unit.enabled, false);
  assert.equal(contexts.length, 0);
  unit.setEnabled(true);
  assert.equal(unit.status, 'needs-gesture');
  assert.equal(timers.size, 0);
  assert.equal(await unit.activate(), 'waiting');
  assert.equal(await unit.activate(), 'waiting');
  assert.equal(contexts.length, 1);
  assert.equal(timers.size, 1);
  const [ctx] = contexts;
  advance(fifteenMinutes - 1);
  unit.setPlayback(transport);
  assert.equal(ctx.oscillators.length, 0);
  advance(1);
  const [osc] = ctx.oscillators;
  assert.equal(osc.type, 'sine');
  assert.deepEqual(osc.frequency.events, [['set', 80, 21]]);
  assert.equal(osc.startTime, 21);
  assert.equal(osc.stopTime, 24);
  const gain = osc.output;
  assert.equal(gain.output, ctx.destination);
  assert.deepEqual(gain.gain.events, [
    ['set', 0, 21], ['ramp', 0.005, 21.5],
    ['set', 0.005, 23.5], ['ramp', 0, 24]
  ]);
  osc.onended();
  assert.equal(osc.output, null);
  assert.equal(gain.output, null);
  advance(fifteenMinutes * 9);
  assert.equal(ctx.oscillators.length, 2, 'a delayed timer never catches up past pulses');
  advance(fifteenMinutes);
  assert.equal(ctx.oscillators.length, 2, 'a missing ended event cannot overlap oscillators');
});

test('playing, muting or switching off cancels an active pulse and its timer; idle always starts fresh', async () => {
  const { unit, timers, contexts, advance } = harness();
  unit.setPlayback({ playing:false, volume:1 });
  unit.setEnabled(true);
  await unit.activate();
  const [ctx] = contexts;
  for (const state of [{ playing:true, volume:1 }, { playing:false, volume:0 }]) {
    advance(fifteenMinutes);
    const pulse = ctx.oscillators.at(-1);
    const [stale] = timers.keys();
    unit.setPlayback(state);
    assert.equal(unit.status, state.playing ? 'playing' : 'muted');
    assert.equal(pulse.stopTime, 'now');
    assert.equal(pulse.output, null);
    assert.equal(timers.size, 0);
    unit.setPlayback({ playing:false, volume:1 });
    stale();
    advance(fifteenMinutes - 1);
    assert.equal(ctx.oscillators.at(-1), pulse);
    assert.equal(timers.size, 1);
  }
  advance(1);
  const last = ctx.oscillators.at(-1);
  const [oldTimer] = timers.keys();
  unit.setEnabled(false);
  assert.equal(unit.enabled, false);
  assert.equal(last.output, null);
  assert.equal(ctx.state, 'closed');
  assert.equal(timers.size, 0);
  unit.setEnabled(true);
  await unit.activate();
  oldTimer();
  assert.equal(contexts.length, 2);
  assert.equal(contexts[1].oscillators.length, 0);
  assert.equal(timers.size, 1);
});

test('a song started after 14:59 of silence requires another full fifteen minutes of silence after it stops', async () => {
  const { unit, contexts, advance, timers } = harness();
  unit.setPlayback({ playing:false, volume:1 });
  unit.setEnabled(true);
  await unit.activate();
  const [ctx] = contexts;
  advance(fifteenMinutes - 1000);
  const [oldTimer] = timers.keys();
  unit.setPlayback({ playing:true, volume:1 });
  assert.equal(timers.size, 0);
  oldTimer();
  advance(3 * fifteenMinutes);
  assert.equal(unit.preview(), false);
  assert.equal(ctx.oscillators.length, 0);

  unit.setPlayback({ playing:false, volume:1 });
  advance(fifteenMinutes - 1);
  assert.equal(ctx.oscillators.length, 0);
  advance(1);
  assert.equal(ctx.oscillators.length, 1);
});

test('only natural pulse endings in the current session update the completion time', async () => {
  const completed = [];
  const { unit, contexts, advance } = harness(undefined, time => completed.push(time));
  unit.setPlayback({ playing:false, volume:0.5 });
  unit.setEnabled(true);
  await unit.activate();
  const [ctx] = contexts;
  advance(fifteenMinutes);
  const finishFirst = ctx.oscillators[0].onended;
  assert.equal(unit.lastPulseAt, null);
  advance(3000);
  finishFirst();
  finishFirst();
  const firstTime = fifteenMinutes + 3000;
  assert.deepEqual(completed, [firstTime]);
  assert.equal(unit.lastPulseAt, firstTime);

  advance(fifteenMinutes);
  const finishInterrupted = ctx.oscillators[1].onended;
  ctx.setState('interrupted');
  finishInterrupted();
  assert.equal(unit.lastPulseAt, firstTime);

  await unit.activate();
  advance(fifteenMinutes);
  const finishBeforeDisable = ctx.oscillators[2].onended;
  unit.setEnabled(false);
  assert.equal(unit.lastPulseAt, null);
  unit.setEnabled(true);
  await unit.activate();
  advance(fifteenMinutes);
  finishBeforeDisable();
  assert.equal(unit.lastPulseAt, null);
  assert.deepEqual(completed, [firstTime]);
  advance(3000);
  contexts[1].oscillators[0].onended();
  assert.equal(unit.lastPulseAt, 4 * fifteenMinutes + 6000);
  assert.deepEqual(completed, [firstTime, unit.lastPulseAt]);
});

test('reduced master volume cuts the old pulse and context interruption discards its elapsed interval', async () => {
  const { unit, timers, contexts, advance } = harness();
  unit.setEnabled(true);
  unit.setPlayback({ playing:false, volume:4 });
  await unit.activate();
  const [ctx] = contexts;
  advance(fifteenMinutes);
  const [first] = ctx.oscillators;
  assert.equal(first.output.gain.events[1][1], 0.01);
  unit.setPlayback({ playing:false, volume:0.2 });
  assert.equal(first.output, null);
  advance(fifteenMinutes - 1);
  ctx.setState('interrupted');
  assert.equal(unit.status, 'needs-gesture');
  assert.equal(timers.size, 0);
  advance(fifteenMinutes * 2);
  await unit.activate();
  advance(fifteenMinutes - 1);
  assert.equal(ctx.oscillators.length, 1);
  advance(1);
  assert.equal(ctx.oscillators[1].output.gain.events[1][1], 0.002);
  unit.dispose();
  assert.equal(ctx.state, 'closed');
  assert.equal(timers.size, 0);
});

test('unsupported, blocked and late browser activation never send a signal or revive a disabled session', async () => {
  const ctx = new VirtualContext();
  ctx.state = 'suspended';
  let supported = false;
  ctx.resume = () => Promise.reject(new DOMException('Gesture needed', 'NotAllowedError'));
  const { unit, timers } = harness(() => {
    if (!supported) throw new TypeError('No AudioContext constructor');
    return ctx;
  });
  unit.setPlayback({ playing:false, volume:1 });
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
  assert.equal(ctx.oscillators.length, 0);
});

test('manual preview sends the same 80 Hz pulse as the automatic timer and reschedules the next one from that click', async () => {
  const { unit, contexts, timers, advance } = harness();
  unit.setPlayback({ playing:false, volume:1 });
  assert.equal(unit.preview(), false);
  unit.setEnabled(true);
  assert.equal(unit.preview(), false);
  await unit.activate();
  const [ctx] = contexts;
  advance(fifteenMinutes - 12);
  const [supersededTimer] = timers.keys();
  assert.equal(unit.preview(), true);
  assert.equal(unit.preview(), false);
  supersededTimer();
  const [first] = ctx.oscillators;
  assert.equal(ctx.oscillators.length, 1);
  const previewEnvelope = first.output.gain.events;
  assert.deepEqual(first.frequency.events, [['set', 80, 21]]);
  assert.equal(first.type, 'sine');
  assert.equal(first.stopTime - first.startTime, 3);
  assert.deepEqual(previewEnvelope, [
    ['set', 0, 21], ['ramp', 0.01, 21.5], ['set', 0.01, 23.5], ['ramp', 0, 24]
  ]);
  advance(3000);
  first.onended();
  assert.equal(unit.lastPulseAt, fifteenMinutes - 12 + 3000);
  advance(fifteenMinutes - 3001);
  assert.equal(ctx.oscillators.length, 1);
  advance(1);
  assert.equal(ctx.oscillators.length, 2);
  const automatic = ctx.oscillators[1];
  assert.deepEqual(automatic.frequency.events, first.frequency.events);
  assert.deepEqual(automatic.output.gain.events, previewEnvelope);
  assert.equal(automatic.stopTime - automatic.startTime, 3);
});

test('manual preview never plays later on audio recovery, unmuting or stopping playback', async () => {
  const { unit, contexts } = harness();
  unit.setPlayback({ playing:false, volume:1 });
  unit.setEnabled(true);
  await unit.activate();
  const [ctx] = contexts;
  ctx.setState('suspended');
  assert.equal(unit.preview(), false);
  await unit.activate();
  unit.setPlayback({ playing:true, volume:1 });
  assert.equal(unit.preview(), false);
  unit.setPlayback({ playing:false, volume:0 });
  assert.equal(unit.preview(), false);
  unit.setPlayback({ playing:false, volume:1 });
  assert.equal(ctx.oscillators.length, 0);
  assert.equal(unit.preview(), true);
  const [pulse] = ctx.oscillators;
  const finishAborted = pulse.onended;
  unit.setPlayback({ playing:false, volume:0 });
  assert.equal(pulse.stopTime, 'now');
  finishAborted();
  assert.equal(unit.lastPulseAt, null);
});

test('an already paused media element cannot run the idle timer or preview until its stop finishes', async () => {
  const {unit, timers, contexts, advance} = harness();
  unit.setPlayback({playing:false, transportState:'ready', volume:0.5});
  unit.setEnabled(true);
  await unit.activate();
  advance(fifteenMinutes - 1);
  for (const transportState of ['starting', 'playing', 'changing-rate', 'pausing', 'stopping']) {
    unit.setPlayback({playing:false, transportState, volume:0.5});
    assert.equal(timers.size, 0);
    assert.equal(unit.preview(), false);
    advance(fifteenMinutes);
    assert.equal(contexts[0].oscillators.length, 0);
  }
  unit.setPlayback({playing:false, transportState:'stopped', volume:0.5});
  advance(fifteenMinutes - 1);
  assert.equal(contexts[0].oscillators.length, 0);
  advance(1);
  assert.equal(contexts[0].oscillators.length, 1);
  unit.dispose();
});
