// RICH300 운영 업데이터(update.mjs) 시험: 가짜 Apps Script API 서버로 반영·취소·복구·보존을 확인한다(실제 Google 호출 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { run, planMerge, mismatches, isRich300, buildOf, sameText, manifestKey, PROD_SCRIPT_ID } from '../deploy/update.mjs';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps-script');
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const ID = PROD_SCRIPT_ID;
const repoCode = read('Code.gs'), TARGET_BUILD = buildOf(repoCode);

const baseRemote = () => [
  { name: 'appsscript', type: 'JSON', source: JSON.stringify(JSON.parse(read('appsscript.json')), null, 2) + '\n' },       // 서식만 다른 같은 매니페스트
  { name: 'Code', type: 'SERVER_JS', source: repoCode.replace(/RICH300_BUILD = '[0-9a-f]{12}'/, "RICH300_BUILD = '000000000000'") },
  { name: 'Fill', type: 'HTML', source: read('Fill.html') + '\n\n' },                // 끝 공백만 다름 → 건드리지 않아야 한다
  { name: 'TemporaryFeedDiagnostic', type: 'SERVER_JS', source: 'function temporaryFeedDiagnostic() { return 1; }\n' },
  { name: 'Quick', type: 'HTML', source: read('Quick.html') },
];

