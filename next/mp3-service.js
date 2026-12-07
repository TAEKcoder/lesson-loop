// Send only the canonical video ID to the service explicitly chosen by this classroom.
const endpointKey = 'lesson-loop.mp3-service.origin';
const sessionKey = 'lesson-loop.mp3-service.session';
const maxMp3 = 64 * 1024 * 1024;

export function mp3ServiceOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch {}
  return '';
}

function readStore(win, name, key) {
  try { return win[name].getItem(key) || ''; } catch { return ''; }
}

function putStore(win, name, key, value) {
  try { if (value) win[name].setItem(key, value); else win[name].removeItem(key); } catch {}
}

function waitForNextPoll(signal, delay = 1000) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, delay);
    function stop() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', stop, {once:true});
  });
}

async function jsonMessage(response) {
  try { return await response.json(); }
  catch { throw new Error('변환 서버의 응답을 읽지 못했습니다. 서버 주소를 확인해 주세요.'); }
}

async function mp3File(response, state, signal) {
  const size = state.size;
  if (!Number.isSafeInteger(size) || size < 4 || size > maxMp3) throw new Error('MP3 파일 크기가 지원 범위를 벗어났습니다.');
  const name = state.name;
  if (typeof name !== 'string' || name.length > 255 || /[\u0000-\u001f\u007f/\\]/u.test(name) ||
      !/[^.\s]\.mp3$/iu.test(name)) throw new Error('변환 서버에서 MP3 파일 이름을 확인할 수 없습니다.');
  const advertised = response.headers.get('Content-Length');
  if (advertised !== null && Number(advertised) !== size) throw new Error('MP3 다운로드 크기가 일치하지 않습니다.');
  if (!response.body) throw new Error('변환 서버가 빈 파일을 반환했습니다.');
  const reader = response.body.getReader(), parts = [];
  let length = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const {done, value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > size) throw new Error('MP3 다운로드 크기가 일치하지 않습니다.');
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  if (length !== size) throw new Error('다운로드가 중단되었습니다. 다시 시도해 주세요.');
  return new File(parts, name.normalize('NFC'), {type:'audio/mpeg'});
}

export function createMp3Service(win) {
  let session = {};
  try { session = JSON.parse(readStore(win, 'sessionStorage', sessionKey)) || {}; } catch {}
  let override = mp3ServiceOrigin(readStore(win, 'localStorage', endpointKey));

  async function defaultOrigin(signal) {
    if (override || !['http:', 'https:'].includes(win.location.protocol) || !win.fetch || !win.location.href) return override;
    try {
      const config = new URL('../../mp3-service.json', win.location.href);
      const response = await win.fetch(config, {credentials:'same-origin', redirect:'error', cache:'no-store', signal});
      if (!response.ok) return '';
      return mp3ServiceOrigin((await response.json()).endpoint);
    } catch { return ''; }
  }
  function codeFor(origin) { return origin && session.origin === origin ? session.code : ''; }
  function saveCode(origin, code) {
    session = code ? {origin, code} : {};
    putStore(win, 'sessionStorage', sessionKey, code ? JSON.stringify(session) : '');
  }
  function setOrigin(origin) {
    override = origin;
    putStore(win, 'localStorage', endpointKey, origin);
    if (origin !== session.origin) saveCode(origin, '');
  }
  async function convert({origin, code, video, signal, update}) {
    if (!origin || origin !== mp3ServiceOrigin(origin)) throw new Error('HTTPS 변환 서버 주소를 확인해 주세요.');
    if (!/^[\x21-\x7e]{1,512}$/u.test(code)) throw new Error('수업 코드를 확인해 주세요.');
    if (!/^[A-Za-z0-9_-]{11}$/u.test(video)) throw new Error('영상 링크를 확인해 주세요.');
    async function request(path, {method='GET', data, authenticated=true}={}) {
      const headers = authenticated ? {Authorization:'Bearer ' + code} : {};
      if (data) headers['Content-Type']='application/json';
      let response;
      try {
        response = await win.fetch(origin + path, {method, headers, body:data && JSON.stringify(data),
          signal, credentials:'omit', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer'});
      } catch (error) {
        if (signal.aborted) throw error;
        const offline = new Error('변환 서버에 연결할 수 없습니다. 서버 주소와 인터넷 연결을 확인해 주세요.');
        offline.temporary = method === 'GET';
        throw offline;
      }
      if (response.ok) return response;
      if ([502,503,504].includes(response.status) && method === 'GET') {
        const error = new Error('변환 서버가 준비 중입니다. 잠시 후 다시 시도해 주세요.');
        error.temporary = true;
        throw error;
      }
      if ([401,403].includes(response.status)) throw new Error('수업 코드를 확인해 주세요. 이 서버에 접근할 수 없습니다.');
      if ([409,429].includes(response.status)) throw new Error('변환 서버가 사용 중입니다. 잠시 후 다시 시도해 주세요.');
      if (response.status===404) throw new Error('변환 서버 또는 작업을 찾을 수 없습니다.');
      throw new Error('변환 서버가 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
    // Free hosts may wake slowly. Retrying reads is safe; submitting a job is not retried.
    async function readWithGrace(path, authenticated) {
      const deadline = Date.now() + 90_000;
      for (;;) {
        try { return await jsonMessage(await request(path, {authenticated})); }
        catch (error) {
          if (!error.temporary || Date.now() >= deadline) throw error;
          update('변환 서버 응답을 기다리고 있어요. 첫 연결은 약 1분 걸릴 수 있습니다.');
          await waitForNextPoll(signal, 3000);
        }
      }
    }
    const health = await readWithGrace('/healthz', false);
    if (!(health.ok === true && health.service === 'lesson-loop-mp3' && health.version === 1))
      throw new Error('Lesson Loop 변환 서버 주소를 확인해 주세요.');
    update('영상을 가져오고 있습니다…');
    const job = await jsonMessage(await request('/jobs', {method:'POST', data:{video}}));
    if (!/^[a-f0-9]{32}$/u.test(job?.id || '')) throw new Error('변환 작업을 확인할 수 없습니다.');
    saveCode(origin, code);
    const path = '/jobs/' + job.id;
    for (;;) {
      const state = await readWithGrace(path, true);
      if (state.stage === 'done') {
        update('완성된 MP3 파일을 받고 있습니다…');
        return mp3File(await request(path + '/file'), state, signal);
      }
      if (state.stage === 'error') throw new Error(typeof state.message === 'string' ? state.message.slice(0,400) : '영상 변환에 실패했습니다.');
      if (!['download','encode'].includes(state.stage)) throw new Error('변환 상태를 읽지 못했습니다.');
      update(state.stage === 'encode' ? 'MP3로 변환하고 있습니다…' : '영상을 가져오고 있습니다…');
      await waitForNextPoll(signal);
    }
  }
  return {defaultOrigin, codeFor, setOrigin, convert};
}
