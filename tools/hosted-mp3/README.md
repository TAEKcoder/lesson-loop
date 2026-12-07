# Lesson Loop 교실 MP3 연결

수업 컴퓨터에서는 Lesson Loop에 YouTube 영상 링크를 붙여 넣고 MP3를 내려받습니다. 학교나 운영자가 교실용 변환 서비스를 한 번 만들고 주소와 연결 코드를 전달하면 여러 컴퓨터에서 같은 서비스를 사용할 수 있습니다.

## 운영자가 한 번 설정하기

1. [Render에 교실 서비스 만들기](https://render.com/deploy?repo=https://github.com/TAEKcoder/lesson-loop)를 열고 운영자 계정으로 로그인합니다. 서비스 한 개, **Free** 요금제인지 확인하고 배포를 승인합니다.
2. 배포가 **Live**가 되면 서비스의 HTTPS 주소를 복사합니다. 대시보드의 **Environment**에서 자동 생성된 `LESSON_LOOP_ACCESS_CODE` 값을 확인합니다.
3. Lesson Loop의 YouTube MP3 창에서 서비스 주소와 교실 연결 코드를 입력합니다. 코드는 교실 운영자끼리 공유합니다. 코드를 바꾸려면 Render에서 해당 값을 변경하고 플레이어에도 새 코드를 입력합니다.
4. 공개 동영상 중 다운로드할 권한이 있는 짧은 영상으로 한 번 확인합니다. 브라우저가 저장한 MP3 파일을 선생님 플레이어나 준비운동 재생목록에 놓아 재생할 수 있습니다.

Free 서비스가 잠들어 있으면 첫 요청에 약 1분이 걸릴 수 있습니다. 요금제의 월간 전송량과 빌드 사용량에는 한도가 있습니다. 결제 수단을 등록한 계정은 초과 과금 조건을 확인하세요. 코드 업데이트는 대시보드에서 수동 배포합니다. [Render 무료 서비스 안내](https://render.com/docs/free)

## 서비스 운영

- 서비스는 YouTube 영상 ID를 받아 공개 영상 한 편에서 MP3를 만듭니다. 30분 이내 영상, 최대 64 MiB MP3, 한 번에 한 건을 지원합니다. 라이브 방송이나 로그인이 필요한 영상, YouTube가 서버의 다운로드를 제한하는 영상은 실패 사유를 표시합니다. 수업 컴퓨터의 음원이나 재생 기록을 보낼 필요가 없습니다.
- 원본 임시 파일은 변환이 끝나면 지웁니다. 완성된 MP3는 최근 작업 세 건 안에서 최대 20분간 받을 수 있습니다. 서비스가 재시작하거나 대기 상태로 전환되면 새로 변환해야 합니다.
- 기본 허용 플레이어는 `https://taekcoder.github.io`, `https://lesson-loop-taek.kt-lee348157.chatgpt.site`입니다. 자체 플레이어는 `LESSON_LOOP_ALLOWED_ORIGINS`에 정확한 HTTPS 출처를 쉼표로 나누어 추가합니다. 개발용 HTTP는 명시한 루프백 주소만 가능합니다.
- 별도 호스팅을 쓸 때는 저장소 최상위 폴더를 빌드 컨텍스트로 `tools/hosted-mp3/Dockerfile`을 빌드하세요. HTTPS 프록시 뒤에 인스턴스 한 개를 두고 `LESSON_LOOP_ACCESS_CODE`에 운영자만 아는 무작위 코드(공백 없는 ASCII 20~256자)를 지정합니다. 기본 포트는 10000이며 `PORT`로 변경할 수 있습니다.
- 컨테이너에는 배포판 FFmpeg와 변환용 오픈소스 도구가 포함됩니다. 다운로드 및 재사용은 해당 영상과 음원의 이용 허락 범위를 따릅니다. [yt-dlp 라이선스](https://github.com/yt-dlp/yt-dlp#licensing) · [FFmpeg 라이선스](https://ffmpeg.org/legal.html) · [Node.js 라이선스](https://github.com/nodejs/node/blob/main/LICENSE) · [Gunicorn 라이선스](https://github.com/benoitc/gunicorn/blob/master/LICENSE)

## API

공개 상태 확인은 `GET /healthz`입니다. 아래 요청은 모두 `Authorization: Bearer <교실 연결 코드>` 헤더를 사용합니다.

| 요청 | 응답 |
| --- | --- |
| `POST /jobs` · `application/json` · `{"video":"11자리 영상 ID"}` | 202 · `{"id":"32자리 작업 ID"}` |
| `GET /jobs/<id>` | 200 · `stage`, `message`. 완료 시 `name`, `size` 포함 |
| `GET /jobs/<id>/file` | 200 · 첨부 MP3, 바이트 수 및 UTF-8 파일명 |

진행 상태는 `download`, `encode`, `done`, `error` 중 하나입니다. 인증 오류는 401, 다른 변환이 실행 중이면 409, 만료된 작업은 404를 반환합니다.