const DEP = 'AKfycbxPRODDEPLOYMENTID0000000000000000000000000000000000000000';
const URL_ = 'https://script.google.com/macros/s/' + DEP + '/exec';
async function withServer(initial, { corruptOnPut = false, mutateBetweenGets = false, failDeploy = false, lagGets = 0, scope = 'https://www.googleapis.com/auth/script.projects https://www.googleapis.com/auth/script.deployments', deployments, staleDeployed = true } = {}, fn) {
  const state = { files: structuredClone(initial), puts: [], gets: 0, versions: { 7: structuredClone(initial) }, nextVer: 8, versionCalls: 0, dep: { deploymentId: DEP, updateTime: '2026-12-10T00:00:00Z', deploymentConfig: { scriptId: ID, description: '운영', manifestFileName: 'appsscript', versionNumber: 7 }, entryPoints: [{ entryPointType: 'WEB_APP', webApp: { url: URL_ } }] }, depPuts: [] };
  if (!staleDeployed) state.versions[7] = null;
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8'), send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.url === '/token') return send(200, { access_token: 'ya29.fake-token', scope });
      if (req.headers.authorization !== 'Bearer ya29.fake-token') return send(401, { error: { message: 'bad token' } });
      const dm = /^\/v1\/projects\/([^/]+)\/deployments(?:\/([^/?]+))?(?:\?.*)?$/.exec(req.url);
      if (dm) {
        if (req.method === 'GET' && !dm[2]) return send(200, { deployments: deployments ? deployments(state) : [{ deploymentId: 'HEAD-DEPLOY', deploymentConfig: { scriptId: ID }, entryPoints: [{ entryPointType: 'WEB_APP', webApp: { url: 'https://script.google.com/macros/s/HEAD/dev' } }] }, state.dep] });
        if (req.method === 'GET') { if (dm[2] !== DEP) return send(404, {}); if (state.lag > 0) { state.lag--; return send(200, { ...state.dep, deploymentConfig: { ...state.dep.deploymentConfig, versionNumber: 7 } }); } return send(200, state.dep); }
        if (req.method === 'PUT' && dm[2] === DEP) { const cfg = JSON.parse(body).deploymentConfig; state.depPuts.push(cfg); if (failDeploy && state.depPuts.length === 1) return send(500, { error: { message: 'deploy boom' } }); const prev = state.dep; state.dep = { ...state.dep, deploymentConfig: cfg }; state.lag = lagGets; return send(200, lagGets ? prev : state.dep); }
        return send(405, {});
      }
      if (req.method === 'POST' && /\/versions$/.test(req.url)) { state.versionCalls++; const n = state.nextVer++; state.versions[n] = structuredClone(state.files); return send(200, { versionNumber: n, description: JSON.parse(body).description }); }
      const vm_ = /^\/v1\/projects\/([^/]+)\/content\?versionNumber=(\d+)$/.exec(req.url);
      if (vm_) return state.versions[vm_[2]] ? send(200, { files: state.versions[vm_[2]] }) : send(404, {});
      const m = /^\/v1\/projects\/([^/]+)\/content$/.exec(req.url);
      if (!m) return send(404, {});
      if (m[1] !== ID) return send(404, { error: { message: 'not found' } });
      if (req.method === 'GET') { state.gets++; if (mutateBetweenGets && state.gets === 2) state.files[0].source += '\n// 누군가 수정'; return send(200, { files: state.files }); }
      if (req.method === 'PUT') {
        const files = JSON.parse(body).files; state.puts.push(structuredClone(files));
        state.files = corruptOnPut && state.puts.length === 1 ? files.map(f => f.name === 'Code' ? { ...f, source: f.source.slice(0, -50) } : f) : files;
        return send(200, { files: state.files });
      }
      send(405, {});
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r300u-'));
  const rc = path.join(tmp, 'clasprc.json'); fs.writeFileSync(rc, JSON.stringify({ tokens: { default: { client_id: 'c', client_secret: 's', refresh_token: 'r' } } }));
  const tty = path.join(tmp, 'tty'); const env = { HOME: tmp, RICH300_API_BASE: 'http://127.0.0.1:' + port, RICH300_TOKEN_URL: 'http://127.0.0.1:' + port + '/token', RICH300_CLASPRC: rc, RICH300_TTY: tty, RICH300_POLL_SLEEP_MS: '0' };
  try { return await fn({ state, env, tmp, answer: a => fs.writeFileSync(tty, a + '\n'), exec: (extra = [], over = {}) => run({ argv: ['--src', SRC, '--backup', path.join(tmp, 'backup'), ...extra], env: { ...env, ...over }, fetchFn: (u, o) => String(u).startsWith(URL_) ? Promise.resolve(new Response(state.health === null ? 'x' : '<p>코드 빌드 ' + (state.health || TARGET_BUILD) + ' (배포된 웹앱이 이 빌드와 같아야 합니다)</p>', { status: 200 })) : fetch(u, o) }) }); }
  finally { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
}
const quiet = async f => { const log = console.log; console.log = () => {}; try { return await f(); } finally { console.log = log; } };

test('planMerge: 바뀐 Code 만 교체하고 운영 전용 파일·같은 내용 파일·매니페스트는 그대로 둔다', () => {
  const remote = baseRemote(), repo = ['Code', 'Fill', 'Quick', 'appsscript'].map(n => ({ name: n, type: n === 'Code' ? 'SERVER_JS' : n === 'appsscript' ? 'JSON' : 'HTML', source: read({ Code: 'Code.gs', Fill: 'Fill.html', Quick: 'Quick.html', appsscript: 'appsscript.json' }[n]) }));
  const p = planMerge(remote, repo);
  assert.equal(p.changed, true);
  const by = Object.fromEntries(p.rows.map(r => [r.name, r.action]));
  assert.deepEqual(by, { appsscript: 'same', Code: 'replace', Fill: 'same', TemporaryFeedDiagnostic: 'keep-remote-only', Quick: 'same' });
  assert.deepEqual(p.files.map(f => f.name), remote.map(f => f.name));                         // 순서·개수 보존
  assert.equal(p.files.find(f => f.name === 'Fill').source, remote.find(f => f.name === 'Fill').source);
  assert.equal(p.files.find(f => f.name === 'Code').source, repoCode);
});
test('매니페스트가 의미상 다르면 기본은 유지하고 --manifest 일 때만 교체한다', () => {
  const remote = baseRemote(), m = JSON.parse(remote[0].source); m.oauthScopes = [...m.oauthScopes, 'https://www.googleapis.com/auth/drive'];
  remote[0].source = JSON.stringify(m);
  const repo = [{ name: 'appsscript', type: 'JSON', source: read('appsscript.json') }];
  assert.notEqual(manifestKey(remote[0].source), manifestKey(read('appsscript.json')));
  const keep = planMerge(remote, repo); assert.equal(keep.files[0].source, remote[0].source); assert.equal(keep.manifestDiffers, true); assert.equal(keep.changed, false);
  const rep = planMerge(remote, repo, { updateManifest: true }); assert.equal(rep.files[0].source, repo[0].source); assert.equal(rep.changed, true);
});
test('isRich300 는 다른 프로젝트·S0 시험 프로젝트를 거부한다', () => {
  assert.equal(isRich300(baseRemote()), true);
  assert.equal(isRich300([{ name: 'Code', source: 'function doGet() {}' }]), false);
  assert.equal(isRich300([{ name: 'Code', source: baseRemote()[1].source + '\nfunction s0Tick(){}' }]), false);
  assert.deepEqual(mismatches(baseRemote(), baseRemote()), []);
  assert.ok(sameText('a\r\nb \n', 'a\nb'));
});

test('정상 반영: 백업 → 비교 → y 승인 → Code 만 교체, 5개 파일·운영 전용 파일 보존, 목표 빌드 확인', async () => {
  await withServer(baseRemote(), {}, async ({ state, env, tmp, answer, exec }) => {
    answer('y'); const rc = await quiet(exec);
    assert.equal(rc, 0); assert.equal(state.puts.length, 1);
    const put = state.puts[0]; assert.deepEqual(put.map(f => f.name), baseRemote().map(f => f.name));
    assert.equal(put.find(f => f.name === 'TemporaryFeedDiagnostic').source, baseRemote()[3].source);
    assert.equal(put.find(f => f.name === 'Code').source, repoCode); assert.equal(buildOf(state.files.find(f => f.name === 'Code').source), TARGET_BUILD);
    const backup = JSON.parse(fs.readFileSync(path.join(tmp, 'backup', 'export.json'), 'utf8'));          // 백업은 교체 전 원본
    assert.equal(buildOf(backup.files.find(f => f.name === 'Code').source), '000000000000'); assert.equal(backup.files.length, 5);
    assert.ok(!JSON.stringify(backup).includes('ya29'));                                                    // 토큰은 백업에 없다
    // 배포: 새 버전 생성 → 기존 배포 ID 에 연결, 주소·설명 유지, 이전 배포 정보 백업
    assert.equal(state.versionCalls, 1); assert.equal(state.depPuts.length, 1); assert.equal(state.depPuts[0].versionNumber, 8);
    assert.equal(state.dep.deploymentId, DEP); assert.equal(state.dep.deploymentConfig.description, '운영'); assert.equal(state.dep.entryPoints[0].webApp.url, URL_);
    assert.equal(buildOf(state.versions[8].find(f => f.name === 'Code').source), TARGET_BUILD);
    const bd = JSON.parse(fs.readFileSync(path.join(tmp, 'backup', 'deployments.json'), 'utf8')); assert.equal(bd.find(d => d.deploymentId === DEP).deploymentConfig.versionNumber, 7);
  });
});
test('소스는 이미 같고 배포 버전만 낡았으면 소스는 쓰지 않고 새 버전만 만들어 연결한다', async () => {
  const same = baseRemote(); same[1].source = repoCode;
  await withServer(same, {}, async ({ state, answer, exec }) => { state.versions[7] = baseRemote(); answer('y'); assert.equal(await quiet(exec), 0); assert.equal(state.puts.length, 0); assert.equal(state.versionCalls, 1); assert.equal(state.dep.deploymentConfig.versionNumber, 8); });
});
test('배포 갱신이 실패하면 배포 버전과 소스를 모두 이전 상태로 되돌린다', async () => {
  await withServer(baseRemote(), { failDeploy: true }, async ({ state, answer, exec }) => {
    answer('y'); const rc = await quiet(exec);
    assert.equal(rc, 4); assert.equal(state.dep.deploymentConfig.versionNumber, 7); assert.equal(state.dep.deploymentId, DEP);
    assert.deepEqual(mismatches(baseRemote(), state.files), []);
  });
});
test('소스 반영이 어긋나면 새 버전·배포 변경 없이 복구한다', async () => {
  await withServer(baseRemote(), { corruptOnPut: true }, async ({ state, answer, exec }) => {
    answer('y'); assert.equal(await quiet(exec), 4); assert.equal(state.versionCalls, 0); assert.equal(state.depPuts.length, 0); assert.equal(state.dep.deploymentConfig.versionNumber, 7);
  });
});
test('웹 앱 배포가 없으면 새 배포를 만들지 않고 쓰기 전에 중단한다', async () => {
  await withServer(baseRemote(), { deployments: () => [{ deploymentId: 'HEAD-DEPLOY', deploymentConfig: { scriptId: ID }, entryPoints: [{ entryPointType: 'WEB_APP', webApp: { url: 'https://x/dev' } }] }] }, async ({ state, answer, exec }) => {
    answer('y'); await assert.rejects(quiet(exec), e => e.code === 2); assert.equal(state.puts.length, 0); assert.equal(state.versionCalls, 0);
  });
});
test('배포 권한(script.deployments)이 없는 로그인은 쓰기 전에 코드 8 로 막는다', async () => {
  await withServer(baseRemote(), { scope: 'https://www.googleapis.com/auth/script.projects' }, async ({ state, answer, exec }) => {
    answer('y'); await assert.rejects(quiet(exec), e => e.code === 8); assert.equal(state.puts.length, 0);
  });
});
test('소스와 배포 버전이 모두 이미 같으면 아무것도 하지 않는다', async () => {
  const same = baseRemote(); same[1].source = repoCode;
  await withServer(same, {}, async ({ state, answer, exec }) => { state.versions[7] = structuredClone(same); answer('y'); assert.equal(await quiet(exec), 0); assert.equal(state.puts.length, 0); assert.equal(state.versionCalls, 0); });
});
test('승인하지 않으면(y 아님) 쓰지 않는다', async () => {
  await withServer(baseRemote(), {}, async ({ state, answer, exec }) => { answer('n'); assert.equal(await quiet(exec), 1); assert.equal(state.puts.length, 0); });
});
test('승인 대기 중 운영 프로젝트가 바뀌면 덮어쓰지 않고 중단한다', async () => {
  await withServer(baseRemote(), { mutateBetweenGets: true }, async ({ state, answer, exec }) => {
    answer('y'); await assert.rejects(quiet(exec), e => e.code === 5); assert.equal(state.puts.length, 0);
  });
});
test('(구) 반영 후 내용이 다르면 백업으로 자동 복구하고 실패(4)로 끝난다', async () => {
  await withServer(baseRemote(), { corruptOnPut: true }, async ({ state, answer, exec }) => {
    answer('y'); const rc = await quiet(exec);
    assert.equal(rc, 4); assert.equal(state.puts.length, 2);
    assert.deepEqual(mismatches(baseRemote(), state.files), []);                                              // 운영이 교체 전 원본으로 돌아감
  });
});
test('RICH300 이 아닌 프로젝트면 아무것도 쓰지 않는다', async () => {
  await withServer([{ name: 'Code', type: 'SERVER_JS', source: 'function doGet() {}' }, { name: 'appsscript', type: 'JSON', source: '{}' }], {}, async ({ state, answer, exec }) => {
    answer('y'); await assert.rejects(quiet(exec), e => e.code === 2); assert.equal(state.puts.length, 0);
  });
});
test('프로젝트 ID 형식 오류·설치 파일 손상은 네트워크 호출 전에 막는다', async () => {
  await assert.rejects(run({ argv: ['--src', SRC, '--backup', '/tmp/x', '--script-id', 'bad'], env: {} }), e => e.code === 2);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r300bad-'));
  for (const f of ['Code.gs', 'Fill.html', 'Quick.html', 'appsscript.json', 'MANIFEST.txt']) fs.copyFileSync(path.join(SRC, f), path.join(tmp, f));
  fs.appendFileSync(path.join(tmp, 'Code.gs'), '\n// 손상');                                                    // MANIFEST 해시와 달라짐
  await assert.rejects(run({ argv: ['--src', tmp, '--backup', path.join(tmp, 'b')], env: {} }), e => /MANIFEST/.test(e.message));
  fs.rmSync(tmp, { recursive: true, force: true });
});
test('래퍼 스크립트: 문법·토큰 비저장·보존 원칙 점검', () => {
  const sh = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'clasp-update.sh'), 'utf8');
  assert.match(sh, /set -euo pipefail/); assert.match(sh, /\$CLASP logout/); assert.match(sh, /rm -f "\$HOME\/\.clasprc\.json"/); assert.match(sh, /script\.deployments/);
  assert.doesNotMatch(sh, /git (push|commit)|gh secret|GITHUB_TOKEN/);                                         // 토큰·인증정보를 GitHub 에 올리지 않는다
});

