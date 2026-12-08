import { prepareAudioForPlayback } from './audio-source.js';
import { OutputStage } from './output-stage.js';
import { createNativeOutput, gainAtTime, shouldUseNativeOutput } from './native-output.js';
import { createStopReverb, STOP_TOTAL_SECONDS, STOP_DRY_SECONDS } from './stop-reverb.js';

/**
 * Original-file playback through HTMLAudioElement, with a Web Audio gain stage.
 * `on(type, callback)` passes event.detail and returns an unsubscribe function.
 * All times are source seconds. Volume is 0..1; fade duration is 0..10 seconds.
 * Looping follows browser media timing, not sample-accurate editing timing.
 */
export class AudioEngine extends EventTarget {
  constructor(options = {}) {
    super();
    this._outputMode = options.outputMode === 'native' || (options.outputMode !== 'webaudio' && !options.contextFactory && shouldUseNativeOutput()) ? 'native' : 'webaudio';
    this._nativeOutputFactory = options.nativeOutputFactory || createNativeOutput;
    this._nativeNow = options.nativeNow;
    this._rateChangeId = 0;
    this._mediaGeneration = 0;
    this._outputStageFactory = options.outputStageFactory || ((context, input, destination, stageOptions) => new OutputStage(context, input, destination, stageOptions));
    this._outputGainDb = 0;
    this._outputGeneration = 0;
    this._prepareAudio = options.prepareAudio || prepareAudioForPlayback;
    this._audioFactory = options.audioFactory || (() => new Audio());
    this.audio = options.audio || this._audioFactory();
    this._contextFactory = options.contextFactory || (() => {
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Context) throw new Error('This browser does not support Web Audio.');
      return new Context();
    });
    this._raf = options.requestAnimationFrame || (fn => requestAnimationFrame(fn));
    this._caf = options.cancelAnimationFrame || (id => cancelAnimationFrame(id));
    this._setTimeout = options.setTimeout || globalThis.setTimeout.bind(globalThis);
    this._clearTimeout = options.clearTimeout || globalThis.clearTimeout.bind(globalThis);
    this._urls = options.urls || URL;
    const reverbFactory = options.stopReverbFactory || createStopReverb;
    try {
      this._stopReverb = reverbFactory({
        getContext: () => this._outputMode === 'webaudio' ? this._context : null,
        ...(options.reverbContextFactory ? { contextFactory: options.reverbContextFactory } : {}),
      });
    } catch { this._stopReverb = null; }
    this._volume = 0.85;
    this._trackEnvelope = { from: 1, to: 1, startAt: 0, endAt: 0 };
    this._fade = 1;
    this._rate = 1;
    this._loop = { start: 0, end: 0, enabled: false };
    this._playbackRange = { start: 0, end: 0, enabled: false, fadeOutSeconds: 0 };
    this._rangeVersion = 0;
    this._rangeDone = false;
    this._action = 0;
    this._playWaitId = 0;
    this._queuedPlay = false;
    this._loadId = 0;
    this._intent = false;
    this._state = 'empty';
    this._disposed = false;
    this._listeners = [];
    this._playedMedia = new WeakSet();
    this._configureAudio(this.audio);
    this._bindMediaListeners();
  }

  get state() { return this._state; }
  get queuedPlay() { return this._queuedPlay; }
  get stopCompletion() { return this._stopRequest?.promise ?? null; }
  sampleNativeFade() {
    if (!this._nativeOutput || this._samplingNativeFade) return false;
    this._samplingNativeFade = true;
    try {
      let approaching = false;
      if (!this._rangeRequest && this._rangeCanRun()) {
        const remaining = (this._rangeFadeStart() - this.currentTime) / this._rate;
        if (remaining <= 0) this._checkPlaybackRange();
        // The mini clock samples every 200 ms. Use its foreground frames only
        // near the cue and through the ramp when the opener is throttled.
        else approaching = remaining <= .25;
      }
      const active = this._nativeOutput.sampleActiveFade?.() ?? false;
      const pending = this._pendingPause;
      if (pending && this._context.currentTime >= pending.endAt) pending.finish();
      const stopping = this._stopRequest;
      if (stopping?.stopEndAt !== undefined && this._context.currentTime >= stopping.stopEndAt) stopping.finishBudget?.();
      const ending = this._rangeRequest;
      if (ending?.stopEndAt !== undefined) ending.finish();
      else if (ending && this.currentTime >= this._rangeStopTime()) this._finishPlaybackRange(ending);
      return active || approaching;
    } finally {
      this._samplingNativeFade = false;
    }
  }
  get isPlaying() { return !this.audio.paused && !this.audio.ended; }
  get fading() { return Boolean(this._ramp && this._context && this._context.currentTime < this._ramp.endAt); }
  /** Display-only master fade telemetry; this is not a signal/VU meter.
   * masterGain is the scheduled master GainNode value (0..1).
   * envelopeLevel is the normalized fade shape, including a visible envelope
   * while user volume is zero. progress follows AudioContext time, so it freezes
   * with a suspended context. No audio parameters are read back or changed.
   */
  get visualState() {
    const clamp = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
    const now = this._context?.currentTime ?? 0;
    const ramp = this._ramp;
    const progress = ramp && ramp.endAt > ramp.startAt ? clamp((now - ramp.startAt) / (ramp.endAt - ramp.startAt)) : 1;
    const masterGain = ramp ? clamp(ramp.from + (ramp.to - ramp.from) * progress) : clamp(this._gain?.gain.value ?? 0);
    const visual = this._visualRamp;
    const envelopeLevel = visual ? clamp(visual.from + (visual.to - visual.from) * progress) : 0;
    const active = Boolean(ramp && now < ramp.endAt && ramp.endAt > ramp.startAt);
    const phase = active ? visual?.phase || 'idle' : 'idle';
    return { masterGain, envelopeLevel, phase, progress: phase === 'idle' ? 1 : progress, muted: this._outputMuted || this.audio.muted === true };
  }
  // A stable visual trajectory lets the fader interpolate between audio render quanta.
  // A suspended audio clock must also freeze its display.
  get visualTransition() { return this._context?.state==='running' ? this._visualRamp : null; }
  get currentTime() { return this._positionHint !== null && this._positionHint !== undefined && this.audio.readyState < 1 ? this._positionHint : this.audio.currentTime || 0; }
  get duration() { return Number.isFinite(this.audio.duration) ? this.audio.duration : this._duration || 0; }
  get playbackRate() { return this._rate; }
  get sourcePreparation() { return this._sourcePreparation ? { ...this._sourcePreparation } : null; }
  get volume() { return this._volume; }
  get trackVolume() { return this._trackEnvelope.to; }
  get _outputMuted() { return this._volume === 0 || this.trackVolume === 0; }
  get outputGainDb() { return this._outputGainDb; }
  get outputMode() { return this._outputMode; }
  readMusicOutputPeak() {
    if (this._outputMode === 'native') return null;
    if (this._disposed || this._state === 'error' || !this.isPlaying || this._outputMuted) {
      this.releaseMusicOutputMeter();
      return 0;
    }
    return this._outputStage?.readPeak() ?? 0;
  }
  releaseMusicOutputMeter() { this._outputStage?.releaseMeter?.(); }
  get rateChanging() { return Boolean(this._rateRequest); }
  get fadeDuration() { return this._fade; }
  get loop() { return { ...this._loop }; }
  get playbackRange() { return { ...this._playbackRange }; }
  get segmentEnding() { return Boolean(this._rangeRequest); }
  get snapshot() {
    return { state: this.state, isPlaying: this.isPlaying, fading: this.fading, visualState: this.visualState,
      sourcePreparation: this.sourcePreparation, queuedPlay: this.queuedPlay, currentTime: this.currentTime, duration: this.duration, playbackRate: this._rate,
      volume: this._volume, trackVolume: this.trackVolume, outputMode: this.outputMode, rateChanging: this.rateChanging, outputGainDb: this._outputGainDb, fadeDuration: this._fade, loop: this.loop, playbackRange: this.playbackRange, segmentEnding: this.segmentEnding };
  }

  on(type, callback) {
    const listener = event => callback(event.detail);
    this.addEventListener(type, listener);
    return () => this.removeEventListener(type, listener);
  }

  load(blob, options = {}) {
    if (this._disposed) return Promise.reject(new Error('Audio engine has been disposed.'));
    if (!blob || typeof blob.arrayBuffer !== 'function' || !blob.size) {
      return Promise.reject(new TypeError('Please select a non-empty audio file.'));
    }
    this._cancelStopReverb();
    this._prepareStopReverb(null);
    this.clearPlaybackRange();
    this._cancelRateChange();
    this._cancelStop();
    this._cancelQueuedPlay();
    const loadId = ++this._loadId;
    this._action++;
    this._intent = false;
    this._cancelSeekWait?.();
    this._cancelPause();
    this._cancelLoad?.();
    this._stopTick();
    this._loopSeeking = false;
    this._cancelMediaWait?.();
    this._mediaReady = null;
    this._positionHint = null;
    this._duration = 0;
    this._sourcePreparation = null;
    const oldUrl = this._url;
    if (oldUrl) this._replaceAudio();
    this._url = null;
    if (oldUrl) this._urls.revokeObjectURL(oldUrl);
    this.audio.pause();
    this._rampTo(0, 0);
    this._loop = { start: 0, end: 0, enabled: false };
    this._setState('loading');
    const audio = this.audio;
    let reverbBacking = null;
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      let canceled = false;
      const clean = () => {
        audio.removeEventListener('loadedmetadata', loaded);
        audio.removeEventListener('error', failed);
        if (loadId === this._loadId) this._cancelLoad = null;
      };
      const loaded = () => {
        if (canceled || loadId !== this._loadId || this._disposed || audio.readyState < 1 || !Number.isFinite(audio.duration)) return;
        clean();
        this._duration = audio.duration;
        this._prepareStopReverb(reverbBacking);
        this._applyRate(audio);
        if (!this._intent) this._setState('ready');
        this._emit('loaded');
        resolve(this.snapshot);
      };
      const failed = () => { if (this._outputMode === 'native' && !audio.error) return; clean(); reject(this._audioError()); };
      this._cancelLoad = () => {
        canceled = true;
        controller.abort();
        clean();
        reject(new DOMException('Audio loading was superseded.', 'AbortError'));
      };
      const install = result => {
        if (canceled || loadId !== this._loadId || this._disposed) return;
        const backing = result?.blob || result;
        if (!backing || typeof backing.arrayBuffer !== 'function') throw new TypeError('Audio preparation did not return an audio Blob.');
        const { blob: _ignored, ...info } = result?.blob ? result : { mode: 'native', precise: false };
        this._sourcePreparation = info;
        reverbBacking = backing;
        this._url = this._urls.createObjectURL(backing);
        audio.src = this._url;
        this._applyRate(audio);
        audio.addEventListener('loadedmetadata', loaded);
        audio.addEventListener('error', failed);
        audio.load();
      };
      const preparationFailed = error => {
        if (canceled || loadId !== this._loadId || this._disposed) return;
        clean();
        this._setState('error');
        this._emitError(error);
        reject(error);
      };
      try {
        const prepared = options.prepared || this._prepareAudio(blob, { signal: controller.signal });
        if (prepared && typeof prepared.then === 'function') prepared.then(install).catch(preparationFailed);
        else install(prepared);
      } catch (error) { preparationFailed(error); }
    });
  }

  async play(options = {}) {
    this._cancelStopReverb();
    if (this._rateRequest && options.rateChangeId !== this._rateRequest.id) this._cancelRateChange();
    if (this._disposed || !this._url) return false;
    const playId = ++this._playWaitId;
    const pendingStop = this._stopRequest;
    let action;
    try {
      // Unlock the audio context in the click handler. Do not start or advance
      // the media until a prior stop has reached silence and its anchor seek.
      this._ensureContext();
      this._unlockStopReverb();
      const resumed = ['suspended', 'interrupted'].includes(this._context.state) ? this._context.resume() : null;
      if (pendingStop) {
        this._queuedPlay = true;
        this._emit('statechange');
        const [stopped] = await Promise.all([pendingStop.promise, resumed || Promise.resolve()]);
        if (!stopped || playId !== this._playWaitId || this._disposed) return false;
      }
      this._queuedPlay = false;
      this._cancelRangeEnd();
      this._rangeDone = false;
      action = ++this._action;
      const fadeIn = options.fadeIn !== false;
      this._intent = true;
      this._cancelSeekWait?.();
      this._cancelPause();
      const range = this._playbackRange;
      const playEnd = options.rateChangeId ? this._rangeStopTime() : range.end;
      if (range.enabled && (this.currentTime < range.start || this.currentTime >= playEnd)) this.seek(range.start);
      if (this.audio.paused && fadeIn) {
        this._rampTo(0, 0);
        if (this._playedMedia.has(this.audio) && !this._mediaReady) this._resetMediaAt(this.currentTime);
      }
      if (this._loop.enabled && (this.currentTime >= this._loop.end || this.currentTime < this._loop.start)) {
        this.audio.currentTime = this._loop.start;
      } else if (!this._loop.enabled && this.audio.ended && this.duration) this.audio.currentTime = range.enabled ? range.start : 0;
      this._setState('starting');
      // A muted play used to run concurrently with seeking, consuming the start
      // of the selected phrase. Keep the media paused until positioning ends.
      if (!pendingStop && resumed) await resumed;
      if (this._mediaReady) await this._mediaReady;
      if (playId !== this._playWaitId || action !== this._action || !this._intent || this._disposed) return false;
      if (this.audio.seeking) await this._waitForSeek();
      if (playId !== this._playWaitId || action !== this._action || !this._intent || this._disposed) return false;
      if (this._outputPending) {
        let prepared;
        do { prepared = this._outputReady; await prepared; } while (prepared !== this._outputReady);
      }
      if (playId !== this._playWaitId || action !== this._action || !this._intent || this._disposed) return false;
      if (fadeIn && this.audio.paused && this._outputStage?.activeDb > 0) {
        this._outputStage.setMuted(this._outputMuted);
        await this._outputStage.flush();
        if (playId !== this._playWaitId || action !== this._action || !this._intent || this._disposed) return false;
      }
      this._applyRate(this.audio);
      this._watchStopReverb(null);
      this._watchStopReverb(this._source);
      await this.audio.play();
      if (playId !== this._playWaitId || action !== this._action || !this._intent || this._disposed) return false;
      this._rangeWaiting = false;
      this._playedMedia.add(this.audio);
      this._rampTo(this._volume, fadeIn ? (Number.isFinite(options.fadeSeconds) ? Math.max(0, Math.min(10, options.fadeSeconds)) : this._fade) : 0.005);
      this._setState('playing');
      this._startTick();
      return true;
    } catch (error) {
      if (playId !== this._playWaitId || (action !== undefined && action !== this._action) || this._disposed) return false;
      this._queuedPlay = false;
      // Context failure for a queued start must not interrupt the stop itself.
      if (pendingStop && this._stopRequest === pendingStop) {
        this._emitError(error);
        this._emit('statechange');
        return false;
      }
      this._intent = false;
      this._cancelSeekWait?.();
      this.audio.pause();
      this._rampTo(0, 0);
      this._setState('error');
      this._emitError(error);
      return false;
    }
  }

  /** Keep the original stop and its fade, but withdraw the requested replay. */
  cancelQueuedPlay() {
    if (!this._queuedPlay) return false;
    this._cancelQueuedPlay();
    this._emit('statechange');
    return true;
  }

  /** Internal transport pause retains position and can reverse its fade. */
  pause() {
    this._cancelStopReverb();
    this._watchStopReverb(null);
    this._cancelRateChange();
    this._cancelStop();
    this._cancelQueuedPlay();
    const prepared = this._mediaReady;
    const loadId = this._loadId;
    const paused = this._pause();
    const action = this._action;
    if (!prepared) return paused;
    return paused.then(async completed => {
      if (!completed) return false;
      try { await prepared; } catch { return false; }
      return !this._disposed && this._loadId === loadId && this._action === action;
    });
  }

  _pause(state = 'pausing', fadeSeconds = this._fade) {
    this._cancelRangeEnd();
    if (this._disposed) return Promise.resolve(false);
    // A manual fade replaces auto completion, but must never extend audible
    // playback into the excluded tail of a non-looping trim.
    if (this._playbackRange.enabled && !this._loop.enabled) {
      fadeSeconds = Math.min(fadeSeconds, Math.max(0, (this._rangeStopTime() - this.currentTime) / this._rate));
    }
    const action = ++this._action;
    this._intent = false;
    this._cancelSeekWait?.();
    this._cancelPause();
    this._clearLoopTimer();
    if (this.audio.paused || !this._context || !fadeSeconds) {
      this.audio.pause();
      this._rampTo(0, 0);
      this._stopTick();
      this._setState(this._url ? (['stopping', 'changing-rate'].includes(state) ? state : 'paused') : 'empty');
      return Promise.resolve(true);
    }
    this._rampTo(0, fadeSeconds);
    this._setState(state);
    return new Promise(resolve => {
      const endAt = this._ramp.endAt;
      let lastTime = this._ramp.startAt;
      const finish = () => {
        if (this._pendingPause?.finish !== finish) return;
        if (action !== this._action || this._disposed) { resolve(false); return; }
        const now = this._context.currentTime;
        // A wall timer can expire while an interrupted audio clock is catching
        // up. Let a running, advancing renderer finish the requested envelope.
        const beforeEnd = !this._playbackRange.enabled || this._loop.enabled || this.currentTime < this._rangeStopTime();
        if (this._outputMode === 'webaudio' && this._context.state === 'running' && this.isPlaying && beforeEnd &&
            now > lastTime && endAt - now > .003) {
          lastTime = now;
          this._pendingPause.timer = this._setTimeout(finish, Math.max(8, (endAt - now) * 1000));
          return;
        }
        this._clearTimeout(this._pendingPause.timer);
        this._pendingPause = null;
        this.audio.pause();
        this._rampTo(0, 0);
        this._stopTick();
        this._setState(['stopping', 'changing-rate'].includes(state) ? state : 'paused');
        resolve(true);
      };
      const timer = this._setTimeout(finish, fadeSeconds * 1000);
      this._pendingPause = { timer, resolve, endAt, finish };
    });
  }

  /** Fade the current audio to silence, then position the paused media at start.
   * A play during this operation waits for the anchor; it never resumes the tail.
   */
  stop(start = this._loop.enabled ? this._loop.start : this._playbackRange.enabled ? this._playbackRange.start : this._loop.start, options = {}) {
    const target = Number(start);
    if (this._disposed || !this._url || !this.duration || !Number.isFinite(target)) return Promise.resolve(false);
    if (options.reverb === true && this._stopRequest?.stopEndAt !== undefined) {
      this._stopRequest.target = Math.max(0, Math.min(target, this.duration));
      return this._stopRequest.promise;
    }
    if (options.reverb === true && this._rangeRequest?.stopEndAt !== undefined) {
      const ending = this._rangeRequest;
      const request = this._newStopRequest(target);
      request.fromRange = ending;
      request.stopEndAt = ending.stopEndAt;
      ending.manualStop = request;
      this._setState('stopping');
      return request.promise;
    }
    // segmentend re-cues the silent source while its explicitly enabled marker tail decays.
    const markerRecue = options.reverb !== true && this._state === 'segment-ended' && !this.isPlaying &&
      this._stopReverbOrigin === 'marker' && this._stopReverbLoadId === this._loadId &&
      Math.abs(target - this._playbackRange.start) < .001;
    if (!markerRecue) this._cancelStopReverb();
    this._cancelRateChange();
    this._cancelStop();
    this._cancelQueuedPlay();
    const request = this._newStopRequest(target);
    const reverb = options.reverb === true ? this._captureStopReverb() : null;
    const timed = options.reverb === true && this.isPlaying;
    if (reverb) this._unlockStopReverb();
    const budget = timed ? this._stopBudget(request) : Promise.resolve(true);
    const available = Math.max(0, (this._stopSourceLimit() - this.currentTime) / this._rate);
    const paused = this._pause('stopping', timed ? Math.min(this._stopDrySeconds(), available) : this._fade);
    if (reverb) this._startStopReverb(reverb, Math.max(0, this._ramp.endAt - this._ramp.startAt), 'manual');
    Promise.all([paused, budget]).then(async ([paused, elapsed]) => {
      if (!paused || !elapsed) return;
      await this._completeStop(request);
    });
    return request.promise;
  }

  seek(seconds) {
    const time = Number(seconds);
    if (!Number.isFinite(time) || !this._url || !this.duration) return false;
    this._cancelStopReverb();
    this._watchStopReverb(null);
    const wasEnding = this._cancelRangeEnd();
    this._rangeDone = false;
    const range = this._playbackRange;
    const target = Math.max(range.enabled ? range.start : 0, Math.min(time, range.enabled ? range.end : this.duration));
    if (wasEnding && this._intent && this.isPlaying) this._rampTo(this._volume, .04, 1);
    if (this.audio.paused && this._mediaReady) {
      this._positionHint = target;
      this._prepareTarget = target;
      if (this.audio.readyState >= 1) this.audio.currentTime = target;
      this._emit('timeupdate');
      return true;
    }
    if (this.audio.paused && this._playedMedia.has(this.audio)) {
      this._resetMediaAt(target).catch(error => {
        if (error.name !== 'AbortError' && !this._disposed) { this._setState('error'); this._emitError(error); }
      });
      return true;
    }
    this.audio.currentTime = target;
    this._loopSeeking = false;
    if (range.enabled && !this._loop.enabled && target >= range.end && !this.audio.paused && !this._intent) {
      // A seek during a manual pause/stop must not turn into auto-next or let
      // its already scheduled fade continue beyond the newly reached end.
      this.audio.pause(); this._rampTo(0, 0); this._stopTick();
    }
    this._scheduleLoop();
    this._schedulePlaybackRange();
    this._emit('timeupdate');
    return true;
  }

  /** Prepare a paused source fully before enabling its first user-gesture play. */
  async preparePosition(seconds) {
    const target = Number(seconds);
    if (this._disposed || !this._url || !this.duration || !Number.isFinite(target) || !this.audio.paused || this._stopRequest) return false;
    this._cancelStopReverb();
    this._cancelRateChange();
    this._cancelQueuedPlay();
    this._intent = false;
    this._cancelPause();
    this._stopTick();
    this._rampTo(0, 0);
    const action = ++this._action, loadId = this._loadId;
    this._setState('positioning');
    try {
      await this._resetMediaAt(Math.max(0, Math.min(target, this.duration)));
      if (this._disposed || action !== this._action || loadId !== this._loadId) return false;
      this._setState('ready'); this._emit('timeupdate');
      return true;
    } catch (error) {
      if (this._disposed || action !== this._action || loadId !== this._loadId || error.name === 'AbortError') return false;
      this._setState('error'); this._emitError(error); return false;
    }
  }

  async restart(start = this._loop.enabled ? this._loop.start : this._playbackRange.enabled ? this._playbackRange.start : this._loop.start) {
    if (this.isPlaying || this._state === 'starting') {
      if (!await this.pause()) return false;
    }
    if (!this.seek(start)) return false;
    return this.play();
  }

  /** Change a running rate without changing WebKit's active decoder in place. */
  changeRate(rate) {
    const value = Number(rate);
    if (this._disposed || !Number.isFinite(value) || value < .25 || value > 4 || this._stopRequest) return Promise.resolve(false);
    this._cancelStopReverb();
    this._cancelTailRate();
    const range = this._playbackRange;
    // A decoder switch includes a 50ms fade and a seek. At the very end of a
    // lesson, let the current tail finish at its original speed and set the
    // requested speed while silent, ready for the next pass.
    if (value !== this._rate && range.enabled && range.fadeTailLimit !== undefined && !this._loop.enabled &&
        !this._rateRequest && this._intent && this.isPlaying && (range.end - this.currentTime) / this._rate <= .05) {
      return new Promise(resolve => { this._tailRate = { value, resolve }; });
    }
    const previous = this._rateRequest;
    const resume = previous?.resume === true || (this._intent && (this.isPlaying || this._state === 'starting'));
    if (!previous && (value === this._rate || !resume || !this._url)) return Promise.resolve(this.setRate(value));
    this._cancelRateChange();
    this._cancelQueuedPlay();
    const request = { id: ++this._rateChangeId, loadId: this._loadId, resume };
    request.promise = new Promise(resolve => { request.resolve = resolve; });
    this._rateRequest = request;
    const current = () => this._rateRequest === request && !this._disposed && this._loadId === request.loadId;
    (async () => {
      try {
        const paused = await this._pause('changing-rate', .05);
        if (!current()) return;
        if (!paused) { this._finishRateChange(request, false); return; }
        const position = this.currentTime;
        this.setRate(value);
        if (request.resume && this._playbackRange.enabled && !this._loop.enabled && position >= this._rangeStopTime() - 1e-7) {
          // Reaching the trim during the short rate-change fade completes it;
          // restarting at its head would accidentally repeat the whole track.
          this._finishRateChange(request, true);
          this._finishPlaybackRange(null);
          return;
        }
        await this._resetMediaAt(position);
        if (!current()) return;
        if (request.resume) {
          const played = await this.play({ rateChangeId: request.id, fadeSeconds: .06 });
          if (!current()) return;
          this._finishRateChange(request, played);
        } else {
          this._setState('paused');
          this._finishRateChange(request, true);
        }
      } catch (error) {
        if (!current()) return;
        this._finishRateChange(request, false);
        if (error.name !== 'AbortError') { this._setState('error'); this._emitError(error); }
      }
    })();
    return request.promise;
  }

  _finishRateChange(request, completed) {
    if (this._rateRequest === request) { this._rateRequest = null; this._schedulePlaybackRange(); this._emit('statechange'); }
    request.resolve(completed);
  }
  _cancelRateChange() {
    if (this._rateRequest) this._finishRateChange(this._rateRequest, false);
  }

  setRate(rate) {
    const value = Number(rate);
    if (!Number.isFinite(value) || value < 0.25 || value > 4) return false;
    this._cancelTailRate();
    this._rate = value;
    this._applyRate(this.audio);
    this.audio.preservesPitch = true;
    this._scheduleLoop();
    this._schedulePlaybackRange();
    this._emit('ratechange');
    return true;
  }

  setVolume(volume) {
    const value = Number(volume);
    if (!Number.isFinite(value)) return false;
    this._cancelStopReverb();
    this._volume = Math.max(0, Math.min(1, value));
    this.audio.muted = this._outputMuted;
    this._outputStage?.setMuted(this._outputMuted);
    if (this._intent && this.isPlaying && !this._rangeRequest) this._rampTo(this._volume, 0.06);
    this._emit('volumechange');
    return true;
  }

  setTrackVolume(volume) {
    if (!Number.isFinite(volume) || this._disposed) return false;
    const target = Math.max(0, Math.min(1, volume));
    const now = this._context?.currentTime ?? 0;
    if (target === this.trackVolume && (this.isPlaying || this._trackEnvelope.endAt <= now)) return true;
    this._cancelStopReverb();
    const wasMuted = this._outputMuted;
    const seconds = this.isPlaying && target > 0 && this._context?.state === 'running' ? 0.03 : 0;
    const from = seconds ? gainAtTime(this._trackEnvelope, now) : target;
    this._trackEnvelope = { from, to: target, startAt: now, endAt: now + seconds };
    if (this._trackGain) {
      const gain = this._trackGain.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(from, now);
      if (seconds) gain.linearRampToValueAtTime(target, now + seconds);
    }
    this._nativeOutput?.setTrackEnvelope(this._trackEnvelope);
    if (wasMuted !== this._outputMuted) {
      this.audio.muted = this._outputMuted;
      this._outputStage?.setMuted(this._outputMuted);
    }
    this._emit('trackvolumechange');
    return true;
  }

  /** Optional user-selected output trim. Zero dB remains a direct, unprocessed route. */
  setOutputGainDb(db) {
    const value = Number(db);
    if (!Number.isFinite(value) || value < 0 || value > 6 || this._disposed) return false;
    if (this._outputMode === 'native' && value > 0) {
      this._outputGainDb = 0;
      this._emit('outputgainchange');
      this._emitError(new Error('Safari 호환 출력에서는 추가 음량 보정을 사용할 수 없습니다. 원본 음량으로 재생합니다.'));
      return false;
    }
    if (value === this._outputGainDb && !this._outputPending) return true;
    this._cancelStopReverb();
    this._outputGainDb = value;
    this._emit('outputgainchange');
    if (!this._context) return true;
    return this._queueOutputChange(value);
  }

  _queueOutputChange(value) {
    this._cancelOutputChange?.();
    const generation = ++this._outputGeneration;
    let cancel;
    const canceled = new Promise(resolve => { cancel = resolve; });
    const cancelChange = () => cancel(false);
    this._cancelOutputChange = cancelChange;
    this._outputPending = true;
    const valid = () => !this._disposed && this._outputGeneration === generation;
    const stage = this._outputStage;
    const job = (async () => {
      let restore = false, action;
      try {
        await Promise.race([stage.prepare(value), canceled]);
        if (!valid()) return false;
        restore = this._intent && this.isPlaying && !this._stopRequest && !this._rangeRequest;
        action = this._action;
        if (restore) {
          this._rampTo(0, 0.025);
          await Promise.race([new Promise(resolve => this._setTimeout(resolve, 30)), canceled]);
          if (!valid()) return false;
        }
        stage.activate(value);
        stage.setMuted(this._outputMuted);
        if (value > 0 && this._context.state === 'running') await Promise.race([stage.flush(), canceled]);
        if (!valid()) return false;
        if (restore && action === this._action && this._intent && this.isPlaying) this._rampTo(this._volume, 0.025);
        else stage.silence();
        return true;
      } catch (error) {
        if (!valid()) return false;
        this._outputGainDb = 0;
        stage.activate(0);
        if (restore && action === this._action && this._intent && this.isPlaying) this._rampTo(this._volume, 0.025);
        this._emit('outputgainchange');
        this._emitError(error);
        return false;
      } finally {
        if (valid()) { this._outputPending = false; if (this._cancelOutputChange === cancelChange) this._cancelOutputChange = null; }
      }
    })();
    this._outputReady = job;
    return job;
  }

  setFade(seconds) {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value < 0 || value > 10) return false;
    this._fade = value;
    this._emit('statechange');
    return true;
  }

  /** A week end or stop marker can start its fade at end and use the source up to fadeTailLimit. */
  setPlaybackRange(start, end, options = {}) {
    const from = Number(start), to = Number(end), fade = Number(options.fadeOutSeconds ?? this._fade);
    const valid = Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to - from >= .1 - 1e-9 && (!this.duration || to <= this.duration + .01) && Number.isFinite(fade) && fade >= 0 && fade <= 10;
    const limit = options.fadeTailLimit;
    if (!valid || (limit !== undefined && (!Number.isFinite(limit) || limit < to - 1e-9))) return false;
    this._cancelStopReverb();
    const ending = this._cancelRangeEnd();
    this._rangeVersion++;
    this._rangeDone = false;
    this._playbackRange = { start: from, end: Math.min(to, this.duration || to), enabled: options.enabled !== false, fadeOutSeconds: fade };
    if (limit !== undefined) this._playbackRange.fadeTailLimit = Math.min(limit, this.duration || limit);
    if (options.stopReverb === true) this._playbackRange.stopReverb = true;
    if (ending && this._intent && this.isPlaying) this._rampTo(this._volume, .04, 1);
    this._schedulePlaybackRange();
    this._emit('playbackrangechange');
    return true;
  }
  clearPlaybackRange() {
    this._cancelStopReverb();
    const ending = this._cancelRangeEnd();
    this._rangeVersion++; this._rangeDone = false;
    this._playbackRange = { start: 0, end: 0, enabled: false, fadeOutSeconds: 0 };
    if (ending && this._intent && this.isPlaying) this._rampTo(this._volume, .04, 1);
  }

  setLoop(start, end, enabled = true) {
    const from = Number(start), to = Number(end);
    const valid = Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to - from >= .1 - 1e-9 && (!this.duration || to <= this.duration + 0.01);
    this._cancelStopReverb();
    this._loop = { start: valid ? from : 0, end: valid ? Math.min(to, this.duration || to) : 0, enabled: Boolean(enabled && valid) };
    this._loopSeeking = false;
    if (this._loop.enabled && (this._rangeRequest || this._scheduledRangeGain)) {
      const ending = this._cancelRangeEnd();
      if (ending && this._intent && this.isPlaying) this._rampTo(this._volume, .04, 1);
    }
    this._scheduleLoop();
    this._schedulePlaybackRange();
    this._emit('loopchange');
    return valid;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._cancelStopReverb();
    this._stopReverb?.dispose();
    this._cancelRangeEnd();
    this._cancelRateChange();
    this._nativeOutput?.dispose();
    this._outputGeneration++;
    this._cancelOutputChange?.();
    this._outputStage?.dispose();
    this._cancelStop();
    this._cancelQueuedPlay();
    this._action++;
    this._intent = false;
    this._cancelSeekWait?.();
    this._cancelLoad?.();
    this._cancelMediaWait?.();
    this._cancelPause();
    this._stopTick();
    this._clearTimeout(this._fadeTimer);
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this._url) this._urls.revokeObjectURL(this._url);
    for (const [audio, type, callback] of this._listeners) audio.removeEventListener(type, callback);
    this._source?.disconnect();
    this._trackGain?.disconnect();
    this._rangeGain?.disconnect();
    this._gain?.disconnect();
    this._context?.close().catch(() => {});
  }

  _configureAudio(audio) {
    audio.preload = 'auto';
    audio.playsInline = true;
    audio.preservesPitch = true;
    audio.mozPreservesPitch = true;
    audio.webkitPreservesPitch = true;
    this._applyRate(audio);
    audio.volume = 1;
    audio.muted = this._outputMuted;
  }
  _applyRate(audio) {
    // The media load algorithm restores playbackRate from defaultPlaybackRate.
    // Set both on each fresh decoder and reassert after native readiness.
    audio.defaultPlaybackRate = this._rate;
    audio.playbackRate = this._rate;
  }
  _bindMediaListeners() {
    this._listen('volumechange', () => {
      if (this.audio.muted || this._outputMuted) this._cancelStopReverb();
    });
    this._listen('timeupdate', () => {
      this._checkPlaybackRange();
      const plan = this._scheduledRangeGain;
      if (plan && Math.abs(plan.startAt - this._context.currentTime - (this._rangeFadeStart() - this.currentTime) / this._rate) > .1) this._schedulePlaybackRange();
      this._checkLoop(); this._emit('timeupdate');
    });
    this._listen('waiting', () => {
      if (!this._rangeGain) return;
      this._rangeWaiting = true;
      this._clearRangeTimer();
      if (this._releaseRangeGain() && this._intent && this.isPlaying) this._rampTo(this._volume, .04, 1);
    });
    this._listen('playing', () => { this._rangeWaiting = false; this._schedulePlaybackRange(); });
    this._listen('seeked', () => { this._watchStopReverb(this._source); this._loopSeeking = false; this._scheduleLoop(); this._schedulePlaybackRange(); this._emit('timeupdate'); });
    this._listen('ended', () => this._ended());
    this._listen('error', () => this._mediaError());
    this._listen('pause', () => {
      // WebKit can queue pause before ended at the physical boundary.
      if (this.audio.paused && this._intent && this._playbackRange.stopReverb === true && !this._loop.enabled &&
          this.currentTime >= this._playbackRange.end) {
        this._checkPlaybackRange(true);
        this._rangeRequest?.finish?.();
        return;
      }
      // OS controls and media interruptions also need to update the UI.
      if (this.audio.paused && this._intent && !this.audio.ended && !this._rangeRequest?.dryDone) {
        this._cancelStopReverb();
        this._cancelRangeEnd();
        this._action++;
        this._intent = false;
        this._cancelSeekWait?.();
        this._stopTick();
        this._rampTo(0, 0);
        this._setState('paused');
      }
    });
  }
  _replaceAudio() {
    this._watchStopReverb(null);
    this._mediaGeneration++;
    if (this._outputMode === 'native') {
      this._cancelMediaWait?.(); this._cancelSeekWait?.();
      const audio = this.audio;
      audio.pause(); audio.removeAttribute('src'); audio.load();
      this._playedMedia.delete(audio);
      this._configureAudio(audio);
      this._nativeOutput?.refreshAudio();
      return audio;
    }
    const old = this.audio;
    const fresh = this._audioFactory();
    if (!fresh || fresh === old) throw new Error('Audio factory must return a fresh media element.');
    this._cancelMediaWait?.();
    this._cancelSeekWait?.();
    for (const [audio, type, callback] of this._listeners) audio.removeEventListener(type, callback);
    this._listeners = [];
    this._source?.disconnect();
    this._source = null;
    // A paused media element can retain decoder / pitch-preserver output.
    // Retire it completely instead of letting a later play drain that tail.
    old.muted = true;
    old.pause();
    old.removeAttribute('src');
    old.load();
    this.audio = fresh;
    this._configureAudio(fresh);
    this._bindMediaListeners();
    this._attachSource();
    return fresh;
  }
  _attachSource() {
    if (this._outputMode === 'native') return;
    if (!this._context || !this._gain || this._source) return;
    this._source = this._context.createMediaElementSource(this.audio);
    this._source.connect(this._trackGain);
    this._watchStopReverb(this._source);
  }
  _waitForMedia(audio, predicate, events) {
    if (predicate()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let timer;
      const clean = () => {
        for (const event of events) audio.removeEventListener(event, ready);
        audio.removeEventListener('error', failed);
        this._clearTimeout(timer);
        if (this._cancelMediaWait === canceled) this._cancelMediaWait = null;
      };
      const ready = () => { if (predicate()) { clean(); resolve(); } };
      const failed = () => { clean(); reject(this._audioError()); };
      const canceled = () => { clean(); reject(new DOMException('Media preparation was superseded.', 'AbortError')); };
      for (const event of events) audio.addEventListener(event, ready);
      audio.addEventListener('error', failed);
      this._cancelMediaWait = canceled;
      timer = this._setTimeout(() => { clean(); reject(new Error('The selected audio position could not be prepared.')); }, 15000);
    });
  }
  _resetMediaAt(target) {
    const loadId = this._loadId;
    const url = this._url;
    this._rampTo(0, 0);
    this._positionHint = target;
    this._prepareTarget = target;
    const audio = this._replaceAudio();
    const mediaGeneration = this._mediaGeneration;
    audio.src = url;
    const current = () => !this._disposed && this.audio === audio && this._loadId === loadId && this._mediaGeneration === mediaGeneration;
    const check = () => { if (!current()) throw new DOMException('Media preparation was superseded.', 'AbortError'); };
    const promise = (async () => {
      await this._waitForMedia(audio, () => audio.readyState >= 1 && Number.isFinite(audio.duration), ['loadedmetadata', 'durationchange']);
      check();
      this._duration = audio.duration;
      this._applyRate(audio);
      audio.currentTime = Math.max(0, Math.min(this._prepareTarget, audio.duration));
      if (audio.seeking) await this._waitForSeek();
      check();
      await this._waitForMedia(audio, () => audio.readyState >= 3 && !audio.seeking, ['canplay', 'canplaythrough', 'loadeddata', 'seeked']);
      check();
      this._applyRate(audio);
      this._positionHint = null;
      this._emit('timeupdate');
      return true;
    })();
    this._mediaReady = promise;
    const clean = () => { if (this._mediaReady === promise) this._mediaReady = null; };
    promise.then(clean, clean);
    audio.load();
    return promise;
  }
  _cancelQueuedPlay() { this._playWaitId++; this._queuedPlay = false; }
  _prepareStopReverb(blob) {
    try {
      Promise.resolve(this._stopReverb?.prepare(blob, { duration: this.duration, native: this._outputMode === 'native' })).catch(() => {});
    } catch { /* Optional room decay never blocks the original source. */ }
  }
  _unlockStopReverb() {
    try { Promise.resolve(this._stopReverb?.unlock()).catch(() => {}); } catch {}
  }
  _cancelStopReverb() {
    this._stopReverbOrigin = null;
    try { this._stopReverb?.cancel(); } catch {}
  }
  _watchStopReverb(source) {
    try { this._stopReverb?.watch?.(this._outputMode === 'webaudio' ? source || null : null); } catch {}
  }
  _captureStopReverb({allowEnded=false} = {}) {
    const boundaryTail = allowEnded && (this.audio.ended || this.audio.paused) && this._intent;
    if (!this._stopReverb || !this._context || (!this.isPlaying && !boundaryTail) || this.audio.muted || this._outputMuted) return null;
    const now = this._context.currentTime;
    const rangeLevel = this._scheduledRangeGain ? gainAtTime(this._scheduledRangeGain, now) : 1;
    const gain = this.visualState.masterGain * gainAtTime(this._trackEnvelope, now) * rangeLevel *
      (this._outputMode === 'webaudio' ? 10 ** (this._outputGainDb / 20) : 1);
    if (!(gain > 0)) return null;
    const range = this._playbackRange;
    return { position: this.currentTime, rate: this._rate, gain,
      sourceStart: range.enabled ? range.start : 0,
      sourceLimit: this._stopSourceLimit(),
      ...(this._outputMode === 'webaudio' && this._source ? { sourceNode: this._source } : {}) };
  }
  _startStopReverb(input, fadeSeconds, origin) {
    if (!input) return;
    this._stopReverbOrigin = origin;
    this._stopReverbLoadId = this._loadId;
    try { Promise.resolve(this._stopReverb.start({ ...input, fadeSeconds })).catch(() => {}); } catch {}
  }
  _stopSourceLimit() {
    const range = this._playbackRange;
    return Math.min(this.duration, range.enabled ? range.fadeTailLimit ?? range.end : this.duration);
  }
  _stopDrySeconds() {
    if (this._outputMode === 'native' && (!this._stopReverb || this._stopReverb.hasNativeBacking?.() === false)) return STOP_TOTAL_SECONDS;
    return STOP_DRY_SECONDS;
  }
  _newStopRequest(target) {
    const request = { loadId: this._loadId, target: Math.max(0, Math.min(target, this.duration)) };
    request.promise = new Promise(resolve => { request.resolve = resolve; });
    this._stopRequest = request;
    return request;
  }
  _stopBudget(request) {
    request.stopEndAt = this._context.currentTime + STOP_TOTAL_SECONDS;
    return new Promise(resolve => {
      request.resolveBudget = resolve;
      request.finishBudget = () => {
        if (request.budgetDone) return;
        request.budgetDone = true;
        this._clearTimeout(request.budgetTimer);
        resolve(this._stopRequest === request && !this._disposed && request.loadId === this._loadId);
      };
      request.budgetTimer = this._setTimeout(request.finishBudget, STOP_TOTAL_SECONDS * 1000);
    });
  }
  async _completeStop(request) {
    if (this._stopRequest !== request || request.loadId !== this._loadId || this._disposed) return;
    try {
      await this._resetMediaAt(request.target);
      if (this._stopRequest !== request || request.loadId !== this._loadId || this._disposed) return;
      this._finishStop(request, true);
      this._setState('stopped');
      this._emit('timeupdate');
    } catch (error) {
      if (this._stopRequest !== request || this._disposed) return;
      this._finishStop(request, false);
      this._setState('error');
      this._emitError(error);
    }
  }
  _finishStop(request, completed) {
    this._clearTimeout(request.budgetTimer);
    if (!request.budgetDone) {
      request.budgetDone = true;
      request.resolveBudget?.(false);
    }
    if (this._stopRequest === request) this._stopRequest = null;
    if (!completed) this._cancelQueuedPlay();
    request.resolve(completed);
  }
  _cancelStop() {
    if (this._stopRequest?.fromRange && this._rangeRequest === this._stopRequest.fromRange) {
      this._cancelRangeEnd();
      return;
    }
    if (this._stopRequest) this._finishStop(this._stopRequest, false);
  }
  _listen(type, callback) {
    const audio = this.audio;
    const guarded = event => { if (this.audio === audio && !this._disposed) callback(event); };
    audio.addEventListener(type, guarded);
    this._listeners.push([audio, type, guarded]);
  }
  _setState(state) { this._state = state; this._emit('statechange'); }
  _emit(type) { if (!this._disposed) this.dispatchEvent(new CustomEvent(type, { detail: this.snapshot })); }
  _emitError(error) { if (!this._disposed) this.dispatchEvent(new CustomEvent('error', { detail: { ...this.snapshot, error, message: error.message } })); }
  _audioError() {
    const messages = { 1: 'Audio loading was aborted.', 2: 'The audio file could not be read.', 3: 'The audio file could not be decoded.', 4: 'This audio format is not supported by this browser.' };
    return new Error(messages[this.audio.error?.code] || 'The audio could not be played.');
  }
  _mediaError() {
    if (!this._url || this._disposed || (this._outputMode === 'native' && !this.audio.error)) return;
    this._cancelStopReverb();
    this._cancelRangeEnd();
    this._cancelRateChange();
    this._cancelStop();
    this._cancelQueuedPlay();
    this._action++;
    this._intent = false;
    this._cancelSeekWait?.();
    this._cancelPause();
    this._stopTick();
    this._rampTo(0, 0);
    this._setState('error');
    this._emitError(this._audioError());
  }
  _ensureContext() {
    if (this._context) return;
    if (this._outputMode === 'native') {
      this._nativeOutput = this._nativeOutputFactory({ getAudio: () => this.audio, requestAnimationFrame: this._raf, cancelAnimationFrame: this._caf, setTimeout: this._setTimeout, clearTimeout: this._clearTimeout, ...(this._nativeNow ? { now: this._nativeNow } : {}) });
      this._context = this._nativeOutput.context;
      this._gain = this._nativeOutput.gain;
      this._gain.gain.value = 0;
      this._nativeOutput.setTrackEnvelope(this._trackEnvelope);
      this._nativeOutput.refreshAudio();
      return;
    }
    this._context = this._contextFactory();
    this._gain = this._context.createGain();
    this._gain.gain.value = 0;
    this._trackGain = this._context.createGain();
    this._trackGain.gain.value = this.trackVolume;
    this._rangeGain = this._context.createGain();
    this._trackGain.connect(this._rangeGain);
    this._rangeGain.connect(this._gain);
    this._outputStage = this._outputStageFactory(this._context, this._gain, this._context.destination, { muted: this._outputMuted });
    if (this._outputGainDb > 0) this._queueOutputChange(this._outputGainDb);
    this._attachSource();
  }
  _rampTo(target, seconds, visualTarget) {
    this._clearTimeout(this._fadeTimer);
    if (!this._gain) return;
    if (target === 0 && seconds === 0) this._outputStage?.silence();
    else if (target > 0) this._outputStage?.open();
    const previousVisual = this.visualState;
    const now = this._context.currentTime;
    const ramp = this._ramp;
    let current = this._gain.gain.value;
    if (ramp) {
      const fraction = ramp.endAt > ramp.startAt ? Math.max(0, Math.min(1, (now - ramp.startAt) / (ramp.endAt - ramp.startAt))) : 1;
      current = ramp.from + (ramp.to - ramp.from) * fraction;
    }
    this._gain.gain.cancelScheduledValues(now);
    this._gain.gain.setValueAtTime(current, now);
    if (seconds > 0) this._gain.gain.linearRampToValueAtTime(target, now + seconds);
    else this._gain.gain.setValueAtTime(target, now);
    this._ramp = { from: seconds > 0 ? current : target, to: target, startAt: now, endAt: now + seconds };
    // Keep display-only envelope endpoints separate from the master volume.
    // This adds no audio automation, waits, callbacks or routing changes.
    const envelopeTarget = visualTarget ?? (target > 0 && this._volume > 0 ? Math.max(0, Math.min(1, target / this._volume))
      : seconds === 0 || !this._intent || this._volume > 0 || this._rangeRequest ? 0
      : this._state === 'starting' ? 1 : previousVisual.envelopeLevel);
    const fromEnvelope = seconds > 0 ? previousVisual.envelopeLevel : envelopeTarget;
    const phase = envelopeTarget > fromEnvelope ? 'in' : envelopeTarget < fromEnvelope ? 'out' : 'idle';
    this._visualRamp = Object.freeze({ from: fromEnvelope, to: envelopeTarget, phase, duration: seconds * 1000 });

    if (seconds > 0) this._fadeTimer = this._setTimeout(() => this._emit('statechange'), seconds * 1000 + 10);
  }
  _cancelPause() {
    if (!this._pendingPause) return;
    this._clearTimeout(this._pendingPause.timer);
    this._pendingPause.resolve(false);
    this._pendingPause = null;
  }
  _waitForSeek() {
    const audio = this.audio;
    if (!audio.seeking) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let timer;
      const clean = () => {
        audio.removeEventListener('seeked', ready);
        audio.removeEventListener('error', failed);
        this._clearTimeout(timer);
        this._cancelSeekWait = null;
      };
      const ready = () => { if (audio.seeking) return; clean(); resolve(); };
      const failed = () => { clean(); reject(this._audioError()); };
      this._cancelSeekWait = () => { clean(); resolve(); };
      audio.addEventListener('seeked', ready);
      audio.addEventListener('error', failed);
      timer = this._setTimeout(() => {
        clean();
        reject(new Error('The selected audio position could not be loaded.'));
      }, 15000);
    });
  }
  _clearRangeTimer() { this._clearTimeout(this._rangeTimer); this._rangeTimer = null; }
  _cancelTailRate() {
    this._tailRate?.resolve(false);
    this._tailRate = null;
  }
  _cancelRangeEnd() {
    this._cancelTailRate();
    this._clearRangeTimer();
    const ending = this._releaseRangeGain() || Boolean(this._rangeRequest);
    const manual = this._rangeRequest?.manualStop;
    if (this._rangeRequest) {
      this._clearTimeout(this._rangeRequest.timer);
      this._clearTimeout(this._rangeRequest.totalTimer);
    }
    this._rangeRequest = null;
    if (manual && this._stopRequest === manual) this._finishStop(manual, false);
    return ending;
  }
  // Transfer any attenuation already performed by the audio thread to the
  // transport gain before a seek, manual stop or delayed end callback takes over.
  _releaseRangeGain() {
    const plan = this._scheduledRangeGain;
    if (!plan) return false;
    this._scheduledRangeGain = null;
    const now = this._context.currentTime;
    const level = gainAtTime(plan, now);
    this._rangeGain.gain.cancelScheduledValues(now);
    this._rangeGain.gain.setValueAtTime(1, now);
    if (level === 1) return false;
    const { masterGain, envelopeLevel } = this.visualState;
    this._rampTo(masterGain * level, 0, envelopeLevel * level);
    return true;
  }
  _rangeStopTime() {
    const range = this._playbackRange;
    if (range.stopReverb === true) {
      const active = this._rangeRequest;
      if (active?.stopTime !== undefined && active.version === this._rangeVersion) return active.stopTime;
      return Math.min(this._stopSourceLimit(), range.end + this._stopDrySeconds() * this._rate);
    }
    return range.fadeTailLimit === undefined ? range.end : Math.min(range.fadeTailLimit, range.end + range.fadeOutSeconds * this._rate);
  }
  _rangeFadeStart() {
    const range = this._playbackRange;
    if (range.stopReverb === true) return range.end;
    if (range.fadeTailLimit !== undefined) return range.end;
    return range.end - Math.min(range.fadeOutSeconds * this._rate, (range.end - range.start) / 2);
  }
  _rangeCanRun() {
    return this._playbackRange.enabled && !this._rangeWaiting && !this._loop.enabled && !this._rangeDone && !this._disposed && !this._stopRequest && !this._rateRequest && this._intent && !this.audio.paused && this._state === 'playing';
  }
  _schedulePlaybackRange() {
    this._clearRangeTimer();
    if (!this._rangeCanRun() || this._rangeRequest) return;
    const attenuated = this._releaseRangeGain();
    const remaining = (this._rangeFadeStart() - this.currentTime) / this._rate;
    if (remaining <= 1e-9) { this._checkPlaybackRange(); return; }
    if (attenuated) this._rampTo(this._volume, .04, 1);
    const duration = (this._rangeStopTime() - this._rangeFadeStart()) / this._rate;
    if (this._rangeGain && !this.audio.seeking && duration > 0) {
      // The opener can be hidden behind the mini player. The audio thread
      // still reaches the cue even if every main-thread callback arrives late.
      const startAt = this._context.currentTime + remaining;
      const endAt = startAt + duration;
      this._scheduledRangeGain = { from: 1, to: 0, startAt, endAt };
      this._rangeGain.gain.setValueAtTime(1, startAt);
      this._rangeGain.gain.linearRampToValueAtTime(0, endAt);
    }
    this._rangeTimer = this._setTimeout(() => { this._rangeTimer = null; this._checkPlaybackRange(); if (!this._rangeRequest) this._schedulePlaybackRange(); }, Math.max(4, remaining * 1000));
  }
  _checkPlaybackRange(allowEnded = false) {
    const naturalEnd = allowEnded && (this.audio.ended || this.audio.paused) && this._playbackRange.stopReverb === true &&
      this._playbackRange.enabled && !this._loop.enabled && !this._rangeDone && !this._disposed &&
      !this._stopRequest && !this._rateRequest && this._intent;
    if ((!this._rangeCanRun() && !naturalEnd) || this._rangeRequest) return;
    const position = this.currentTime, fadeStart = this._rangeFadeStart();
    if (position < fadeStart - 1e-9) return;
    const stopTime = this._rangeStopTime();
    const request = { loadId: this._loadId, version: this._rangeVersion, action: this._action };
    this._rangeRequest = request;
    this._clearRangeTimer();
    this._releaseRangeGain();
    const seconds = Math.max(0, (stopTime - Math.max(position, fadeStart)) / this._rate);
    const reverb = this._playbackRange.stopReverb === true ?
      this._captureStopReverb({ allowEnded: allowEnded || this.audio.ended }) : null;
    this._rampTo(0, seconds);
    this._startStopReverb(reverb, seconds, 'marker');
    if (this._playbackRange.stopReverb === true) {
      request.stopEndAt = this._context.currentTime + STOP_TOTAL_SECONDS;
      request.dryEndAt = this._context.currentTime + seconds;
      request.stopTime = stopTime;
      request.finish = () => this._finishReverbRange(request);
      request.totalTimer = this._setTimeout(() => {
        request.totalElapsed = true;
        request.finish();
      }, STOP_TOTAL_SECONDS * 1000);
      this._emit('statechange');
      request.finish();
      return;
    }
    this._emit('statechange');
    const finish = () => {
      if (this._rangeRequest !== request || request.loadId !== this._loadId || request.version !== this._rangeVersion || request.action !== this._action || !this._intent || this._disposed) return;
      const left = (stopTime - this.currentTime) / this._rate;
      if (left > .01) { request.timer = this._setTimeout(finish, Math.max(4, left * 1000)); return; }
      this._finishPlaybackRange(request);
    };
    if (seconds <= 0) finish(); else request.timer = this._setTimeout(finish, seconds * 1000);
  }
  _finishPlaybackRange(request) {
    if (this._rangeDone || !this._playbackRange.enabled || this._loop.enabled || this._stopRequest || this._disposed) return;
    if (request && (this._rangeRequest !== request || request.loadId !== this._loadId || request.version !== this._rangeVersion || request.action !== this._action)) return;
    if (request?.stopEndAt !== undefined && !request.ready) {
      request.finish();
      return;
    }
    const range = this.playbackRange, loadId = this._loadId, stopTime = this._rangeStopTime();
    const nextRate = this._tailRate;
    this._tailRate = null;
    this._cancelRangeEnd(); this._rangeDone = true;
    this._intent = false; this._action++; this._cancelQueuedPlay();
    this.audio.pause(); this._rampTo(0, 0); this._stopTick();
    try { this.audio.currentTime = stopTime; } catch {}
    if (nextRate) nextRate.resolve(this.setRate(nextRate.value));
    this._setState('segment-ended'); this._emit('timeupdate');
    this.dispatchEvent(new CustomEvent('segmentend', { detail: { ...this.snapshot, range, loadId, reason: 'playback-range' } }));
  }
  _finishReverbRange(request) {
    if (this._rangeRequest !== request || request.loadId !== this._loadId || request.version !== this._rangeVersion ||
        request.action !== this._action || !this._intent || this._disposed) return;
    this._clearTimeout(request.timer);
    const now = this._context.currentTime;
    if (now >= request.stopEndAt - .001) request.totalElapsed = true;
    if (!request.dryDone && (this.audio.ended || this.currentTime >= request.stopTime - .001 ||
        now >= request.dryEndAt - .001 || request.totalElapsed)) {
      request.dryDone = true;
      this.audio.pause();
      this._rampTo(0, 0);
      this._stopTick();
      if (this.currentTime > request.stopTime) {
        try { this.audio.currentTime = request.stopTime; } catch {}
      }
      this._emit('statechange');
    }
    if (!request.totalElapsed) {
      if (!request.dryDone) {
        const dryRemaining = Math.min(request.dryEndAt - now, (request.stopTime - this.currentTime) / this._rate);
        request.timer = this._setTimeout(request.finish, Math.max(4, dryRemaining * 1000));
      }
      return;
    }
    request.ready = true;
    if (request.manualStop) {
      const manual = request.manualStop;
      request.manualStop = null;
      delete manual.fromRange;
      this._cancelRangeEnd();
      this._rangeDone = true;
      this._intent = false;
      this._action++;
      void this._completeStop(manual);
    } else this._finishPlaybackRange(request);
  }

  _startTick() {
    this._stopTick();
    const tick = () => {
      this._frame = null;
      if (this._disposed || this.audio.paused) return;
      this._checkPlaybackRange();
      this._checkLoop();
      this._emit('timeupdate');
      if (!this._disposed && !this.audio.paused) this._frame = this._raf(tick);
    };
    this._frame = this._raf(tick);
    this._scheduleLoop();
    this._schedulePlaybackRange();
  }
  _stopTick() { if (this._frame != null) this._caf(this._frame); this._frame = null; this._clearLoopTimer(); this._clearRangeTimer(); }
  _clearLoopTimer() { this._clearTimeout(this._loopTimer); this._loopTimer = null; }
  // Seeking on the final timeupdate can make WebKit treat the loop start as the new file duration.
  // At the physical end let the media element finish before seeking back in _ended().
  _loopAtNativeEnd() {
    return this._outputMode === 'native' && this._duration > 0 && this._loop.end >= this._duration;
  }
  _scheduleLoop() {
    this._clearLoopTimer();
    if (!this._loop.enabled || this.audio.paused || this._disposed || this._stopRequest || this._loopAtNativeEnd()) return;
    const remaining = (this._loop.end - this.currentTime) / this._rate;
    this._loopTimer = this._setTimeout(() => { this._loopTimer = null; this._checkLoop(); this._scheduleLoop(); }, Math.max(12, remaining * 1000));
  }
  _checkLoop() {
    if (!this._loop.enabled || this.audio.paused || this._loopSeeking || this._stopRequest || this.currentTime < this._loop.end || this._loopAtNativeEnd()) return;
    this._loopSeeking = true;
    const { start, end } = this._loop;
    const overshoot = Math.max(0, this.currentTime - end);
    this.audio.currentTime = start + (overshoot % (end - start));
    this._emit('loop');
    this._scheduleLoop();
  }
  async _ended() {
    // A queued event from an earlier source must not stop newer playback.
    if (!this.audio.ended || this._disposed) return;
    this._cancelRateChange();
    if (this._playbackRange.enabled && !this._loop.enabled && !this._stopRequest && (this._intent || this._rangeRequest || this._rangeDone)) {
      if (!this._rangeDone && this._playbackRange.stopReverb === true) {
        if (!this._rangeRequest) this._checkPlaybackRange(true);
        this._rangeRequest?.finish?.();
      } else if (!this._rangeDone) this._finishPlaybackRange(this._rangeRequest);
      return;
    }
    if (this._stopRequest) {
      // Let the pending stop settle at its requested anchor even if the file
      // ends during the fade. Do not cancel that stop or restart a loop.
      this._rampTo(0, 0);
      this._stopTick();
      return;
    }
    this._loopSeeking = false;
    if (this._loop.enabled && this._intent) {
      this.audio.currentTime = this._loop.start;
      // A loop boundary is not a new manual start: retain the existing gain.
      if (await this.play({ fadeIn: false })) this._emit('loop');
      return;
    }
    this._action++;
    this._intent = false;
    this._cancelPause();
    this._stopTick();
    this._rampTo(0, 0);
    this._setState('ended');
  }
}

export default AudioEngine;
