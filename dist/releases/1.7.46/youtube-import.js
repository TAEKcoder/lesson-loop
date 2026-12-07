import {createMp3Service, mp3ServiceOrigin} from './mp3-service.js';

// The remote player never requests media from YouTube. One explicitly opened loopback
// window may hand back its result; a downloaded file can also be picked without an opener.
const helperOrigin = 'http://127.0.0.1:47831';
const usedHelperKey = 'lesson-loop.youtube-helper-connected';
const maxBytes = 64 * 1024 * 1024;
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
function showPlatformInstaller(navigator, link, filename) {
  const platform = navigator?.userAgentData?.platform || navigator?.platform || '';
  if (/^Win/i.test(platform)) {
    link.textContent = 'Windows용 도우미 설치 파일 받기';
    filename.textContent = 'Install-Windows.cmd';
  } else if (/^Mac/i.test(platform) && !(navigator.maxTouchPoints > 1)) {
    link.textContent = 'Mac용 도우미 설치 파일 받기';
    filename.textContent = 'Install-macOS.command';
  }
}
export function isHelperReply(event, attempt) {
  return !!attempt && event.origin === helperOrigin && event.source === attempt.popup &&
    !!event.data && event.data.request === attempt.request;
}
export function readHelperMp3(data) {
  const invalid = () => new Error('MP3 파일을 확인할 수 없습니다. 변환 도우미에서 MP3를 다시 저장해 주세요.');
  if (data?.type !== 'lesson-loop:mp3' || typeof data.name !== 'string' ||
      !(data.buffer instanceof ArrayBuffer) || !data.buffer.byteLength || data.buffer.byteLength > maxBytes ||
      !hasMp3Header(new Uint8Array(data.buffer, 0, Math.min(10, data.buffer.byteLength)))) throw invalid();
  const name = data.name.normalize('NFC');
  if (name.length > 255 || /[\u0000-\u001f\u007f/\\]/u.test(name) || !/[^.\s]\.mp3$/iu.test(name)) throw invalid();
  return new File([data.buffer], name, {type:'audio/mpeg'});
}

