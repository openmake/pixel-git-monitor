# Pixel Git Monitor

[![Release](https://img.shields.io/github/v/release/openmake/pixel-git-monitor)](https://github.com/openmake/pixel-git-monitor/releases/latest) [![License](https://img.shields.io/github/license/openmake/pixel-git-monitor)](LICENSE)

[English](README.md) | **한국어**

![Pixel Git Monitor 데모 화면](docs/screenshot-ko.png)

GitHub 저장소의 PR이 **개발 → CI 검사 → Staging 설치 → 검증 → 운영 출하**까지 어디에 와 있는지를 **픽셀 아트 공장**으로 보여 주는 모니터입니다.

- 스테이션마다 작업자 캐릭터가 있습니다. 일이 있으면 PR 상자로 걸어가 작업하고(망치·돋보기·렌치·도장·운반), 일이 없으면 졸고(zzz), 실패가 생기면 `!`를 띄우고 뛰어다닙니다.
- PR 상자는 단계가 바뀌면 벨트를 따라 이동하고, 운영까지 끝나면 트럭에 실려 출하됩니다.
- **관측 드론**은 각 환경에 실제로 설치된 커밋을 서명된 봉투에 담아 관제탑으로 배달합니다.
- **경비원**은 서명이 맞지 않는 위조 봉투를 막아 냅니다.

화면은 **영어와 한국어**로 볼 수 있습니다. 브라우저 언어를 따르고, 오른쪽 위 버튼으로 바꿀 수 있습니다(고른 언어는 기억합니다).

## 빠른 시작

**Node 24 이상**이 필요합니다. 서버가 내장 `node:sqlite` 모듈을 쓰는데, 이 모듈은 Node 24에서 안정화됐습니다. `package.json`의 `engines`에 명시돼 있고, npm 스크립트가 시작 전에 버전을 확인합니다(`scripts/check-node.mjs`).

```bash
npm install
npm run demo      # http://127.0.0.1:4820
```

데모는 메모리 DB에서 라인이 계속 돌아가도록 흉내 냅니다. PR이 생기고, CI가 돌고, 병합되면 staging에 배포됩니다. 설정의 관측 에이전트(`agents[]`)마다 **실제 HTTP로 서명된 관측**을 보내고, 35초마다 위조 봉투가 날아옵니다.
검증은 자동입니다. 병합 커밋이 staging에 설치된 것이 관측되면 바로 통과하고, 데모는 staging 커밋을 20초 뒤 운영으로 출하합니다.

## 내 저장소 모니터링하기

```bash
npm install
npm run build && npm start      # http://127.0.0.1:4820
```

화면의 **저장소 연결** 칸에 GitHub 저장소 주소(예: `https://github.com/owner/repo`)를 입력하세요. 모니터가 저장소가 있는지 확인하고 곧바로 수집을 시작하며, 연결한 목록은 재시작한 뒤에도 유지됩니다.

- 받는 형식: `https://github.com/owner/repo`(`.git`이나 뒤 경로가 붙어도 됨), `github.com/owner/repo`, `git@github.com:owner/repo.git`, `owner/repo`
- 최대 10개까지 연결합니다. 연결을 해제하면 그 저장소의 PR은 화면에서 빠지고, 기록은 남습니다.
- 공개 저장소는 토큰 없이도 됩니다(API 60회/시간이라 수집 주기가 30분으로 늘어납니다). 비공개 저장소는 읽기 권한이 있는 토큰이 필요합니다(아래 참고).
- 목록을 바꿀 수 있는 사람: 승인자(`approval.approvers`)가 설정돼 있으면 로그인한 승인자(CSRF 토큰 포함), 없으면 모니터 서버 컴퓨터(`localhost`)에서 보낸 요청만 받습니다. 또 허용된 Host(`approval.allowedHosts` 또는 `PIXEL_ALLOWED_HOSTS`)와 같은 출처(Origin)여야 합니다. 외부에 열린 모니터를 아무나 바꾸지 못하게 하기 위해서입니다.
- 수동 승인(`approval.enabled`)을 켜지 않아도 승인자 계정만 넣으면 됩니다. 그러면 LAN·외부 주소에서도 저장소 연결 칸 아래 로그인 폼으로 로그인해 연결·해제할 수 있고, 검증 단계는 계속 자동으로 진행됩니다.
- 같은 컴퓨터의 리버스 프록시 뒤에서 실행하면 프록시 헤더(`X-Forwarded-*`, `Forwarded`, `Via`, `X-Real-IP`)가 붙은 요청은 로컬로 보지 않습니다. 이 헤더를 붙이지 않는 프록시는 여전히 로컬로 보이므로, 그때는 반드시 승인자를 설정하세요.
- 연결한 목록은 DB에 저장됩니다. 설정 파일의 `repos`는 첫 실행 때의 초기 목록일 뿐입니다.

## 상시 구동 예시 (macOS)

아래 이름과 경로는 모두 예시입니다. 자신의 환경에 맞게 바꿔 쓰세요.

- 접속: <http://127.0.0.1:4820> — 기본은 이 컴퓨터(localhost)에서만 듣습니다. LAN·외부 주소로 열려면 `HOST=0.0.0.0`으로 지정하고 `approval.allowedHosts`에 그 Host를 추가합니다.
- 운영 설정과 비밀값은 저장소 밖 `~/.config/pixel-git-monitor/`(권한 600)에 둡니다.
  - `monitor.config.json`: 운영용 설정. 환경변수 `PIXEL_CONFIG`로 이 파일을 가리킵니다. 저장소의 `config/monitor.config.json`은 데모용입니다.
  - `monitor.env`: 관측 에이전트 HMAC 비밀값(`PIXEL_AGENT_SECRET_<ENV>`), GitHub 웹훅 비밀값 `PIXEL_WEBHOOK_SECRET`, `PIXEL_CONFIG`
  - `github-token`: GitHub PAT. 비어 있으면 public API 60회/시간 보호를 위해 30분 주기로 수집하고, 채우면 `collection.resyncMinutes` 주기로 수집합니다.
- pm2: `pm2 start ecosystem.config.cjs` (위 `monitor.env`와 `github-token`을 읽어 환경변수로 넘깁니다). `pm2 start`만으로는 재부팅 뒤에 다시 뜨지 않으니, 부팅 시 자동 시작을 등록하고 프로세스 목록을 저장하세요.
  ```bash
  pm2 start ecosystem.config.cjs
  pm2 startup        # 출력되는 명령을 그대로 실행하면 부팅 시 자동 시작이 등록됩니다
  pm2 save           # 현재 프로세스 목록을 저장해 재부팅 뒤 되살립니다
  pm2 list           # pixel-git-monitor가 떠 있는지 확인
  ```
- launchd (pm2 대신 쓸 때): 아래 예시를 `~/Library/LaunchAgents/cc.openmake.pixel-git-monitor.plist`로 저장하세요. `/Users/<사용자명>/openmake/pixel_git` 부분은 자신의 체크아웃 경로로 바꾸세요 (launchd는 `~`를 펼치지 않으므로 절대 경로로 적어야 합니다). 위 `monitor.env`와 `github-token`을 읽는 `scripts/monitor-run.sh`를 실행합니다.
  ```xml
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0">
  <dict>
    <key>Label</key>
    <string>cc.openmake.pixel-git-monitor</string>
    <key>ProgramArguments</key>
    <array>
      <string>/Users/<사용자명>/openmake/pixel_git/scripts/monitor-run.sh</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/Users/<사용자명>/Library/Logs/pixel-git-monitor.log</string>
    <key>StandardErrorPath</key>
    <string>/Users/<사용자명>/Library/Logs/pixel-git-monitor.err</string>
  </dict>
  </plist>
  ```
  저장한 뒤에는 launchd에 등록하고 실제로 로드됐는지 확인하세요.
  ```bash
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/cc.openmake.pixel-git-monitor.plist
  launchctl list | grep pixel-git-monitor   # 뜨면 로드된 상태, 아무것도 안 나오면 로드 안 됨
  launchctl kickstart -k gui/$(id -u)/cc.openmake.pixel-git-monitor   # 재시작
  ```
  plist 파일이 있다고 해서 서비스가 뜨는 것은 아닙니다. `launchctl list`에 안 보이면 로드된 적이 없는 상태이니, 위 `launchctl bootstrap`으로 등록하고 `launchctl list`(또는 `launchctl print gui/$(id -u)/cc.openmake.pixel-git-monitor`)로 확인하세요. bootstrap이 "already bootstrapped"라고 하면 `launchctl bootout gui/$(id -u)/cc.openmake.pixel-git-monitor`으로 먼저 내린 뒤 다시 bootstrap하세요. 로그는 예시 plist의 경로대로 `~/Library/Logs/pixel-git-monitor.log` / `.err`에 남습니다.
- PAT는 fine-grained token으로 대상 저장소만 지정하고 `Contents`, `Pull requests`, `Checks`, `Deployments`, `Metadata`를 Read로 주면 됩니다. 공개 저장소라면 "Public repositories (read-only)"만으로 충분합니다.
- 관측 에이전트는 `npm run build:agent`로 만든 단일 파일 `dist/agent/observer.mjs`(Node 24+)를 각 서버에 설치하고 launchd로 상시 구동합니다.
  - 예: staging `~/deploy/staging/example-app`, production `~/deploy/production/example-app`
  - 설치 위치: `~/.local/share/pixel-git-monitor-agent/` (실행 파일·설정), 비밀값 `~/.config/pixel-git-monitor/agent.env`(600)
  - launchd 라벨 예: `com.example.pixel-agent`, 로그 `~/Library/Logs/pixel-agent.log`
- 배포 폴더가 외장 볼륨(`/Volumes/...`)에 있으면 launchd에서 직접 읽을 때 macOS TCC가 `Operation not permitted`로 막을 수 있습니다. 이때는 `ssh -F /dev/null localhost`로 한 번 감싸 sshd 권한으로 실행하는 방법이 있습니다.

```bash
# staging 서버 예시 (설치 후에는 launchd가 대신 실행)
export PIXEL_AGENT_SECRET_STAGING=...        # 모니터 monitor.env의 값과 동일
node dist/agent/observer.mjs ~/.config/pixel-git-monitor/agents/agent.staging.json
```

## 아키텍처

```
GitHub REST (재동기화) ─┐
GitHub 웹훅 (서명 검증) ─┼─→ SQLite (append-only 이벤트) ─→ 판정 엔진 (순수 함수) ─→ GET /api/* ─→ 픽셀 공장 UI
관측 에이전트 (서명 검증) ┤
수동 승인 (선택)       ─┘
```

| 단계 | 근거 | 통과 조건 |
|---|---|---|
| 개발 | PR | PR이 병합되어 개발이 끝남 (열린 PR은 '개발 중' — 전체 판정을 막지 않음) |
| CI 검사 | check run | `github.checks`의 필수 체크가 모두 성공 |
| main 병합 | PR | 기본 브랜치에 병합됨 (CI를 통과한 열린 PR은 '병합 대기') |
| Staging | 관측 에이전트 (없거나 관측이 끊기면 GitHub 배포 기록) | 설치된 커밋이 PR 병합 커밋을 포함 |
| 검증 | 서명된 staging 관측 (수동 승인을 켜면 승인 기록) | **자동**(기본): PR을 포함한 staging 설치가 확인됨. **수동**(`approval.enabled`): 승인자가 PR을 포함하는 staging 커밋을 OK |
| 운영 | 관측 에이전트 (없거나 관측이 끊기면 GitHub 배포 기록) | 설치된 커밋이 PR 병합 커밋을 포함 |

- 도는 체크 없이 러너 배정만 기다리면 **러너 대기 중**(대기), 체크가 취소되면 **CI 취소됨**(확인 불가)으로 표시합니다. 취소는 러너를 배정받지 못했거나 제한 시간을 넘겼을 때도 생기므로 실패로 세지 않습니다. 다시 실행하면 새 결과를 따릅니다.
- 병합 후 24시간이 지나도록 기록이 없는 필수 체크는, 다른 필수 체크의 기록이 있으면 병합 당시 없던 체크로 봅니다. 기록이 있는 체크는 그대로 모두 통과해야 합니다.
- CI가 실패한 채 병합된 PR은 병합 커밋이 운영에 설치되면 **완료**로 봅니다. CI 칸에는 **실패한 채 병합**이 남습니다.
- "포함"은 수집된 기본 브랜치 커밋 이력으로 판단합니다. 수집 때마다 최근 100개씩 가져오고 수집본들을 합쳐서 보니, 이력은 최근 100개 창이 아니라 최대 90일치까지 이어집니다. 어떤 수집본에도 없는 병합 커밋은 확인할 수 없어서 통과가 아니라 확인 불가로 표시됩니다.
- 관측이 `freshness.observationMinutes`보다 오래되면 GitHub 배포 기록이 있을 때는 그 기록을 설치 근거로 쓰고(source `github`), 배포 기록이 없을 때만 해당 단계가 **확인 불가**(관측 끊김)가 됩니다.
- GitHub 배포 기록은 다릅니다. 심장박동이 아니라 사건이라, 관측 에이전트가 없는 환경에서 쓰거나 최신 관측이 신선도 한도를 넘겼을 때(stale) 폴백으로 쓰고, 성공 배포는 새 배포가 나올 때까지 설치 근거로 남습니다.
- 기본 설정에서는 검증에 사람이 필요 없습니다. staging 관측이 끊기면 검증도 **확인 불가**가 되고, staging을 거치지 않고 운영에 나간 PR은 검증이 '해당 없음'으로 표시됩니다.
- 수동 승인을 켠 경우, 승인 없이 운영에 나간 PR은 검증 단계가 **실패**(승인 없이 운영 배포)로 표시됩니다.

## 서명 검증

**관측 에이전트 → `POST /ingest/agent`**

| 헤더 | 값 |
|---|---|
| `x-px-key-id` | `agents[].keyId` |
| `x-px-timestamp` | 유닉스 초 |
| `x-px-signature-256` | `sha256=` + HMAC-SHA256(비밀값, `${timestamp}.${본문}`) |

서버는 다음 중 하나라도 해당하면 거부하고, 서명 검사대에 이유를 기록합니다. 비밀값과 본문은 기록하지 않습니다.
- 등록되지 않은 키
- 타임스탬프가 `maxClockSkewSeconds` 밖
- 서명 불일치 (상수 시간 비교)
- 본문 형식 오류·알 수 없는 필드
- 키에 지정된 환경과 다른 환경을 보고함 (staging 키로 운영 보고 불가)
- 감시 대상이 아닌 저장소
- `seq`가 이전 값 이하 (재전송)

**GitHub 웹훅 → `POST /ingest/github`**
- `X-Hub-Signature-256`을 `github.webhookSecretEnv`의 비밀값으로 검증합니다.
- `pull_request`, `check_run`, `deployment_status`(success만), `push`(기본 브랜치면 재동기화를 앞당김)를 받습니다.

## 관측 에이전트

각 환경 장비에서 배포 디렉터리의 설치 커밋을 읽어 보고만 합니다. 모니터는 장비에 접속하지 않습니다.

```bash
cp config/agent.example.json /etc/pixel-agent.json   # env·keyId·gitDir(또는 revisionFile) 수정
export PIXEL_AGENT_SECRET=$(openssl rand -hex 32)    # 모니터의 agents[].secretEnv와 같은 값
npm run agent -- /etc/pixel-agent.json
```

각 서버에 에이전트를 launchd(예: `com.example.pixel-agent`)로 등록해 두면 60초마다 보고하고, 재부팅 후 사용자 로그인 시 자동으로 다시 뜹니다. 상태 확인:

```bash
ssh <host> 'launchctl print gui/$(id -u)/com.example.pixel-agent | grep -E "state|pid"'
```

### 환경 관측에 저장소 추가하기

화면에서 저장소를 연결하면 PR과 CI는 바로 보이지만, **환경 관측** 칸에는 나오지 않습니다. 이 칸은 각 장비에 실제로 설치된 커밋을 보여 주는 곳이라, 그 장비의 에이전트가 보고해야 합니다. 에이전트를 새로 설치할 필요 없이, 이미 도는 에이전트의 `targets`에 저장소를 추가하면 됩니다.

1. 폴더가 있는 장비에서 에이전트 설정 파일의 `targets`에 한 줄을 더합니다. `gitDir`는 그 장비의 저장소 폴더입니다.

   ```json
   {
     "monitorUrl": "http://monitor.example.com:4820",
     "env": "local",
     "keyId": "local-agent",
     "secretEnv": "PIXEL_AGENT_SECRET_LOCAL",
     "intervalSeconds": 60,
     "targets": [
       { "repo": "example-org/example-app", "gitDir": "~/deploy/local/example-app" },
       { "repo": "example-org/example-tool", "gitDir": "~/work/example-tool" }
     ]
   }
   ```

2. 에이전트를 재시작하고 로그에 `ok 202`가 나오는지 봅니다.

   ```bash
   launchctl kickstart -k gui/$(id -u)/com.example.pixel-agent
   tail -3 ~/Library/Logs/pixel-agent.log   # [agent local] example-org/example-tool ok 202 1a2b3c4
   ```

알아 둘 점:
- 저장소를 화면에서 먼저 연결하세요. 연결하지 않은 저장소의 보고는 `감시 대상이 아닌 저장소`로 거부되고 서명 거부 건수에 들어갑니다.
- 보고하는 것은 그 폴더의 현재 커밋(`HEAD`)입니다. 커밋하지 않은 변경이나 다른 worktree의 작업은 나오지 않습니다.
- 아직 GitHub에 올리지 않은 작업도 보려면 그 target에 `"workDir": "~/work/example-app"`(개발용 저장소 폴더)을 더하세요. 딸린 worktree까지 살펴, 올리지 않은 커밋이나 커밋하지 않은 변경이 있는 브랜치를 **PR 흐름**에 `로컬` 줄로 보여 줍니다. 브랜치 이름·커밋 SHA와 시각·개수만 보내고 코드와 파일 이름은 보내지 않습니다. 모니터를 먼저 업데이트한 뒤 에이전트를 업데이트하세요.
- 개발(`dev`) 환경은 보고를 받은 적이 있을 때만 보입니다.
- staging·운영이 없는 저장소는 모니터 설정에서 그 단계를 빼세요. 빼지 않으면 `관측 없음`과 `확인 불가`로 남습니다.

  ```json
  "repoSettings": {
    "example-org/example-tool": { "skipStages": ["staging", "verify", "production"] }
  }
  ```

## 검증

기본 설정에서 검증 단계는 **자동**으로 진행합니다. 승인 데스크도, 누를 버튼도 없습니다. PR의 병합 커밋이 staging 설치에 포함된 것이 서명된 관측으로 확인되면 검증을 통과하고 운영 배포를 기다립니다.

### 선택: 수동 승인

운영 전에 사람이 staging을 승인해야 할 때만 `approval.enabled`를 `true`로 켭니다.

1. 승인자 추가:
   ```bash
   npm run approver -- alice
   ```
   비밀번호는 12자 이상입니다. 출력된 JSON을 `approval.approvers`에 넣습니다.
2. 승인자가 staging에서 실제로 써 본 뒤 화면의 **승인 데스크**에서 OK 또는 반려(이유 필수)를 누릅니다.
3. 서버는 요청한 SHA가 **지금 서명된 관측으로 확인된 staging 설치 SHA**와 같을 때만 기록합니다. 오래된 화면에서 누른 승인은 거부됩니다.

보안:
- scrypt 비밀번호 해시를 씁니다. 로그인 실패가 10분에 5회를 넘으면 잠깁니다.
- 세션 쿠키는 HttpOnly·SameSite=Strict입니다(HTTPS에서는 Secure도 붙습니다). 세션은 DB에 저장돼서 서버를 재시작해도 로그인이 유지됩니다. 승인자 비밀번호를 바꾸면 기존 세션은 끊깁니다.
- 승인 요청은 CSRF 토큰, Origin, Host(`approval.allowedHosts`, 기본 `127.0.0.1:포트`·`localhost:포트`)를 모두 검사합니다. 로그아웃도 같은 검사를 받습니다.
- 수신 경로(`/ingest`)와 로그인은 IP별 속도 제한이 있습니다(`/ingest`: 1분 60회, 로그인: IP당 10분 30회, 이름별 10분 5회 실패 시 잠금).
- 비밀 파일(GitHub 토큰 파일, `monitor.env`)은 소유자만 읽을 수 있어야 합니다(권한 0600). 서버가 시작할 때 권한을 맞춥니다.

## 환경변수

```bash
export PIXEL_GITHUB_TOKEN=ghp_xxxx                    # 선택 — 토큰 값 또는 파일 경로. 없으면 public API 60회/시간
export PIXEL_WEBHOOK_SECRET=...                        # 웹훅을 쓸 때
export PIXEL_AGENT_SECRET_STAGING=...                  # agents[].secretEnv
export PIXEL_AGENT_SECRET_PRODUCTION=...
export PIXEL_CONFIG=~/.config/pixel-git-monitor/monitor.config.json   # 선택 — 저장소 밖 설정 파일
export PIXEL_ALLOWED_HOSTS=192.0.2.10:4820             # 선택 — 상태를 바꿀 수 있는 Host 추가
npm run build && npm start
```

## 화면 디자인

- **지금 볼 곳 띠**: 실패, 승인 대기(수동 승인 모드), 확인 불가, 관측 끊김, 최근 10분 서명 거부, GitHub 수집 지연(주기의 2배 초과)만 모아 맨 위에 보여 줍니다. 누르면 해당 PR이나 패널로 이동합니다.
- **픽셀 공장 캔버스**: 512×288 원본 해상도로 그리고, 기기 픽셀 기준 정수 배율로만 확대해 도트 크기가 일정합니다. 스프라이트(캐릭터·기계·소품)는 모두 코드로 직접 그린 것이며 외부 에셋을 쓰지 않습니다 (`src/web/pixel/`). 분위기는 pixel-agents의 3/4 탑다운 사무실 스타일을 참고했습니다.
- **모바일**: 화면이 573px보다 좁으면 캔버스를 1배로 유지하고 좌우로 밀어서 봅니다. 문제가 있는 스테이션으로 자동으로 스크롤합니다. 상자를 탭하면 PR 정보가 고정되어 나타납니다. PR 표는 카드(제목 + 단계 칩 6개)로 바뀌고, 터치 영역은 44px 이상입니다.
- **정렬**: 카운터와 PR 표는 손댈 일부터 보여 줍니다 (실패 → 확인 불가 → 검증 대기 → 진행 → 완료). 완료된 PR은 접혀 있습니다.
- **거르기**: 상태 숫자를 누르면 병합된 PR까지 포함해 그 상태만 보여 줍니다. 번호·제목·작성자로 검색하고, 오래 멈춘 순으로 정렬하고, 저장소가 여럿이면 하나만 골라 볼 수도 있습니다.
- **공장 접기**: 접으면 여섯 단계 요약만 남습니다. 좁은 화면은 접힌 채로 시작하며, 선택은 브라우저에 저장됩니다.
- **접근성**: 글자색은 어두운 배경 위에서 WCAG AA(4.5:1) 이상입니다. 캔버스 내용은 화면 낭독기용 요약 글(`aria-live`)로도 제공됩니다. `prefers-reduced-motion`을 따릅니다.
- **언어**: 영어·한국어. 서버가 보내는 문구(판정, 거부 이유, 오류)도 화면에서 번역하며, 화면의 모든 문구에 영어 번역이 있는지 테스트로 검사합니다 (`src/shared/i18n.ts`).
- **글꼴**: [Galmuri](https://github.com/quiple/galmuri) (SIL Open Font License 1.1, `src/web/public/fonts/Galmuri-OFL.txt`).

## 설정 (`config/monitor.config.json`)

| 항목 | 내용 |
|---|---|
| `repos` | 첫 실행 때의 초기 저장소 목록 (`owner/repo`). 비워 두고 화면에서 연결해도 됩니다 |
| `environments` | dev·staging·production 역할 환경 (역할마다 정확히 1개) |
| `github.tokenEnv` / `webhookSecretEnv` | 토큰 / 웹훅 비밀값 환경변수 이름 |
| `github.checks` | 필수 CI 체크 이름 |
| `agents[]` | 관측 키: `keyId`, 보고할 수 있는 `env`, 비밀값 환경변수 `secretEnv` |
| `repoSettings` | (선택) 저장소별 설정. 키는 `owner/repo`. `checks`: 이 저장소의 필수 CI 체크(없으면 `github.checks`), `skipStages`: 이 저장소에 없는 단계(`staging`·`verify`·`production`). `staging`을 빼면 `verify`도 해당 없음이 됩니다 |
| `approval` | 수동 승인: `enabled`(기본 `false` = 자동 검증), 승인할 `env`, `approvers[]`, `allowedHosts` |
| `access.requireLogin` | `true`면 화면과 조회 API(`/api/*`)를 로그인한 승인자만 볼 수 있습니다(기본 `false`). `approval.approvers`에 계정이 있어야 하며, 수동 승인은 켜지 않아도 됩니다. `/ingest`(서명 검증)와 `/api/health`는 그대로 열려 있습니다 |
| `freshness` | 관측 신선도(분), 서명 타임스탬프 허용 오차(초) |
| `collection` | 재동기화 주기(분), 저장소당 PR 수 |
| `ui.refreshSeconds` | 화면 갱신 주기(초) |

## 테스트

```bash
npm test          # 183개: 판정 엔진 · 자동 검증 · 서명 검증 · 웹훅 · 관측 에이전트 · 수동 승인 · 저장소 연결 · 번역
npm run typecheck
```

## 알려진 한계 (MVP)

- 수동 승인 대상은 첫 번째 저장소의 staging 설치 SHA 하나입니다. 여러 저장소를 각각 승인하려면 대상 선택 UI가 필요합니다.
- 로그인 실패 기록은 메모리에만 있어서, 재시작하면 이름별 잠금 횟수가 초기화됩니다(세션은 DB에 있어 재시작 뒤에도 유지됩니다).
- 서명 검사대 통계는 서버 시작 이후 값입니다.

## 라이선스

Copyright 2026 openmake. [Apache License 2.0](LICENSE)이며 [NOTICE](NOTICE)도 함께 참고하세요. 함께 들어 있는 Galmuri 글꼴은 SIL Open Font License 1.1을 따릅니다 (`src/web/public/fonts/Galmuri-OFL.txt`).
