#!/bin/sh
# Runs in the foreground and exits when you close this Terminal window.
set -u
cd "$(dirname "$0")" || exit 1
# Finder may open Terminal without the user's Homebrew paths.
export PATH="${PATH:-/usr/bin:/bin}:/opt/homebrew/bin:/usr/local/bin"
private_bin="$HOME/Library/Application Support/Lesson Loop/MP3 도우미/runtime/bin"
if [ -x "$private_bin/yt-dlp" ]; then export PATH="$private_bin:$PATH"; fi
# On some Macs /usr/bin/python3 is an older Apple-managed interpreter.
for py in "$(command -v python3 || true)" /opt/homebrew/bin/python3 /usr/local/bin/python3; do
  if [ -x "$py" ] && "$py" -I -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then break; fi
  py=''
done
if [ -z "$py" ]; then
  printf '\nPython 3.10 이상이 필요합니다. README.txt의 맥 설치 안내를 확인해 주세요.\n'
  printf 'Homebrew가 있다면 새 터미널에서 실행하세요.\n  brew install python yt-dlp ffmpeg deno\n\n'
  printf 'Enter를 누르면 닫힙니다. '; read -r answer
  exit 1
fi
"$py" -I -X utf8 -u ./helper.py
status=$?
if [ "$status" -ne 0 ]; then
  printf '\nREADME.txt에서 설치 방법을 확인하세요. Enter를 누르면 닫힙니다. '; read -r answer
fi
exit "$status"
