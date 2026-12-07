"""Exercise the browser's HTTP contract on a private, ephemeral loopback listener."""
import http.client
import json
from pathlib import Path
import secrets
import shutil
import subprocess
import threading
import time
import unittest
from urllib.parse import quote
from wsgiref.simple_server import make_server, WSGIRequestHandler

import service


class QuietRequests(WSGIRequestHandler):
    def log_message(self, *args):
        pass


class HostedDownload(unittest.TestCase):
    origin = 'https://taekcoder.github.io'
    video = 'abcdefghijk'

    def setUp(self):
        self.code = secrets.token_urlsafe(32)
        self.finish = threading.Event()

        def convert(video, path, report, closing):
            report('encode')
            if not self.finish.wait(5):
                raise RuntimeError('test conversion timeout')
            subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
                            '-i', 'anullsrc=r=44100', '-t', '0.15', '-c:a', 'libmp3lame',
                            str(path / 'result.mp3')], check=True)
            return '수업 음악.mp3'

        self.jobs = service.helper.Jobs(convert)
        self.addCleanup(self.jobs.close)
        self.addCleanup(self.finish.set)
        app = service.Service(self.code, service.allowed_origins(''), self.jobs)
        self.server = make_server('127.0.0.1', 0, app, handler_class=QuietRequests)
        self.addCleanup(self.server.server_close)
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.02})
        self.thread.start()
        self.addCleanup(self.thread.join)
        self.addCleanup(self.server.shutdown)

    def api(self, path, method='GET', body=None, origin=None, code=None):
        headers = {'Origin': self.origin if origin is None else origin}
        if code is None:
            headers['Authorization'] = 'Bearer ' + self.code
        elif code:
            headers['Authorization'] = 'Bearer ' + code
        if body is not None:
            headers['Content-Type'] = 'application/json'
        client = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        try:
            client.request(method, path, body=None if body is None else json.dumps(body), headers=headers)
            response = client.getresponse()
            return response.status, response.headers, response.read()
        finally:
            client.close()

    def test_access_and_validation(self):
        self.assertEqual(self.api('/healthz', code='')[0], 200)
        for path, method in [('/jobs', 'POST'), ('/jobs/'+'f'*32, 'GET'), ('/jobs/'+'f'*32+'/file', 'GET')]:
            self.assertEqual(self.api(path, method, code='')[0], 401)
        self.assertEqual(self.api('/jobs', 'POST', {'video': self.video}, code='wrong')[0], 401)
        status, headers, _ = self.api('/jobs', 'OPTIONS', code='')
        self.assertEqual(status, 204)
        self.assertEqual(headers['Access-Control-Allow-Origin'], self.origin)
        self.assertIn('Authorization', headers['Access-Control-Allow-Headers'])
        status, headers, _ = self.api('/jobs', 'POST', {'video': self.video}, origin='https://another.example')
        self.assertEqual(status, 403)
        self.assertIsNone(headers['Access-Control-Allow-Origin'])
        self.assertEqual(self.api('/jobs', 'POST', {'video': 'https://example.org'})[0], 400)
        self.assertEqual(self.api('/jobs', 'POST', {'video': self.video, 'other': 1})[0], 400)
        self.assertEqual(self.api('/jobs', 'GET')[0], 405)
        self.assertEqual(self.jobs.items, {})

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg required')
    def test_actual_file_download_and_expiry(self):
        status, _, body = self.api('/jobs', 'POST', {'video': self.video})
        self.assertEqual(status, 202)
        key = json.loads(body)['id']
        self.assertRegex(key, '^[0-9a-f]{32}$')
        path = '/jobs/' + key
        self.assertEqual(self.api(path+'/file')[0], 409)
        self.assertEqual(self.api('/jobs', 'POST', {'video': self.video})[0], 409)
        self.finish.set()
        self.jobs.worker.join(5)
        status, _, body = self.api(path)
        meta = json.loads(body)
        self.assertEqual((status, meta['stage'], meta['name']), (200, 'done', '수업 음악.mp3'))
        status, headers, audio = self.api(path+'/file')
        self.assertEqual(status, 200)
        self.assertEqual(headers['Content-Type'], 'audio/mpeg')
        self.assertIn(quote(meta['name']), headers['Content-Disposition'])
        self.assertEqual(len(audio), meta['size'])
        self.assertEqual(audio, (Path(self.jobs.temp.name)/key/'result.mp3').read_bytes())
        codec = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name',
                                         '-of', 'csv=p=0', '-i', 'pipe:0'], input=audio)
        self.assertEqual(codec.strip(), b'mp3')
        self.jobs.items[key]['expiry'] = time.monotonic() - 1
        self.assertEqual(self.api(path+'/file')[0], 404)

    def test_origin_configuration(self):
        self.assertIn('http://127.0.0.1:8081', service.allowed_origins('http://127.0.0.1:8081'))
        for origin in ('https://*.example', 'http://nonlocal.example', self.origin+'/any', 'https://a@b.com'):
            with self.assertRaises(ValueError):
                service.allowed_origins(origin)


if __name__ == '__main__':
    unittest.main()
