/** Desktop Safari compatibility output.
 * Applies the transport envelope to HTMLAudioElement.volume without attaching
 * the media element to an AudioContext or a MediaElementAudioSourceNode.
 * `now` is performance.now-compatible milliseconds; context time is seconds.
 */
export function shouldUseNativeOutput(userAgent = globalThis.navigator?.userAgent || '', environment = globalThis.navigator || {}) {
  const ua = String(userAgent);
  if (!/Macintosh|Mac OS X/i.test(ua) || !/AppleWebKit\//i.test(ua) || !/Version\//i.test(ua) || !/Safari\//i.test(ua)) return false;
  if (/iPhone|iPad|iPod|Android|Mobile|Chrome|Chromium|CriOS|Edg|OPR|Opera|Firefox|FxiOS|SamsungBrowser|DuckDuckGo|YaBrowser/i.test(ua)) return false;
  // iPadOS can request a Macintosh UA; it still does not expose desktop volume.
  if (Number(environment.maxTouchPoints) > 1 && /Mac/i.test(String(environment.platform || ''))) return false;
  return true;
}

export function gainAtTime(ramp, time) {
  if (time >= ramp.endAt || ramp.endAt <= ramp.startAt) return ramp.to;
  const fraction = Math.max(0, (time - ramp.startAt) / (ramp.endAt - ramp.startAt));
  return ramp.from + (ramp.to - ramp.from) * fraction;
}

export function createNativeOutput(options = {}) {
  if (typeof options.getAudio !== 'function') throw new TypeError('A current audio element getter is required.');
  const getAudio = options.getAudio;
  const nowMilliseconds = options.now || (() => globalThis.performance?.now?.() ?? Date.now());
  const raf = options.requestAnimationFrame || (callback => requestAnimationFrame(callback));
  const caf = options.cancelAnimationFrame || (id => cancelAnimationFrame(id));
  const setTimer = options.setTimeout || globalThis.setTimeout.bind(globalThis);
  const clearTimer = options.clearTimeout || globalThis.clearTimeout.bind(globalThis);
  const origin = Number(nowMilliseconds());
  let elapsed = 0, closedTime = 0, disposed = false;
  let frame = null, boundaryTimer = null, boundaryAt = null, lastAudio = null, serial = 0;
  let events = [{ type: 'set', time: 0, value: 0, order: serial++ }];
  let trackEnvelope = null;

  const clock = () => {
    if (disposed) return closedTime;
    const next = (Number(nowMilliseconds()) - origin) / 1000;
    if (Number.isFinite(next)) elapsed = Math.max(elapsed, next, 0);
    return elapsed;
  };
  const gainValue = value => {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new TypeError('Native volume must be finite.');
    return Math.max(0, Math.min(1, number));
  };
  const eventTime = value => {
    const time = Number(value);
    if (!Number.isFinite(time) || time < 0) throw new RangeError('Native automation time must be non-negative and finite.');
    return time;
  };
  const sortEvents = () => events.sort((a, b) => a.time - b.time || a.order - b.order);
  const valueAt = time => {
    let previous = events[0];
    for (let i = 1; i < events.length; i++) {
      const event = events[i];
      if (time < event.time) {
        if (event.type !== 'ramp' || time <= previous.time) return previous.value;
        const fraction = Math.max(0, Math.min(1, (time - previous.time) / (event.time - previous.time)));
        return previous.value + (event.value - previous.value) * fraction;
      }
      previous = event;
    }
    return previous.value;
  };
  const compact = time => {
    const value = valueAt(time);
    events = [{ type: 'set', time, value, order: serial++ }, ...events.filter(event => event.time > time)];
  };
  const sampleActiveFade = () => {
    if (boundaryTimer === null || disposed) return false;
    synchronize();
    return boundaryTimer !== null;
  };
  const applyVolume = value => {
    const audio = getAudio();
    if (audio !== lastAudio) {
      // A replaced element must never keep the old envelope's last output.
      if (lastAudio) {
        lastAudio.removeEventListener?.('timeupdate', sampleActiveFade);
        lastAudio.volume = 0;
      }
      lastAudio = audio || null;
      if (!disposed) audio?.addEventListener?.('timeupdate', sampleActiveFade);
    }
    if (audio) audio.volume = disposed ? 0 : gainValue(value);
  };
  const cancelBoundary = () => {
    if (boundaryTimer !== null) clearTimer(boundaryTimer);
    boundaryTimer = null; boundaryAt = null;
  };
  const cancelFrame = () => {
    if (frame !== null) caf(frame);
    frame = null;
  };
  const synchronize = () => {
    if (disposed) return;
    const time = clock();
    applyVolume(valueAt(time) * (trackEnvelope ? gainAtTime(trackEnvelope, time) : 1));
    const nextEvent = events.find(event => event.time > time);
    const trackRamping = trackEnvelope && trackEnvelope.endAt > time;
    const next = Math.min(nextEvent?.time ?? Infinity, trackRamping ? trackEnvelope.endAt : Infinity);
    if (!Number.isFinite(next)) { cancelFrame(); cancelBoundary(); return; }
    const ramping = nextEvent?.type === 'ramp' || trackRamping;
    if (ramping && frame === null) frame = raf(() => { frame = null; synchronize(); });
    // The main window may stop painting while the mini player controls playback.
    // Sample an active fade between its endpoints even without animation frames.
    const wakeAt = ramping ? Math.min(next, time + .025) : next;
    if (boundaryTimer === null || wakeAt < boundaryAt) {
      cancelBoundary(); boundaryAt = wakeAt;
      boundaryTimer = setTimer(() => {
        boundaryTimer = null; boundaryAt = null; synchronize();
      }, Math.max(1, Math.ceil((wakeAt - time) * 1000)));
    }
  };

  const parameter = {
    get value() { return disposed ? 0 : valueAt(clock()); },
    set value(value) {
      if (disposed) return;
      events = [{ type: 'set', time: clock(), value: gainValue(value), order: serial++ }];
      synchronize();
    },
    cancelScheduledValues(time) {
      if (disposed) return parameter;
      const now = clock(), cut = Math.max(now, eventTime(time));
      compact(now);
      const removed = events.find(event => event.time >= cut && event.time > now);
      const held = valueAt(cut);
      events = events.filter(event => event.time < cut || event.time === now);
      if (cut <= now) events = [{ type: 'set', time: now, value: valueAt(now), order: serial++ }];
      else if (removed?.type === 'ramp') events.push({ type: 'ramp', time: cut, value: held, order: serial++ });
      sortEvents(); synchronize(); return parameter;
    },
    setValueAtTime(value, time) {
      if (disposed) return parameter;
      const now = clock(); compact(now);
      events.push({ type: 'set', time: Math.max(now, eventTime(time)), value: gainValue(value), order: serial++ });
      sortEvents(); synchronize(); return parameter;
    },
    linearRampToValueAtTime(value, time) {
      if (disposed) return parameter;
      const now = clock(); compact(now);
      events.push({ type: 'ramp', time: Math.max(now, eventTime(time)), value: gainValue(value), order: serial++ });
      sortEvents(); synchronize(); return parameter;
    },
  };
  const dispose = () => {
    if (disposed) return;
    closedTime = clock(); disposed = true;
    cancelFrame(); cancelBoundary();
    lastAudio?.removeEventListener?.('timeupdate', sampleActiveFade);
    events = [{ type: 'set', time: closedTime, value: 0, order: serial++ }];
    applyVolume(0);
  };
  const context = {
    get currentTime() { return clock(); },
    get state() { return disposed ? 'closed' : 'running'; },
    resume() {
      return disposed ? Promise.reject(new DOMException('Native output has been closed.', 'InvalidStateError')) : Promise.resolve();
    },
    close() { dispose(); return Promise.resolve(); },
  };
  const gain = { gain: parameter, connect() {}, disconnect: dispose };
  const refreshAudio = () => {
    if (disposed) applyVolume(0);
    else synchronize();
  };
  synchronize();
  const setTrackEnvelope = ramp => { trackEnvelope = ramp; synchronize(); };
  return { context, gain, refreshAudio, sampleActiveFade, setTrackEnvelope, dispose };
}

export default createNativeOutput;
