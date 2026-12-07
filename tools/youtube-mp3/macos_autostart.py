"""Install Lesson Loop's local MP3 helper as a per-user macOS LaunchAgent."""
import http.client
import os
import plistlib
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import suppress
from pathlib import Path

LABEL = 'io.github.taekcoder.lesson-loop.mp3-helper'
HERE = Path(__file__).resolve().parent
ROOT = Path.home() / 'Library/Application Support/Lesson Loop/MP3 도우미'
SERVICE = ROOT / 'service'
MARK = SERVICE / '.lesson-loop-owner'
AGENT = Path.home() / 'Library/LaunchAgents' / (LABEL + '.plist')
DOMAIN = f'gui/{os.getuid()}'
JOB = f'{DOMAIN}/{LABEL}'
FILES = ('helper.py', 'helper.html', 'helper.css', 'helper.js', 'README.txt',
         'macos_autostart.py', 'Install-macOS.command', 'Remove-macOS.command')
PORT = 47831


def command(args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, errors='replace', timeout=15)


def tool_version(name):
    path = shutil.which(name)
    if not path:
        return ''
    flag = '-version' if name in ('ffmpeg', 'ffprobe') else '--version'
    try:
        proc = command([path, flag])
    except (OSError, subprocess.TimeoutExpired):
        return ''
    return proc.stdout.splitlines()[0] if proc.returncode == 0 and proc.stdout else ''


def js_compatible():
    # yt-dlp runs Deno 2.3+ or Node 22+. Prefer a supported Deno if both are available.
    version = re.search(r'deno (\d+)\.(\d+)', tool_version('deno'))
    if shutil.which('deno'):
        return bool(version and tuple(map(int, version.groups())) >= (2, 3))
    version = re.match(r'v(\d+)', tool_version('node'))
    return bool(version and int(version[1]) >= 22)


def missing_formulae():
    missing = []
    if not tool_version('yt-dlp'):
        missing.append('yt-dlp')
    if not tool_version('ffmpeg') or not tool_version('ffprobe'):
        missing.append('ffmpeg')
    if not js_compatible():
        missing.append('deno')
    return missing


def prepare_tools():
    missing = missing_formulae()
    if not missing:
        return
    brew = shutil.which('brew')
    if not brew:
        raise ValueError('Homebrew를 설치한 뒤 Install-macOS.command를 다시 여세요.\n'
                         '공식 설치 안내  https://brew.sh/ko/\n필요한 도구  ' + ', '.join(missing))
    print('필요한 변환 도구를 설치합니다. ' + ', '.join(missing), flush=True)
    subprocess.run([brew, 'install', *missing], check=True)
    missing = missing_formulae()
    if missing:
        raise ValueError('설치 후에도 실행되지 않는 도구가 있습니다. ' + ', '.join(missing))


def agent_config():
    # Finder, Terminal and CI can supply different PATH values. Retain only the actual tool
    # locations so future logins work independently of the launching terminal.
    directories = [str(Path(sys.executable).parent)]
    for name in ('yt-dlp', 'ffmpeg', 'ffprobe', 'deno', 'node'):
        executable = shutil.which(name)
        if executable:
            directories.append(str(Path(executable).parent))
    directories.extend(('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'))
    service_path = os.pathsep.join(dict.fromkeys(directories))
    return {
        'Label': LABEL,
        'ProgramArguments': [sys.executable, '-I', '-X', 'utf8', '-u', str(SERVICE / 'helper.py')],
        'EnvironmentVariables': {'PATH': service_path},
        'RunAtLoad': True,
        'ProcessType': 'Background',
        'StandardOutPath': str(SERVICE / 'helper.log'),
        'StandardErrorPath': str(SERVICE / 'helper.log'),
    }


def existing_plist():
    if AGENT.is_symlink():
        raise ValueError('같은 이름의 연결된 로그인 항목이 있습니다. 설치 경로를 확인해 주세요.')
    if not AGENT.exists():
        return None
    config = plistlib.loads(AGENT.read_bytes())
    if (config.get('Label') != LABEL or
            config.get('ProgramArguments', [])[-1:] != [str(SERVICE / 'helper.py')]):
        raise ValueError('같은 이름의 다른 로그인 항목이 있습니다. 설치 경로를 확인해 주세요.')
    return config


def registered_job():
    state = command(['/bin/launchctl', 'print', JOB])
    if state.returncode != 0:
        return None
    path = re.search(r'^\s*path = (.+)$', state.stdout, re.M)
    if not path or os.path.realpath(path[1]) != os.path.realpath(AGENT):
        raise ValueError('같은 이름을 사용하는 다른 로그인 항목이 실행 중입니다.')
    pid = re.search(r'^\s*pid = (\d+)$', state.stdout, re.M)
    return int(pid[1]) if pid else 0


