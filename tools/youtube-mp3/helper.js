'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const token = document.querySelector('[name=lesson-loop-session]').content;
  const fragment = new URLSearchParams(location.hash.slice(1));
  const request = fragment.get('request'), initial = fragment.get('video');
  const videoId = /^[A-Za-z0-9_-]{11}$/;
  function allowedOrigin(value) {
    try {
      const u = new URL(value);
      if (u.origin !== value || u.username || u.password) return false;
      if (['https://taekcoder.github.io','https://lesson-loop-taek.kt-lee348157.chatgpt.site'].includes(value)) return true;
      return ['http:','https:'].includes(u.protocol) && ['127.0.0.1','localhost','[::1]'].includes(u.hostname);
    } catch { return false; }
  }
  function readVideo(value) {
    let u;
    try { u = new URL(value.trim()); } catch { return null; }
    if (!['http:','https:'].includes(u.protocol) || u.username || u.password || u.port) return null;
    let id;
    if (u.hostname === 'youtu.be') id = u.pathname.slice(1);
    if (['www.youtube.com','youtube.com','m.youtube.com','music.youtube.com'].includes(u.hostname)) {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else id = u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)\/?$/)?.[1];
    }
    return typeof id === 'string' && videoId.test(id) ? id : null;
  }
  const origin = fragment.get('origin'), owner = window.opener;
  const paired = owner && fragment.get('v') === '1' && typeof request === 'string' &&
    /^[A-Za-z0-9_-]{16,128}$/.test(request) && typeof initial === 'string' && videoId.test(initial) && allowedOrigin(origin);
  let job = null, file = null, transferTimer = 0, waiting = false;
  function note(message, error = false) { $('status').textContent = message; $('status').dataset.error = String(error); }
  function ownerOpen() { return paired && !owner.closed; }
  async function reply(response) {
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '도우미 요청에 실패했습니다.');
    return payload;
  }
  if (typeof initial === 'string' && videoId.test(initial)) {
    $('url').value = 'https://www.youtube.com/watch?v=' + initial;
    $('url').readOnly = !!paired;
  }
  if (ownerOpen()) owner.postMessage({type:'lesson-loop:ready', request}, origin);
  $('form').addEventListener('submit', async event => {
    event.preventDefault();
    const video = readVideo($('url').value);
    if (!video || (paired && video !== initial)) return note('YouTube 영상 한 편의 링크를 입력해 주세요.', true);
    if ($('convert').disabled) return;
    $('convert').disabled = true; $('url').disabled = true;
    $('result').hidden = true; $('save').removeAttribute('href'); clearTimeout(transferTimer); waiting = false;
    job = null; file = null;
    note('이 컴퓨터에서 변환을 시작합니다…');
    try {
      const {id} = await reply(await fetch('/api/jobs', {method:'POST',headers:{'Content-Type':'application/json','X-Lesson-Loop-Token':token},body:JSON.stringify({video})}));
      job = id;
      for (;;) {
        await new Promise(resolve => setTimeout(resolve, 750));
        const data = await reply(await fetch('/api/jobs/' + id, {cache:'no-store'}));
        if (data.stage === 'error') throw new Error(data.message);
        note(data.message);
        if (data.stage !== 'done') continue;
        file = data;
        $('name').textContent = data.name;
        $('size').textContent = 'MP3 · ' + (data.size / (1024*1024)).toLocaleString('ko',{maximumFractionDigits:2}) + ' MB';
        $('save').download = data.name; $('save').href = '/api/jobs/' + id + '/file';
        $('send').hidden = !ownerOpen(); $('send').disabled = false; $('send').textContent = '플레이어에 추가';
        $('destination').textContent = ownerOpen()
          ? '연결할 플레이어 · ' + origin + ' · 플레이어에서 선택한 수업이나 준비운동 목록에 추가합니다.'
          : '파일을 저장한 뒤 Lesson Loop에서 해당 선생님이나 준비운동을 열고 파일을 끌어다 놓으세요.';
        $('result').hidden = false; $('save').focus(); break;
      }
    } catch (err) { note(err instanceof TypeError ? '도우미와 연결이 끊겼습니다. 도우미를 켠 뒤 다시 시도하세요.' : err.message, true); }
    finally { $('convert').disabled = false; $('url').disabled = false; }
  });
  $('send').addEventListener('click', async () => {
    if (!file || !job || $('send').disabled) return;
    if (!ownerOpen()) return note('플레이어 창이 닫혔습니다. MP3를 먼저 저장한 뒤 직접 추가하세요.', true);
    const current = job;
    $('send').disabled = true;
    try {
      const response = await fetch('/api/jobs/'+job+'/file', {cache:'no-store'});
      if (!response.ok) { await reply(response); throw new Error('MP3를 읽지 못했습니다.'); }
      const buffer = await response.arrayBuffer();
      if (current !== job || !file) return;
      if (!buffer.byteLength || buffer.byteLength !== file.size || buffer.byteLength > 64*1024*1024) throw new Error('파일 크기를 확인하지 못했습니다.');
      if (!ownerOpen()) throw new Error('플레이어 창을 다시 열고 저장한 MP3를 직접 추가하세요.');
      owner.postMessage({type:'lesson-loop:mp3', request, name:file.name, buffer}, origin, [buffer]);
      waiting = true; note('플레이어에서 음원 연결을 확인하고 있습니다…');
      transferTimer = setTimeout(() => {
        if (waiting) note('플레이어의 곡 목록을 확인해 주세요. 곡이 없으면 MP3를 저장한 뒤 직접 추가할 수 있습니다.');
      }, 20000);
    } catch (err) { if (current===job) { $('send').disabled = false; note(err.message, true); } }
  });
  window.addEventListener('message', e => {
    if (!waiting || !paired || e.origin !== origin || e.source !== owner ||
        e.data?.type !== 'lesson-loop:mp3-result' || e.data.request !== request) return;
    waiting = false; clearTimeout(transferTimer);
    if (e.data.ok === true) { note('플레이어에 음원을 추가했습니다. 컴퓨터에 파일도 보관하려면 MP3 저장을 누르세요.'); $('send').textContent = '플레이어에 추가됨'; }
    else { $('send').disabled = false; note(typeof e.data.reason === 'string' ? e.data.reason : '연결하지 못했습니다. 파일을 저장한 뒤 직접 추가하세요.', true); }
  });
})();
