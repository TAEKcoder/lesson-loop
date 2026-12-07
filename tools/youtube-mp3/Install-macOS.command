#!/bin/sh
# Finder runs .command files in Terminal. The helper itself is started by launchd.
set -eu
cd "$(dirname "$0")"
mode=${1:-install}
if [ "$mode" != "install" ] && [ "$mode" != "remove" ]; then exit 2; fi
export PATH="$HOME/Library/Application Support/Lesson Loop/MP3 도우미/runtime/bin:/opt/homebrew/bin:/usr/local/bin:${PATH:-/usr/bin:/bin}"
usable_python() {
    python_path=$(command -v python3 || true)
    [ -n "$python_path" ] || return 1
    # Do not trigger Apple's developer-tools installer from the system shim.
    if [ "$python_path" = /usr/bin/python3 ] && ! /usr/bin/xcode-select -p >/dev/null 2>&1; then return 1; fi
    "$python_path" -I -c 'import sys; sys.exit(sys.version_info < (3, 10))' >/dev/null 2>&1
}
if ! usable_python; then
    if [ "$mode" = install ] && command -v brew >/dev/null 2>&1; then
        brew install python
        hash -r
    fi
    if ! usable_python; then
        echo "Python 3.10 이상이 필요합니다. Homebrew를 설치한 후 설치 파일을 다시 여세요."
        echo "Homebrew 공식 설치 안내  https://brew.sh/ko/"
        exit 1
    fi
fi
exec "$python_path" -I -X utf8 ./macos_autostart.py "$mode"