def listening():
    with suppress(OSError), socket.create_connection(('127.0.0.1', PORT), timeout=0.5):
        return True
    return False


def ready():
    pid = registered_job()
    if not pid:
        return False
    listener = command(['/usr/sbin/lsof', '-nP', '-a', '-p', str(pid), f'-iTCP:{PORT}', '-sTCP:LISTEN', '-Fn'])
    if f'n127.0.0.1:{PORT}' not in listener.stdout.splitlines():
        return False
    connection = http.client.HTTPConnection('127.0.0.1', PORT, timeout=1)
    try:
        connection.request('GET', '/')
        response = connection.getresponse()
        return (response.status == 200 and response.getheader('Server', '').startswith('LessonLoop/')
                and b'name="lesson-loop-session"' in response.read(16384))
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def verify_directory():
    if SERVICE.is_symlink() or MARK.is_symlink():
        raise ValueError('자동 실행 도우미의 저장 경로를 확인해 주세요.')
    if SERVICE.exists() and (not MARK.is_file() or MARK.read_text() != LABEL):
        raise ValueError('같은 위치에 기존 폴더가 있습니다. 설치 경로를 확인해 주세요.')


def atomic_write(path, content, mode=0o600):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
        tmp = Path(file.name)
        try:
            file.write(content)
            file.flush()
            tmp.chmod(mode)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def stop_owned():
    if registered_job() is not None:
        subprocess.run(['/bin/launchctl', 'bootout', JOB], check=True)
        for _ in range(40):
            if registered_job() is None:
                return
            time.sleep(.1)
        raise ValueError('기존 도우미가 종료 중입니다. 잠시 뒤 다시 실행해 주세요.')


def install():
    verify_directory()
    current = existing_plist()
    loaded = registered_job()
    if listening() and not ready():
        raise ValueError('다른 창이 47831번 포트를 사용 중입니다. 기존 MP3 도우미 창을 닫고 설치 파일을 다시 여세요.')
    prepare_tools()
    config = agent_config()
    sources = {name: (HERE / name).read_bytes() for name in FILES}
    unchanged = current == config and all((SERVICE / name).is_file() and (SERVICE / name).read_bytes() == data
                                          for name, data in sources.items())
    if unchanged and ready():
        return
    if loaded is not None:
        stop_owned()
    SERVICE.mkdir(parents=True, exist_ok=True)
    atomic_write(MARK, LABEL.encode())
    for name, data in sources.items():
        atomic_write(SERVICE / name, data, 0o700 if name.endswith('.command') else 0o600)
    AGENT.parent.mkdir(parents=True, exist_ok=True)
    atomic_write(AGENT, plistlib.dumps(config))
    subprocess.run(['/bin/launchctl', 'enable', JOB], check=True)
    subprocess.run(['/bin/launchctl', 'bootstrap', DOMAIN, str(AGENT)], check=True)
    for _ in range(30):
        if ready():
            return
        time.sleep(.25)
    raise ValueError('도우미 응답을 기다리는 중입니다. 실행 기록을 확인한 뒤 설치 파일을 다시 여세요.\n' + str(SERVICE / 'helper.log'))


def remove():
    verify_directory()
    existing_plist()
    stop_owned()
    AGENT.unlink(missing_ok=True)
    if SERVICE.exists():
        for name in (*FILES, MARK.name, 'helper.log'):
            (SERVICE / name).unlink(missing_ok=True)
        with suppress(OSError):
            SERVICE.rmdir()


if __name__ == '__main__':
    os.umask(0o077)
    try:
        if sys.platform != 'darwin':
            raise ValueError('이 설치 파일은 macOS에서 실행해 주세요.')
        if sys.argv[1:] == ['install']:
            install()
            print('설치 완료 · MP3 도우미가 실행 중입니다. 다음 로그인부터 자동으로 시작합니다.')
            print('Lesson Loop에서 YouTube 링크를 넣으세요.')
        elif sys.argv[1:] == ['remove']:
            remove()
            print('MP3 도우미를 종료하고 로그인 자동 실행을 해제했습니다.')
        else:
            raise ValueError('설치 또는 제거 파일로 실행해 주세요.')
    except (OSError, subprocess.SubprocessError, ValueError, plistlib.InvalidFileException) as exc:
        sys.exit('MP3 도우미 · ' + str(exc))
