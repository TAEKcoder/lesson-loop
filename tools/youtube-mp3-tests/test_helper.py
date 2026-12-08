"""Silent local-only checks. No YouTube requests or changes to any user library."""
import concurrent.futures
import http.client
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / 'youtube-mp3' / 'helper.py'
spec = importlib.util.spec_from_file_location('lesson_loop_mp3', SOURCE)
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)
VID = '-one_2THreE'
TOOLS = {k:k for k in ('ffmpeg','ffprobe','yt-dlp','node')}
TOOLS['deno'] = None


class LoopbackStartup(unittest.TestCase):
    def test_startup_without_reverse_dns(self):
        with patch('socket.getfqdn', side_effect=AssertionError('unnecessary DNS lookup')):
            with h.Helper(port=0) as server:
                self.assertEqual(server.server_name, '127.0.0.1')
                self.assertGreater(server.server_port, 0)
                self.assertEqual(server.authority, f'127.0.0.1:{server.server_port}')


class Converter(unittest.TestCase):
    def test_single_public_video(self):
        cmd = h.download_args(VID, TOOLS)
        self.assertEqual(cmd[-2:], ['--', 'https://www.youtube.com/watch?v=' + VID])
        self.assertIn('node', cmd); self.assertIn('--no-playlist', cmd)
        self.assertIn('node', h.download_args(VID, dict(TOOLS, deno='/older/deno')))
        self.assertNotIn('--js-runtimes', h.download_args(VID, dict(TOOLS, deno='deno', node=None)))
        self.assertIn('--ignore-config', cmd); self.assertIn('--no-cookies-from-browser', cmd)
        self.assertIn('!is_live & duration>0 & duration<=1800', cmd)
        for bad in (None,{},12,VID+'?',VID+'\n','https://youtube.com/watch?v='+VID):
            with self.subTest(bad=bad), self.assertRaises(h.UserError): h.download_args(bad, TOOLS)

    def test_filename_is_portable_unicode(self):
        self.assertEqual(h.file_name('준비운동 – 봄'), '준비운동 – 봄.mp3')
        result = h.file_name('../아티스트/<>|곡\u202et명?'+'곡'*150)
        self.assertNotRegex(result,'[<>:"/\\\\|?*\u202e]'); self.assertLess(len(result.encode()), 200)
        self.assertEqual(h.file_name('CON'), '_CON.mp3')

    def test_missing_dependencies_localized(self):
        with self.assertRaisesRegex(h.UserError,'ffmpeg'):
            h.need_tools({k:None for k in TOOLS})
        self.assertIn('로그인', h.external_error('Sign in to confirm your age'))
        self.assertIn('허용하지', h.external_error('HTTP Error 403: Forbidden'))
        self.assertIn('형식', h.external_error('No video formats found'))

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg not installed')
    def test_real_silent_mp3_with_korean_tags_bitrate_and_duration(self):
        # The extractor boundary supplies a silent local WAV, then the actual FFmpeg process
        # encodes it. No sound device is opened and no external host is contacted.
        import wave
        real_run = h.run_command
        stages = []
        def run(args, folder, deadline, closing, is_download):
            if not is_download:
                return real_run(args, folder, deadline, closing, False)
            with wave.open(str(folder/'source.wav'), 'wb') as w:
                w.setparams((1,2,44100,0,'NONE','NONE')); w.writeframes(b'\0\0' * 44100)
            (folder/'info.json').write_text(json.dumps({'id':VID,'title':'도우미 - 수업','track':'수업','artist':'도우미'}),encoding='utf-8')
        tools = dict(TOOLS, ffmpeg=shutil.which('ffmpeg'), ffprobe=shutil.which('ffprobe'))
        with tempfile.TemporaryDirectory() as d, patch.object(h, 'dependencies',return_value=tools), patch.object(h,'run_command',run):
            name = h.convert(VID, Path(d), stages.append, threading.Event())
            self.assertEqual(name, '도우미 - 수업.mp3'); self.assertEqual(stages, ['encode'])
            result = json.loads(subprocess.check_output([tools['ffprobe'],'-v','error','-show_format','-show_streams','-of','json',str(Path(d)/'result.mp3')]))
            self.assertEqual(result['streams'][0]['codec_name'],'mp3')
            self.assertGreater(float(result['format']['duration']), .99)
            self.assertEqual(result['format']['tags']['artist'],'도우미')
            self.assertEqual(result['format']['tags']['title'],'수업')

    def test_temporary_job_limits_and_purge(self):
        hold = threading.Event(); seen = []
        def fake(video,d,report,closing):
            seen.append(video); hold.wait(2); (d/'source.mp4').write_bytes(b'temp'); (d/'result.mp3').write_bytes(b'bytes')
            return 'one.mp3'
        jobs = h.Jobs(fake)
        try:
            key = jobs.begin(VID)
            with self.assertRaisesRegex(h.UserError,'다른 음원'): jobs.begin(VID)
            hold.set(); jobs.worker.join()
            self.assertEqual(jobs.get(key)['stage'],'done')
            self.assertEqual([p.name for p in (Path(jobs.temp.name)/key).iterdir()],['result.mp3'])
            for _ in range(3):
                jobs.begin(VID); jobs.worker.join()
            with self.assertRaises(h.UserError): jobs.get(key)
            self.assertEqual(len(jobs.items),3)
            for job in jobs.items.values(): job['expiry']=0
            jobs.collect(); self.assertEqual(list(Path(jobs.temp.name).iterdir()),[])
        finally: hold.set(); jobs.close()

    def test_error_removes_partials(self):
        def fail(video,d,report,closing):
            (d/'result.mp3').write_bytes(b'incomplete'); raise h.UserError('중단됨')
        jobs=h.Jobs(fail)
        try:
            key=jobs.begin(VID); jobs.worker.join()
            self.assertEqual(jobs.get(key)['stage'],'error')
            self.assertFalse(list((Path(jobs.temp.name)/key).iterdir()))
            with self.assertRaises(h.UserError): jobs.open_file(key)
        finally: jobs.close()


