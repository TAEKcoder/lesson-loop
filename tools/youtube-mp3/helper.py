#!/usr/bin/env python3
"""Local-only Lesson Loop YouTube audio helper. Python 3.10+, standard library."""
import json
import os
from pathlib import Path
import re
import secrets
import shutil
from socketserver import TCPServer
import signal
import subprocess
import tempfile
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
HOST, PORT = '127.0.0.1', 47831
VIDEO = re.compile(r'[A-Za-z0-9_-]{11}', re.ASCII)
JOB_URL = re.compile(r'/api/jobs/([a-f0-9]{32})(/file)?')
MAX_MP3 = 64 * 1024 * 1024
MAX_TEMP = 256 * 1024 * 1024
LIMIT_SECONDS, EXPIRES = 600, 1200
STEPS = {
    'download': '영상에서 음원을 가져오고 있습니다.',
    'encode': '제목과 가수 정보를 담아 MP3로 변환하고 있습니다.',
    'done': 'MP3가 준비됐습니다.',
}


class UserError(Exception):
    def __init__(self, message, status=400):
        self.status = status
        super().__init__(message)


def clean_text(value):
    if not isinstance(value, str):
        return ''
    return ' '.join(''.join(c for c in value if unicodedata.category(c)[0] != 'C').split())[:256]


def file_name(title):
    name = re.sub(r'[<>:"/\\|?*]', ' ', clean_text(title)).strip('. ')
    name = name.encode('utf-8')[:180].decode('utf-8', 'ignore').strip('. ') or 'YouTube'
    if re.fullmatch(r'(?:CON|PRN|AUX|NUL|(?:COM|LPT)\d)(?:\..*)?', name, re.I):
        name = '_' + name
    return name + '.mp3'


def dependencies():
    return {name: shutil.which(name) for name in ('yt-dlp', 'ffmpeg', 'ffprobe', 'deno', 'node')}


def need_tools(tools):
    missing = [name for name in ('yt-dlp', 'ffmpeg', 'ffprobe') if not tools[name]]
    if not tools['deno'] and not tools['node']:
        missing.append('Deno 또는 Node.js')
    if missing:
        raise UserError('실행 도구를 찾지 못했습니다. 설치 안내에서 ' + ', '.join(missing) + ' 설치를 확인하고 도우미를 다시 실행하세요.', 503)


def download_args(video, tools):
    if not isinstance(video, str) or not VIDEO.fullmatch(video):
        raise UserError('YouTube 영상 한 편의 링크를 입력해 주세요.')
    args = [tools['yt-dlp'], '--ignore-config', '--no-cache-dir', '--no-cookies', '--no-cookies-from-browser',
            '--no-plugin-dirs', '--no-remote-components', '--no-playlist', '--quiet', '--no-progress',
            '--socket-timeout', '18', '--retries', '1', '--fragment-retries', '1',
            '--match-filters', '!is_live & duration>0 & duration<=1800', '--max-filesize', '120M',
            '--no-simulate', '--format', 'bestaudio/best', '--output', 'source.%(ext)s',
            '--print-to-file', 'after_move:%(.{id,title,track,artist,creator,uploader})j', 'info.json']
    # yt-dlp enables Deno by default and checks each runtime's supported version.
    # Offer Node too when installed so an outdated Deno cannot mask a working Node.
    if tools['node']:
        args += ['--js-runtimes', 'node']
    return args + ['--', 'https://www.youtube.com/watch?v=' + video]


def encoder_args(source, info, tools):
    title = clean_text(info.get('track')) or clean_text(info.get('title')) or 'YouTube'
    artist = clean_text(info.get('artist')) or clean_text(info.get('creator')) or clean_text(info.get('uploader'))
    args = [tools['ffmpeg'], '-nostdin', '-hide_banner', '-loglevel', 'error', '-n',
            '-protocol_whitelist', 'file,pipe', '-i', source.name, '-map', '0:a:0', '-vn',
            '-map_metadata', '-1', '-map_chapters', '-1', '-c:a', 'libmp3lame', '-q:a', '0',
            '-id3v2_version', '3', '-metadata', 'title=' + title]
    if artist:
        args.extend(['-metadata', 'artist=' + artist])
    return args + ['result.mp3'], file_name(clean_text(info.get('title')) or title)


