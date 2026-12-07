"""Install, run at sign-in, and remove the current user's Lesson Loop helper."""
import contextlib
import ctypes
from ctypes import wintypes
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import winreg

SOURCE = Path(__file__).resolve().parent
APP = (Path(os.environ['LOCALAPPDATA']) / 'Lesson Loop' / 'MP3 Helper').resolve()
RECORD = APP / 'installation.json'
FILES = ('helper.py', 'helper.html', 'helper.css', 'helper.js', 'install_windows.py',
         'Install-Windows.cmd', 'Remove-Windows.cmd', 'README.txt')
RUN_KEY = r'Software\Microsoft\Windows\CurrentVersion\Run'
RUN_NAME = 'Lesson Loop MP3 Helper'
ADDRESS = ('127.0.0.1', 47831)
NO_WINDOW = subprocess.CREATE_NO_WINDOW
os.environ['NoDefaultCurrentDirectoryInExePath'] = '1'
kernel = ctypes.WinDLL('kernel32', use_last_error=True)

def api(name, result, *args):
    fn = getattr(kernel, name)
    fn.argtypes, fn.restype = args, result
    return fn

create_event = api('CreateEventW', wintypes.HANDLE, wintypes.LPVOID, wintypes.BOOL, wintypes.BOOL, wintypes.LPCWSTR)
open_event = api('OpenEventW', wintypes.HANDLE, wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR)
signal_event = api('SetEvent', wintypes.BOOL, wintypes.HANDLE)
wait_event = api('WaitForSingleObject', wintypes.DWORD, wintypes.HANDLE, wintypes.DWORD)
close_handle = api('CloseHandle', wintypes.BOOL, wintypes.HANDLE)
create_mutex = api('CreateMutexW', wintypes.HANDLE, wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)


@contextlib.contextmanager
def setup_lock():
    ctypes.set_last_error(0)
    handle = create_mutex(None, False, r'Local\LessonLoop.MP3.Setup')
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
            raise ValueError('다른 설치 창이 열려 있습니다. 작업이 끝난 뒤 다시 시도하세요.')
        yield
    finally:
        close_handle(handle)


def on_port():
    with socket.socket() as sock:
        sock.settimeout(0.4)
        return sock.connect_ex(ADDRESS) == 0


def helper_ready():
    url = 'http://127.0.0.1:47831/'
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(url, timeout=1) as response:
            return b'name="lesson-loop-session"' in response.read(16384)
    except OSError:
        return False


def event_name(record):
    return 'Local\\LessonLoop.MP3.Stop.' + record['id']


def running(record, stop=False):
    handle = open_event(2, False, event_name(record))  # EVENT_MODIFY_STATE
    if not handle:
        return False
    try:
        if stop and not signal_event(handle):
            raise ctypes.WinError(ctypes.get_last_error())
        return True
    finally:
        close_handle(handle)


def stop_own(record):
    if not running(record, stop=True):
        return
    for _ in range(120):
        if not running(record):
            return
        time.sleep(.1)
    raise ValueError('처리 중인 변환을 종료하고 있습니다. 잠시 후 다시 시도하세요.')


def read_record():
    if not RECORD.exists():
        if APP.is_dir() and any(APP.iterdir()):
            raise ValueError(f'설치 위치에 기존 파일이 있습니다. 폴더를 확인하세요. {APP}')
        return None
    info = json.loads(RECORD.read_text(encoding='utf-8'))
    if (info.get('app') != 'lesson-loop-mp3' or not re.fullmatch(r'[a-f0-9]{32}', info.get('id', ''))
            or not isinstance(info.get('tools'), list) or not isinstance(info.get('command'), str)):
        raise ValueError('기존 설치 정보를 확인할 수 없습니다.')
    return info


def registry_path(hive, key):
    try:
        with winreg.OpenKey(hive, key) as opened:
            return os.path.expandvars(winreg.QueryValueEx(opened, 'Path')[0]).split(os.pathsep)
    except FileNotFoundError:
        return []


