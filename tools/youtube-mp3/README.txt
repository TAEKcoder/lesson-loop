Lesson Loop · MP3 도우미

처음 한 번 설치
1. ZIP을 플레이어를 사용할 컴퓨터에 내려받아 압축을 모두 풉니다.
2. Windows에서는 Install-Windows.cmd, Mac에서는 Install-macOS.command를 더블클릭합니다.
3. 설치 완료 안내가 뜨면 플레이어에서 곧바로 영상 링크를 넣을 수 있습니다. 설치 창은 닫아도 됩니다. 다음 로그인부터 도우미가 백그라운드에서 시작됩니다.

설치 프로그램은 이미 있는 변환 도구를 확인하고 빠진 도구를 준비합니다. Windows에서 앱 설치 관리자가 필요하다고 표시되면 Microsoft Store에서 설치한 뒤 설치 파일을 다시 여세요. Mac에 필요한 변환 도구와 Homebrew가 모두 없다면 https://brew.sh 에서 Homebrew를 먼저 설치하고 설치 파일을 다시 여세요. 운영체제가 설치 확인을 요청하면 화면의 안내를 따르세요.

수업에서 사용
선생님 또는 준비운동을 선택한 뒤 ‘곡 목록 → YouTube에서 MP3 가져오기’를 엽니다. 빈 플레이어에서는 ‘YouTube에서 MP3 가져오기’를 바로 누를 수 있습니다. 영상 링크를 붙여 넣고 도우미 창에서 ‘MP3로 변환’을 누르세요. 완료되면 ‘컴퓨터에 MP3 저장’은 다운로드 폴더에 파일을 보관하고, ‘플레이어에 추가’는 선택한 곡 목록에 연결합니다. 로컬 HTML에서 사용하거나 연결이 끊기면 저장한 MP3를 플레이어에 직접 넣을 수 있습니다.

설치 및 실행 관리
• 자동 시작과 도우미를 제거하려면 압축을 푼 폴더의 Remove-Windows.cmd 또는 Remove-macOS.command를 실행하세요. 다운로드한 MP3와 플레이어에 저장한 수업곡은 계속 사용할 수 있습니다.
• 그때그때 실행하려면 필요한 도구를 준비하고 Start-Windows.cmd 또는 Start-macOS.command를 여세요. 이 방식은 변환 중에 실행 창을 열어 두고, 작업 후 Ctrl+C로 종료합니다.
• 이전 방식으로 도우미를 실행해 놓았다면 그 도우미의 터미널 창을 닫고 설치하세요. 브라우저가 도우미 창을 차단하면 플레이어 사이트의 팝업을 허용하고 다시 누르세요.
• 도우미는 이 컴퓨터의 127.0.0.1 주소와 47831번 포트를 사용합니다. 다른 수업 컴퓨터에서는 그 컴퓨터에서 한 번 설치하세요.

변환 범위
다운로드와 수업 사용이 허용된 30분 이내의 공개 영상 한 편을 지원합니다. 라이브 방송이나 권한이 필요한 영상은 보유한 음원 파일을 이용하세요. YouTube 제공 방식이 바뀌면 설치한 yt-dlp를 업데이트해야 할 수 있습니다.

공식 도구 및 참고 자료
Lesson Loop   https://github.com/TAEKcoder/lesson-loop
YouTube 약관   https://www.youtube.com/static?template=terms&hl=ko
Windows 앱 설치 관리자   https://learn.microsoft.com/windows/package-manager/winget/
Homebrew   https://brew.sh/
yt-dlp   https://github.com/yt-dlp/yt-dlp
FFmpeg   https://ffmpeg.org/
