#!/usr/bin/env bash
# RICH300 운영 업데이트(재사용): GitHub 의 지정 커밋을 기존 운영 Apps Script 프로젝트에 안전하게 반영한다. 실제 작업은 update.mjs 가 한다.
#  휴대폰에서: https://shell.cloud.google.com 을 열고(프로젝트 소유자 Google 계정) 아래 한 줄을 붙여 넣는다.
#    curl -fsSLo /tmp/r300u.sh https://raw.githubusercontent.com/j01044459979-prog/coin-radar/<도구 커밋 40자>/rich300/deploy/clasp-update.sh && bash /tmp/r300u.sh <도구 커밋 40자> [<설치할 커밋 40자>]
#  인자: ① 도구 커밋(이 스크립트·update.mjs 가 있는 커밋) ② 설치할 커밋(생략하면 main 의 최신 커밋 — 아래에 표시되고 y 승인 전에는 아무것도 바뀌지 않는다)
#  사용자 조작: Google 로그인·권한 승인(요청 범위: script.projects, script.deployments, userinfo.email 세 가지) → 변경 표 확인 → y 입력. 코드 수정·복사 없음.
#  하는 일: 운영 프로젝트(고정 ID, update.mjs 의 PROD_SCRIPT_ID)를 RICH300 코드로 확인 → 전체 소스 + 기존 웹 앱 배포 정보 백업(~/rich300-backup-…) → 변경 비교 → y 승인(1회) → 소스 교체 → 새 GAS 버전 생성 → 기존 웹 앱 배포 ID 에 새 버전 연결 → 다시 읽어 확인(배포 ID·주소 불변) → 실패하면 배포 버전과 소스를 모두 복구 → 로그아웃(토큰 삭제).
#  지키는 것: 운영에만 있는 파일, 스크립트 속성·트리거·시트, 웹 앱 배포 ID/주소, 매니페스트(권한·웹 앱 설정)는 바꾸지 않는다.
#  환경 변수(선택): RICH300_KEEP_LOGIN=1 이면 로그아웃하지 않는다(Cloud Shell 홈에 로그인 토큰이 남으므로 다음 실행 때 로그인을 생략할 수 있다 — 대신 토큰이 남는 위험을 소유자가 감수), RICH300_SCRIPT_ID(다른 프로젝트 지정, 시험 전용), RICH300_REPO, RICH300_CLASP.
set -euo pipefail
TOOL="${1:-}"; TARGET="${2:-}"
REPO="${RICH300_REPO:-https://github.com/j01044459979-prog/coin-radar.git}"
CLASP_PIN="${RICH300_CLASP_VERSION:-3.4.1}"
WORK="$(mktemp -d)"; WE_LOGGED_IN=0; TTY_DEV="${RICH300_TTY_DEV:-/dev/tty}"   # 로그인 입력 장치(시험에서만 바꾼다)
say() { printf '%s\n' "$*"; }
fail() { say "[FAIL] $*"; exit 1; }
cleanup() {
  if [[ "$WE_LOGGED_IN" == 1 && "${RICH300_KEEP_LOGIN:-}" != 1 ]]; then $CLASP logout </dev/null >/dev/null 2>&1 || true; rm -f "$HOME/.clasprc.json"; say "(로그아웃하고 로그인 토큰을 삭제했습니다)"; fi
  rm -rf "$WORK"
}
trap cleanup EXIT
[[ "$TOOL" =~ ^[0-9a-f]{40}$ ]] || fail "사용법: bash r300u.sh <도구 커밋 40자> [<설치할 커밋 40자>]"
command -v node >/dev/null || fail "node 가 필요합니다(Cloud Shell 에는 기본 설치)"; command -v git >/dev/null || fail "git 이 필요합니다"
if [[ -n "${RICH300_CLASP:-}" ]]; then CLASP="$RICH300_CLASP"
elif command -v clasp >/dev/null 2>&1 && [[ "$(clasp --version </dev/null 2>/dev/null | head -n1)" =~ ^3\. ]]; then CLASP="clasp"
else CLASP="npx -y @google/clasp@$CLASP_PIN"; fi
fetch_commit() {  # $1=40자 커밋 $2=폴더 — 그 커밋 그대로만 사용(받은 HEAD 가 같은지 확인)
  git init -q "$2" && git -C "$2" remote add origin "$REPO" && git -C "$2" fetch -q --depth 1 origin "$1" && git -C "$2" checkout -q FETCH_HEAD || return 1
  [[ "$(git -C "$2" rev-parse HEAD)" == "$1" ]]
}
fetch_commit "$TOOL" "$WORK/tool" || fail "도구 커밋 $TOOL 을 받지 못했습니다"
if [[ -z "$TARGET" ]]; then TARGET="$(git ls-remote "$REPO" refs/heads/main | cut -f1)"; say "(설치할 커밋을 지정하지 않아 main 최신을 사용합니다)"; fi
[[ "$TARGET" =~ ^[0-9a-f]{40}$ ]] || fail "설치할 커밋을 확인하지 못했습니다"
fetch_commit "$TARGET" "$WORK/target" || fail "설치할 커밋 $TARGET 을 받지 못했습니다"
say "도구 커밋:   ${TOOL:0:12}"; say "설치할 커밋: ${TARGET:0:12}  ($(git -C "$WORK/target" log -1 --format=%s | cut -c1-80))"
[[ -s "$WORK/tool/rich300/deploy/update.mjs" ]] || fail "도구 커밋에 update.mjs 가 없습니다"
SID="${RICH300_SCRIPT_ID:-$(sed -n "s/^export const PROD_SCRIPT_ID = '\([A-Za-z0-9_-]*\)';.*/\1/p" "$WORK/tool/rich300/deploy/update.mjs")}"
[[ "$SID" =~ ^[A-Za-z0-9_-]{20,80}$ ]] || fail "운영 프로젝트 ID 를 확인하지 못했습니다"
# 로그인(이미 되어 있으면 건너뜀). 요청 범위는 임시 매니페스트로 세 가지만.
do_login() {
  [[ -r "$TTY_DEV" ]] || fail "터미널 입력을 사용할 수 없습니다. 파일로 받아 'bash /tmp/r300u.sh …' 로 실행하세요"
  MODE="${RICH300_LOGIN:-}"; [[ -n "$MODE" ]] || { [[ -n "${CLOUD_SHELL:-}" || -n "${SSH_CONNECTION:-}" ]] && MODE=paste || MODE=local; }
  LOGIN_ARGS=(--use-project-scopes); [[ "$MODE" == paste ]] && LOGIN_ARGS+=(--no-localhost)
  mkdir -p "$WORK/login"; printf '{"scriptId":"%s","rootDir":".","fileExtension":"gs"}\n' "$SID" > "$WORK/login/.clasp.json"
  printf '{"timeZone":"Asia/Seoul","runtimeVersion":"V8","oauthScopes":["https://www.googleapis.com/auth/script.projects","https://www.googleapis.com/auth/script.deployments","https://www.googleapis.com/auth/userinfo.email"]}\n' > "$WORK/login/appsscript.json"
  say ""; say "Google 로그인: 아래 주소를 열어 프로젝트 소유자 계정으로 승인하세요(요청 권한: Apps Script 프로젝트·배포 관리 + 이메일 확인)."
  if [[ "$MODE" == paste ]]; then say "승인하면 '사이트에 연결할 수 없음' 같은 페이지가 뜨는 것이 정상입니다. 그 페이지 주소창의 http://localhost:…/?code=… URL 전체를 복사해 아래 프롬프트에 붙여 넣으세요(일회용 승인 코드가 들어 있으니 채팅에 공유하지 마세요)."; fi
  ( cd "$WORK/login" && $CLASP login "${LOGIN_ARGS[@]}" <"$TTY_DEV" ) || fail "로그인하지 못했습니다. 같은 명령을 다시 실행하세요. 아무것도 바꾸지 않았습니다"
  WE_LOGGED_IN=1
}
if [[ -s "$HOME/.clasprc.json" ]]; then say "(이미 clasp 로그인 상태입니다 — 기존 로그인을 사용합니다)"; else do_login; fi
BACKUP="$HOME/rich300-backup-$(date +%Y%m%d-%H%M%S)-${SID: -6}"
set +e
export RICH300_COMMIT="${TARGET:0:12}"
node "$WORK/tool/rich300/deploy/update.mjs" --src "$WORK/target/rich300/apps-script" --backup "$BACKUP" --script-id "$SID"
RC=$?
if [[ $RC -eq 8 && "$WE_LOGGED_IN" == 0 ]]; then   # 기존 로그인에 배포 권한이 없으면 한 번만 새로 로그인해 다시 시도(아직 아무것도 바꾸지 않은 상태)
  say "(기존 로그인에 배포 권한이 없어 다시 로그인합니다)"; $CLASP logout </dev/null >/dev/null 2>&1 || true; rm -f "$HOME/.clasprc.json"
  do_login
  node "$WORK/tool/rich300/deploy/update.mjs" --src "$WORK/target/rich300/apps-script" --backup "$BACKUP" --script-id "$SID"
  RC=$?
fi
set -e
[[ $RC -eq 0 ]] || say "(종료 코드 $RC — 위 [FAIL]/취소 메시지를 확인하세요. 백업: $BACKUP)"
exit $RC
