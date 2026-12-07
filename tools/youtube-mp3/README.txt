Lesson Loop | YouTube MP3 가져오기

처음 한 번 준비하면, 다음부터는 수업 전에 도우미를 열어 두고 플레이어에 링크를 붙여 넣으면 됩니다. 공개 영상 중 직접 제작했거나 다운로드와 수업 사용이 허용된 영상에 사용하세요.

1. 내 컴퓨터에 도구 설치

이미 Python 3.10 이상, 최신 yt-dlp, FFmpeg(ffprobe 포함), Deno 2.3 이상 또는 Node.js 22 이상이 있으면 2단계로 넘어가세요. 도우미가 다른 프로그램을 자동으로 설치하지는 않습니다.

맥
  Homebrew가 있다면 터미널에서 아래 명령을 실행하세요. Homebrew가 처음이면 https://brew.sh 에서 설치 방법을 확인할 수 있습니다.

    brew install python yt-dlp ffmpeg deno

윈도우 10·11
  시작 메뉴에서 PowerShell을 열고 필요한 줄만 실행하세요. winget이 없다면 Microsoft Store에서 '앱 설치 관리자'를 먼저 설치하거나 업데이트하세요.

    winget install --source winget --id Python.Python.3.13 -e
    winget install --source winget --id yt-dlp.yt-dlp -e
    winget install --source winget --id Gyan.FFmpeg -e
    winget install --source winget --id DenoLand.Deno -e

  설치가 끝나면 PowerShell을 닫으세요. 도우미를 이미 실행했다면 창을 닫고 다시 여세요.

2. 도우미 실행

  ZIP을 한 폴더에 모두 풀고, 그 안에서 내 운영체제에 맞는 파일을 더블클릭하세요.
  • 맥       Start-macOS.command
  • 윈도우   Start-Windows.cmd

  수업 도중 링크를 가져올 때는 열린 터미널 창을 그대로 두세요. 더 이상 변환할 일이 없으면 Ctrl+C로 종료할 수 있습니다. 이 서비스는 내 컴퓨터(127.0.0.1)의 47831번 포트만 사용합니다.

  맥에서 내려받은 실행 파일 열기가 제한되면, 터미널에 'bash '를 입력하고(끝에 공백) Finder의 Start-macOS.command 파일을 터미널 창에 끌어다 놓은 뒤 Enter를 누르세요. 윈도우에서는 ZIP 안에서 실행하면 다른 파일을 찾을 수 없으니 먼저 '모두 압축 풀기'를 누르세요.

3. 음원 가져오기

  Lesson Loop에서 원하는 선생님 또는 준비운동을 선택하세요. 음원을 추가하는 화면이나 곡 목록에서 YouTube 가져오기를 열고, 영상 하나의 주소를 붙여 넣으세요. '변환 도우미 열기'를 누른 뒤, 도우미 창에서 링크를 확인하고 'MP3로 변환'을 누르세요. 최대 30분의 녹화된 공개 영상을 지원합니다.

  변환이 끝나면 '컴퓨터에 MP3 저장'으로 파일을 보관하고, '플레이어에 추가'로 선택한 곡 목록에 연결하세요. 두 버튼은 따로 동작합니다. 파일 저장 경로는 브라우저 다운로드 설정을 따릅니다. 플레이어 연결에 실패해도 내려받은 MP3를 원하는 수업 또는 준비운동 화면에 끌어다 놓으면 됩니다.

문제가 생기면

  • 도우미가 열리지 않으면 실행 창이 열려 있는지 확인한 뒤 플레이어에서 다시 시도하세요. 브라우저가 팝업을 차단하면 해당 플레이어 주소에 대해서만 팝업을 허용하세요.
  • 다른 컴퓨터나 휴대폰에서는 이 도우미에 연결할 수 없습니다. 플레이어를 여는 컴퓨터에서 실행하세요.
  • 설치한 도구를 찾지 못하면 새 터미널에서 python3 --version(윈도우는 py -3 --version), yt-dlp --version, ffmpeg -version, ffprobe -version, deno --version 중 사용 중인 도구를 확인하세요.
  • 동영상 제공 방식은 바뀔 수 있습니다. 공개 영상도 가져오기가 실패하면 yt-dlp부터 업데이트하세요. 맥은 'brew upgrade yt-dlp', 윈도우는 'winget upgrade --source winget --id yt-dlp.yt-dlp -e'입니다. 로그인·회원 전용 영상이나 제한된 영상은 원본 제작자가 제공한 음원 파일을 사용하세요.
  • 수업 기기를 바꿀 때는 저장한 MP3나 플레이어의 음원 포함 백업을 함께 옮기세요.

공식 프로젝트와 배포 정보

  Lesson Loop   https://github.com/TAEKcoder/lesson-loop
  yt-dlp        https://github.com/yt-dlp/yt-dlp/wiki/Installation
  실행 환경      https://github.com/yt-dlp/yt-dlp/wiki/EJS
  FFmpeg        https://ffmpeg.org/
  Python        https://www.python.org/
  Deno          https://deno.com/

  이 ZIP에는 Lesson Loop의 도우미 소스와 실행 파일(텍스트 스크립트), 이 안내서만 들어 있습니다. 외부 도구는 각 프로젝트가 별도로 배포하며 자체 라이선스를 따릅니다.
