// RICH300 운영 업데이터(update.mjs) 시험: 가짜 Apps Script API 서버로 반영·취소·복구·보존을 확인한다(실제 Google 호출 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

async function withServer(initial, { corruptOnPut = false, mutateBetweenGets = false } = {}, fn) {
  const state = { files: structuredClone(initial), puts: [], gets: 0 };
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8'), send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.url === '/token') return send(200, { access_token: 'ya29.fake-token', scope: 'https://www.googleapis.com/auth/script.projects' });
      if (req.headers.authorization !== 'Bearer ya29.fake-token') return send(401, { error: { message: 'bad token' } });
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
  try { return await fn({ state, env, tmp, answer: a => fs.writeFileSync(tty, a + '\n'), exec: () => run({ argv: ['--src', SRC, '--backup', path.join(tmp, 'backup')], env }) }); }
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
  });
});
test('이미 같은 내용이면 아무것도 쓰지 않는다', async () => {
  const same = baseRemote(); same[1].source = repoCode;
  await withServer(same, {}, async ({ state, answer, exec }) => { answer('y'); assert.equal(await quiet(exec), 0); assert.equal(state.puts.length, 0); });
});
test('승인하지 않으면(y 아님) 쓰지 않는다', async () => {
  await withServer(baseRemote(), {}, async ({ state, answer, exec }) => { answer('n'); assert.equal(await quiet(exec), 1); assert.equal(state.puts.length, 0); });
});
test('승인 대기 중 운영 프로젝트가 바뀌면 덮어쓰지 않고 중단한다', async () => {
  await withServer(baseRemote(), { mutateBetweenGets: true }, async ({ state, answer, exec }) => {
    answer('y'); await assert.rejects(quiet(exec), e => e.code === 5); assert.equal(state.puts.length, 0);
  });
});
test('반영 후 내용이 다르면 백업으로 자동 복구하고 실패(4)로 끝난다', async () => {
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
  assert.match(sh, /set -euo pipefail/); assert.match(sh, /\$CLASP logout/); assert.match(sh, /rm -f "\$HOME\/\.clasprc\.json"/);
  assert.doesNotMatch(sh, /git (push|commit)|gh secret|GITHUB_TOKEN/);                                         // 토큰·인증정보를 GitHub 에 올리지 않는다
});
