#!/usr/bin/env bash
# RICH300 자동 배포 최초 승인(1회): 소유자의 Google 로그인으로 만든 인증을 GitHub 환경 Secret(RICH300_CLASPRC)에 *화면에 표시하지 않고* 직접 등록한다.
#  휴대폰: https://shell.cloud.google.com (프로젝트 소유자 Google 계정) 에서 아래 한 줄 실행
#    curl -fsSLo /tmp/r300a.sh https://raw.githubusercontent.com/j01044459979-prog/coin-radar/<커밋 40자>/rich300/deploy/clasp-authorize.sh && bash /tmp/r300a.sh <커밋 40자>
#  사용자 조작: ① Google 로그인 승인(주소 열기 → 승인 → 뜨는 localhost 주소 전체를 붙여 넣기) ② GitHub 기기 승인(표시되는 코드를 github.com/login/device 에 입력) ③ 마지막 질문에 y/n
#  하는 일: 로그인(script.projects, script.deployments, userinfo.email) → update.mjs --dry-run 으로 운영 프로젝트·기존 웹 앱 배포·권한 점검(아무것도 안 바꿈) → GitHub 환경 rich300-production 생성(main 브랜치만 허용)
#           → Secret 등록 → 저장소 변수 RICH300_AUTODEPLOY=on(main 의 번들 변경 시 자동 배포; off 로 바꾸면 수동 전용) → (y 하면) 지금 main 을 운영에 배포하는 워크플로 실행
#  지키는 것: 토큰을 화면·로그·저장소에 출력하지 않는다. 끝나면 이 Cloud Shell 의 로그인 파일과 GitHub CLI 로그인 정보를 삭제한다.
#  해제: Google 계정 → 보안 → 서드파티 앱 접근에서 clasp(Apps Script) 연결 삭제, 또는 GitHub 환경 Secret 삭제 → 자동 배포 즉시 중단.
set -euo pipefail
TOOL="${1:-}"; REPO_SLUG="${RICH300_REPO_SLUG:-j01044459979-prog/coin-radar}"; REPO="https://github.com/${REPO_SLUG}.git"
CLASP_PIN="${RICH300_CLASP_VERSION:-3.4.1}"; GH_PIN="${RICH300_GH_VERSION:-2.63.2}"; ENV_NAME=rich300-production
WORK="$(mktemp -d)"; TTY_DEV="${RICH300_TTY_DEV:-/dev/tty}"; export GH_CONFIG_DIR="$WORK/gh"
say() { printf '%s\n' "$*"; }
fail() { say "[FAIL] $*"; exit 1; }
cleanup() { rm -f "$HOME/.clasprc.json"; rm -rf "$WORK"; say "(이 Cloud Shell 의 로그인 파일과 GitHub CLI 로그인 정보를 삭제했습니다)"; }
trap cleanup EXIT
[[ "$TOOL" =~ ^[0-9a-f]{40}$ ]] || fail "사용법: bash r300a.sh <커밋 40자>"
[[ -r "$TTY_DEV" ]] || fail "터미널 입력을 사용할 수 없습니다. 파일로 받아 'bash /tmp/r300a.sh …' 로 실행하세요"
command -v node >/dev/null && command -v git >/dev/null || fail "node, git 이 필요합니다(Cloud Shell 에는 기본 설치)"
if [[ -n "${RICH300_CLASP:-}" ]]; then CLASP="$RICH300_CLASP"
elif command -v clasp >/dev/null 2>&1 && [[ "$(clasp --version </dev/null 2>/dev/null | head -n1)" =~ ^3\. ]]; then CLASP="clasp"
else CLASP="npx -y @google/clasp@$CLASP_PIN"; fi
if [[ -n "${RICH300_GH:-}" ]]; then GH="$RICH300_GH"
elif command -v gh >/dev/null 2>&1; then GH="gh"
else
  mkdir -p "$WORK/ghbin"; curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_PIN}/gh_${GH_PIN}_linux_amd64.tar.gz" | tar -xz -C "$WORK/ghbin" --strip-components=1 || fail "GitHub CLI 를 받지 못했습니다"
  GH="$WORK/ghbin/bin/gh"
