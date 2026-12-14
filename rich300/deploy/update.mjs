#!/usr/bin/env node
// RICH300 운영 업데이터(재사용): 기존 운영 프로젝트의 코드를 GitHub 의 지정 커밋 내용으로 *안전하게* 교체한다.
//  · 하는 일: 현재 운영 파일 전체 + 기존 웹 앱 배포 정보 백업 → 지정 커밋 설치 파일(SHA-256·문법·호환 검사 통과분)과 비교 → 소유자가 터미널에서 y 입력(1회) → 소스 교체 → 새 GAS 버전 생성 → *기존* 웹 앱 배포 ID 에 새 버전 연결 → 다시 읽어 일치·배포 ID/주소 불변 확인 → 하나라도 어긋나면 배포 버전과 소스를 모두 이전 상태로 복구.
//  · 지키는 것: 운영에만 있는 파일(예: TemporaryFeedDiagnostic)은 그대로 둔다. 내용이 같은(공백·줄바꿈만 다른) 파일은 건드리지 않는다. 매니페스트(권한 범위·웹 앱 설정)는 기본으로 바꾸지 않는다.
//  · 하지 않는 일: 스크립트 속성·트리거·시트·Telegram 호출·새 프로젝트/새 배포 생성·삭제. 배포는 기존 웹 앱 배포의 버전 번호만 바꾼다(배포 ID·주소·접근 권한은 그대로; 매니페스트는 기본 유지).
//  · 인증: clasp 로그인(소유자 계정)이 만든 토큰 파일을 읽는다. 토큰은 출력·저장하지 않는다. 호출 스크립트(clasp-update.sh)가 끝나면 로그아웃한다.
//  사용: node update.mjs --src <설치 파일 폴더> --backup <백업 폴더> [--script-id ID] [--manifest] [--deployment-id ID] [--allow-no-deployment]   (환경 변수: RICH300_API_BASE/RICH300_TOKEN_URL/RICH300_CLASPRC/RICH300_TTY 는 시험용)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PROD_SCRIPT_ID = '14pE8sbp7aNTdn78VoXe1FsuXPWzidcBaylMxwCLZyMROyrGuWgxrWvn6';
export const REPO_FILES = [
  { name: 'Code', file: 'Code.gs', type: 'SERVER_JS' },
  { name: 'Fill', file: 'Fill.html', type: 'HTML' },
  { name: 'Quick', file: 'Quick.html', type: 'HTML' },
  { name: 'appsscript', file: 'appsscript.json', type: 'JSON' },
];

export const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const norm = s => String(s).replace(/\r\n/g, '\n').replace(/\s+$/, '');       // 줄바꿈(CRLF)·끝 공백만 다른 파일은 같은 내용으로 본다
export const sameText = (a, b) => norm(a) === norm(b);
export const buildOf = code => (/RICH300_BUILD = '([0-9a-f]{12})'/.exec(code || '') || [])[1] || null;

export function isRich300(files) {
  const code = (files.find(f => f.name === 'Code') || {}).source || '';
  return /function rich300Install\(/.test(code) && code.includes('RICH300_ENGINE') && !/s0Compat|s0Tick|s0EngineBench|s0InstallTriggers/.test(code);
}

const canon = o => Array.isArray(o) ? o.map(canon) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map(k => [k, canon(o[k])])) : o;
export function manifestKey(text) {
  const m = JSON.parse(text);
  return JSON.stringify(canon({ runtimeVersion: m.runtimeVersion, timeZone: m.timeZone, webapp: m.webapp || null, oauthScopes: [...(m.oauthScopes || [])].sort() }));
}
export function manifestSafe(text) {
  const m = JSON.parse(text), w = m.webapp || {};
  return w.access === 'MYSELF' && w.executeAs === 'USER_ACCESSING' && m.runtimeVersion === 'V8';
}

