import { BOOP_DURATION_SECONDS, createBoopBuffer } from './boop-sample.js';

export const AUX_INTERVAL_MS = 15 * 60_000;
const PERIOD_SECONDS = AUX_INTERVAL_MS / 1000;
const BUSY_STATES = new Set(['starting', 'playing', 'pausing', 'stopping', 'changing-rate']);

// The one-second stereo sample loops on the audio clock. A slow control buffer
// opens the gate for exactly one copy every 15 minutes, even if page timers stall.
const GATE_BUFFER_RATE = 8192;
const GATE_POINTS_PER_SECOND = 32;
function createGateBuffer(context) {
  const length = GATE_POINTS_PER_SECOND * PERIOD_SECONDS;
  const gate = context.createBuffer(1, length, GATE_BUFFER_RATE);
  const levels = gate.getChannelData(0);
  // At the cycle boundary the gain is already one. Both transitions fall within
  // the sample's silent padding, so its leading edge and tail pass unmodified.
  levels.fill(-1, Math.ceil(BOOP_DURATION_SECONDS * GATE_POINTS_PER_SECOND) + 2, length - 4);
  return gate;
}

export function createAuxStandby({
  createContext = () => new (globalThis.AudioContext || globalThis.webkitAudioContext)(),
  setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimer = id => globalThis.clearTimeout(id),
  now = Date.now,
  onPulse = () => {},
  onStatus = () => {}
} = {}) {
  let enabled = false;
  let unavailable = false;
  let playing = false;
  let volume = 0;
  let context = null;
  let sample = null;
  let gateBuffer = null;
  let sequence = null;
  let meterRequested = false;
  let lastPulseAt = null;
  let status = 'off';

  function currentStatus() {
    if (!enabled) return 'off';
    if (unavailable) return 'unavailable';
    if (playing) return 'playing';
    if (!volume) return 'muted';
    return context?.state === 'running' ? 'waiting' : 'needs-gesture';
  }

  function nextStart(run, time) {
    const elapsed = time - run.start;
    return elapsed < 0 ? run.start : run.start + (Math.floor(elapsed / run.period) + 1) * run.period;
  }

  function inPulse(run, time) {
    return time >= run.start && (time - run.start) % run.period < run.duration;
  }

  function recordCompleted(run) {
    const time = context.currentTime;
    const sinceEnd = time - (run.start + run.duration);
    if (sinceEnd < 0) return;
    const completed = 1 + Math.floor(sinceEnd / run.period);
    if (completed <= run.completed) return;
    run.completed = completed;
    // Delayed display callbacks report the last rendered end, not their wake-up time.
    lastPulseAt = now() - Math.round((sinceEnd % run.period) * 1000);
    onPulse(lastPulseAt);
  }

  function scheduleReport(run) {
    const nextEnd = run.start + run.duration + run.completed * run.period;
    run.timer = setTimer(() => {
      if (sequence !== run) return;
      run.timer = null;
      if (currentStatus() !== 'waiting') { sync(); return; }
      recordCompleted(run);
      if (sequence === run) scheduleReport(run);
    }, Math.max(50, Math.ceil((nextEnd - context.currentTime) * 1000)));
  }

  function detachMeter(run) {
    if (!run?.meter) return;
    run.output.disconnect(run.meter.analyser);
    run.meter = null;
  }

  function releaseOutputMeter() {
    meterRequested = false;
    detachMeter(sequence);
  }

  // A terminal tap on the calibrated AUX signal after master volume.
  function attachMeter(run) {
    if (!context.createAnalyser || run.meter || run.meterUnavailable) return;
    try {
      const analyser = context.createAnalyser();
      if (!analyser.getFloatTimeDomainData) {
        run.meterUnavailable = true;
        return;
      }
      analyser.fftSize = Math.min(32768, 2 ** Math.ceil(Math.log2(context.sampleRate * 0.2)));
      const samples = new Float32Array(analyser.fftSize);
      run.output.connect(analyser);
      run.meter = { analyser, samples };
    } catch {
      run.meterUnavailable = true;
    }
  }

  // A read can arm the next preview without starting audio or adding a speaker route.
  function readOutputPeak() {
    meterRequested = true;
    const run = sequence;
    if (unavailable) return null;
    if (!run || context.state !== 'running') return 0;
    attachMeter(run);
    if (!run.meter) return null;
    try {
      const { analyser, samples } = run.meter;
      analyser.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      return peak;
    } catch {
      detachMeter(run);
      run.meterUnavailable = true;
      return null;
    }
  }

  function cancelSequence() {
    const run = sequence;
    if (!run) return;
    detachMeter(run);
    sequence = null;
    if (run.timer !== null) clearTimer(run.timer);
    run.output?.disconnect();
    run.gate?.disconnect();
    for (const source of [run.carrier, run.control]) {
      if (!source) continue;
      source.disconnect();
      try { source.stop(); } catch { /* A setup failure may leave a source unstarted. */ }
    }
  }

  function releaseContext() {
    cancelSequence();
    sample = null;
    gateBuffer = null;
    if (!context) return;
    const previous = context;
    context = null;
    previous.removeEventListener('statechange', sync);
    if (previous.state !== 'closed') void previous.close().catch(() => {});
  }

  function arm(start) {
    const run = { start, duration:BOOP_DURATION_SECONDS, period:PERIOD_SECONDS, completed:0, timer:null };
    sequence = run;
    try {
      if (!sample) sample = createBoopBuffer(context);
      if (!gateBuffer) gateBuffer = createGateBuffer(context);
      run.control = context.createBufferSource();
      run.control.buffer = gateBuffer;
      run.control.loop = true;
      run.control.playbackRate.value = GATE_POINTS_PER_SECOND / GATE_BUFFER_RATE;
      run.carrier = context.createBufferSource();
      run.carrier.buffer = sample;
      run.carrier.loop = true;
      run.gate = context.createGain();
      run.gate.gain.value = 1;
      run.output = context.createGain();
      run.output.gain.value = volume;
      run.control.connect(run.gate.gain);
      run.carrier.connect(run.gate);
      run.gate.connect(run.output);
      run.output.connect(context.destination);
      if (meterRequested) attachMeter(run);
      run.control.start(start);
      run.carrier.start(start);
      scheduleReport(run);
      return true;
    } catch {
      unavailable = true;
      releaseContext();
      return false;
    }
  }

  function sync() {
    if (currentStatus() === 'waiting') {
      if (!sequence) arm(context.currentTime + PERIOD_SECONDS);
    } else {
      cancelSequence();
    }
    const next = currentStatus();
    if (next !== status) {
      status = next;
      onStatus(status);
    }
  }

  function preview() {
    if (currentStatus() !== 'waiting' || (sequence && inPulse(sequence, context.currentTime))) return false;
    if (sequence) recordCompleted(sequence);
    cancelSequence();
    const started = arm(context.currentTime);
    sync();
    return started;
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    if (!enabled) {
      unavailable = false;
      lastPulseAt = null;
      releaseContext();
    }
    sync();
  }

  async function activate({ resume = true } = {}) {
    if (!enabled) return status;
    unavailable = false;
    if (context?.state === 'closed') releaseContext();
    let target;
    try {
      if (!context) {
        context = createContext();
        context.addEventListener('statechange', sync);
      }
      target = context;
      if (resume && target.state !== 'running') await target.resume();
    } catch (error) {
      if (target && target !== context) return status;
      if (!target && error?.name !== 'NotAllowedError') unavailable = true;
    }
    sync();
    return status;
  }

  function setPlayback(state) {
    const nextVolume = Number.isFinite(state.volume) ? Math.max(0, Math.min(1, state.volume)) : 0;
    const previousVolume = volume;
    if (sequence && currentStatus() === 'waiting') recordCompleted(sequence);
    volume = nextVolume;
    playing = Boolean(state.playing) || BUSY_STATES.has(state.transportState);
    if (sequence && currentStatus() === 'waiting' && volume !== previousVolume) {
      const time = context.currentTime;
      if (volume < previousVolume && inPulse(sequence, time)) {
        // A quieter master immediately cuts the current test signal.
        const start = nextStart(sequence, time);
        cancelSequence();
        arm(start);
      } else {
        sequence.output.gain.setTargetAtTime(volume, time, 0.008);
      }
    }
    sync();
  }

  return {
    get enabled() { return enabled; },
    get status() { return status; },
    get needsActivation() { return enabled && !unavailable && context?.state !== 'running'; },
    get remainingSeconds() {
      if (!sequence || currentStatus() !== 'waiting') return null;
      const time = context.currentTime;
      return Math.min(PERIOD_SECONDS, Math.ceil(nextStart(sequence, time) - time));
    },
    get lastPulseAt() { return lastPulseAt; },
    setEnabled, activate, setPlayback, preview,
    readOutputPeak, releaseOutputMeter,
    dispose: () => setEnabled(false)
  };
}
