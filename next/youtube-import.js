const idPattern = /^[A-Za-z0-9_-]{11}$/u;
const hosts = new Set(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com']);
export function youtubeVideoId(input) {
  if (typeof input !== 'string') return null;
  let text = input.trim();
  if (!text || text.length > 4096 || /[\s\\]/u.test(text)) return null;
  if (!/^[a-z][\w+.-]*:/iu.test(text)) text = 'https://' + text;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  let video;
  if (url.hostname === 'youtu.be') video = url.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/u)?.[1];
  else if (hosts.has(url.hostname)) {
    if (url.pathname === '/watch' && url.searchParams.getAll('v').length === 1) video = url.searchParams.get('v');
    else video = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/u)?.[1];
  }
  return video && idPattern.test(video) ? video : null;
}
function hasMp3Header(bytes) {
  if (bytes.length < 4) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)
    return bytes.length >= 10 && bytes[3] >= 2 && bytes[3] <= 4;
  // MPEG frame sync and Layer III. Reject reserved MPEG version, bitrate and sample rate.
  return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && ((bytes[1] >> 3) & 3) !== 1 &&
    ((bytes[1] >> 1) & 3) === 1 && bytes[2] >> 4 !== 15 && ((bytes[2] >> 2) & 3) !== 3;
}

export function createYouTubeImport({doc, capture, current, add}) {
  const get = id => doc.getElementById(id);
  const dialog = get('youtube-import-dialog'), form = get('youtube-import-form');
  const input = get('youtube-url'), provider = get('youtube-provider-link');
  const feedback = get('youtube-status'), picker = get('youtube-choose-file'), file = get('youtube-file');
  let session = null, adding = null;
  function note(text, kind = '') {
    feedback.textContent = text;
    feedback.dataset.kind = kind;
  }
  function isCurrent(active) {
    return active && session === active && dialog.open && current(active.target);
  }
  function canAttach(active) {
    return isCurrent(active) && active.target.kind !== 'download' && adding !== active;
  }
  function open() {
    const target = capture();
    if (!target) return;
    session = {target};
    form.reset(); input.removeAttribute('aria-invalid'); provider.removeAttribute('href');
    const downloadOnly = target.kind === 'download';
    get('youtube-local-import').hidden = downloadOnly;
    get('youtube-destination').textContent = downloadOnly ? '' : target.label;
    picker.disabled = file.disabled = downloadOnly;
    note('');
    dialog.showModal(); input.focus();
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (!isCurrent(session)) {note('수업이 바뀌었어요. 현재 수업에서 다시 열어 주세요.', 'error');return;}
    const video = youtubeVideoId(input.value);
    if (!video) {
      input.setAttribute('aria-invalid', 'true');
      note('YouTube 영상 한 개의 링크를 입력해 주세요.', 'error');
      input.focus(); return;
    }
    input.removeAttribute('aria-invalid');
    // Only the validated video ID leaves the player, in a separate tab opened by this submit.
    provider.href = 'https://ytmp3.gl/#' + video + '/mp3';
    provider.click();
    note('새 탭에서 MP3를 저장하세요. 탭이 열리지 않으면 팝업을 허용하고 다시 눌러 주세요.');
  };
  input.oninput = () => {input.removeAttribute('aria-invalid'); provider.removeAttribute('href'); note('');};
  picker.onclick = () => {
    if (!canAttach(session)) return;
    file.value = ''; file.click();
  };
  file.onchange = async () => {
    const active = session, recording = file.files[0];
    if (!recording || !canAttach(active)) return;
    adding = active; picker.disabled = file.disabled = true;
    note('선택한 MP3를 확인하고 있어요.');
    try {
      if (!recording.size || !/\.mp3$/iu.test(recording.name) ||
          !hasMp3Header(new Uint8Array(await recording.slice(0, 10).arrayBuffer())))
        throw new Error('재생할 수 있는 MP3 파일을 선택해 주세요.');
      if (!isCurrent(active)) return;
      await add(recording, active.target, () => isCurrent(active));
      if (session === active && dialog.open) dialog.close();
    } catch (error) {
      if (session === active && dialog.open) note(error.message || 'MP3를 추가하지 못했어요. 다시 선택해 주세요.', 'error');
    } finally {
      if (adding === active) adding = null;
      if (session === active && dialog.open) picker.disabled = file.disabled = false;
    }
  };
  get('youtube-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    session = null; provider.removeAttribute('href'); form.reset();
  });
  return open;
}
