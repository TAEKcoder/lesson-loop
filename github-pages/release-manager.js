// The project homepage launches the latest release. An open deck updates only on request.
const BASE_URL = new URL('./', import.meta.url);
const BASE_PATH = BASE_URL.pathname;
const MANIFEST_URL = new URL('release.json', BASE_URL).href;
const PIN_KEY = `lessonloop.activeRelease:${BASE_PATH}`;
const VERSION_PATTERN = /^[a-zA-Z0-9._-]+$/;
const currentVersion = document.documentElement.dataset.release || 'legacy';
const initialVersion = document.documentElement.dataset.initialRelease;
const applyButton = document.getElementById('apply-update');
const status = document.getElementById('update-status');
const summary = document.getElementById('update-summary');
let applying = false;

function showStatus(message, state = '') {
  if (status) {
    status.textContent = message;
    status.dataset.state = state;
  }
}

function validVersion(version) {
  return typeof version === 'string' && VERSION_PATTERN.test(version) &&
    version !== '.' && version !== '..';
}

function releasePath(version) {
  if (!validVersion(version)) throw new Error('버전 정보가 올바르지 않습니다.');
  return `${BASE_PATH}releases/${version}/index.html`;
}

function validateRelease(value) {
  if (!value || !validVersion(value.version) || typeof value.url !== 'string' ||
      !value.url || /[\\?#\u0000-\u0020]/.test(value.url)) {
    throw new Error('업데이트 정보가 올바르지 않습니다.');
  }
  let url;
  try { url = new URL(value.url, BASE_URL); }
  catch { throw new Error('업데이트 주소가 올바르지 않습니다.'); }
  const expected = releasePath(value.version);
  const relative = `releases/${value.version}/index.html`;
  const canonical = value.url === relative || value.url === `./${relative}` ||
    value.url === expected || value.url === `${BASE_URL.origin}${expected}`;
  // Do not accept a spelling that URL normalization silently moves back into
  // this project (raw or percent-encoded traversal, duplicate slashes, etc.).
  if (!canonical) throw new Error('업데이트 주소가 올바르지 않습니다.');
  if (url.origin !== BASE_URL.origin || url.origin !== location.origin ||
      url.username || url.password || url.search || url.hash ||
      url.pathname !== expected) {
    throw new Error('업데이트 주소가 올바르지 않습니다.');
  }
  return {
    version: value.version,
    path: expected,
    summary: typeof value.summary === 'string' ? value.summary : '',
  };
}

async function fetchRelease() {
  const response = await fetch(MANIFEST_URL, {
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
}

// The first check after opening a player may show what is new. It only invites the click:
// applying still happens solely through applyUpdate from the user's own press.
function announceUpdate(release, dismissKey) {
  if (isCurrent(release) || !document.body || typeof document.createElement !== 'function' ||
      !document.getElementById('player-card') || document.querySelector('dialog[open]')) return;
  try { if (sessionStorage.getItem(dismissKey) === release.version) return; } catch { /* Show it. */ }
  const dialog = document.createElement('dialog');
  dialog.id = 'update-announcement';
  dialog.setAttribute('aria-labelledby', 'update-announcement-title');
  dialog.style.cssText = 'width:min(440px,calc(100% - 32px));padding:22px;border:1px solid var(--hairline,#4b454d);' +
    'border-radius:16px;color:var(--text,#f3edf0);background:var(--panel,#29272c);font:inherit;box-shadow:0 18px 48px #000a;';
  const heading = document.createElement('h2');
  heading.id = 'update-announcement-title';
  heading.textContent = `새 버전 ${release.version}이 나왔어요`;
  heading.style.cssText = 'margin:0 0 6px;font-size:20px;line-height:1.35;';
  const versions = document.createElement('p');
  versions.textContent = `지금 버전 ${currentVersion} → 새 버전 ${release.version}`;
  versions.style.cssText = 'margin:0 0 14px;font-size:13px;color:var(--muted,#c7bdc7);';
  const label = document.createElement('p');
  label.textContent = '추가된 기능';
  label.style.cssText = 'margin:0 0 4px;font-size:12px;font-weight:650;color:var(--muted,#c7bdc7);';
  const notes = document.createElement('p');
  notes.textContent = release.summary || '새 기능과 수정 사항이 포함되어 있습니다.';
  notes.style.cssText = 'margin:0 0 18px;font-size:15px;line-height:1.6;';
  const hint = document.createElement('p');
  hint.textContent = '업데이트하면 재생이 멈추고 새 버전으로 다시 열립니다. 곡과 주차 설정은 그대로 유지됩니다.';
  hint.style.cssText = 'margin:0 0 16px;font-size:12px;line-height:1.5;color:var(--muted,#c7bdc7);';
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;';
  const button = 'min-height:40px;padding:0 16px;border-radius:999px;font:inherit;font-size:14px;cursor:pointer;';
  const later = document.createElement('button');
  later.type = 'button';
  later.textContent = '나중에';
  later.style.cssText = button + 'border:1px solid var(--hairline,#4b454d);color:inherit;background:transparent;';
  const update = document.createElement('button');
  update.type = 'button';
  update.textContent = '지금 업데이트';
  update.style.cssText = button + 'border:0;font-weight:650;color:#241a1f;background:var(--accent,#f0a8bd);';
  later.addEventListener('click', () => dialog.close());
  update.addEventListener('click', () => { dialog.close(); void applyUpdate(); });
  dialog.addEventListener('close', () => {
    try { sessionStorage.setItem(dismissKey, release.version); } catch { /* It may show again. */ }
    dialog.remove();
  });
  actions.append(later, update);
  dialog.append(heading, versions, label, notes, hint, actions);
  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  update.focus();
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

    // This transport hook may fade/stop playback. Discovery must never call it.
    if (typeof window.lessonLoopPrepareUpdate === 'function') {
      const prepared = await window.lessonLoopPrepareUpdate();
      if (prepared === false) {
        showStatus('업데이트 적용을 취소했습니다.');
        return;
      }
    }
    try { localStorage.setItem(PIN_KEY, release.path); }
    catch { throw new Error('업데이트 설정을 저장하지 못했습니다. 브라우저의 저장소 설정을 확인한 뒤 다시 눌러 주세요.'); }
    showStatus('선택한 새 버전을 열고 있습니다.');
    location.assign(release.path);
  } catch (error) {
    showStatus(error?.message || '업데이트를 적용하지 못했습니다. 다시 눌러 주세요.', 'error');
  } finally {
    applying = false;
    if (applyButton) applyButton.disabled = false;
  }
}

async function openLatestRelease() {
  if (applyButton) applyButton.disabled = true;
  showStatus('최신 플레이어를 열고 있습니다.');
  let path;
  try {
    path = (await fetchRelease()).path;
  } catch {
    // A cached homepage still has a local, build-verified destination when the manifest is unavailable.
    if (!validVersion(initialVersion)) {
      showStatus('최신 버전을 확인하지 못했습니다. 플레이어 열기를 눌러 다시 시도해 주세요.', 'error');
      if (applyButton) applyButton.disabled = false;
      return;
    }
    path = releasePath(initialVersion);
  }
  location.replace(path);
}

function initialize() {
  // Earlier immutable player pages predate app icons and still load this shared module.
  if (!document.querySelector('link[rel~="manifest"]')) {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = new URL('manifest.webmanifest', BASE_URL).href;
    document.head.append(link);
  }
  if (location.pathname === BASE_PATH || location.pathname === `${BASE_PATH}index.html`) {
    applyButton?.addEventListener('click', openLatestRelease);
    void openLatestRelease();
    return;
  }
  if (applyButton) {
    applyButton.disabled = true;
    applyButton.addEventListener('click', applyUpdate);
  }
  showStatus('업데이트를 확인하고 있습니다.');
  fetchRelease().then(release => {
    showRelease(release);
    announceUpdate(release, `lessonloop.updateDismissed:${BASE_PATH}`);
  }).catch(error => {
    showStatus(error?.message || '업데이트 정보를 확인하지 못했습니다. 다시 눌러 주세요.', 'error');
  }).finally(() => {
    if (applyButton) applyButton.disabled = false;
  });
}

initialize();
