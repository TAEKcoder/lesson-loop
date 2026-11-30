const INTERVAL_MS = 10 * 60 * 1000;
const FREQUENCY_HZ = 10;
const PULSE_SECONDS = 1.5;
const MAX_GAIN = 0.001;

// This output is separate from the music transport, its fades and optional boost.
export function createAuxStandby({
  createContext = () => new (globalThis.AudioContext || globalThis.webkitAudioContext)(),
  setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimer = id => globalThis.clearTimeout(id),
  onStatus = () => {}
} = {}) {
  let enabled = false;
  let unavailable = false;
  let playing = false;
  let volume = 0;
  let context = null;
  let timer = null;
  let pulse = null;
  let status = 'off';

  function currentStatus() {
    if (!enabled) return 'off';
    if (unavailable) return 'unavailable';
    if (!volume) return 'muted';
    if (playing) return 'playing';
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
    if (pulse) return;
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
        if (pulse?.oscillator === oscillator) clearPulse(false);
      };
      oscillator.start(start);
      oscillator.stop(end);
    } catch {
      unavailable = true;
      releaseContext();
    }
  }

  function sync() {
    const next = currentStatus();
    if (next === 'waiting' && !timer) {
      const scheduled = {};
      timer = scheduled;
      scheduled.id = setTimer(() => {
        if (timer !== scheduled) return;
        timer = null;
        if (currentStatus() === 'waiting') sendPulse();
        // Schedule from now. Late callbacks never replay missed intervals.
        sync();
      }, INTERVAL_MS);
    } else if (next !== 'waiting') {
      if (timer) clearTimer(timer.id);
      timer = null;
      clearPulse();
    }
    if (next !== status) {
      status = next;
      onStatus(status);
    }
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    if (!enabled) {
      unavailable = false;
      releaseContext();
    }
    sync();
  }

  async function activate() {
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
      if (target.state !== 'running') await target.resume();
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
    playing = Boolean(state.playing);
    sync();
  }

  return {
    get enabled() { return enabled; },
    get status() { return status; },
    setEnabled, activate, setPlayback,
    dispose: () => setEnabled(false)
  };
}
