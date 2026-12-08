import { createWaveformSampler, paintWaveformBar } from './waveform-bars.js';

// The original deck owns playback. Only its moving cursor is repainted on clock ticks.
const paintFields = [
  'waveform', 'peaks', 'duration', 'start', 'end', 'trimStart', 'trimEnd', 'weekOnly',
  'amplitude', 'markers', 'stopAt', 'activeStop'
];

function paintWave(canvas, state, colors, markers, sample) {
  const ratio = canvas.ownerDocument.defaultView.devicePixelRatio || 1;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx || !width || !height || !state.duration) return;
  ctx.scale(ratio, ratio);
  const x = seconds => Math.max(0, Math.min(width, seconds * width / state.duration));
  const left = x(state.start), right = x(state.end);
  const trimLeft = x(state.trimStart), trimRight = x(state.trimEnd);
  ctx.fillStyle = colors.accent;
  ctx.globalAlpha = .13;
  ctx.fillRect(left, 0, right - left, height);

  const count = Math.max(1, Math.floor(width / 2.5)), step = width / count;
  const bars = sample(state.waveform, state.peaks, count);
  for (let i = 0; i < count; i++) {
    const px = step * i;
    const selected = px >= left && px < right;
    const trimmed = px < trimLeft || px >= trimRight;
    ctx.fillStyle = selected ? colors.accent : colors.muted;
    ctx.globalAlpha = trimmed ? .22 : !selected && state.weekOnly ? .38 : 1;
    paintWaveformBar(ctx, px, height / 2, Math.max(1, step - .7), height * .9, bars[i], state.amplitude);
  }
  ctx.globalAlpha = .85;
  ctx.strokeStyle = colors.accent;
  ctx.setLineDash([2, 2]);
  for (const edge of [left, right]) {
    if (edge <= 0 || edge >= width) continue;
    ctx.beginPath(); ctx.moveTo(edge, 0); ctx.lineTo(edge, height); ctx.stroke();
  }
  for (const seconds of markers) {
    const px = x(seconds), active = seconds === state.activeStop;
    ctx.globalAlpha = active ? 1 : .8;
    ctx.fillStyle = active ? colors.text : colors.muted;
    ctx.fillRect(px - .5, 0, 1, height);
    ctx.beginPath(); ctx.moveTo(px - 4, 0); ctx.lineTo(px + 4, 0); ctx.lineTo(px, 6); ctx.fill();
  }
}

export function createMiniWaveform(doc, read, seek, formatTime) {
  const win = doc.defaultView;
  const canvas = doc.getElementById('mini-wave-canvas'), cursor = doc.getElementById('mini-wave-playhead');
  const slider = doc.getElementById('mini-wave-seek');
  const sample = createWaveformSampler();
  let painted = null, palette = null, disposed = false, revision = 0;

  function update() {
    if (disposed) return;
    const state = read();
    const ratio = win.devicePixelRatio || 1;
    if (!painted || ratio !== revision || paintFields.some(key => state[key] !== painted[key])) {
      if (!palette) {
        const styles = win.getComputedStyle(doc.documentElement);
        palette = Object.fromEntries(['text', 'muted', 'accent'].map(key => [key, styles.getPropertyValue('--' + key).trim()]));
      }
      // Earlier backups can contain a single stopAt without a marker list.
      const saved = Array.isArray(state.markers) ? state.markers : [state.stopAt];
      const markers = saved.filter(seconds =>
        Number.isFinite(seconds) && seconds - state.start >= .1 - 1e-9 && seconds <= state.end + 1e-9);
      const hint = markers.length ? '정지 마커 ' + markers.map(seconds => formatTime(seconds)).join(', ') + '. ' : '';
      slider.setAttribute('aria-description', hint + '좌우 방향키로 재생 위치를 이동합니다.');
      paintWave(canvas, state, palette, markers, sample);
      painted = state;
      revision = ratio;
    }
    const position = Math.max(0, Math.min(state.duration, state.position));
    const max = String(state.duration || 1);
    if (slider.max !== max) slider.max = max;
    const disabled = !state.enabled;
    if (slider.disabled !== disabled) slider.disabled = disabled;
    if (Math.abs(slider.valueAsNumber - position) >= .05) slider.value = position;
    const spoken = formatTime(position) + ' / ' + formatTime(state.duration);
    if (slider.getAttribute('aria-valuetext') !== spoken) slider.setAttribute('aria-valuetext', spoken);
    cursor.hidden = !state.duration;
    const left = (state.duration ? position / state.duration * 100 : 0) + '%';
    if (cursor.style.left !== left) cursor.style.left = left;
  }

  function onSeek() {
    // Recheck in the opener in case a source change started since the last clock tick.
    if (!disposed && read().enabled) seek(slider.valueAsNumber);
    update();
  }
  slider.addEventListener('input', onSeek);
  const observer = new win.ResizeObserver(() => { painted = null; update(); });
  observer.observe(canvas);
  return {
    update,
    refreshTheme() { palette = null; painted = null; update(); },
    dispose() { disposed = true; observer.disconnect(); slider.removeEventListener('input', onSeek); }
  };
}
