import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

// Only executed attempts count; skipped gates do not reset the streak.
export function nextHealth(previous, tests, radar, attempt) {
  const old = previous && typeof previous === 'object' ? previous : {};
  const failed = tests === 'failure' || radar === 'failure';
  const succeeded = tests === 'success' && radar === 'success';
  if (!failed && !succeeded) return { state: old, notify: false };
  if (old.attempt === attempt) return { state: old, notify: false };
  if (succeeded) return { state: { failures: 0, notified: false, attempt }, notify: false };
  const failures = (Number.isSafeInteger(old.failures) && old.failures >= 0 ? old.failures : 0) + 1;
  const state = { failures, notified: old.notified === true, attempt };
  return { state, notify: failures >= 3 && !state.notified };
}

export async function recordHealth({ file, tests, radar, attempt, send }) {
  let previous = {};
  try { previous = JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
  const { state, notify } = nextHealth(previous, tests, radar, attempt);
  if (state === previous) return state;
  await mkdir(dirname(file), { recursive: true });
  // Save the failure before attempting notification, so Telegram outages do not erase the streak.
  await writeFile(file, JSON.stringify(state));
  if (notify) {
    try {
      await send(state.failures);
      state.notified = true;
      await writeFile(file, JSON.stringify(state));
    } catch { console.warn('Radar failure alert delivery failed; retry on next failed attempt.'); }
  }
  return state;
}

async function main(env) {
  await recordHealth({
    file: '.radar-state/execution-health.json',
    tests: env.RADAR_TEST_OUTCOME,
    radar: env.RADAR_RUN_OUTCOME,
    attempt: env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT,
    send: async failures => {
      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) throw Error('Missing Telegram configuration');
      const url = 'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage';
      const link = env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY + '/actions/runs/' + env.GITHUB_RUN_ID;
      const response = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: '⚠️ RICH300 레이더 장애: 분석 실행 ' + failures + '회 연속 실패. 매매 신호가 누락될 수 있습니다. 실행 로그: ' + link, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10000)
      });
      const body = await response.json();
      if (!response.ok || body.ok !== true) throw Error('Telegram delivery failed');
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch(() => { console.error('Radar execution-health state update failed'); process.exitCode = 1; });
}
