import test from 'node:test';
import assert from 'node:assert/strict';
import { createWaveformSampler, paintWaveformBar } from './next/waveform-bars.js';

test('equally high peaks retain different energy bodies after being reduced to screen width', () => {
  const sample = createWaveformSampler();
  const waveform = { version:2, peaks:[1, 1, 1, 1], rms:[.08, .08, .48, .48] };
  const bars = sample(waveform, undefined, 2);
  assert.deepEqual(bars.map(bar => bar.peak), [1, 1]);
  assert.ok(Math.abs(bars[0].body - .1) < 1e-8);
  assert.ok(Math.abs(bars[1].body - .6) < 1e-8);
  assert.equal(sample(waveform, undefined, 2), bars);
  assert.notEqual(sample(waveform, undefined, 3), bars);
});

test('fractional source bins contribute only their overlapping energy and retain a single transient', () => {
  const waveform = { version:2, peaks:[.6, .99, 0], rms:[.6, 0, 0] };
  const [a,b] = createWaveformSampler()(waveform, null, 2);
  assert.equal(a.peak, .99);
  assert.equal(b.peak, .99);
  assert.ok(Math.abs(a.body - 1.25 * Math.sqrt(.6 ** 2 * 2 / 3)) < 1e-8);
  assert.equal(b.body, 0);
});

test('legacy or missing caches draw only known levels until detailed analysis replaces them', () => {
  const sample = createWaveformSampler(), oldPeaks = [.88,.97];
  assert.deepEqual(sample(undefined, oldPeaks, 2), [{peak:.88,body:.88},{peak:.97,body:.97}]);
  assert.deepEqual(sample({version:2,peaks:[1],rms:[]}, oldPeaks, 1), [{peak:.97,body:.97}]);
  const current = sample({version:2,peaks:[1],rms:[.4]}, oldPeaks, 1);
  assert.deepEqual(current, [{peak:1,body:.5}]);
  assert.deepEqual(sample(undefined, undefined, 1), [{peak:0,body:0}]);
});

test('painting keeps the selection opacity, respects the track fader and leaves silence empty', () => {
  const rects = [], ctx = {globalAlpha:.5, fillRect(x,y,w,h) { rects.push([this.globalAlpha,x,y,w,h]); }};
  paintWaveformBar(ctx, 3, 50, 2, 100, {peak:1,body:.4}, .5);
  assert.deepEqual(rects, [[.12,3,25,2,50],[.5,3,40,2,20]]);
  assert.equal(ctx.globalAlpha,.5);
  paintWaveformBar(ctx, 3, 50, 2, 100, {peak:1,body:.4}, 0);
  paintWaveformBar(ctx, 3, 50, 2, 100, {peak:0,body:0});
  assert.equal(rects.length,2);
});