def external_error(log):
    text = log.lower()
    if any(t in text for t in ['sign in', 'sign-in', 'private video', 'members-only', 'premium', 'age-restricted', 'drm', 'not a bot', 'confirm your age']):
        return 'YouTube에서 로그인이나 접근 권한을 요구해 변환할 수 없습니다. 보유한 음원 파일을 플레이어에 추가하세요.'
    if any(t in text for t in ['429', '403', 'too many requests', 'http error 451', 'not available in your country']):
        return 'YouTube가 이 연결의 다운로드를 허용하지 않았습니다. 공식적으로 받은 음원 파일을 이용해 주세요.'
    if any(t in text for t in ['video unavailable', 'video is not available', 'video has been removed', 'not available anymore']):
        return '공개되지 않았거나 삭제된 영상입니다. 다른 링크를 확인해 주세요.'
    if any(t in text for t in ['requested format is not available', 'no video formats', 'js runtime', 'javascript runtime', 'challenge', 'no such option']):
        return '가져올 수 있는 음원 형식이 없습니다. 설치 안내에 따라 yt-dlp와 Deno를 업데이트하거나 보유한 음원을 추가하세요.'
    if any(t in text for t in ['timed out', 'resolve', 'unable to download', 'network', 'unable to connect', 'ssl', 'certificate']):
        return 'YouTube에 연결할 수 없습니다. 인터넷 연결을 확인하고 잠시 후 다시 시도하세요.'
    return '이 영상의 음원을 가져오지 못했습니다. 링크와 실행 도구 버전을 확인하거나 보유한 음원 파일을 추가하세요.'


