// A newly published release is never applied until the user clicks the button.
const RELEASE_PATH = /^\/releases\/[a-zA-Z0-9._-]+\/index\.html$/;
const PIN_KEY = 'lessonloop.activeRelease';
const currentVersion = document.documentElement.dataset.release || 'legacy';
const applyButton = document.getElementById('apply-update');
const status = document.getElementById('update-status');
const summary = document.getElementById('update-summary');
let applying = false;
// The Pages build replaces "dev" with a hash of the module, so a changed module is never read from cache.
const ANNOUNCEMENT_MODULE = './update-announcement.js?v=dev';

function showStatus(message, state = '') {
  if (status) {
    status.textContent = message;
    status.dataset.state = state;
  }
}

function validateRelease(value) {
  if (!value || typeof value.version !== 'string' ||
      !/^[a-zA-Z0-9._-]+$/.test(value.version) || typeof value.url !== 'string') {
    throw new Error('업데이트 정보가 올바르지 않습니다.');
  }
  const url = new URL(value.url, `${location.origin}/`);
  if (url.origin !== location.origin || url.search || url.hash ||
      !RELEASE_PATH.test(url.pathname)) {
    throw new Error('업데이트 주소가 올바르지 않습니다.');
  }
  return {
    version: value.version,
    path: url.pathname,
    summary: typeof value.summary === 'string' ? value.summary : '',
    highlights: Array.isArray(value.highlights) ? value.highlights : [],
  };
}

async function fetchRelease() {
  const response = await fetch('/release.json', {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('업데이트 정보를 확인하지 못했습니다. 다시 눌러 주세요.');
  return validateRelease(await response.json());
}

function isCurrent(release) {
  return currentVersion === release.version || location.pathname === release.path;
}

function showRelease(release) {
  if (summary) summary.textContent = release.summary;
  if (isCurrent(release)) showStatus('최신 버전입니다.', 'current');
  else showStatus(`새 버전 ${release.version}이 준비되어 있습니다.`, 'available');
  void markRelease(release);
}

// Only a player page has the sidebar and top bar that this emphasis decorates.
async function markRelease(release) {
  if (!document.getElementById('player-card')) return;
  try {
    const { markUpdateAvailable } = await import(ANNOUNCEMENT_MODULE);
    markUpdateAvailable({ release, available: !isCurrent(release), onUpdate: () => { void applyUpdate(); } });
  } catch { /* The status line still names the release. */ }
}

// Announcements only invite the click: applying still happens solely through applyUpdate
// from the user's own press, and nothing ever covers a song that is playing.
const DISMISS_KEY = 'lessonloop.updateDismissed';
const DISMISS_HOURS = 12;
const RECHECK_MINUTES = 5;
let latest = null;
let lastCheck = 0;
let settling = false;

function dismissed(release) {
  try {
    const [version, time] = (sessionStorage.getItem(DISMISS_KEY) || '').split('|');
    return version === release.version && Date.now() - Number(time) < DISMISS_HOURS * 3600000;
  } catch { return false; }
}

function announcementBlocked(release) {
  const player = document.getElementById('player-card');
  return applying || isCurrent(release) || !player || player.classList.contains('is-playing') ||
    Boolean(document.querySelector('dialog[open]'));
}

async function announceUpdate(release) {
  if (dismissed(release) || announcementBlocked(release)) return;
  try {
    const { showUpdateAnnouncement } = await import(ANNOUNCEMENT_MODULE);
    if (announcementBlocked(release)) return;
    showUpdateAnnouncement({ release, currentVersion, onUpdate: () => { void applyUpdate(); }, onClose: () => {
      try { sessionStorage.setItem(DISMISS_KEY, `${release.version}|${Date.now()}`); } catch { /* It may show again. */ }
    } });
  } catch { /* The sidebar still announces the release. */ }
}

// A player left open for days checks again when a teacher or any button outside the player
// controls is pressed. Choosing a teacher may still be fading the last song, so wait briefly.
async function checkAfterPress(event) {
  const button = event.target?.closest?.('button');
  if (!button || button === applyButton || button.closest('#player-card, dialog') || settling || applying) return;
  settling = true;
  try {
    if (Date.now() - lastCheck >= RECHECK_MINUTES * 60000) {
      lastCheck = Date.now();
      try {
        latest = await fetchRelease();
        if (!applying) showRelease(latest);
      } catch { /* Keep the last known release; the next press tries again later. */ }
    }
    if (!latest || isCurrent(latest) || dismissed(latest)) return;
    for (let wait = 0; wait < 12 && document.getElementById('player-card')?.classList.contains('is-playing'); wait++) {
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    await announceUpdate(latest);
  } finally { settling = false; }
}

async function applyUpdate() {
  if (applying) return;
  applying = true;
  if (applyButton) applyButton.disabled = true;
  try {
    showStatus('업데이트를 확인하고 있습니다.');
    const release = await fetchRelease();
    showRelease(release);
    if (isCurrent(release)) return;

    // This optional transport hook is called only from the explicit button click.
    if (typeof window.lessonLoopPrepareUpdate === 'function') {
      const prepared = await window.lessonLoopPrepareUpdate();
      if (prepared === false) {
        showStatus('업데이트 적용을 취소했습니다.');
        return;
      }
    }
    try {
      localStorage.setItem(PIN_KEY, release.path);
    } catch {
      throw new Error('업데이트 설정을 저장하지 못했습니다. 브라우저의 저장소 설정을 확인해 주세요.');
    }
    showStatus('선택한 새 버전을 열고 있습니다.');
    location.assign(release.path);
  } catch (error) {
    showStatus(error.message || '업데이트를 적용하지 못했습니다. 다시 눌러 주세요.', 'error');
  } finally {
    applying = false;
    if (applyButton) applyButton.disabled = false;
  }
}

function initialize() {
  // Opening the root may reuse a version that this user explicitly chose before.
  // Merely discovering a newer manifest must never set this pin or navigate.
  if (location.pathname === '/' || location.pathname === '/index.html') {
    let pinned = null;
    try { pinned = localStorage.getItem(PIN_KEY); } catch { /* A read failure does not update anything. */ }
    if (typeof pinned === 'string' && RELEASE_PATH.test(pinned)) {
      location.replace(pinned);
      return;
    }
  }

  if (applyButton) {
    applyButton.disabled = true;
    applyButton.addEventListener('click', applyUpdate);
  }
  showStatus('업데이트를 확인하고 있습니다.');
  lastCheck = Date.now();
  if (document.getElementById('player-card')) document.addEventListener('click', event => { void checkAfterPress(event); }, true);
  fetchRelease().then(release => {
    latest = release;
    showRelease(release);
    void announceUpdate(release);
  }).catch(error => {
    showStatus(error.message || '업데이트 정보를 확인하지 못했습니다. 다시 눌러 주세요.', 'error');
  }).finally(() => {
    if (applyButton) applyButton.disabled = false;
  });
}

initialize();
