import {readTrackSource} from './library-model.js';

const idPattern = /^[A-Za-z0-9_-]{11}$/u;
const videoExtension = /\.(?:mp4|m4v|mov|webm|mkv|avi|mpeg|mpg)$/iu;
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

function directAddress(text) {
  if (!text) return null;
  try {
    const {sourceUrl} = readTrackSource({sourceUrl:text});
    const address = new URL(sourceUrl);
    // Watch pages and video delivery URLs belong to the external YouTube flow.
    if (/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|googlevideo\.com|ytmp3\.gl)\.?$/iu.test(address.hostname)) return null;
    address.hash = '';
    return address;
  } catch {return null;}
}

async function isRemoteMp3(blob) {
  const head = new Uint8Array(await blob.slice(0,10).arrayBuffer());
  if (!hasMp3Header(head)) return false;
  let offset = 0;
  if (head[0] === 0x49) {
    if (head.subarray(6,10).some(byte => byte > 127)) return false;
    const tagSize = head.subarray(6,10).reduce((size, byte) => size * 128 + byte, 0);
    offset = 10 + tagSize + (head[3] === 4 && (head[5] & 16) ? 10 : 0);
  }
  // An ID3 label alone does not contain audio. Require a complete Layer III frame.
  const frame = new Uint8Array(await blob.slice(offset, offset+4).arrayBuffer());
  if (!hasMp3Header(frame) || frame[0] !== 0xff) return false;
  const version = (frame[1] >> 3) & 3;
  const bitrate = (version === 3 ? [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]
    : [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[frame[2] >> 4];
  const sampleRate = [44100,48000,32000][(frame[2] >> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const frameBytes = Math.floor((version === 3 ? 144000 : 72000) * bitrate / sampleRate) + ((frame[2] >> 1) & 1);
  return bitrate ? blob.size >= offset + frameBytes : blob.size > offset + 4;
}

function mp3Filename(response, address) {
  const disposition = response.headers.get('Content-Disposition') || '';
  const encoded = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/iu)?.[1];
  let name = disposition.match(/filename\s*=\s*"([^"]+)"/iu)?.[1] || '';
  try {if (encoded) name = decodeURIComponent(encoded.trim());} catch { /* Try the ordinary filename. */ }
  if (!name) {
    const last = address.pathname.split('/').pop();
    try {name = decodeURIComponent(last);} catch {name = last;}
  }
  const stem = name.split(/[\\/]/u).pop().replace(/\.mp3$/iu,'').replace(/[\u0000-\u001f\u007f<>:"|?*]/gu,' ').trim().slice(0,180);
  return (stem || '음원') + '.mp3';
}

export function createYouTubeImport({doc, capture, current, add}) {
  const win = doc.defaultView, get = id => doc.getElementById(id);
  const dialog = get('youtube-import-dialog'), form = get('youtube-import-form');
  const input = get('youtube-url'), convert = get('youtube-convert');
  const provider = get('youtube-provider-link'), original = get('youtube-original-file');
  const feedback = get('youtube-status'), picker = get('youtube-choose-file'), file = get('youtube-file');
  const addButton = get('youtube-add'), result = get('youtube-result'), save = get('youtube-save');
  const sourceUrl = get('youtube-source-url'), memo = get('youtube-credit-save');
  let session = null, adding = null, request = null, recording = null, blobUrl = '', memoUrl = '', lastHandoff = -Infinity;

  function note(text,kind='') {feedback.textContent=text; feedback.dataset.kind=kind;}
  function isCurrent(active) {return active && session === active && dialog.open && current(active.target);}
  function controls() {
    const locked = !!request || !!adding, home = session?.target.kind === 'download';
    convert.disabled = locked || !!recording;
    picker.disabled = file.disabled = addButton.disabled = locked || home;
    input.disabled = sourceUrl.disabled = !!adding;
  }
  function clearDownload() {
    request?.abort(); request = null; recording = null;
    if (blobUrl) win.URL.revokeObjectURL(blobUrl);
    blobUrl = ''; save.removeAttribute('href'); result.hidden = true;
    original.removeAttribute('href'); original.hidden = true; controls();
  }
  function clearMemo() {
    if (memoUrl) win.URL.revokeObjectURL(memoUrl);
    memoUrl = ''; memo.href = '#';
  }
  function inferredSource() {
    const video = youtubeVideoId(input.value);
    if (video) return 'https://www.youtube.com/watch?v=' + video;
    const address = directAddress(input.value);
    return address ? address.origin + address.pathname : '';
  }
  function checkedSourceUrl() {
    const value = sourceUrl.value.trim(), video = youtubeVideoId(value);
    try {
      return readTrackSource({sourceUrl:video ? 'https://www.youtube.com/watch?v=' + video : value || inferredSource()}).sourceUrl;
    } catch(error) {
      get('youtube-source-details').open = true;
      sourceUrl.focus();
      note(error.message,'error'); return null;
    }
  }
  function onAddressChange() {
    clearDownload(); clearMemo(); input.removeAttribute('aria-invalid');
    const video = youtubeVideoId(input.value);
    lastHandoff = -Infinity; provider.removeAttribute('href');
    get('youtube-provider-note').hidden = !video;
    convert.textContent = video ? 'YTMP3에서 MP3 받기 (새 탭)' : 'MP3 다운로드';
    sourceUrl.placeholder = inferredSource() || 'https://…'; note('');
  }
  function open() {
    const target = capture();
    if (!target) return;
    session = {target}; adding = null;
    form.reset(); get('youtube-source-details').open = false; onAddressChange();
    const home = target.kind === 'download';
    get('youtube-local-import').hidden = addButton.hidden = home;
    get('youtube-destination').textContent = home ? '' : target.label;
    addButton.textContent = home ? '' : target.label + '에 추가';
    dialog.showModal(); input.focus();
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const active = session;
    if (!isCurrent(active)) {note('수업이 바뀌었어요. 현재 수업에서 다시 열어 주세요.', 'error');return;}
    if (adding || request || recording) return;
    if (checkedSourceUrl() === null) return;
    const video = youtubeVideoId(input.value);
    if (video) {
      const now = performance.now();
      if (now - lastHandoff < 750) return;
      lastHandoff = now;
      provider.href = 'https://ytmp3.gl/#' + video + '/mp3';
      provider.click();
      note('새 탭에서 Download를 눌러 MP3를 저장하세요. 탭이 열리지 않으면 팝업을 허용하고 다시 눌러 주세요.');
      return;
    }
    const address = directAddress(input.value);
    if (!address) {
      input.setAttribute('aria-invalid','true');
      note('YouTube 영상 한 개의 링크 또는 http(s)로 시작하는 MP3 파일 주소를 입력해 주세요.', 'error');
      input.focus(); return;
    }
    if (videoExtension.test(address.pathname)) {
      input.setAttribute('aria-invalid','true'); note('동영상 주소예요. MP3 파일 주소를 입력해 주세요.', 'error');
      input.focus(); return;
    }
    clearDownload();
    const pending = new AbortController();
    request = pending; controls(); note('MP3 파일을 받고 있어요.');
    const valid = () => request === pending && isCurrent(active);
    try {
      let response;
      try {
        response = await win.fetch(address.href,{signal:pending.signal,mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',redirect:'follow'});
      } catch {
        throw new Error('원본을 가져올 수 없어요. 원본 사이트에서 직접 저장하거나 다른 MP3 주소를 입력해 주세요.');
      }
      if (!valid()) return;
      if (!response.ok) throw new Error('원본 사이트에서 파일을 받을 수 없어요. 파일 주소와 접근 권한을 확인해 주세요.');
      const resolved = response.url ? directAddress(response.url) : address;
      if (!resolved) throw new Error('MP3 파일을 제공하는 원본 주소를 입력해 주세요.');
      if (videoExtension.test(resolved.pathname) || /^video\//iu.test(response.headers.get('Content-Type') || '')) {
        response.body?.cancel().catch(() => {});
        note('원본 사이트에서 동영상 파일을 보냈어요. MP3 파일 주소를 확인해 주세요.', 'error'); return;
      }
      const blob = await response.blob();
      if (!valid()) return;
      if (!await isRemoteMp3(blob)) {
        if (valid()) note('이 주소에서 MP3 오디오를 찾지 못했어요. 음원 파일의 직접 주소를 입력해 주세요.', 'error');
        return;
      }
      if (!valid()) return;
      recording = new File([blob], mp3Filename(response,/\.mp3$/iu.test(address.pathname) ? address : resolved), {type:'audio/mpeg'});
      blobUrl = win.URL.createObjectURL(recording);
      save.href = blobUrl; save.download = recording.name; result.hidden = false;
      save.click(); note('MP3가 준비됐어요. 다운로드가 시작되지 않으면 ‘MP3 파일 저장’을 누르세요.');
    } catch(error) {
      if (valid()) {
        original.href = address.href; original.hidden = false; note(error.message || 'MP3를 받을 수 없어요.', 'error');
      }
    } finally {
      if (request === pending) {request = null; controls();}
    }
  };
  input.oninput = onAddressChange;
  sourceUrl.oninput = clearMemo;
  memo.onclick = event => {
    const url = checkedSourceUrl();
    if (url === null) {event.preventDefault();return;}
    try {
      if (!url) throw new Error('출처로 저장할 주소를 먼저 입력해 주세요.');
      clearMemo();
      memoUrl = win.URL.createObjectURL(new Blob([url,'\n'],{type:'text/plain;charset=utf-8'}));
      memo.href = memoUrl; memo.download = (recording ? recording.name.replace(/\.mp3$/iu,'') + ' - ' : '') + '음원 출처.txt';
    } catch(error) {event.preventDefault();note(error.message,'error');}
  };
  function canAdd(active) {
    return isCurrent(active) && active.target.kind !== 'download' && !adding && !request;
  }
  async function attach(track) {
    const active = session;
    if (!track || !canAdd(active)) return;
    const url = checkedSourceUrl();
    if (url === null) return;
    adding = active; controls();
    try {
      note('선택한 MP3를 확인하고 있어요.');
      if (!track.size || !/\.mp3$/iu.test(track.name) || !hasMp3Header(new Uint8Array(await track.slice(0,10).arrayBuffer())))
        throw new Error('재생할 수 있는 MP3 파일을 선택해 주세요.');
      if (!isCurrent(active)) return;
      await add(track,url ? {...active.target,sourceUrl:url} : active.target,() => isCurrent(active));
      if (session === active && dialog.open) dialog.close();
    } catch(error) {
      if (session === active && dialog.open) note(error.message || 'MP3를 추가하지 못했어요.', 'error');
    } finally {
      if (adding === active) {adding = null;controls();}
    }
  }
  addButton.onclick = () => attach(recording);
  picker.onclick = () => {if (canAdd(session)) {file.value = ''; file.click();}};
  file.onchange = () => attach(file.files[0]);
  get('youtube-close').onclick = () => dialog.close();
  dialog.addEventListener('close',() => {
    if (dialog.open) return;
    session = null; clearDownload(); clearMemo(); provider.removeAttribute('href'); form.reset();
  });
  return open;
}
