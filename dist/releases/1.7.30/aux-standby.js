export const AUX_STANDBY_LEVEL = Object.freeze({ minDb: -80, maxDb: -8.8, stepDb: 0.1, defaultDb: -60, referenceDb: -24 });
export const AUX_STANDBY_PROFILES = Object.freeze({
  standard: Object.freeze({ frequencyHz: 80, durationSeconds: 3, intervalMs: 900_000 }),
  stage320: Object.freeze({ frequencyHz: 160, durationSeconds: 0.56, intervalMs: 600_000 })
});
const BUSY_STATES = new Set(['starting', 'playing', 'pausing', 'stopping', 'changing-rate']);
const BUFFER_RATE = 8000;

function stageHitLevel(t) {
  if (t < 0.006) return (1 - Math.cos(Math.PI * t / 0.006)) / 2;
  if (t <= 0.012) return 1;
  if (t >= 0.056) return 0;
  return Math.exp(-(t - 0.012) / 0.006) * Math.min(1, (0.056 - t) / 0.008);
}

// The buffer controls volume only. A native sine oscillator generates the tone.
// The silent part stays zero and the entire idle interval repeats on the audio clock.
function createPulseEnvelope(context, profile, envelopeRate) {
  const buffer = context.createBuffer(1, envelopeRate * profile.intervalMs / 1000, BUFFER_RATE);
  const levels = buffer.getChannelData(0);
  for (let i = 0; i < envelopeRate * profile.durationSeconds; i++) {
    const t = i / envelopeRate;
    levels[i] = profile === AUX_STANDBY_PROFILES.stage320
      ? stageHitLevel(t)
      : Math.min(1, t / 0.5, (profile.durationSeconds - t) / 0.5);
  }
  return buffer;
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
  let profileId = 'standard';
  let peakDb = AUX_STANDBY_LEVEL.defaultDb;
  let envelope = null;
  let sequence = null;
  let meterRequested = false;
  let lastPulseAt = null;
  let status = 'off';

  function outputLevel() {
    return volume * 10 ** (peakDb / 20);
  }

  function updateOutputLevel() {
    // New targets follow the running gain continuously, including rapid slider changes.
    if (sequence) sequence.output.gain.setTargetAtTime(outputLevel(), context.currentTime, 0.008);
  }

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

  // A terminal tap on the mono AUX signal, after both signal and master volume.
  function attachMeter(run) {
    if (!context.createAnalyser || run.meter || run.meterUnavailable) return;
    try {
      const analyser = context.createAnalyser();
      if (!analyser.getFloatTimeDomainData) {
        run.meterUnavailable = true;
        return;
      }
      const history = profileId === 'stage320' ? 0.2 : 0.08;
      analyser.fftSize = Math.min(32768, 2 ** Math.ceil(Math.log2(context.sampleRate * history)));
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
    envelope = null;
    if (!context) return;
    const previous = context;
    context = null;
    previous.removeEventListener('statechange', sync);
    if (previous.state !== 'closed') void previous.close().catch(() => {});
  }

  function arm(start) {
    const profile = AUX_STANDBY_PROFILES[profileId];
    const run = { start, duration:profile.durationSeconds, period:profile.intervalMs / 1000, completed:0, timer:null };
    sequence = run;
    try {
      const envelopeRate = profileId === 'stage320' ? 512 : 64;
      if (!envelope) envelope = createPulseEnvelope(context, profile, envelopeRate);
      run.control = context.createBufferSource();
      run.control.buffer = envelope;
      run.control.loop = true;
      run.control.playbackRate.value = envelopeRate / BUFFER_RATE;
      run.carrier = context.createOscillator();
      run.carrier.type = 'sine';
      run.carrier.frequency.value = profile.frequencyHz;
      run.gate = context.createGain();
      run.gate.gain.value = 0;
      run.output = context.createGain();
      run.output.gain.value = outputLevel();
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
      if (!sequence) arm(context.currentTime + AUX_STANDBY_PROFILES[profileId].intervalMs / 1000);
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

  function setProfile(id) {
    const next = Object.hasOwn(AUX_STANDBY_PROFILES, id) ? id : 'standard';
    if (next !== profileId) {
      if (sequence && currentStatus() === 'waiting') recordCompleted(sequence);
      profileId = next;
      cancelSequence();
      envelope = null;
      sync();
    }
    return profileId;
  }

  function setPeakDb(value) {
    if (!Number.isFinite(value)) return peakDb;
    const bounded = Math.max(AUX_STANDBY_LEVEL.minDb, Math.min(AUX_STANDBY_LEVEL.maxDb, value));
    const next = Math.round(bounded * 10) / 10;
    if (next !== peakDb) {
      peakDb = next;
      updateOutputLevel();
    }
    return peakDb;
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
        updateOutputLevel();
      }
    }
    sync();
  }

  return {
    get enabled() { return enabled; },
    get profile() { return profileId; },
    get peakDb() { return peakDb; },
    get status() { return status; },
    get needsActivation() { return enabled && !unavailable && context?.state !== 'running'; },
    get remainingSeconds() {
      if (!sequence || currentStatus() !== 'waiting') return null;
      const time = context.currentTime;
      return Math.ceil(nextStart(sequence, time) - time);
    },
    get lastPulseAt() { return lastPulseAt; },
    setEnabled, setProfile, setPeakDb, activate, setPlayback, preview,
    readOutputPeak, releaseOutputMeter,
    dispose: () => setEnabled(false)
  };
}
