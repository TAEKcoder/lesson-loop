"""Run the actual macOS ZIP install/remove cycle in a disposable GitHub-hosted session."""
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile
import time
from urllib import request
from zipfile import ZipFile

from package_youtube_mp3 import check_archive

LABEL = 'io.github.taekcoder.lesson-loop.mp3-helper'
JOB = f'gui/{os.getuid()}/{LABEL}' if sys.platform == 'darwin' else ''


def agent_pid():
    state = subprocess.run(['/bin/launchctl', 'print', JOB], capture_output=True, text=True)
    if state.returncode != 0:
        return None
    match = re.search(r'^\s*pid = (\d+)$', state.stdout, re.M)
    if not match:
        raise RuntimeError('The loaded agent has no PID. ' + state.stdout)
    return int(match[1])


def main():
    if sys.platform != 'darwin' or os.environ.get('GITHUB_ACTIONS') != 'true':
        sys.exit('Run this login-item test only on a disposable GitHub-hosted Mac.')
    if agent_pid() is not None:
        raise RuntimeError('Another MP3 helper is already registered in the test session.')
    opener = request.build_opener(request.ProxyHandler({}))
    # Put the disposable login home on the same kind of volume as an installed user's home.
    with tempfile.TemporaryDirectory(dir=Path.home(), prefix='Lesson Loop Mac ') as workspace:
        base = Path(workspace)
        home = base / '테스트 계정'
        home.mkdir()
        files = base / '도우미 압축 해제'
        with ZipFile(check_archive()) as archive:
            archive.extractall(files)
            for info in archive.infolist():
                (files / info.filename).chmod(info.external_attr >> 16 & 0o777)

        support = home / 'Library/Application Support/Lesson Loop/MP3 도우미'
        bins = support / 'runtime/bin'
        bins.mkdir(parents=True)
        (bins / 'python3').symlink_to(sys.executable)
        # This test exercises launchd, the running HTTP service and cleanup. No download or playback is needed.
        tools = {'yt-dlp': '2026.12.06', 'ffmpeg': 'ffmpeg version 8', 'ffprobe': 'ffprobe version 8',
                 'deno': 'deno 2.4.0'}
        for tool, version in tools.items():
            exe = bins / tool
            exe.write_text(f'#!/bin/sh\necho "{version}"\n')
            exe.chmod(0o700)
        env = dict(os.environ, HOME=str(home))
        installer = files / 'Install-macOS.command'
        uninstaller = files / 'Remove-macOS.command'
        plist = home / 'Library/LaunchAgents' / (LABEL + '.plist')
        try:
            for attempt in range(2):
                subprocess.run([installer], env=env, check=True, timeout=60)
                pid = agent_pid()
                assert pid is not None
                if attempt:
                    assert pid == first, 'Running the installer twice should reuse the service.'
                else:
                    first = pid
                args = plistlib.loads(plist.read_bytes())
                assert args['RunAtLoad'] and Path(args['ProgramArguments'][-1]).is_file()
                with opener.open('http://127.0.0.1:47831/', timeout=4) as response:
                    assert 'MP3 변환 · Lesson Loop' in response.read().decode()
            # Simulate launchd loading the saved login item again after the original ZIP has gone.
            files.rename(base / '이동한 원본')
            subprocess.run(['/bin/launchctl', 'bootout', JOB], check=True)
            for _ in range(40):
                if agent_pid() is None:
                    break
                time.sleep(.1)
            subprocess.run(['/bin/launchctl', 'bootstrap', f'gui/{os.getuid()}', str(plist)], check=True)
            for _ in range(40):
                try:
                    with opener.open('http://127.0.0.1:47831/', timeout=1) as response:
                        if response.status == 200:
                            break
                except OSError:
                    pass
                time.sleep(.25)
            else:
                raise RuntimeError('The login item did not resume without its original ZIP.')
            uninstaller = support / 'service/Remove-macOS.command'
            subprocess.run([uninstaller], env=env, check=True, timeout=30)
            assert agent_pid() is None and not plist.exists()
            assert (bins / 'yt-dlp').exists()
            print('macOS installer registered, reused, relaunched, and removed the isolated login item.')
        except Exception:
            # Cleanup removes the service log. Preserve startup diagnostics in the CI job first.
            state = subprocess.run(['/bin/launchctl', 'print', JOB], capture_output=True, text=True)
            for line in state.stdout.splitlines():
                if line.strip().startswith(('state =', 'pid =', 'last exit code =', 'last terminating signal =')):
                    print(line.strip(), flush=True)
            pid = re.search(r'^\s*pid = (\d+)$', state.stdout, re.M)
            if pid:
                subprocess.run(['/bin/ps', '-p', pid[1], '-o', 'pid,ppid,state,etime,comm'])
                subprocess.run(['/usr/sbin/lsof', '-nP', '-a', '-p', pid[1], '-iTCP:47831', '-Fn'])
                # On a stalled startup, identify the blocking call before finally stops the agent.
                sample = base / 'startup-sample.txt'
                subprocess.run(['/usr/bin/sample', pid[1], '1', '-file', str(sample)],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
                if sample.exists():
                    stack = sample.read_text(errors='replace').split('Call graph:', 1)[-1]
                    print('Startup stack:', stack[:3200], flush=True)
            try:
                with opener.open('http://127.0.0.1:47831/', timeout=2) as response:
                    print('Loopback HTTP status:', response.status, flush=True)
            except OSError as network_error:
                print('Loopback HTTP check:', network_error, flush=True)
            service_log = support / 'service/helper.log'
            if service_log.is_file():
                print(service_log.read_text(errors='replace')[-4000:], flush=True)
            raise
        finally:
            if plist.exists():
                fallback = support / 'service/Remove-macOS.command'
                if fallback.is_file():
                    subprocess.run([fallback], env=env, timeout=30, check=False)


if __name__ == '__main__':
    main()
