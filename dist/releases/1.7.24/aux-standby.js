const INTERVAL_MS = 15 * 60 * 1000;
const FREQUENCY_HZ = 80;
const PULSE_SECONDS = 3;
const MAX_GAIN = 0.01;
// Media may already be paused while a fade or the final stop seek is still settling.
const BUSY_STATES = new Set(['starting', 'playing', 'pausing', 'stopping', 'changing-rate']);

// This output is separate from the music transport, its fades and optional boost.
export function createAuxStandby({
  createContext = () => new (globalThis.AudioContext || globalThis.webkitAudioContext)(),
  setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimer = id => globalThis.clearTimeout(id),
  now = Date.now,
  elapsedNow = () => globalThis.performance.now(),
  onPulse = () => {},
  onStatus = () => {}
} = {}) {
  let enabled = false;
  let unavailable = false;
  let playing = false;
  let volume = 0;
  let context = null;
  let timer = null;
  let pulse = null;
  let lastPulseAt = null;
  let status = 'off';

  function currentStatus() {
    if (!enabled) return 'off';
    if (unavailable) return 'unavailable';
    if (playing) return 'playing';
    if (!volume) return 'muted';
    return context?.state === 'running' ? 'waiting' : 'needs-gesture';
  }

  function clearPulse(stopNow = true) {
    if (!pulse) return;
    const { oscillator, gain } = pulse;
    pulse = null;
    oscillator.onended = null;
    gain.disconnect();
    oscillator.disconnect();
    // stop() can also be reached during partial graph construction.
    if (stopNow) {
      try { oscillator.stop(); } catch {}
    }
  }

  function releaseContext() {
    clearPulse();
    if (!context) return;
    const previous = context;
    context = null;
    previous.removeEventListener('statechange', sync);
    if (previous.state !== 'closed') void previous.close().catch(() => {});
  }

  function sendPulse() {
    if (pulse) return false;
    try {
      const gain = context.createGain();
      const oscillator = context.createOscillator();
      pulse = { oscillator, gain };
      const start = context.currentTime;
      const end = start + PULSE_SECONDS;
      const peak = MAX_GAIN * volume;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(FREQUENCY_HZ, start);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.5);
      gain.gain.setValueAtTime(peak, end - 0.5);
      gain.gain.linearRampToValueAtTime(0, end);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.onended = () => {
        if (pulse?.oscillator !== oscillator) return;
        clearPulse(false);
        if (currentStatus() === 'waiting') {
          lastPulseAt = now();
          onPulse(lastPulseAt);
        }
      };
      oscillator.start(start);
      oscillator.stop(end);
      return true;
    } catch {
      unavailable = true;
      releaseContext();
      return false;
    }
  }

  function cancelTimer() {
    if (timer) clearTimer(timer.id);
    timer = null;
  }

  function sync() {
    const next = currentStatus();
    if (next === 'waiting' && !timer) {
      // The display and the signal share this timer, including when a background tab wakes up late.
      const scheduled = { deadline: elapsedNow() + INTERVAL_MS };
      timer = scheduled;
      scheduled.id = setTimer(() => {
        if (timer !== scheduled) return;
        timer = null;
        if (currentStatus() === 'waiting') sendPulse();
        // Schedule from now. Late callbacks never replay missed intervals.
        sync();
      }, INTERVAL_MS);
    } else if (next !== 'waiting') {
      cancelTimer();
      clearPulse();
    }
    if (next !== status) {
      status = next;
      onStatus(status);
    }
  }

  function preview() {
    if (currentStatus() !== 'waiting') return false;
    const started = sendPulse();
    if (started) cancelTimer();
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
      // A browser may require another gesture after interruption or autoplay denial.
      if (target && target !== context) return status;
      if (!target && error?.name !== 'NotAllowedError') unavailable = true;
    }
    sync();
    return status;
  }

  function setPlayback(state) {
    const nextVolume = Number.isFinite(state.volume) ? Math.max(0, Math.min(1, state.volume)) : 0;
    // A pulse already in flight must never exceed the newly selected volume.
    if (nextVolume < volume) clearPulse();
    volume = nextVolume;
    playing = Boolean(state.playing) || BUSY_STATES.has(state.transportState);
    sync();
  }

  return {
    get enabled() { return enabled; },
    get status() { return status; },
    get needsActivation() { return enabled && !unavailable && context?.state !== 'running'; },
    get remainingSeconds() {
      return timer ? Math.max(0, Math.ceil((timer.deadline - elapsedNow()) / 1000)) : null;
    },
    get lastPulseAt() { return lastPulseAt; },
    setEnabled, activate, setPlayback, preview,
    dispose: () => setEnabled(false)
  };
}