const CI = { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main' };
test('--yes 는 GitHub Actions 의 main 에서만 허용된다(그 밖에서는 거부)', async () => {
  await withServer(baseRemote(), {}, async ({ state, exec }) => {
    await assert.rejects(quiet(() => exec(['--yes'])), e => e.code === 2); assert.equal(state.puts.length, 0);
    await assert.rejects(quiet(() => exec(['--yes'], { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/feature' })), e => e.code === 2);
    assert.equal(await quiet(() => exec(['--yes'], CI)), 0); assert.equal(state.dep.deploymentConfig.versionNumber, 8);   // HEAD 가 배포 버전과 같아 백업 버전 없이 새 빌드만
    assert.equal(state.dep.deploymentId, DEP);
  });
});
test('배포 전 소스가 배포 버전과 다르면 프로젝트 안에 백업 버전을 남긴다', async () => {
  await withServer(baseRemote(), {}, async ({ state, answer, exec }) => {
    state.versions[7] = baseRemote().map(f => f.name === 'Code' ? { ...f, source: f.source + '\n// 이전 배포' } : f);
    answer('y'); assert.equal(await quiet(exec), 0); assert.equal(state.versionCalls, 2);
    assert.equal(buildOf(state.versions[8].find(f => f.name === 'Code').source), '000000000000');
  });
});
test('--dry-run 은 아무것도 바꾸지 않는다', async () => {
  await withServer(baseRemote(), {}, async ({ state, exec }) => { assert.equal(await quiet(() => exec(['--dry-run'])), 0); assert.equal(state.puts.length + state.versionCalls + state.depPuts.length, 0); });
});
test('운영 health 가 목표와 다른 빌드를 보이면 배포·소스를 모두 되돌린다', async () => {
  await withServer(baseRemote(), {}, async ({ state, exec }) => {
    state.health = 'aaaaaaaaaaaa'; assert.equal(await quiet(() => exec(['--yes'], CI)), 4);
    assert.equal(state.dep.deploymentConfig.versionNumber, 7); assert.deepEqual(mismatches(baseRemote(), state.files), []);
  });
});
test('CI 로그에는 토큰·배포 ID·주소가 평문으로 나오지 않는다', async () => {
  await withServer(baseRemote(), {}, async ({ exec }) => {
    const lines = []; const log = console.log; console.log = (...a) => lines.push(a.join(' '));
    try { await exec(['--yes'], CI); } finally { console.log = log; }
    const shown = lines.filter(l => !l.startsWith('::add-mask::')).join('\n');
    assert.ok(!shown.includes('ya29') && !shown.includes(DEP) && !shown.includes('/macros/s/'));
    assert.ok(lines.some(l => l === '::add-mask::' + DEP));
  });
});

const DEPLOY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy');
const WF = fs.readFileSync(path.join(DEPLOY, '..', '..', '.github', 'workflows', 'rich300-deploy.yml'), 'utf8');
test('자동 배포 워크플로: main 전용·전체 테스트 후 배포·환경 Secret·마스킹·롤백 경로', () => {
  assert.match(WF, /github\.ref == 'refs\/heads\/main'/); assert.match(WF, /needs: verify/); assert.match(WF, /environment: rich300-production/);
  assert.match(WF, /vars\.RICH300_AUTODEPLOY == 'on'/); assert.match(WF, /confirm.*deploy-rich300|deploy-rich300/);
  assert.match(WF, /rich300\/test\/\*\.test\.mjs/); assert.match(WF, /radar-service\/test\/\*\.test\.mjs/); assert.match(WF, /cmp "rich300\/apps-script/);
  assert.match(WF, /--yes/); assert.match(WF, /rm -f "\$HOME\/\.clasprc\.json"/); assert.match(WF, /disable_notification/);
  assert.doesNotMatch(WF, /upload-artifact/);                                                                   // 공개 저장소: 백업·배포 정보를 아티팩트로 올리지 않는다
  assert.doesNotMatch(WF, /pull_request/); assert.doesNotMatch(WF, /echo[^\n]*\$\{?(RICH300_CLASPRC|TELEGRAM_BOT_TOKEN)/);
  assert.doesNotMatch(WF, /\bset -x\b/);
});
test('최초 승인 스크립트: 점검 통과 후에만 Secret 등록, 토큰 비출력, 로그인 정보 삭제', () => {
  const sh = fs.readFileSync(path.join(DEPLOY, 'clasp-authorize.sh'), 'utf8');
  assert.ok(sh.indexOf('--dry-run') < sh.indexOf('secret set')); assert.match(sh, /secret set RICH300_CLASPRC --env "\$ENV_NAME"[^\n]*< "\$HOME\/\.clasprc\.json"/);
  assert.match(sh, /custom_branch_policies":true/); assert.match(sh, /name=main/); assert.match(sh, /rm -f "\$HOME\/\.clasprc\.json"/); assert.match(sh, /script\.deployments/);
  assert.doesNotMatch(sh, /cat "\$HOME\/\.clasprc\.json"|echo[^\n]*clasprc|auth token|set -x/);
});
test('최초 승인 스크립트 리허설: 점검이 실패하면 gh 를 호출하지 않는다(Secret 미등록)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r300a-'));
  const clasp = path.join(tmp, 'clasp'), gh = path.join(tmp, 'gh'), calls = path.join(tmp, 'calls'), tty = path.join(tmp, 'tty');
  fs.writeFileSync(clasp, '#!/usr/bin/env bash\necho \'{"tokens":{"default":{"client_id":"c","client_secret":"s","refresh_token":"r"}}}\' > "$HOME/.clasprc.json"\n', { mode: 0o755 });
  fs.writeFileSync(gh, '#!/usr/bin/env bash\necho "$@" >> ' + calls + '\n', { mode: 0o755 }); fs.writeFileSync(tty, 'x\n');
  const r = spawnSync('bash', [path.join(DEPLOY, 'clasp-authorize.sh'), '0'.repeat(40)], { encoding: 'utf8', env: { ...process.env, HOME: tmp, RICH300_CLASP: clasp, RICH300_GH: gh, RICH300_TTY_DEV: tty } });
  assert.notEqual(r.status, 0); assert.ok(!fs.existsSync(calls)); assert.ok(!fs.existsSync(path.join(tmp, '.clasprc.json')));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('배포 연결 버전이 잠시 늦게 보여도 기다렸다가 확인하고 성공한다(롤백하지 않음)', async () => {
  await withServer(baseRemote(), { lagGets: 3 }, async ({ state, answer, exec }) => {
    answer('y'); assert.equal(await quiet(exec), 0); assert.equal(state.dep.deploymentConfig.versionNumber, 8); assert.equal(state.depPuts.length, 1);
  });
});
