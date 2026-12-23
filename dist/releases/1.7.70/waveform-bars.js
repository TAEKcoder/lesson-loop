import { hasDetailedWaveform } from './storage.js';

// Resample source-time analysis once per track and visible width. Partial bins
// contribute their share of energy, so the display also works at narrow widths.
export function createWaveformSampler() {
  let previousPeaks, previousRms, bars = [];
  return function sample(waveform, legacyPeaks, count) {
    const detailed = hasDetailedWaveform(waveform);
    const peaks = detailed ? waveform.peaks : legacyPeaks;
    const rms = detailed ? waveform.rms : null;
    if (bars.length === count && peaks === previousPeaks && rms === previousRms) return bars;
    previousPeaks = peaks;
    previousRms = rms;
    const bins = Array.isArray(peaks) ? peaks.length : 0;
    bars = Array.from({length:count}, (_, i) => {
      // Integer overlap coordinates keep exact bin boundaries exact.
      const start = i * bins, end = start + bins;
      const first = Math.floor(start / count), last = Math.ceil(end / count);
      let peak = 0, energy = 0;
      for (let j = first; j < last; j++) {
        if (Number.isFinite(peaks[j])) peak = Math.max(peak, peaks[j]);
        if (!rms || !Number.isFinite(rms[j])) continue;
        const overlap = Math.min(end, (j + 1) * count) - Math.max(start, j * count);
        energy += rms[j] * rms[j] * overlap;
      }
      peak = Math.min(1, peak);
      // A modest display gain for RMS leaves headroom to see the transient.
      // Old peak-only caches contain no energy measurement.
      const body = rms ? Math.min(peak, 1.25 * Math.sqrt(energy / bins)) : peak;
      return {peak, body};
    });
    return bars;
  };
}

// Callers supply the current song/selection color and opacity. Gain is the
// song fader for playback views, or unity when inspecting the original file.
export function paintWaveformBar(ctx, x, mid, width, maxHeight, level, gain = 1) {
  const scale = maxHeight * gain, peak = level.peak * scale, body = level.body * scale;
  if (!peak) return;
  if (peak > body) {
    const opacity = ctx.globalAlpha;
    ctx.globalAlpha = opacity * .24;
    ctx.fillRect(x, mid - peak / 2, width, peak);
    ctx.globalAlpha = opacity;
  }
  if (body > 0) ctx.fillRect(x, mid - body / 2, width, body);
}
