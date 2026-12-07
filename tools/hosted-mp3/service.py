"""Private, single-classroom HTTP adapter for the existing Lesson Loop converter."""
import atexit
import hmac
import importlib.util
import json
import os
import re
import threading
from http import HTTPStatus
from pathlib import Path
from urllib.parse import quote, urlsplit
from wsgiref.util import FileWrapper

module = importlib.util.spec_from_file_location(
    'lesson_loop_converter', Path(__file__).resolve().parents[1] / 'youtube-mp3' / 'helper.py'
)
helper = importlib.util.module_from_spec(module)
module.loader.exec_module(helper)

PLAYER_ORIGINS = {'https://taekcoder.github.io', 'https://lesson-loop-taek.kt-lee348157.chatgpt.site'}
JOB_PATH = re.compile(r'/jobs/([a-f0-9]{32})(/file)?')


def allowed_origins(extra):
    origins = PLAYER_ORIGINS.copy()
    for origin in filter(None, (item.strip() for item in extra.split(','))):
        parts = urlsplit(origin)
        local = parts.scheme == 'http' and parts.hostname in ('localhost', '127.0.0.1', '::1')
        if (not (parts.scheme == 'https' or local) or not parts.hostname or parts.username is not None
                or '*' in origin or origin != f'{parts.scheme}://{parts.netloc}'):
            raise ValueError('LESSON_LOOP_ALLOWED_ORIGINS requires exact HTTPS origins or loopback origins')
        origins.add(origin)
    return origins


def json_response(start, headers, status, data):
    body = json.dumps(data, ensure_ascii=False).encode('utf-8')
    start(f'{status} {HTTPStatus(status).phrase}', headers + [
        ('Content-Type', 'application/json; charset=utf-8'), ('Content-Length', str(len(body)))
    ])
    return [body]


def request_video(env):
    if env.get('CONTENT_TYPE', '').partition(';')[0].strip().lower() != 'application/json':
        raise helper.UserError('JSON 형식으로 영상을 지정해 주세요.', 415)
    length = env.get('CONTENT_LENGTH', '')
    if not re.fullmatch(r'[0-9]{1,4}', length) or int(length) > 1024:
        raise helper.UserError('요청 크기를 확인해 주세요.', 413)
    try:
        data = json.loads(env['wsgi.input'].read(int(length)).decode('utf-8'))
    except (UnicodeError, ValueError):
        raise helper.UserError('영상 정보를 읽을 수 없습니다.') from None
    if not isinstance(data, dict) or set(data) != {'video'}:
        raise helper.UserError('YouTube 영상 한 편을 지정해 주세요.')
    return data['video']


class Service:
    def __init__(self, code, origins, jobs):
        if not re.fullmatch(r'[\x21-\x7e]{20,256}', code):
            raise ValueError('Set LESSON_LOOP_ACCESS_CODE to a private 20–256 character ASCII token')
        self.authorization = ('Bearer ' + code).encode('ascii')
        self.origins = origins
        self.jobs = jobs

    def __call__(self, env, start):
        method, path = env.get('REQUEST_METHOD'), env.get('PATH_INFO')
        origin = env.get('HTTP_ORIGIN', '')
        headers = [('Cache-Control', 'no-store'), ('Vary', 'Origin'), ('X-Content-Type-Options', 'nosniff')]
        try:
            if origin:
                if origin not in self.origins:
                    raise helper.UserError('이 플레이어 주소는 연결할 수 없습니다.', 403)
                headers.append(('Access-Control-Allow-Origin', origin))
            job = JOB_PATH.fullmatch(path)
            if path not in ('/healthz', '/jobs') and not job:
                raise helper.UserError('주소를 확인해 주세요.', 404)
            allowed = 'POST' if path == '/jobs' else 'GET'
            headers.append(('Allow', allowed + ', OPTIONS'))
            if method == 'OPTIONS':
                headers.extend([('Access-Control-Allow-Methods', allowed),
                                ('Access-Control-Allow-Headers', 'Authorization, Content-Type'),
                                ('Access-Control-Max-Age', '600')])
                start('204 No Content', headers)
                return []
            if method != allowed:
                raise helper.UserError('지원하지 않는 요청입니다.', 405)
            if path == '/healthz':
                return json_response(start, headers, 200, {'ok': True, 'service': 'lesson-loop-mp3', 'version': 1})
            supplied = env.get('HTTP_AUTHORIZATION', '').encode('latin1')
            if len(supplied) > 263 or not hmac.compare_digest(supplied, self.authorization):
                headers.append(('WWW-Authenticate', 'Bearer realm="Lesson Loop"'))
                raise helper.UserError('교실 연결 코드를 확인해 주세요.', 401)
            if path == '/jobs':
                key = self.jobs.begin(request_video(env))
                return json_response(start, headers, 202, {'id': key})
            if not job[2]:
                return json_response(start, headers, 200, self.jobs.get(job[1]))
            meta, stream = self.jobs.open_file(job[1])
            headers.extend([('Content-Type', 'audio/mpeg'), ('Content-Length', str(meta['size'])),
                            ('Content-Disposition', "attachment; filename=\"Lesson Loop.mp3\"; filename*=UTF-8''"
                             + quote(meta['name'], safe=''))])
            start('200 OK', headers)
            return env.get('wsgi.file_wrapper', FileWrapper)(stream, 128 * 1024)
        except helper.UserError as error:
            return json_response(start, headers, error.status, {'error': str(error)})


def create_app():
    origins = allowed_origins(os.environ.get('LESSON_LOOP_ALLOWED_ORIGINS', ''))
    helper.need_tools(helper.dependencies())
    jobs = helper.Jobs()
    try:
        app = Service(os.environ.get('LESSON_LOOP_ACCESS_CODE', ''), origins, jobs)
    except Exception:
        jobs.close()
        raise

    def clean_expired():
        while not jobs.closing.wait(30):
            jobs.collect()

    threading.Thread(target=clean_expired, name='mp3-expiry', daemon=True).start()
    atexit.register(jobs.close)
    return app
