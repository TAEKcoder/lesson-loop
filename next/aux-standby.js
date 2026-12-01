export const AUX_STANDBY_LEVEL = Object.freeze({ minDb: -80, maxDb: -30, defaultDb: -60 });
export const AUX_STANDBY_PROFILES = Object.freeze({
  standard: Object.freeze({ frequencyHz: 80, durationSeconds: 3, intervalMs: 900_000 }),
  stage320: Object.freeze({ frequencyHz: 160, durationSeconds: 8, intervalMs: 600_000 })
});
const BUSY_STATES = new Set(['starting', 'playing', 'pausing', 'stopping', 'changing-rate']);
const ENVELOPE_RATE = 64;
const BUFFER_RATE = 8000;

// The buffer controls volume only. A native sine oscillator generates the tone.
// Even the 15-minute envelope takes just 225 KiB and repeats on the audio clock.
function createPulseEnvelope(context, profile) {
  const buffer = context.createBuffer(1, ENVELOPE_RATE * profile.intervalMs / 1000, BUFFER_RATE);
  const levels = buffer.getChannelData(0);
  for (let i = 0; i < ENVELOPE_RATE * profile.durationSeconds; i++) {
    const t = i / ENVELOPE_RATE;
    levels[i] = Math.min(1, t / 0.5, (profile.durationSeconds - t) / 0.5);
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

  function cancelSequence() {
    const run = sequence;
    if (!run) return;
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
      if (!envelope) envelope = createPulseEnvelope(context, profile);
      run.control = context.createBufferSource();
      run.control.buffer = envelope;
      run.control.loop = true;
      run.control.playbackRate.value = ENVELOPE_RATE / BUFFER_RATE;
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
    const next = Math.max(AUX_STANDBY_LEVEL.minDb, Math.min(AUX_STANDBY_LEVEL.maxDb, Math.round(value)));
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
    dispose: () => setEnabled(false)
  };
}