def refresh_tools_path():
    paths = [str(Path(sys.executable).parent), str(Path(os.environ['LOCALAPPDATA']) / 'Microsoft/WinGet/Links'),
             str(Path(os.environ['LOCALAPPDATA']) / 'Microsoft/WindowsApps')]
    paths.extend(registry_path(winreg.HKEY_CURRENT_USER, 'Environment'))
    paths.extend(registry_path(winreg.HKEY_LOCAL_MACHINE, r'SYSTEM\CurrentControlSet\Control\Session Manager\Environment'))
    paths.extend(os.environ.get('PATH', '').split(os.pathsep))
    os.environ['PATH'] = os.pathsep.join(dict.fromkeys(p for p in paths if p and os.path.isabs(p)))


def js_compatible(name):
    command = shutil.which(name)
    if not command:
        return False
    try:
        result = subprocess.run([command, '--version'], capture_output=True, timeout=10, check=True)
    except (OSError, subprocess.SubprocessError):
        return False
    match = re.search(rb'(\d+)\.(\d+)', result.stdout)
    return bool(match and tuple(map(int, match.groups())) >= ((2, 3) if name == 'deno' else (22, 0)))


def prepare_tools():
    refresh_tools_path()
    groups = [('yt-dlp.yt-dlp', lambda: shutil.which('yt-dlp')),
              ('Gyan.FFmpeg', lambda: shutil.which('ffmpeg') and shutil.which('ffprobe')),
              ('DenoLand.Deno', lambda: js_compatible('deno') or js_compatible('node'))]
    for package, available in groups:
        if available():
            continue
        winget = shutil.which('winget.exe')
        if not winget:
            raise ValueError('Microsoft Store에서 앱 설치 관리자를 설치하거나 업데이트한 뒤 다시 실행하세요.')
        print(f'{package} 설치 중…', flush=True)
        result = subprocess.run([winget, 'install', '--source', 'winget', '--id', package, '--exact',
                                 '--accept-source-agreements', '--accept-package-agreements'])
        refresh_tools_path()
        if not available():
            raise ValueError(f'{package} 실행 파일을 찾지 못했습니다. ({result.returncode}) 설치 창을 닫고 다시 실행하세요.')
    names = ['yt-dlp', 'ffmpeg', 'ffprobe', 'deno' if js_compatible('deno') else 'node']
    return list(dict.fromkeys(str(Path(shutil.which(n)).parent) for n in names))


def startup_value():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
            return winreg.QueryValueEx(key, RUN_NAME)[0]
    except FileNotFoundError:
        return None


def startup_command(pythonw):
    # Keep long user profile names out of the 260-character Windows Run entry.
    local = os.environ['LOCALAPPDATA']
    interpreter = str(pythonw)
    if interpreter.casefold().startswith((local + '\\').casefold()):
        interpreter = '%LOCALAPPDATA%' + interpreter[len(local):]
    script = r'%LOCALAPPDATA%\Lesson Loop\MP3 Helper\install_windows.py'
    command = subprocess.list2cmdline([interpreter, '-I', '-B', '-X', 'utf8', script, 'serve'])
    if not command.startswith('"') and interpreter.startswith('%'):
        command = '"' + interpreter + '"' + command[len(interpreter):]
    if len(command) > 260:
        raise ValueError('Windows 자동 시작에 사용할 Python 경로가 너무 깁니다. 기본 설치 위치의 Python으로 다시 실행하세요.')
    return command