fi
git init -q "$WORK/tool" && git -C "$WORK/tool" remote add origin "$REPO" && git -C "$WORK/tool" fetch -q --depth 1 origin "$TOOL" && git -C "$WORK/tool" checkout -q FETCH_HEAD || fail "커밋 $TOOL 을 받지 못했습니다"
[[ "$(git -C "$WORK/tool" rev-parse HEAD)" == "$TOOL" ]] || fail "받은 커밋이 요청과 다릅니다"
SID="$(sed -n "s/^export const PROD_SCRIPT_ID = '\([A-Za-z0-9_-]*\)';.*/\1/p" "$WORK/tool/rich300/deploy/update.mjs")"
[[ "$SID" =~ ^[A-Za-z0-9_-]{20,80}$ ]] || fail "운영 프로젝트 ID 를 확인하지 못했습니다"
# 1) Google 로그인
rm -f "$HOME/.clasprc.json"
MODE="${RICH300_LOGIN:-}"; [[ -n "$MODE" ]] || { [[ -n "${CLOUD_SHELL:-}" || -n "${SSH_CONNECTION:-}" ]] && MODE=paste || MODE=local; }
LOGIN_ARGS=(--use-project-scopes); [[ "$MODE" == paste ]] && LOGIN_ARGS+=(--no-localhost)
mkdir -p "$WORK/login"; printf '{"scriptId":"%s","rootDir":".","fileExtension":"gs"}\n' "$SID" > "$WORK/login/.clasp.json"
printf '{"timeZone":"Asia/Seoul","runtimeVersion":"V8","oauthScopes":["https://www.googleapis.com/auth/script.projects","https://www.googleapis.com/auth/script.deployments","https://www.googleapis.com/auth/userinfo.email"]}\n' > "$WORK/login/appsscript.json"
say ""; say "① Google 로그인: 아래 주소를 열어 프로젝트 소유자 계정으로 승인하세요(요청 권한: Apps Script 프로젝트·배포 관리 + 이메일 확인)."
[[ "$MODE" == paste ]] && say "승인하면 '사이트에 연결할 수 없음' 같은 페이지가 뜨는 것이 정상입니다. 주소창의 http://localhost:…/?code=… URL 전체를 복사해 붙여 넣으세요(일회용 코드이니 채팅에 공유하지 마세요)."
( cd "$WORK/login" && $CLASP login "${LOGIN_ARGS[@]}" <"$TTY_DEV" ) || fail "Google 로그인에 실패했습니다. 같은 명령을 다시 실행하세요"
[[ -s "$HOME/.clasprc.json" ]] || fail "로그인 파일이 만들어지지 않았습니다"
# 2) 운영 점검(읽기 전용) — 이 인증으로 프로젝트·기존 웹 앱 배포·배포 권한이 모두 되는지 확인한 뒤에만 Secret 으로 등록한다
say ""; say "② 운영 프로젝트 점검(아무것도 바꾸지 않음)"
node "$WORK/tool/rich300/deploy/update.mjs" --src "$WORK/tool/rich300/apps-script" --backup "$WORK/check-backup" --script-id "$SID" --dry-run || fail "점검에 실패해 Secret 을 등록하지 않았습니다(위 메시지 확인)"
# 3) GitHub 승인(기기 코드) 후 환경·Secret·변수 등록
say ""; say "③ GitHub 승인: 표시되는 코드를 https://github.com/login/device 에 입력해 승인하세요(요청 권한: repo — 환경·Secret 등록용, 끝나면 이 Cloud Shell 의 정보는 삭제)."
$GH auth login --hostname github.com --git-protocol https --scopes repo --web <"$TTY_DEV" || fail "GitHub 승인에 실패했습니다"
$GH api -X PUT "repos/$REPO_SLUG/environments/$ENV_NAME" --input - >/dev/null <<'JSON' || fail "GitHub 환경 생성에 실패했습니다(저장소 관리자 계정인지 확인)"
{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
$GH api -X POST "repos/$REPO_SLUG/environments/$ENV_NAME/deployment-branch-policies" -f name=main -f type=branch >/dev/null 2>&1 || true   # 이미 있으면 무시
$GH secret set RICH300_CLASPRC --env "$ENV_NAME" --repo "$REPO_SLUG" < "$HOME/.clasprc.json" || fail "Secret 등록에 실패했습니다"
$GH variable set RICH300_AUTODEPLOY --repo "$REPO_SLUG" --body "${RICH300_AUTODEPLOY:-on}" >/dev/null || say "(변수 RICH300_AUTODEPLOY 등록 실패 — 수동 실행만 가능)"
say "[PASS] 환경 $ENV_NAME(main 브랜치만 허용)에 Secret RICH300_CLASPRC 등록, 자동 배포 변수 ${RICH300_AUTODEPLOY:-on} — 값은 화면에 표시하지 않았습니다"
# 4) 지금 main 을 운영에 반영할지
say ""; printf '④ 지금 main 최신을 운영에 배포하는 워크플로를 실행할까요? (y = 실행, 그 외 = 나중에) : '
read -r ANS <"$TTY_DEV" || ANS=n
if [[ "$ANS" =~ ^[yY]$ ]]; then
  $GH workflow run rich300-deploy.yml --repo "$REPO_SLUG" --ref main -f mode=deploy -f confirm=deploy-rich300 && say "[PASS] 배포 워크플로를 시작했습니다. 진행: https://github.com/$REPO_SLUG/actions/workflows/rich300-deploy.yml" || say "[FAIL] 워크플로 실행 실패 — Actions 탭에서 'RICH300 운영 배포'를 수동 실행하세요(mode=deploy, confirm=deploy-rich300)"
else say "배포는 하지 않았습니다. Actions 탭의 'RICH300 운영 배포'를 실행하거나 main 에 번들 변경이 들어오면 자동 배포됩니다."; fi
