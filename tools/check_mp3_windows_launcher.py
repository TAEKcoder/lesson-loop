"""Windows CI smoke of the exact ZIP and its .cmd, without fetching/playing audio."""
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

from package_youtube_mp3 import check_archive

if __name__ == '__main__':
    if os.name != 'nt':
        raise SystemExit('This smoke test exercises the native Windows command processor.')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with tempfile.TemporaryDirectory(prefix='Lesson Loop ') as temp:
        extracted = Path(temp) / 'MP3 도우미'
        extracted.mkdir()
        with zipfile.ZipFile(check_archive()) as archive:
            archive.extractall(extracted)
        shell = os.environ['COMSPEC']
        with (Path(temp) / 'start.log').open('wb') as log:
            proc = subprocess.Popen([shell, '/d', '/c', 'Start-Windows.cmd'], cwd=extracted,
                                    stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
        try:
            for _ in range(80):
                if proc.poll() is not None:
                    raise RuntimeError((Path(temp)/'start.log').read_text(encoding='utf-8', errors='replace'))
                try:
                    with opener.open('http://127.0.0.1:47831/', timeout=2) as response:
                        doc = response.read().decode()
                    break
                except urllib.error.URLError:
                    time.sleep(.25)
            else:
                raise TimeoutError('The extracted Windows launcher did not open the helper.')
            assert re.search(r'name="lesson-loop-session" content="[0-9a-zA-Z_\-]{20,}"', doc)
            assert 'MP3 변환 · Lesson Loop' in doc
            with opener.open('http://127.0.0.1:47831/helper.js', timeout=3) as response:
                assert response.read() == (extracted/'helper.js').read_bytes()
            print('Windows .cmd opened the extracted Korean-path helper and served the packaged UI.')
        finally:
            if proc.poll() is None:
                subprocess.run(['taskkill.exe', '/PID', str(proc.pid), '/T', '/F'], check=False,
                               stdout=subprocess.DEVNULL)
                proc.wait(timeout=10)