// 운영 파일 목록 + 설치 파일 목록 → 교체 후 전체 파일 목록과 변경 표. 운영에만 있는 파일은 그대로 유지한다.
export function planMerge(remote, repo, { updateManifest = false } = {}) {
  const rows = [], out = [];
  const repoBy = Object.fromEntries(repo.map(f => [f.name, f]));
  let manifestDiffers = false;
  for (const r of remote) {
    const n = repoBy[r.name];
    if (!n) { out.push(r); rows.push({ name: r.name, action: 'keep-remote-only', bytes: Buffer.byteLength(r.source) }); continue; }
    if (r.name === 'appsscript') {
      let differs = true; try { differs = manifestKey(r.source) !== manifestKey(n.source); } catch { differs = true; }
      manifestDiffers = differs;
      if (differs && updateManifest) { out.push({ ...r, source: n.source }); rows.push({ name: r.name, action: 'replace-manifest', bytes: Buffer.byteLength(n.source) }); }
      else { out.push(r); rows.push({ name: r.name, action: differs ? 'keep-manifest-differs' : 'same' }); }
      continue;
    }
    if (sameText(r.source, n.source)) { out.push(r); rows.push({ name: r.name, action: 'same' }); }
    else { out.push({ ...r, source: n.source }); rows.push({ name: r.name, action: 'replace', from: Buffer.byteLength(r.source), to: Buffer.byteLength(n.source), shaFrom: sha(r.source).slice(0, 12), shaTo: sha(n.source).slice(0, 12) }); }
  }
  for (const n of repo) if (!remote.some(r => r.name === n.name) && n.name !== 'appsscript') { out.push({ name: n.name, type: n.type, source: n.source }); rows.push({ name: n.name, action: 'add', bytes: Buffer.byteLength(n.source) }); }
  const changed = rows.some(r => r.action === 'replace' || r.action === 'add' || r.action === 'replace-manifest');
  return { files: out, rows, changed, manifestDiffers };
}

export function mismatches(expected, got) {
  const bad = [];
  for (const e of expected) { const g = got.find(x => x.name === e.name); if (!g || g.type !== e.type || !sameText(g.source, e.source)) bad.push(e.name); }
  for (const g of got) if (!expected.some(e => e.name === g.name)) bad.push(g.name + '(예상 밖 파일)');
  return bad;
}

const say = (...a) => console.log(...a);
const isCi = env => env.GITHUB_ACTIONS === 'true';
const mask = (env, ...vals) => { if (isCi(env)) for (const v of vals) if (v) console.log('::add-mask::' + v); };   // 공개 저장소의 Actions 로그에 값이 남지 않게 한다
const scrub = t => String(t).replace(/ya29\.[\w.-]+/g, '[token]').replace(/Bearer\s+\S+/g, 'Bearer [token]').slice(0, 600);

async function loadAccessToken(env, fetchFn) {
  const rc = env.RICH300_CLASPRC || path.join(env.HOME || '', '.clasprc.json'), TOK = env.RICH300_TOKEN_URL || 'https://oauth2.googleapis.com/token';
  let store; try { store = JSON.parse(fs.readFileSync(rc, 'utf8')); } catch (e) { throw Object.assign(new Error('로그인 파일을 읽지 못했습니다 — 로그인이 필요합니다'), { code: 2 }); }
  const c = (store.tokens && store.tokens.default) || (store.token && store.oauth2ClientSettings ? { ...store.token, client_id: store.oauth2ClientSettings.clientId, client_secret: store.oauth2ClientSettings.clientSecret } : null) || (store.refresh_token ? store : null);
  if (!c) throw Object.assign(new Error('로그인 정보가 없습니다 — 다시 로그인하세요'), { code: 2 });
  if (c.refresh_token && c.client_id && c.client_secret) {
    const r = await fetchFn(TOK, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: c.refresh_token, grant_type: 'refresh_token' }) });
    const j = await r.json().catch(() => ({}));
    if (r.status !== 200 || !j.access_token) throw Object.assign(new Error('토큰 갱신 실패(HTTP ' + r.status + ') — 로그아웃 후 다시 로그인하세요'), { code: 3 });
    say('로그인 확인 — 승인된 권한: ' + String(j.scope || '(알 수 없음)').split(' ').map(x => x.replace('https://www.googleapis.com/auth/', '')).join(', '));
    mask(env, j.access_token);
    return { token: j.access_token, scope: j.scope ? String(j.scope) : '' };
  }
  if (!c.access_token) throw Object.assign(new Error('액세스 토큰이 없습니다 — 다시 로그인하세요'), { code: 2 });
  mask(env, c.access_token);
  return { token: c.access_token, scope: '' };
}

