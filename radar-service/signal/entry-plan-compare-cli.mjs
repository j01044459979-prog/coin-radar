// 분할 진입 비교 백테스트(읽기 전용; 단일 / 기존 고정 0.3R·0.6R / 구조 기반 + 임계값 격자): 공개 OKX 시세만 읽는다. Telegram·비밀값·상태 캐시·주문 없음.
// 사용: node radar-service/signal/scale-backtest-cli.mjs [--top 20] [--days 120] [--json out.json]
// 전략 'S'(현재 radar 의 15분 진입 후보)는 기본 내장. A/B 같은 다른 전략은 --adapter 모듈(export collect(symbol,c15,btc15) → [{i,dir,stop,strategy}])로 붙인다.
import { writeFileSync } from 'node:fs';
import { jsonRequest } from '../service.mjs';
import { scanMarket } from '../universe.mjs';
import { parseCandles } from '../opportunity/collect.mjs';
import { collectSignalEvents, SBT } from './backtest.mjs';
import { M15 } from './evaluate.mjs';
import { compare } from './entry-plan-compare.mjs';
import { ENTRY_PLAN } from './entry-plan.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const top = Number(arg('--top', 20)), days = Number(arg('--days', 120)), jsonPath = arg('--json', null);
const BASE = 'https://www.okx.com/api/v5', pause = ms => new Promise(r => setTimeout(r, ms));
const get = async path => { for (let k = 0; ; k++) { try { const b = await jsonRequest(BASE + path); if (b.code === '50011') throw Object.assign(new Error('rate'), { status: 429 }); if (b.code !== '0' || !Array.isArray(b.data)) throw new Error(`code ${b.code}`); await pause(150); return b.data; } catch (e) { if (k >= 3) throw e; await pause(1500 * (k + 1)); } } };

const instruments = await get('/public/instruments?instType=SWAP'), tickers = await get('/market/tickers?instType=SWAP');
const market = scanMarket({ instruments, tickers });
const liquid = market.eligible.filter(e => e.turnover >= 1e6).sort((a, b) => b.turnover - a.turnover || (a.instId < b.instId ? -1 : 1));
const ids = [...new Set(['BTC-USDT-SWAP', ...liquid.map(e => e.instId)])].slice(0, top);
const need = days * 96 + SBT.warm15 + SBT.horizon15 + 100, now = Date.now(), data = {}, skipped = [];
async function load(id) {
  const rows = []; let after = '';
  try {
    while (rows.length < need) {
      const page = await get(`/market/history-candles?instId=${id}&bar=15m&limit=100${after ? `&after=${after}` : ''}`);
      if (!page.length) break; rows.push(...page); after = page.at(-1)[0];
      if (page.length < 100) break;
    }
  } catch (e) { skipped.push(`${id}: ${String(e.message).slice(0, 60)}`); return; }
  const { candles, notes } = parseCandles(rows, M15), c = candles.filter(x => x.t + M15 <= now);          // 확정(confirm=1) 봉만, 마감 시각이 현재 이후인 봉은 제외
  const gaps = rows.length ? 0 : 1;
  console.log(`LOAD ${id} 15m ${c.length}개 (${c.length ? new Date(c[0].t).toISOString().slice(0, 10) : '-'} ~ ${c.length ? new Date(c.at(-1).t).toISOString().slice(0, 10) : '-'})${notes.length ? ` 주의:${notes.join(',')}` : ''}${gaps ? ' 비어 있음' : ''}`);
  if (c.length >= SBT.warm15 + 500) data[id.replace(/-USDT-SWAP$/, 'USDT')] = c.slice(-need); else skipped.push(`${id}: 이력 부족(${c.length}봉)`);
}
const queue = [...ids]; await Promise.all([0, 1].map(async () => { while (queue.length) await load(queue.shift()); }));
if (skipped.length) console.log('SKIPPED ' + skipped.join(' | '));
const btc = data.BTCUSDT ?? null;
if (!btc) { console.log('BTC 데이터가 없어 중단'); process.exit(1); }
const events = [];
for (const [symbol, c15] of Object.entries(data)) for (const r of collectSignalEvents(symbol, c15, symbol === 'BTCUSDT' ? null : btc, { control: false }).events) events.push({ symbol, dir: r.dir, stop: r.stop, bars: c15, i: r.i, plan: r.plan });
const variants = [{ name: '단일 진입', kind: 'single' }, { name: '기존 고정 0.3R·0.6R', kind: 'fixed' }];
for (const gapAtr of [0.3, 0.5, 0.8]) for (const stopBufAtr of [0.3, 0.5, 0.8]) for (const minReactAtr of [0.5, 1]) variants.push({ name: `구조 gap${gapAtr} buf${stopBufAtr} react${minReactAtr}`, kind: 'struct', params: { gapAtr, stopBufAtr, minReactAtr } });
const res = compare(events, variants), f = (x, d = 2) => (x == null ? '-' : Number(x).toFixed(d)), pc = x => (x == null ? '-' : (x * 100).toFixed(1) + '%');
console.log(`분할 진입 비교 — OKX USDT 무기한 상위 ${Object.keys(data).length}종목, 확정 15분봉 ${days}일, 신호 ${events.length}건, 왕복 비용 15bp/체결, 가상 체결(지정가 터치), 같은 봉 손절 우선 (생존 편향 있음)`);
console.log('기본값: ' + JSON.stringify({ gapAtr: ENTRY_PLAN.gapAtr, stopBufAtr: ENTRY_PLAN.stopBufAtr, minReactAtr: ENTRY_PLAN.minReactAtr }));
console.log('| 변형 | 신호 | 단일 | 2단계 | 3단계 | E2 도달 | E3 도달 | 승률 | 순R 합 | 이벤트당 순R | 단위당 순R | 평균 단위 | TP1 | TP2 | 손절률 | MDD(R) | 추가 직후 손절 | 손절 뒤 목표 도달 |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const [k, r] of Object.entries(res)) console.log(`| ${k} | ${r.n} | ${r.single} | ${r.double} | ${r.triple} | ${pc(r.e2Reach)} | ${pc(r.e3Reach)} | ${pc(r.win)} | ${f(r.netR, 1)} | ${f(r.netRperEvent, 3)} | ${f(r.netRperUnit, 3)} | ${f(r.avgUnits)} | ${pc(r.tp1)} | ${pc(r.tp2)} | ${pc(r.stopRate)} | ${f(r.mdd, 1)} | ${pc(r.stopAfterAddRate)} | ${pc(r.stopThenTarget)} |`);
console.log('JSON ' + JSON.stringify({ events: events.length, coins: Object.keys(data).length, res }));
if (jsonPath) writeFileSync(jsonPath, JSON.stringify(res));