export function createYouTubeImport({doc, capture, current, add}) {
  const win = doc.defaultView, get = id => doc.getElementById(id);
  const dialog = get('youtube-import-dialog'), form = get('youtube-import-form'), input = get('youtube-url');
  const feedback = get('youtube-status'), submit = get('youtube-launch'), file = get('youtube-file');
  const picker = get('youtube-choose-file'), setup = get('youtube-setup');
  showPlatformInstaller(win.navigator, get('youtube-install'), get('youtube-installer-name'));
  let usedHelper = false;
  try { usedHelper = win.localStorage.getItem(usedHelperKey) === '1'; }
  catch { /* File and private windows can still remember the connection for this visit. */ }
  const service = createMp3Service(win);
  const convertButton = get('youtube-convert'), result = get('youtube-result'), saveLink = get('youtube-save');
  const addButton = get('youtube-add'), settings = get('youtube-server-settings');
  const serverField = get('youtube-server-url'), codeField = get('youtube-access-code'), codeRow = get('youtube-code-field');
  let session, attempt, timer, adding, operation, recording, resultUrl, configRequest, endpoint = '';
  const note = (text,kind='') => {feedback.textContent=text; feedback.dataset.kind=kind;};
  function forgetAttempt() {win.clearInterval(timer); timer=null; attempt=null;}
  function fileAck(ticket,ok,reason) {
    try {ticket?.popup.postMessage({type:'lesson-loop:mp3-result',request:ticket.request,ok,reason},helperOrigin);}
    catch { /* The local MP3 can still be saved if the helper window was closed. */ }
  }
  function isCurrent(target) {return !!target && session === target && dialog.open && current(target);}
  function canAttach(target) {return !!target && target.kind !== 'download';}
  function lock(locked) {
    for (const item of [submit, input, convertButton, serverField, codeField, get('youtube-server-save')]) item.disabled = locked;
    addButton.disabled = picker.disabled = file.disabled = locked || !canAttach(session);
  }
  function clearResult() {
    operation?.abort(); operation = null;
    if (resultUrl) win.URL.revokeObjectURL(resultUrl);
    resultUrl = null; recording = null;
    result.hidden = true; saveLink.removeAttribute('href');
  }
  function selectEndpoint(origin) {
    endpoint = origin; serverField.value = origin; codeField.value = service.codeFor(origin) || '';
    codeRow.hidden = !origin;
  }
  function stopConfig() {configRequest?.abort(); configRequest = null;}
  async function loadEndpoint(target) {
    stopConfig();
    const request = new AbortController();
    configRequest = request;
    const timeout = setTimeout(() => request.abort(), 5000);
    try {
      const origin = await service.defaultOrigin(request.signal);
      if (configRequest !== request || !isCurrent(target)) return;
      selectEndpoint(origin);
      if (!origin) note('변환 서버 연결 필요 · 서버 주소를 설정해 주세요.');
      else if (!codeField.value) note('수업 코드를 입력한 뒤 변환을 시작하세요.');
      else note('');
    } finally {clearTimeout(timeout);}
  }
  function open(options) {
    const target = capture();
    if (!target) return;
    session = target;
    forgetAttempt(); clearResult(); form.reset(); input.removeAttribute('aria-invalid'); lock(false); setup.open = !usedHelper;
    get('youtube-alternatives').open = win.location.protocol === 'file:';
    settings.open = options?.connectionSettings === true;
    selectEndpoint('');
    const allowAttachment = canAttach(target);
    get('youtube-add-description').hidden = addButton.hidden = picker.hidden = !allowAttachment;
    get('youtube-destination').textContent = allowAttachment ? target.label : '';
    submit.textContent='이 컴퓨터의 도우미 열기';
    addButton.textContent = allowAttachment ? target.label + '에 추가' : '';
    note(''); dialog.showModal();
    // Move focus on open only. Discovering the configured server must not interrupt typing.
    (settings.open ? serverField : input).focus();
    void loadEndpoint(target);
  }
  async function attach(target,recording,ticket,keepDownload=false) {
    if (!canAttach(target)) {fileAck(ticket,false,'홈에서는 MP3 파일을 저장할 수 있어요.');return;}
    if (!isCurrent(target)) throw new Error('선택한 수업이 바뀌었습니다. 추가할 곡 목록에서 다시 열어 주세요.');
    if (adding===target) return;
    adding=target; forgetAttempt(); lock(true); note('곡을 확인하고 이 기기에 저장하고 있어요.');
    try {
      await add(recording,target,() => isCurrent(target));
      fileAck(ticket,true);
      if (session===target && dialog.open) {
        if (keepDownload) {
          session = capture() || target;
          lock(false); addButton.disabled = true; addButton.textContent = '목록에 추가됨';
          note('곡 목록에 추가했습니다. MP3 파일도 저장할 수 있어요.');
        } else dialog.close();
      }
    } catch (error) {
      fileAck(ticket,false,error.message);
      if (session===target && dialog.open) {
        if(ticket&&current(target))attempt=ticket;
        lock(false); note(error.message || '음원을 추가하지 못했어요. 저장된 MP3를 선택해 다시 시도하세요.','error');
      }
    } finally {if(adding===target)adding=null;}
  }
  function validVideo() {
    const video = youtubeVideoId(input.value);
    if (!video) {
      input.setAttribute('aria-invalid','true');
      note('영상 한 개의 YouTube 링크를 입력해 주세요. 채널이나 재생목록 주소는 사용할 수 없어요.','error');
      input.focus();
    }
    return video;
  }
  submit.onclick = () => {
    const target=session, video=validVideo();
    if (!target || !isCurrent(target)) {note('목록이 변경됐습니다. 창을 닫고 다시 선택해 주세요.','error');return;}
    if (!video) return;
    stopConfig(); clearResult(); forgetAttempt();
    const request=Array.from(win.crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    // An unpaired helper still pre-fills the video and offers its local file download.
    const allowAttachment = canAttach(target);
    const fragment=new URLSearchParams(allowAttachment
      ? {v:'1',video,request,origin:win.location.protocol === 'file:' ? 'null' : win.location.origin}
      : {video});
    // Preserve an opener only for this fixed, local application. All messages are pinned to its window, origin and request.
    let popup;
    try {popup=win.open(helperOrigin+'/#'+fragment,'_blank','popup,width=620,height=680');} catch { /* popup settings */ }
    if (!popup) {note('도우미 창이 차단됐어요. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.','error');return;}
    submit.textContent='도우미 다시 열기';
    if (!allowAttachment) {
      note('도우미 창에서 변환한 뒤 ‘컴퓨터에 MP3 저장’을 누르세요.'); return;
    }
    attempt={popup,request,target,ready:false};
    const started=Date.now();
    if (win.location.protocol==='file:') {
      note('오프라인 파일로 연 플레이어예요. 도우미 창에서 MP3를 저장한 뒤 아래 ‘저장한 MP3 선택’으로 추가하세요.');
      return;
    }
    note('도우미 창에서 변환을 시작하세요. 이 창은 곡이 연결될 때까지 열어 두세요.');
    timer=win.setInterval(()=>{
      if (!attempt) return;
      if (popup.closed) {forgetAttempt();note('도우미와 연결이 끊겼어요. 저장한 MP3를 선택하거나 도우미를 다시 여세요.');}
      else if (!attempt.ready && Date.now()-started>=4500) {
        win.clearInterval(timer); timer=null;
        setup.open=true;
        note('도우미 연결을 기다리고 있어요. 처음이라면 아래 설치를 마친 뒤 ‘도우미 다시 열기’를 누르세요.');
      }
    },800);
  };
  serverField.oninput = () => {
    stopConfig(); clearResult();
    codeField.value = ''; codeRow.hidden = true; note('주소 저장을 누르면 이 변환 서버를 사용합니다.');
  };
  get('youtube-server-save').onclick = () => {
    const address = serverField.value.trim();
    if (!address) {
      stopConfig(); clearResult(); service.setOrigin(''); selectEndpoint(''); settings.open=false;
      void loadEndpoint(session); return;
    }
    const origin = mp3ServiceOrigin(address);
    if (!origin) {note('경로가 없는 HTTPS 서버 주소를 입력해 주세요.','error'); serverField.focus(); return;}
    stopConfig(); clearResult(); service.setOrigin(origin); selectEndpoint(origin);
    settings.open = false; note('서버 주소를 저장했습니다. 수업 코드를 입력하세요.'); codeField.focus();
  };
  serverField.onkeydown = event => {
    if (event.key === 'Enter') {event.preventDefault(); get('youtube-server-save').click();}
  };
  codeField.oninput = () => {clearResult(); note('');};
  form.onsubmit = async event => {
    event.preventDefault();
    const target = session;
    if (!isCurrent(target) || operation || adding === target) return;
    const video = validVideo();
    if (!video) return;
    if (!endpoint || mp3ServiceOrigin(serverField.value) !== endpoint) {
      settings.open = true; serverField.focus(); note('변환 서버 연결 필요 · 서버 주소를 입력하고 저장해 주세요.','error'); return;
    }
    const code = codeField.value.trim();
    if (!code) {codeRow.hidden=false; codeField.focus(); note('수업 코드를 입력해 주세요.','error'); return;}
    stopConfig(); forgetAttempt(); clearResult();
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 12 * 60 * 1000);
    operation = request; lock(true); note('변환 서버에 연결하고 있습니다…');
    const currentRequest = () => operation === request && isCurrent(target);
    try {
      const mp3 = await service.convert({origin:endpoint, code, video, signal:request.signal,
        update:message=>{if (currentRequest()) note(message);}});
      if (!currentRequest()) return;
      const header = new Uint8Array(await mp3.slice(0,10).arrayBuffer());
      if (!currentRequest()) return;
      if (!hasMp3Header(header)) throw new Error('받은 파일에서 MP3 오디오를 확인할 수 없습니다.');
      recording = mp3;
      if (canAttach(target)) addButton.textContent = target.label + '에 추가';
      resultUrl = win.URL.createObjectURL(mp3);
      saveLink.href = resultUrl; saveLink.download = mp3.name;
      get('youtube-result-name').textContent = mp3.name;
      result.hidden = false;
      note(canAttach(target) ? 'MP3가 준비됐습니다. 파일을 저장하거나 곡 목록에 추가하세요.' : 'MP3가 준비됐습니다. 파일 저장을 누르세요.');
      saveLink.focus();
    } catch (error) {
      if (currentRequest()) note(request.signal.aborted ? '응답 시간이 초과되었습니다. 다시 시도해 주세요.' : error.message,'error');
    } finally {
      clearTimeout(timeout);
      if (operation === request) {operation = null; if (session === target) lock(false);}
    }
  };
  addButton.onclick = () => {if (recording && !addButton.disabled && isCurrent(session)) void attach(session, recording, null, true);};
  win.addEventListener('message',event=>{
    const ticket=attempt;
    if (!isHelperReply(event,ticket)) return;
    if (event.data.type === 'lesson-loop:ready') {
      ticket.ready=true;
      setup.open=false;
      if (!usedHelper) {
        usedHelper=true;
        try { win.localStorage.setItem(usedHelperKey,'1'); } catch { /* In-memory state is enough here. */ }
      }
      note('도우미가 연결됐어요. 도우미 창에서 변환한 뒤 MP3를 저장하고 플레이어로 보내세요.');return;
    }
    if (event.data.type !== 'lesson-loop:mp3') return;
    if (!isCurrent(ticket.target)) {fileAck(ticket,false,'선택한 목록이 바뀌었습니다.');forgetAttempt();return;}
    try {void attach(ticket.target,readHelperMp3(event.data),ticket);}
    catch(error){fileAck(ticket,false,error.message);note(error.message,'error');}
  });
  input.oninput = () => {input.removeAttribute('aria-invalid');if (attempt) forgetAttempt(); clearResult(); note('');};
  picker.onclick = () => {if(canAttach(session)){file.value='';file.click();}};
  file.onchange = async() => {
    const recording=file.files[0],target=session;
    if (!recording || !canAttach(target)) return;
    try {
      if (!recording.size || recording.size>maxBytes || !/\.mp3$/iu.test(recording.name) ||
          !hasMp3Header(new Uint8Array(await recording.slice(0,10).arrayBuffer())))
        throw new Error('64 MB 이하의 MP3 파일을 선택해 주세요.');
      await attach(target,recording,null);
    } catch(error){if(session===target)note(error.message,'error');}
  };
  get('youtube-close').onclick = () => dialog.close();
  dialog.addEventListener('close',()=>{if(dialog.open)return; forgetAttempt(); stopConfig(); clearResult(); codeField.value=''; session=null;});
  return open;
}
