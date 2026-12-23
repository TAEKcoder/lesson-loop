export const musicOutputSection = `<section class="settings-section" id="music-output-meter" aria-labelledby="music-output-heading">
  <h3 id="music-output-heading">음악 출력 확인</h3>
  <div class="music-meter-display">
    <div id="music-output-level" role="meter" aria-labelledby="music-output-heading" aria-describedby="music-output-note" aria-valuemin="-60" aria-valuemax="0" aria-valuenow="-60" aria-valuetext="무음"><i></i></div>
    <span class="meter-scale" aria-hidden="true"><span>0</span><span>−30</span><span>−60</span></span><span id="music-output-db" aria-hidden="true">−∞ dBFS</span>
  </div>
  <p class="modal-note" id="music-output-note">곡 음량과 전체 음량, 페이드, 음량 보정을 거친 음악의 피크입니다. 방송에 들어가는 소리는 OBS 음악 미터에서 확인하세요.</p>
</section>`;

// Both meters sample only while the settings dialog and its document are visible.
function watchMeter(dialog, section, sample, release) {
  const doc = dialog.ownerDocument;
  const win = doc.defaultView;
  let timer;

  function pause() {
    win.clearInterval(timer);
    timer = undefined;
    release();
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
    if (!dialog.open || !section.isConnected || sample() === false) dispose();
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

function formatPeak(db) {
  return db.toFixed(1).replace('-', '−') + ' dBFS';
}

function paintMeter(level, readout, peak, floor, showBelowFloor) {
  const db = 20 * Math.log10(peak);
  const value = Math.max(floor, Math.min(0, db));
  const text = peak === 0 ? '−∞ dBFS'
    : db < floor && !showBelowFloor ? '< ' + String(floor).replace('-', '−') + ' dBFS' : formatPeak(db);
  level.firstElementChild.style.transform = `scaleY(${(value - floor) / -floor})`;
  if (readout.textContent !== text) {
    readout.textContent = text;
    level.setAttribute('aria-valuenow', value.toFixed(1));
    level.setAttribute('aria-valuetext', peak === 0 ? '무음' : text);
  }
}

export function monitorMusicOutput(dialog, getEngine) {
  const section = dialog.querySelector('#music-output-meter');
  const level = section.querySelector('#music-output-level');
  const readout = section.querySelector('#music-output-db');
  let engine;
  return watchMeter(dialog, section, () => {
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
      return false;
    }
    paintMeter(level, readout, peak, -60, false);
  }, () => {
    engine?.releaseMusicOutputMeter();
    engine = null;
  });
}

export function monitorAuxOutput(dialog, standby) {
  const section = dialog.querySelector('#aux-output-meter');
  const level = section.querySelector('#aux-output-level');
  const readout = section.querySelector('#aux-output-db');
  const held = section.querySelector('#aux-output-peak');
  let maximum = 0, inSignal = false;
  function reset() {
    maximum = 0;
    inSignal = false;
    held.textContent = '—';
    // Arm the analyser on the new preview graph before its short attack passes.
    if (dialog.open && !dialog.ownerDocument.hidden) sample();
  }
  function sample() {
    const peak = standby.readOutputPeak();
    level.hidden = peak === null;
    if (peak === null) {
      readout.textContent = '측정 불가';
      inSignal = false;
      return;
    }
    paintMeter(level, readout, peak, -96, true);
    if (peak > 0 && (!inSignal || peak > maximum)) {
      maximum = peak;
      held.textContent = formatPeak(20 * Math.log10(peak));
    }
    inSignal = peak > 0;
  }
  const dispose = watchMeter(dialog, section, sample, () => {
    standby.releaseOutputMeter();
    inSignal = false;
  });
  return {dispose, reset};
}