function api(env, fetchFn, token) {
  const base = env.RICH300_API_BASE || 'https://script.googleapis.com', h = { authorization: 'Bearer ' + token };
  const hint = (st, msg) => st === 401 ? '로그인 만료 → 로그아웃 후 다시 실행' : st === 403 && /has not been used|disabled|SERVICE_DISABLED/i.test(msg) ? 'Apps Script API 가 꺼져 있음 → https://script.google.com/home/usersettings 에서 켠 뒤 몇 분 후 다시 실행' : st === 403 ? '권한 없음 → 프로젝트 소유자 계정으로 로그인했는지 확인' : st === 404 ? '프로젝트 ID 가 틀리거나 이 계정에 없는 프로젝트' : '';
  const req = async (method, id, suffix, body) => {
    const r = await fetchFn(base + '/v1/projects/' + encodeURIComponent(id) + suffix, { method, headers: body ? { ...h, 'content-type': 'application/json' } : h, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* 본문 아님 */ }
    if (r.status !== 200) { const msg = j && j.error && j.error.message || t; throw Object.assign(new Error('HTTP ' + r.status + ' ' + scrub(msg) + (hint(r.status, String(msg)) ? ' → ' + hint(r.status, String(msg)) : '')), { code: 4 }); }
    return j;
  };
  const toFiles = j => ((j && j.files) || []).map(f => ({ name: f.name, type: f.type, source: f.source }));
  return {
    get: async id => toFiles(await req('GET', id, '/content')),
    getAt: async (id, n) => toFiles(await req('GET', id, '/content?versionNumber=' + encodeURIComponent(n))),
    put: (id, files) => req('PUT', id, '/content', { files }),
    deployments: async id => { const out = []; let tok = ''; for (let i = 0; i < 10; i++) { const j = await req('GET', id, '/deployments?pageSize=50' + (tok ? '&pageToken=' + encodeURIComponent(tok) : '')); out.push(...(j.deployments || [])); tok = j.nextPageToken || ''; if (!tok) break; } return out; },
    deployment: (id, dep) => req('GET', id, '/deployments/' + encodeURIComponent(dep)),
    version: (id, description) => req('POST', id, '/versions', { description }),
    setDeployment: (id, dep, cfg) => req('PUT', id, '/deployments/' + encodeURIComponent(dep), { deploymentConfig: cfg }),
  };
}

// 기존 웹 앱 배포 선택: 버전이 고정된 WEB_APP 배포(HEAD 배포는 versionNumber 가 없다). 여러 개면 지정(--deployment-id)이 없을 때 가장 최근 갱신된 것을 고르고 전부 표시한다.
export const webUrl = d => (((d && d.entryPoints) || []).find(e => e.entryPointType === 'WEB_APP') || {}).webApp?.url || null;
export function pickDeployment(list, wanted) {
  const web = list.filter(d => webUrl(d));
  if (wanted) { const d = web.find(x => x.deploymentId === wanted); if (!d) throw Object.assign(new Error('지정한 배포 ID 를 웹 앱 배포 목록에서 찾지 못했습니다'), { code: 2 }); return { chosen: d, others: web.filter(x => x !== d) }; }
  const pinned = web.filter(d => d.deploymentConfig && d.deploymentConfig.versionNumber != null).sort((a, b) => String(b.updateTime || '').localeCompare(String(a.updateTime || '')));
  return { chosen: pinned[0] || null, others: pinned.slice(1) };
}

function readSrc(dir, readFile = fs.readFileSync) {
  const manifest = Object.fromEntries(readFile(path.join(dir, 'MANIFEST.txt'), 'utf8').split('\n').map(l => /^([0-9a-f]{64})\s+(\d+)\s+(\S+)\s*$/.exec(l)).filter(Boolean).map(m => [m[3], { sha: m[1], size: Number(m[2]) }]));
  const files = [];
  for (const f of REPO_FILES) {
    const p = path.join(dir, f.file);
    if (!fs.existsSync(p)) throw Object.assign(new Error('설치 파일이 없습니다: ' + f.file), { code: 2 });
    const buf = fs.readFileSync(p), want = manifest[f.file];
    if (!want || want.sha !== sha(buf) || want.size !== buf.length) throw Object.assign(new Error(f.file + ' 가 MANIFEST 와 다릅니다(잘렸거나 손상) — 아무것도 바꾸지 않았습니다'), { code: 2 });
    files.push({ name: f.name, type: f.type, source: buf.toString('utf8') });
  }
  const code = files.find(f => f.name === 'Code').source;
  if (!code.endsWith('\n}\n')) throw Object.assign(new Error('Code.gs 끝부분이 완결되지 않았습니다'), { code: 2 });
  try { new vm.Script(code); } catch (e) { throw Object.assign(new Error('Code.gs 문법 오류: ' + String(e.message).slice(0, 100)), { code: 2 }); }
  const compat = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gas-compat.mjs');
  if (fs.existsSync(compat)) { const r = spawnSync(process.execPath, [compat, path.join(dir, 'Code.gs')], { encoding: 'utf8' }); if (r.status !== 0) throw Object.assign(new Error('Code.gs 에 Apps Script 가 거부할 수 있는 문법이 있습니다: ' + String(r.stdout + r.stderr).slice(0, 200)), { code: 2 }); }
  if (!manifestSafe(files.find(f => f.name === 'appsscript').source)) throw Object.assign(new Error('설치 매니페스트가 나만 접근·접속한 사용자로 실행·V8 이 아닙니다'), { code: 2 });
  return { files, build: buildOf(code), manifest };
}

async function confirm(env) {
  if (env.RICH300_TTY) { const t = fs.readFileSync(env.RICH300_TTY, 'utf8').trim(); return /^y$/i.test(t); }
  let fd; try { fd = fs.openSync('/dev/tty', 'r'); } catch { throw Object.assign(new Error('터미널 입력을 사용할 수 없어 승인을 받을 수 없습니다. 아무것도 바꾸지 않았습니다'), { code: 2 }); }
  process.stdout.write('\n위 변경을 운영 프로젝트에 반영할까요? 반영하려면 y 를 입력하고 Enter (그 외는 취소): ');
  const b = Buffer.alloc(64), n = fs.readSync(fd, b, 0, 64, null); fs.closeSync(fd);
  return /^y\s*$/i.test(b.slice(0, n).toString('utf8'));
}

export async function run({ argv = process.argv.slice(2), env = process.env, fetchFn = fetch } = {}) {
  const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const src = arg('--src'), backupDir = arg('--backup'), id = arg('--script-id') || env.RICH300_SCRIPT_ID || PROD_SCRIPT_ID, wantManifest = argv.includes('--manifest'), dryRun = argv.includes('--dry-run');
  // --yes(무인 승인)는 GitHub Actions 의 main 브랜치 실행에서만 허용한다. 그 밖에서는 반드시 사람이 y 를 입력한다.
  const autoYes = argv.includes('--yes') && isCi(env) && env.GITHUB_REF === 'refs/heads/main';
  if (argv.includes('--yes') && !autoYes) throw Object.assign(new Error('--yes 는 GitHub Actions 의 main 브랜치 실행에서만 쓸 수 있습니다'), { code: 2 });
  if (!src || !backupDir) throw Object.assign(new Error('사용법: update.mjs --src <설치 파일 폴더> --backup <백업 폴더>'), { code: 2 });
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(id)) throw Object.assign(new Error('프로젝트 ID 형식이 올바르지 않습니다'), { code: 2 });
  const repo = readSrc(src);
  say('[PASS] 설치 파일 4개: SHA-256(MANIFEST)·문법·호환·매니페스트 안전 확인 — 목표 빌드 ' + repo.build);
  const tk = await loadAccessToken(env, fetchFn), A = api(env, fetchFn, tk.token);
  const have = new Set(tk.scope.split(' ').filter(Boolean).map(x => x.replace('https://www.googleapis.com/auth/', '')));
  if (tk.scope && !(have.has('script.deployments') && have.has('script.projects')))
    throw Object.assign(new Error('이 로그인에는 배포 권한(script.deployments)이 없습니다. 아무것도 바꾸지 않았습니다 → 로그아웃 후 새로 로그인해야 합니다'), { code: 8 });
  const remote = await A.get(id);
  fs.mkdirSync(backupDir, { recursive: true });
  fs.writeFileSync(path.join(backupDir, 'export.json'), JSON.stringify({ files: remote }));
  for (const f of remote) fs.writeFileSync(path.join(backupDir, f.name + (f.type === 'HTML' ? '.html' : f.type === 'JSON' ? '.json' : '.gs')), f.source);
  say('[PASS] 운영 프로젝트 ' + id.slice(-6) + ' 전체 ' + remote.length + '개 파일 백업: ' + backupDir + ' (export.json 포함)');
  if (!isRich300(remote)) throw Object.assign(new Error('이 프로젝트는 RICH300 운영 코드로 보이지 않습니다(다른 프로젝트일 수 있음). 아무것도 바꾸지 않았습니다'), { code: 2 });
  // 기존 웹 앱 배포(배포 ID·주소·연결 버전) 확인·백업
  const deps = await A.deployments(id), { chosen, others } = pickDeployment(deps, arg('--deployment-id') || env.RICH300_DEPLOYMENT_ID);
  fs.writeFileSync(path.join(backupDir, 'deployments.json'), JSON.stringify(deps, null, 1));
  if (!chosen && !argv.includes('--allow-no-deployment')) throw Object.assign(new Error('버전이 고정된 기존 웹 앱 배포를 찾지 못했습니다. 새 배포를 만들면 주소가 바뀌므로 아무것도 바꾸지 않고 중단합니다(소스만 바꾸려면 --allow-no-deployment)'), { code: 2 });
  if (chosen) mask(env, chosen.deploymentId, webUrl(chosen));
  const oldCfg = chosen ? { ...chosen.deploymentConfig } : null, oldUrl = chosen ? webUrl(chosen) : null, oldVer = oldCfg ? oldCfg.versionNumber : null;
  if (chosen) say('[PASS] 기존 웹 앱 배포 …' + chosen.deploymentId.slice(-8) + ' (현재 버전 ' + oldVer + ', ' + (oldCfg.description || '설명 없음') + ') 백업: deployments.json' + (others.length ? ' — 웹 앱 배포가 ' + (others.length + 1) + '개라 가장 최근 갱신된 것을 골랐습니다: ' + others.map(d => '…' + d.deploymentId.slice(-8) + '(v' + (d.deploymentConfig || {}).versionNumber + ')').join(', ') + ' 도 있음' : ''));
  const curBuild = buildOf((remote.find(f => f.name === 'Code') || {}).source), plan = planMerge(remote, repo.files, { updateManifest: wantManifest });
  let deployedBuild = null, deployedSame = false;
  if (chosen) {
    const dv = await A.getAt(id, oldVer); deployedBuild = buildOf((dv.find(f => f.name === 'Code') || {}).source);
    deployedSame = !mismatches(plan.files, dv).length;
  }
  say('\n운영 소스(HEAD) 빌드 ' + curBuild + (chosen ? ' · 웹 앱에 배포된 버전 ' + oldVer + ' 빌드 ' + deployedBuild : '') + '  →  목표 빌드 ' + repo.build);
  const label = { same: '변경 없음', replace: '교체', add: '추가', 'keep-remote-only': '운영에만 있음 — 그대로 유지', 'keep-manifest-differs': '매니페스트가 다름 — 기본은 유지(바꾸려면 --manifest)', 'replace-manifest': '매니페스트 교체' };
  for (const r of plan.rows) say('  - ' + r.name + ': ' + label[r.action] + (r.action === 'replace' ? ` (${r.from}→${r.to}바이트, sha ${r.shaFrom}→${r.shaTo})` : ''));
  say('  (스크립트 속성·트리거·시트는 변경하지 않습니다)');
  if (plan.manifestDiffers && !wantManifest) say('  ※ 설치 매니페스트가 운영과 의미상 다릅니다(권한 범위·웹 앱 설정). 이번 교체에는 포함하지 않았습니다.');
  const needDeploy = !!chosen && !deployedSame;
  if (!plan.changed && !needDeploy) { say('\n[PASS] 소스도 웹 앱 배포 버전도 이미 목표와 같습니다. 변경 없이 종료합니다.'); return 0; }
  if (chosen) say('  - 웹 앱 배포 …' + chosen.deploymentId.slice(-8) + ': ' + (needDeploy ? '새 버전을 만들어 이 배포에 연결(배포 ID·주소·접근 권한 유지)' : '이미 목표 내용') + (oldUrl && !isCi(env) ? '\n    주소: ' + oldUrl : ''));
  if (dryRun) { say('\n[PASS] 점검 전용(--dry-run): 로그인·권한·백업·비교까지 끝났고 아무것도 바꾸지 않았습니다.'); return 0; }
  if (!(autoYes || await confirm(env))) { say('취소했습니다. 아무것도 바꾸지 않았습니다.'); return 1; }
  const recheck = await A.get(id);
  if (mismatches(remote, recheck).length) throw Object.assign(new Error('승인 대기 중 운영 프로젝트가 바뀌었습니다 — 덮어쓰지 않고 중단합니다. 처음부터 다시 실행하세요'), { code: 5 });
  let healthLine = '';
  let contentPut = false, deployMoved = false, newVer = null, backupVer = null;
  try {
    // 프로젝트 안에 되돌릴 지점을 남긴다: 현재 소스(HEAD)가 배포된 버전과 다르면 그 상태를 별도 버전으로 저장(Apps Script 버전은 불변이라 사실상 백업).
    if (chosen && plan.changed && mismatches(remote, await A.getAt(id, oldVer)).length) {
      const bv = await A.version(id, '백업 ' + curBuild + ' (배포 전 소스, ' + new Date().toISOString().slice(0, 16) + 'Z)'); backupVer = bv && bv.versionNumber;
      if (backupVer) say('[PASS] 배포 전 소스를 프로젝트 안에 버전 ' + backupVer + ' 로 백업했습니다');
    }
    if (plan.changed) {
      contentPut = true; await A.put(id, plan.files);
      let bad = ['미확인'];
      for (let i = 0; i < 6 && bad.length; i++) { if (i) await new Promise(r => setTimeout(r, Number(env.RICH300_POLL_SLEEP_MS ?? 4000))); bad = mismatches(plan.files, await A.get(id)); }
      if (bad.length) throw new Error('반영 후 내용이 다릅니다: ' + bad.join(', '));
      say('[PASS] 소스 교체·재확인');
    }
    if (needDeploy) {
      const v = await A.version(id, 'RICH300 build ' + repo.build + ' (' + (env.RICH300_COMMIT || 'tool') + ')');
      newVer = v && v.versionNumber; if (!newVer) throw new Error('새 버전 번호를 받지 못했습니다');
      const vf = await A.getAt(id, newVer), vb = mismatches(plan.files, vf);
      if (vb.length) throw new Error('새 버전 ' + newVer + ' 의 내용이 목표와 다릅니다: ' + vb.join(', '));
      say('[PASS] 새 GAS 버전 ' + newVer + ' 생성·내용 일치');
      deployMoved = true;
      const upd = await A.setDeployment(id, chosen.deploymentId, { ...oldCfg, versionNumber: newVer });
      // 갱신 응답과 재조회를 모두 본다. 재조회는 반영이 늦을 수 있어 몇 번 기다리며 다시 읽는다(숫자/문자열 표기 차이도 흡수).
      const check = d => { const bad = []; if (d.deploymentId !== chosen.deploymentId) bad.push('배포 ID'); if (Number((d.deploymentConfig || {}).versionNumber) !== Number(newVer)) bad.push('연결 버전'); if (webUrl(d) !== oldUrl) bad.push('웹 앱 주소'); return bad; };
      let lastD = upd || {}, bad = check(lastD).length ? ['미확인'] : [];
      for (let i = 0; i < 8 && bad.length; i++) { if (i) await new Promise(r => setTimeout(r, Number(env.RICH300_POLL_SLEEP_MS ?? 4000))); lastD = await A.deployment(id, chosen.deploymentId); bad = check(lastD); }
      if (bad.length) throw new Error('배포 확인에서 다른 항목: ' + bad.join(', ') + ' (관측 버전 ' + JSON.stringify((lastD.deploymentConfig || {}).versionNumber) + ', 기대 ' + newVer + ')');
      say('[PASS] 기존 웹 앱 배포 …' + chosen.deploymentId.slice(-8) + ' 를 버전 ' + oldVer + ' → ' + newVer + ' 로 갱신(ID·주소 동일)');
      let hb = null;
      for (let i = 0; i < 4 && !hb; i++) { if (i) await new Promise(r => setTimeout(r, Number(env.RICH300_POLL_SLEEP_MS ?? 4000))); hb = await healthBuild(env, fetchFn, tk.token, oldUrl); }
      if (hb && hb !== repo.build) throw new Error('운영 웹 앱 health 의 빌드가 ' + hb + ' 입니다(목표 ' + repo.build + ')');
      healthLine = hb ? '[PASS] 운영 웹 앱 health 빌드 ' + hb + ' = 목표' : '(웹 앱 health 를 자동으로 읽지 못했습니다 — 접근이 "나만"이라 정상일 수 있음. 웹 앱 주소 ?p=health 에서 빌드 ' + repo.build + ' 인지 확인하세요)';
    }
  } catch (e) {
    say('[FAIL] ' + scrub(e.message) + ' — 배포 버전과 소스를 이전 상태로 복구합니다');
    let ok = true;
    if (deployMoved) { try { await A.setDeployment(id, chosen.deploymentId, oldCfg); const d = await A.deployment(id, chosen.deploymentId); const good = Number((d.deploymentConfig || {}).versionNumber) === Number(oldVer) && webUrl(d) === oldUrl; ok = ok && good; say(good ? '[PASS] 웹 앱 배포를 버전 ' + oldVer + ' 로 되돌리고 확인했습니다' : '[FAIL] 배포 복구 확인 실패 — deployments.json 참고'); } catch (e2) { ok = false; say('[FAIL] 배포 복구 실패: ' + scrub(e2.message) + ' — 배포 …' + chosen.deploymentId.slice(-8) + ' 를 버전 ' + oldVer + ' 로 수동 복원 필요'); } }
    if (contentPut) { try { await A.put(id, remote); const bad = mismatches(remote, await A.get(id)); ok = ok && !bad.length; say(bad.length ? '[FAIL] 소스 복구 후에도 다른 파일: ' + bad.join(', ') + ' — 백업 폴더 ' + backupDir + ' 를 보관하고 알려 주세요' : '[PASS] 소스를 백업 내용으로 복구했고 일치함을 확인했습니다'); } catch (e2) { ok = false; say('[FAIL] 소스 복구 실패: ' + scrub(e2.message) + ' — 백업 폴더 ' + backupDir + ' 의 export.json 이 원본입니다'); } }
    if (backupVer) say('(배포 전 소스 백업은 버전 ' + backupVer + ' 에 남아 있습니다)');
    if (newVer) say('(생성된 버전 ' + newVer + ' 은 Apps Script 규칙상 삭제되지 않고 남지만 어디에도 연결돼 있지 않습니다)');
    return ok ? 4 : 7;
  }
  const after = await A.get(id), nb = buildOf((after.find(f => f.name === 'Code') || {}).source);
  say('\n[PASS] 반영 완료 — 소스 빌드 ' + nb + ' (목표 ' + repo.build + ' ' + (nb === repo.build ? '일치' : '불일치') + '), 파일 ' + after.length + '개, 운영에만 있던 파일 보존: ' + plan.rows.filter(r => r.action === 'keep-remote-only').map(r => r.name).join(', ') + ' (없으면 비어 있음)');
  if (healthLine) say(healthLine);
  if (chosen && !isCi(env)) say('웹 앱 주소(변경 없음): ' + oldUrl + '?p=health');
  say('백업(소스·배포 정보)은 ' + backupDir + ' 에 남아 있습니다.');
  return nb === repo.build ? 0 : 6;
}

// 웹 앱 health 의 빌드 ID 를 로그인 토큰으로 읽어 본다(접근 권한이 나만 접근이라 실패할 수 있음 — 실패해도 배포 결과에는 영향 없음).
async function healthBuild(env, fetchFn, token, url) {
  try {
    let u = url + '?p=health';
    for (let i = 0; i < 5; i++) {
      const r = await fetchFn(u, { redirect: 'manual', headers: { authorization: 'Bearer ' + token } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u).toString(); continue; }
      if (r.status !== 200) return null;
      return (/코드 빌드\s*([0-9a-f]{12})/.exec(await r.text()) || [])[1] || null;
    }
  } catch { /* 확인 불가 */ }
  return null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  run().then(c => process.exit(c)).catch(e => { console.error('[FAIL] ' + scrub(e.message || e)); process.exit(e.code || 1); });
}
