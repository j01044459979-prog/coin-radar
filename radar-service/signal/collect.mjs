// 신호용 15분봉 수집(OKX 공개 API, 키·주문 없음). 확정(confirm=1) 봉만 쓰고, 마지막 봉이 방금 마감한 15분봉인지 확인한다.
// 1H·4H 데이터는 기존 collectOpportunity를 그대로 쓴다(검증·제한 응답 처리 동일).
import { jsonRequest, RESTRICTED } from '../service.mjs';
import { parseCandles } from '../opportunity/collect.mjs';
import { M15 } from './evaluate.mjs';
import { candleGate, CollectionPaused } from '../candle-pacing.mjs';

const BASE = 'https://www.okx.com/api/v5', pause = ms => new Promise(r => setTimeout(r, ms));
export const LIMIT15 = 120;

// 'fresh' | 'pending'(방금 마감, 확정 대기) | 'stale'
export function freshness15(c15, now, graceMs = 180000) {
  const slot = Math.floor(now / M15) * M15, expected = slot - M15, last = c15.at(-1)?.t;
  if (last === undefined) return { status: 'stale', reason: '15분봉 없음' };
  if (last === expected) return { status: 'fresh' };
  return last === expected - M15 && now - slot < graceMs ? { status: 'pending', reason: '직전 15분봉 확정 대기' } : { status: 'stale', reason: `15분봉이 오래됨(마지막 ${new Date(last).toISOString().slice(0, 16)}Z)` };
}

export async function collect15({ fetcher = fetch, now, ids, gapMs = 260, budgetMs = 30000, shouldStop = () => false, concurrency = 1 } = {}) {
  const out = { coins: {}, stopped: null, calls: 0 };
  const gate = candleGate({gapMs,budgetMs,shouldStop,stopped:()=>out.stopped,concurrency});
  await gate.run(ids, async id => {
    try {
      const body = await gate.request(timeoutMs=>{ out.calls++; return jsonRequest(`${BASE}/market/candles?instId=${id}&bar=15m&limit=${LIMIT15}`, {timeoutMs}, fetcher); });
      if (body?.code === '50011') throw Object.assign(new Error('15분봉 요청 한도 초과'),{status:429});
      if (body?.code !== '0' || !Array.isArray(body.data)) throw new Error(`15분봉 응답 오류(code ${body?.code})`);
      const { candles, notes } = parseCandles(body.data, M15), fr = freshness15(candles, now);
      out.coins[id] = { status: fr.status, reason: fr.reason ?? null, c15: candles, notes };
    } catch (error) {
      if (RESTRICTED.includes(error.status)) out.stopped ??= { status: error.status, retryAfter: error.retryAfter || 0, at: id };
      if (out.stopped || error instanceof CollectionPaused) out.coins[id] = {status:'pending',reason:out.stopped?'제한 응답으로 중단':'수집 시간 예산 초과(다음 실행에서 재시도)'};
      else out.coins[id] = { status: 'error', reason: String(error.message).slice(0, 80) };
    }
  });
  out.coins = Object.fromEntries(ids.map(id=>[id,out.coins[id]]));
  return out;
}

// 5분봉 수집(상승 가속 모멘텀 전용): 종목당 1회, 최근 100개. 확정(confirm=1) 봉만 쓴다. 제한 응답·시간 예산을 지키며 실패는 종목별로 격리한다.
export const M5MS = 5 * 60000, LIMIT5 = 100;
export async function collect5({ fetcher = fetch, now, ids, gapMs = 200, budgetMs = 8000, shouldStop = () => false } = {}) {
  const started = Date.now(), out = { coins: {}, stopped: null, calls: 0 };
  for (const id of ids) {
    if (shouldStop() || Date.now() - started > budgetMs || out.stopped) { out.coins[id] = { status: 'pending', reason: out.stopped ? '제한 응답으로 중단' : '수집 시간 예산 초과' }; continue; }
    try {
      out.calls++;
      const body = await jsonRequest(`${BASE}/market/candles?instId=${id}&bar=5m&limit=${LIMIT5}`, {}, fetcher);
      if (gapMs) await pause(gapMs);
      if (body?.code !== '0' || !Array.isArray(body.data)) throw new Error(`5분봉 응답 오류(code ${body?.code})`);
      out.coins[id] = { status: 'ok', c5: parseCandles(body.data, M5MS).candles };
    } catch (error) {
      if (RESTRICTED.includes(error.status)) { out.stopped = { status: error.status, retryAfter: error.retryAfter || 0, at: id }; out.coins[id] = { status: 'pending', reason: '제한 응답' }; }
      else out.coins[id] = { status: 'error', reason: String(error.message).slice(0, 80) };
    }
  }
  return out;
}