def install(previous):
    current = startup_value()
    if current is not None and (not previous or current != previous['command']):
        raise ValueError('같은 이름의 시작 프로그램이 이미 있습니다. 작업 관리자의 시작 앱을 확인하세요.')
    owns_port = previous and running(previous)
    legacy = on_port() and not owns_port
    if legacy and not helper_ready():
        raise ValueError('다른 프로그램이 47831 포트를 사용 중입니다. 종료한 뒤 다시 실행하세요.')
    for name in FILES:
        if not (SOURCE / name).is_file():
            raise ValueError('ZIP 전체의 압축을 푼 뒤 설치 파일을 여세요.')
    pythonw = Path(sys.executable).with_name('pythonw.exe')
    if not pythonw.is_file():
        raise ValueError('현재 Python에서 pythonw.exe를 찾지 못했습니다. 일반 Windows Python 설치를 확인하세요.')
    command = startup_command(pythonw)
    tools = prepare_tools()
    record = dict(app='lesson-loop-mp3', id=previous['id'] if previous else secrets.token_hex(16),
                  tools=tools, command=command)
    changed = record != previous or any(not (APP/name).is_file() or (SOURCE/name).read_bytes() != (APP/name).read_bytes() for name in FILES)
    if changed and previous:
        stop_own(previous)
    APP.mkdir(parents=True, exist_ok=True)
    if changed:
        # Write the ownership record first so a failed file copy can be repaired on retry.
        tmp = APP/'installation.tmp'
        tmp.write_text(json.dumps(record, ensure_ascii=False), encoding='utf-8')
        tmp.replace(RECORD)
        for name in FILES:
            if SOURCE != APP:
                tmp = APP/(name+'.tmp')
                shutil.copyfile(SOURCE/name, tmp)
                tmp.replace(APP/name)
    if not legacy and not running(record):
        error_file = APP/'startup-error.txt'
        error_file.unlink(missing_ok=True)
        child = subprocess.Popen([str(pythonw), '-I', '-B', '-X', 'utf8', str(APP/'install_windows.py'), 'serve'],
                                 cwd=APP, close_fds=True, creationflags=NO_WINDOW)
        for _ in range(80):
            if running(record) and helper_ready():
                break
            if child.poll() is not None:
                reason = error_file.read_text(encoding='utf-8')[:500] if error_file.exists() else f'Windows 종료 코드 {child.returncode}'
                raise ValueError('도우미를 시작하지 못했습니다. ' + reason)
            time.sleep(.1)
        else:
            raise ValueError('도우미 시작을 확인하지 못했습니다. 설치를 다시 실행하세요.')
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
        winreg.SetValueEx(key, RUN_NAME, 0, winreg.REG_EXPAND_SZ, command)
    print('설치되었습니다. 이제 플레이어에서 YouTube 링크를 입력하세요. 다음 로그인부터 도우미가 자동으로 열립니다.')
    if legacy:
        print('이번에는 이미 열려 있던 도우미를 사용합니다. 그 창은 사용을 마친 뒤 닫으세요.')


def remove(record):
    if not record:
        print('설치된 도우미가 없습니다.')
        return
    if startup_value() == record['command']:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
            winreg.DeleteValue(key, RUN_NAME)
    stop_own(record)
    for name in (*FILES, 'installation.json', 'installation.tmp', 'startup-error.txt', *[name+'.tmp' for name in FILES]):
        (APP/name).unlink(missing_ok=True)
    if not any(APP.iterdir()):
        APP.rmdir()
    print('도우미와 로그인 자동 시작을 해제했습니다.')


def serve(record):
    if not record or not SOURCE.samefile(APP):
        raise ValueError('설치된 도우미 폴더와 실행 경로를 확인해 주세요.')
    os.environ['PATH'] = os.pathsep.join(record['tools'] + [os.environ.get('PATH', '')])
    spec = importlib.util.spec_from_file_location('lesson_loop_helper', APP/'helper.py')
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    server = helper.Helper()
    handle = create_event(None, True, False, event_name(record))
    if not handle:
        server.server_close()
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        server.timeout = .5
        while wait_event(handle, 0) == 258:  # WAIT_TIMEOUT
            server.handle_request()
            server.jobs.collect()
    finally:
        server.server_close()
        close_handle(handle)


if __name__ == '__main__':
    try:
        mode = sys.argv[1]
        if mode == 'serve':
            serve(read_record())
        elif mode in ('install', 'remove'):
            with setup_lock():
                (install if mode == 'install' else remove)(read_record())
        else:
            raise ValueError('Install-Windows.cmd 또는 Remove-Windows.cmd를 실행하세요.')
    except Exception as error:
        if sys.argv[1:] == ['serve'] and RECORD.is_file():
            (APP/'startup-error.txt').write_text(f'{type(error).__name__} {error}'[:500], encoding='utf-8')
        if sys.stderr is not None:
            print(error, file=sys.stderr)
        sys.exit(1)
