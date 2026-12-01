export const musicOutputSection = `<section class="settings-section" id="music-output-meter" aria-labelledby="music-output-heading">
  <h3 id="music-output-heading">음악 출력 확인</h3>
  <div class="music-meter-display">
    <div id="music-output-level" role="meter" aria-labelledby="music-output-heading" aria-describedby="music-output-note" aria-valuemin="-60" aria-valuemax="0" aria-valuenow="-60" aria-valuetext="무음"><i></i></div>
    <span id="music-output-db" aria-hidden="true">−∞ dBFS</span>
  </div>
  <p class="modal-note" id="music-output-note">곡 음량과 전체 음량, 페이드, 음량 보정을 거친 음악의 피크입니다. 방송에 들어가는 소리는 OBS 음악 미터에서 확인하세요.</p>
</section>`;

/** Runs only while the settings panel is visible. Reading never starts audio. */
export function monitorMusicOutput(dialog, getEngine) {
  const section = dialog.querySelector('#music-output-meter');
  const level = section.querySelector('#music-output-level');
  const bar = level.firstElementChild;
  const db = section.querySelector('#music-output-db');
  const doc = dialog.ownerDocument;
  const win = doc.defaultView;
  let timer, engine;

  function pause() {
    win.clearInterval(timer);
    timer = undefined;
    engine?.releaseMusicOutputMeter();
    engine = null;
  }
  function close() {
    if (!dialog.open) dispose();
  }
  function dispose() {
    pause();
    dialog.removeEventListener('close', close);
    doc.removeEventListener('visibilitychange', sync);
    win.removeEventListener('pagehide', pause);
    win.removeEventListener('pageshow', sync);
  }
  function update() {
    if (!dialog.open || !section.isConnected) { dispose(); return; }
    const next = getEngine();
    if (next !== engine) {
      engine?.releaseMusicOutputMeter();
      engine = next;
    }
    let peak;
    try { peak = engine.readMusicOutputPeak(); }
    catch { peak = null; }
    if (peak === null) {
      section.querySelector('.music-meter-display').hidden = true;
      section.querySelector('#music-output-note').textContent = engine.outputMode === 'native'
        ? 'Safari 호환 출력에서는 음악 피크를 측정할 수 없습니다. OBS의 음악 미터에서 확인하세요.'
        : '이 브라우저에서는 음악 피크를 측정할 수 없습니다. OBS의 음악 미터에서 확인하세요.';
      dispose();
      return;
    }
    const peakDb = 20 * Math.log10(peak);
    const value = Math.max(-60, Math.min(0, peakDb));
    const text = peak === 0 ? '−∞ dBFS' : peakDb < -60 ? '< −60 dBFS' : peakDb.toFixed(1).replace('-', '−') + ' dBFS';
    bar.style.transform = `scaleX(${(value + 60) / 60})`;
    if (db.textContent !== text) {
      db.textContent = text;
      level.setAttribute('aria-valuenow', value.toFixed(1));
      level.setAttribute('aria-valuetext', peak === 0 ? '무음' : text);
    }
  }
  function sync() {
    pause();
    if (doc.hidden || !dialog.open) return;
    timer = win.setInterval(update, 50);
    update();
  }
  dialog.addEventListener('close', close);
  doc.addEventListener('visibilitychange', sync);
  win.addEventListener('pagehide', pause);
  win.addEventListener('pageshow', sync);
  sync();
  return dispose;
}