def stop_process(proc):
    if proc.poll() is not None:
        return
    try:
        if os.name == 'nt':
            # yt-dlp may have launched FFmpeg or a JavaScript runtime.
            executable = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32' / 'taskkill.exe'
            subprocess.run([str(executable), '/PID', str(proc.pid), '/T', '/F'], timeout=4,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        pass
    if proc.poll() is None:
        proc.kill()
    proc.wait()


def run_command(args, folder, deadline, closing, is_download):
    logpath = folder / 'process.log'
    with logpath.open('wb') as log:
        options = dict(start_new_session=True) if os.name != 'nt' else dict(creationflags=subprocess.CREATE_NO_WINDOW)
        proc = subprocess.Popen(args, cwd=folder, stdin=subprocess.DEVNULL, stdout=log, stderr=log, **options)
        try:
            while proc.poll() is None:
                if closing.wait(0.25) or time.monotonic() >= deadline:
                    raise UserError('변환을 중단했습니다. 10분 안에 처리할 수 있는 영상으로 다시 시도하세요.')
                try:
                    used = sum(p.stat().st_size for p in folder.iterdir() if p.is_file())
                except FileNotFoundError:
                    continue  # yt-dlp renamed a partial download.
                if used > MAX_TEMP or ((folder / 'result.mp3').exists() and (folder / 'result.mp3').stat().st_size > MAX_MP3):
                    raise UserError('파일이 너무 큽니다. 30분 이내, 완성된 MP3가 64 MB 이하인 영상으로 시도해 주세요.')
        finally:
            stop_process(proc)
    if proc.returncode:
        with logpath.open('rb') as log:
            log.seek(max(0, logpath.stat().st_size - 16000))
            message = log.read().decode('utf-8', 'replace')
        raise UserError(external_error(message) if is_download else 'FFmpeg가 이 음원을 MP3로 변환하지 못했습니다. MP3 인코더가 포함된 FFmpeg를 확인하세요.')


def convert(video, folder, report, closing):
    tools = dependencies()
    need_tools(tools)
    deadline = time.monotonic() + LIMIT_SECONDS
    run_command(download_args(video, tools), folder, deadline, closing, True)
    meta = folder / 'info.json'
    sources = [p for p in folder.iterdir() if re.fullmatch(r'source\.[A-Za-z0-9]{1,8}', p.name) and p.is_file() and p.suffix != '.part']
    if not meta.is_file() or meta.stat().st_size > 65536 or len(sources) != 1:
        raise UserError('가져올 수 있는 음원이 없습니다. 라이브 방송, 30분 초과 영상, 큰 파일은 지원하지 않습니다.')
    info = json.loads(meta.read_text(encoding='utf-8'))
    if info.get('id') != video:
        raise UserError('요청한 영상과 받은 정보가 일치하지 않습니다.')
    report('encode')
    args, name = encoder_args(sources[0], info, tools)
    run_command(args, folder, deadline, closing, False)
    out = folder / 'result.mp3'
    if not out.is_file() or not 0 < out.stat().st_size <= MAX_MP3:
        raise UserError('완성된 MP3가 비어 있거나 64 MB를 초과했습니다.')
    return name


class Jobs:
    def __init__(self, converter=convert):
        self.temp = tempfile.TemporaryDirectory(prefix='lesson-loop-mp3-')
        self.converter = converter
        self.items, self.lock = {}, threading.RLock()
        self.closing = threading.Event()
        self.worker = None

    def collect(self):
        with self.lock:
            for key, job in list(self.items.items()):
                if job.get('expiry', float('inf')) <= time.monotonic():
                    self.items.pop(key)
                    shutil.rmtree(Path(self.temp.name) / key, ignore_errors=True)

    def begin(self, video):
        if not isinstance(video, str) or not VIDEO.fullmatch(video):
            raise UserError('YouTube 영상 한 편의 링크를 입력해 주세요.')
        with self.lock:
            self.collect()
            if self.worker and self.worker.is_alive():
                raise UserError('다른 음원을 변환하고 있습니다. 완료된 뒤 다시 시도해 주세요.', 409)
            # Retain recent completed results so opening another job does not immediately lose the last one.
            while len(self.items) >= 3:
                old = min(self.items, key=lambda k: self.items[k]['expiry'])
                self.items.pop(old)
                shutil.rmtree(Path(self.temp.name) / old, ignore_errors=True)
            key = secrets.token_hex(16)
            folder = Path(self.temp.name) / key
            folder.mkdir(mode=0o700)
            self.items[key] = {'stage': 'download', 'message': STEPS['download']}
            self.worker = threading.Thread(target=self._run, args=(key, video, folder), daemon=True)
            self.worker.start()
            return key

    def _run(self, key, video, folder):
        def report(stage):
            with self.lock:
                self.items[key].update(stage=stage, message=STEPS[stage])
        try:
            name = self.converter(video, folder, report, self.closing)
            result = dict(stage='done', message=STEPS['done'], name=name, size=(folder / 'result.mp3').stat().st_size)
        except Exception as exc:
            result = dict(stage='error', message=str(exc) if isinstance(exc, UserError) else '변환을 완료하지 못했습니다. 디스크 여유 공간과 실행 도구 설치를 확인하세요.')
        finally:
            # Never keep source media, flags, processing logs, or metadata after conversion.
            for p in folder.iterdir():
                if p.name != 'result.mp3' or result.get('stage') != 'done':
                    if p.is_dir(): shutil.rmtree(p, ignore_errors=True)
                    else: p.unlink(missing_ok=True)
        with self.lock:
            self.items[key].update(result, expiry=time.monotonic()+EXPIRES)

    def get(self, key):
        with self.lock:
            self.collect()
            job = self.items.get(key)
            if not job:
                raise UserError('임시 파일이 만료되었습니다. 다시 변환해 주세요.', 404)
            return {k: v for k, v in job.items() if k != 'expiry'}

    def open_file(self, key):
        with self.lock:
            job = self.get(key)
            if job['stage'] != 'done':
                raise UserError('아직 MP3가 준비되지 않았습니다.', 409)
            return job, (Path(self.temp.name) / key / 'result.mp3').open('rb')

    def close(self):
        self.closing.set()
        if self.worker: self.worker.join()
        self.temp.cleanup()


class Helper(ThreadingHTTPServer):
    def server_bind(self):
        # The helper binds a numeric loopback address. A reverse DNS lookup here can
        # stall macOS startup before the HTTP service is ready to accept requests.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address

    def __init__(self, port=PORT, converter=convert):
        super().__init__((HOST, port), Handler)
        self.jobs = Jobs(converter)
        self.token = secrets.token_urlsafe(32)
        self.authority = f'{HOST}:{self.server_port}'

    def service_actions(self):
        self.jobs.collect()

    def server_close(self):
        if hasattr(self, 'jobs'):
            self.jobs.close()
        super().server_close()


class Handler(BaseHTTPRequestHandler):
    server_version = 'LessonLoop/1'
    def log_message(self, *args): pass  # do not log video IDs, job tickets or filenames
    def setup(self):
        super().setup()
        self.connection.settimeout(10)
    def headers_for(self, status, typ, size, more=None):
        self.send_response(status)
        for k,v in {
            'Content-Type':typ,'Content-Length':str(size),'Cache-Control':'no-store',
            'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
            'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            'Cross-Origin-Resource-Policy':'same-origin', **(more or {})
        }.items(): self.send_header(k,v)
        self.end_headers()
    def send_bytes(self, status, typ, data):
        self.headers_for(status,typ,len(data))
        self.wfile.write(data)
    def send_json(self, status, obj):
        self.send_bytes(status, 'application/json; charset=utf-8', json.dumps(obj, ensure_ascii=False).encode())
    def check_host(self):
        if self.headers.get_all('Host') != [self.server.authority]:
            raise UserError('도우미의 로컬 주소를 확인해 주세요.', 403)
    def route_get(self):
        self.check_host()
        if self.path == '/':
            html = (HERE/'helper.html').read_bytes().replace(b'__TOKEN__', self.server.token.encode())
            return self.send_bytes(200, 'text/html; charset=utf-8', html)
        assets = {'/helper.js':'text/javascript; charset=utf-8','/helper.css':'text/css; charset=utf-8'}
        if self.path in assets:
            return self.send_bytes(200, assets[self.path], (HERE/self.path[1:]).read_bytes())
        m = JOB_URL.fullmatch(self.path)
        if not m: raise UserError('찾을 수 없는 페이지입니다.', 404)
        if not m[2]: return self.send_json(200, self.server.jobs.get(m[1]))
        job, file = self.server.jobs.open_file(m[1])
        with file:
            self.headers_for(200, 'audio/mpeg', os.fstat(file.fileno()).st_size,
                             {'Content-Disposition':"attachment; filename=\"Lesson-Loop.mp3\"; filename*=UTF-8''"+quote(job['name'], safe='')})
            shutil.copyfileobj(file, self.wfile, length=65536)

    def route_post(self):
        self.check_host()
        if self.path != '/api/jobs': raise UserError('찾을 수 없는 페이지입니다.', 404)
        token = self.headers.get('X-Lesson-Loop-Token', '')
        if (self.headers.get_all('Origin') != ['http://'+self.server.authority] or not token.isascii()
                or not secrets.compare_digest(token, self.server.token)):
            raise UserError('도우미 창에서 다시 시도해 주세요.', 403)
        if self.headers.get_content_type() != 'application/json' or self.headers.get('Transfer-Encoding'):
            raise UserError('요청 형식을 확인해 주세요.', 415)
        lengths = self.headers.get_all('Content-Length') or []
        if len(lengths) != 1 or not re.fullmatch(r'[0-9]{1,4}', lengths[0]) or not 0 < int(lengths[0]) <= 1024:
            raise UserError('입력값이 너무 깁니다.', 413)
        try:
            data = json.loads(self.rfile.read(int(lengths[0])))
        except (UnicodeError, ValueError):
            raise UserError('영상 정보를 읽지 못했습니다.')
        if not isinstance(data, dict) or set(data) != {'video'}:
            raise UserError('영상 정보를 확인해 주세요.')
        return self.send_json(202, {'id': self.server.jobs.begin(data['video'])})

    def handle_route(self, fn):
        try: fn()
        except UserError as exc: self.send_json(exc.status, {'error':str(exc)})
        except (BrokenPipeError, ConnectionResetError, TimeoutError): pass
    def do_GET(self): self.handle_route(self.route_get)
    def do_POST(self): self.handle_route(self.route_post)


def main():
    try: server = Helper()
    except OSError:
        print(f'로컬 주소 {HOST}:{PORT}를 열 수 없습니다. 이미 실행 중인 도우미가 있는지 확인하세요.')
        return 1
    print('Lesson Loop MP3 도우미 · http://'+server.authority, flush=True)
    print('이 창을 열어 둔 채 플레이어에서 YouTube 링크를 추가하세요. 종료하려면 Ctrl+C를 누르세요.', flush=True)
    try: need_tools(dependencies())
    except UserError as exc: print(str(exc), flush=True)
    # launchd sends SIGTERM at logout and when the installed helper is removed.
    # Leave through server_close so any running converter and its temporary files are cleaned up.
    def stop_serving(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop_serving)
    try: server.serve_forever(poll_interval=1)
    except KeyboardInterrupt: pass
    finally: server.server_close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
