"""Run the shipped Windows installer, login command and removal silently in Windows CI."""
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
from unittest.mock import patch
import urllib.request
import zipfile

from package_youtube_mp3 import check_archive


def test_dependency_install(module):
    """Verify the missing-tool path selects exactly its official WinGet package."""
    found = {'winget.exe': r'C:\winget.exe', 'node': r'C:\bin\node.exe',
             'ffmpeg': r'C:\bin\ffmpeg.exe', 'ffprobe': r'C:\bin\ffprobe.exe'}
    def install(args):
        assert args[1:7] == ['install', '--source', 'winget', '--id', 'yt-dlp.yt-dlp', '--exact']
        found['yt-dlp'] = r'C:\bin\yt-dlp.exe'
        return subprocess.CompletedProcess(args, 0)
    with (patch.object(module, 'refresh_tools_path'), patch.object(module.shutil, 'which', side_effect=found.get),
          patch.object(module, 'js_compatible', side_effect=lambda name: name == 'node'),
          patch.object(module.subprocess, 'run', side_effect=install) as winget):
        assert module.prepare_tools() == [r'C:\bin']
        module.prepare_tools()
        assert winget.call_count == 1


def check_windows():
    import winreg
    shell = os.environ['COMSPEC']
    with tempfile.TemporaryDirectory(prefix='Lesson Loop ') as temp:
        extracted = Path(temp) / 'MP3 도우미'
        extracted.mkdir()
        with zipfile.ZipFile(check_archive()) as archive:
            archive.extractall(extracted)
        source = extracted/'install_windows.py'
        spec = importlib.util.spec_from_file_location('installer', source)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        test_dependency_install(module)

        # The CI agent's installed conversions are irrelevant for this test. Supply
        # discoverable tools so this smoke test never changes shared software.
        tool_bin = Path(temp)/'available'
        tool_bin.mkdir()
        for name, version in [('yt-dlp','2026.12.06'), ('ffmpeg','8.0'), ('ffprobe','8.0'), ('deno','deno 2.4.0')]:
            (tool_bin/(name+'.cmd')).write_bytes(('@echo '+version+'\r\n').encode('ascii'))
        local = Path(temp)/'윈도우 사용자'
        os.environ['LOCALAPPDATA'] = str(local)
        env = dict(os.environ, PATH=str(tool_bin)+os.pathsep+os.environ['PATH'], PYTHONUTF8='1')
        installed = local/'Lesson Loop'/'MP3 Helper'
        assert module.startup_value() is None
        def run(name, success=True):
            with (Path(temp)/'setup.log').open('wb') as log:
                proc = subprocess.run([shell, '/d', '/c', '.\\'+name], cwd=extracted, env=env,
                                      stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, timeout=80)
            if (proc.returncode == 0) != success:
                raise AssertionError((Path(temp)/'setup.log').read_text(encoding='utf-8', errors='replace'))
        try:
            # An unrelated listener must survive a failed install. Provide an immediate
            # 404 response rather than making the installer wait for an HTTP timeout.
            from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
            import threading
            class OtherProgram(BaseHTTPRequestHandler):
                def do_GET(self): self.send_error(404)
                def log_message(self, *args): pass
            with ThreadingHTTPServer(module.ADDRESS, OtherProgram) as other:
                threading.Thread(target=other.serve_forever, daemon=True).start()
                try:
                    run('Install-Windows.cmd', success=False)
                    with socket.create_connection(module.ADDRESS, timeout=1): pass
                    assert module.startup_value() is None
                finally: other.shutdown()
            run('Install-Windows.cmd')
            record = json.loads((installed/'installation.json').read_text(encoding='utf-8'))
            assert module.running(record) and module.helper_ready()
            assert module.startup_value() == record['command']
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, module.RUN_KEY) as key:
                assert winreg.QueryValueEx(key, module.RUN_NAME)[1] == winreg.REG_EXPAND_SZ
            assert 'pythonw.exe' in record['command'].lower()
            assert (installed/'helper.js').read_bytes() == (extracted/'helper.js').read_bytes()
            run('Install-Windows.cmd')
            assert record == json.loads((installed/'installation.json').read_text(encoding='utf-8'))
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open('http://127.0.0.1:47831/', timeout=3) as answer:
                doc = answer.read().decode()
            assert re.search(r'name="lesson-loop-session" content="[0-9a-zA-Z_\-]{20,}"', doc)
            # Execute the actual registered command with the same expansion Windows
            # applies at sign-in, after the initially spawned worker has exited.
            module.stop_own(record)
            subprocess.Popen(os.path.expandvars(record['command']), cwd=Path(temp), env=env,
                             creationflags=subprocess.CREATE_NO_WINDOW)
            for _ in range(70):
                if module.running(record) and module.helper_ready():
                    break
                time.sleep(.1)
            assert module.running(record) and module.helper_ready()
            keep = installed/'수업곡.mp3'
            keep.write_bytes(b'user file')
            run('Remove-Windows.cmd')
            assert module.startup_value() is None and not module.running(record)
            assert not module.on_port() and keep.read_bytes() == b'user file'
            assert not (installed/'helper.py').exists()
            print('Windows ZIP installation, ready state, rerun, sign-in command, scoped removal and user file retention passed.')
        finally:
            if (installed/'installation.json').exists():
                run('Remove-Windows.cmd')


if __name__ == '__main__':
    if os.name != 'nt':
        sys.exit('This check uses a Windows sign-in and command processor.')
    # Match the shipped .cmd's -X utf8 even on English-language CI hosts.
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    check_windows()
