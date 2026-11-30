import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuxStandby } from './next/aux-standby.js';

const tenMinutes = 600_000;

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

function harness(createContext = () => new VirtualContext()) {
  const timers = new Map();
  const contexts = [];
  let now = 0;
  const unit = createAuxStandby({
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
  function advance(elapsed) {
    now += elapsed;
    for (const [callback, deadline] of [...timers]) {
      if (deadline <= now) {
        timers.delete(callback);
        callback();
      }
    }
  }
  return { unit, timers, contexts, advance };
}

test('AUX stays off until enabled and activated, then emits one softly edged 10 Hz pulse per ten idle minutes', async () => {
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
  advance(tenMinutes - 1);
  unit.setPlayback(transport);
  assert.equal(ctx.oscillators.length, 0);
  advance(1);
  const [osc] = ctx.oscillators;
  assert.equal(osc.type, 'sine');
  assert.deepEqual(osc.frequency.events, [['set', 10, 21]]);
  assert.equal(osc.startTime, 21);
  assert.equal(osc.stopTime, 22.5);
  const gain = osc.output;
  assert.equal(gain.output, ctx.destination);
  assert.deepEqual(gain.gain.events, [
    ['set', 0, 21], ['ramp', 0.0005, 21.5],
    ['set', 0.0005, 22], ['ramp', 0, 22.5]
  ]);
  osc.onended();
  assert.equal(osc.output, null);
  assert.equal(gain.output, null);
  advance(tenMinutes * 9);
  assert.equal(ctx.oscillators.length, 2, 'a delayed timer never catches up past pulses');
  advance(tenMinutes);
  assert.equal(ctx.oscillators.length, 2, 'a missing ended event cannot overlap oscillators');
});

test('playing, muting or switching off cancels an active pulse and its timer; idle always starts fresh', async () => {
  const { unit, timers, contexts, advance } = harness();
  unit.setPlayback({ playing:false, volume:1 });
  unit.setEnabled(true);
  await unit.activate();
  const [ctx] = contexts;
  for (const state of [{ playing:true, volume:1 }, { playing:false, volume:0 }]) {
    advance(tenMinutes);
    const pulse = ctx.oscillators.at(-1);
    const [stale] = timers.keys();
    unit.setPlayback(state);
    assert.equal(unit.status, state.playing ? 'playing' : 'muted');
    assert.equal(pulse.stopTime, 'now');
    assert.equal(pulse.output, null);
    assert.equal(timers.size, 0);
    unit.setPlayback({ playing:false, volume:1 });
    stale();
    advance(tenMinutes - 1);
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

test('reduced master volume cuts the old pulse and context interruption discards its elapsed interval', async () => {
  const { unit, timers, contexts, advance } = harness();
  unit.setEnabled(true);
  unit.setPlayback({ playing:false, volume:4 });
  await unit.activate();
  const [ctx] = contexts;
  advance(tenMinutes);
  const [first] = ctx.oscillators;
  assert.equal(first.output.gain.events[1][1], 0.001);
  unit.setPlayback({ playing:false, volume:0.2 });
  assert.equal(first.output, null);
  advance(tenMinutes - 1);
  ctx.setState('interrupted');
  assert.equal(unit.status, 'needs-gesture');
  assert.equal(timers.size, 0);
  advance(tenMinutes * 2);
  await unit.activate();
  advance(tenMinutes - 1);
  assert.equal(ctx.oscillators.length, 1);
  advance(1);
  assert.equal(ctx.oscillators[1].output.gain.events[1][1], 0.0002);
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