class Service(unittest.TestCase):
    def setUp(self):
        self.converted = []
        def fake(video,d,report,closing):
            self.converted.append(video)
            (d/'result.mp3').write_bytes(b'ID3-test')
            return '연습.mp3'
        self.s = h.Helper(0, fake)
        self.thread = threading.Thread(target=self.s.serve_forever, kwargs={'poll_interval':.02}, daemon=True)
        self.thread.start()
        self.auth={'Origin':'http://'+self.s.authority,'X-Lesson-Loop-Token':self.s.token,'Content-Type':'application/json'}

    def tearDown(self):
        self.s.shutdown(); self.thread.join(2); self.s.server_close()

    def request(self, method, path, headers=None, body=None):
        c = http.client.HTTPConnection(h.HOST, self.s.server_port, timeout=2)
        try:
            c.request(method,path,body,headers or {})
            r=c.getresponse(); return r.status,dict(r.getheaders()),r.read()
        finally: c.close()

    def test_opening_and_polling_do_not_start_conversion(self):
        status,headers,body = self.request('GET','/')
        self.assertEqual(status,200); self.assertIn(self.s.token.encode(),body)
        self.assertIn("frame-ancestors 'none'",headers['Content-Security-Policy'])
        self.assertNotIn('Access-Control-Allow-Origin',headers)
        self.assertEqual(self.request('GET','/api/jobs')[0],404)
        self.assertEqual(self.request('GET','/api/jobs/'+'a'*32)[0],404)
        self.assertEqual(self.request('GET','/../helper.py')[0],404)
        self.assertEqual(self.request('GET','/',{'Host':'localhost.invalid'})[0],403)
        self.assertEqual(self.converted,[])

    def test_only_submit_from_helper_ui(self):
        good=json.dumps({'video':VID})
        for over in ({'Origin':'https://taekcoder.github.io'},{'Origin':'null'},
                     {'Host':'example.com'},{'X-Lesson-Loop-Token':'no'},
                     {'Content-Type':'text/plain'}):
            with self.subTest(over=over):
                self.assertIn(self.request('POST','/api/jobs',self.auth|over,good)[0],(403,415))
        for data in ({'video':'x'}, {'video':VID,'file':'result.mp3'}, {'video':False}, []):
            self.assertEqual(self.request('POST','/api/jobs',self.auth,json.dumps(data))[0],400)
        self.assertEqual(self.request('POST','/api/jobs',self.auth,b'x'*1025)[0],413)
        self.assertEqual(self.converted,[])

    def test_save_and_import_return_identical_bytes(self):
        s,_,b=self.request('POST','/api/jobs',self.auth,json.dumps({'video':VID}))
        self.assertEqual(s,202); path='/api/jobs/'+json.loads(b)['id']; self.s.jobs.worker.join()
        s,_,status=self.request('GET',path); self.assertEqual(s,200); data=json.loads(status)
        self.assertEqual(data['name'],'연습.mp3'); self.assertEqual(data['size'],8)
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(lambda _:self.request('GET',path+'/file'),range(2)))
        for s,headers,body in results:
            self.assertEqual(s,200);self.assertEqual(body,b'ID3-test')
            self.assertIn("filename*=UTF-8''%",headers['Content-Disposition']); self.assertEqual(headers['Content-Type'],'audio/mpeg')
        self.assertEqual(self.converted,[VID])


if __name__=='__main__':
    unittest.main()
