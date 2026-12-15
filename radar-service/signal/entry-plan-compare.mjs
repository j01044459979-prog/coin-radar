// 분할 진입 비교 시뮬레이터(순수 함수, 네트워크·주문·저장 없음): 단일 / 기존 고정 비율(0.3R·0.6R) / 구조 기반 계획을 같은 신호·같은 손절·같은 비용으로 비교한다.
//  · 신호 봉 마감 시점까지의 확정 봉만으로 구조 계획을 만든다(룩어헤드 없음). E1 은 다음 15분봉 시가(운영 백테스트와 동일).
//  · 추가 진입(E2·E3)은 지정가: 이후 봉의 저가(LONG)/고가(SHORT)가 가격에 닿으면 가상 체결한다. 실제 체결이 아니라 가상 체결이다.
//  · 같은 봉에서 체결과 손절이 모두 가능하면 '체결 뒤 손절'로 보수적으로 계산한다. 같은 봉에서 목표와 손절이 모두 가능하면 손절 우선.
//  · 손절가는 모든 변형에서 같다(분할 계산이 손절을 바꾸지 않는다). 각 단계는 같은 수량 1단위, 비용은 체결마다 왕복 costBps.
import { buildEntryPlan } from './entry-plan.mjs';
import { buildFrames } from './backtest.mjs';
const M15 = 900000, H1 = 3600000, H4 = 14400000;
const lastClosed = (bars, step, asOf) => { let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].t + step <= asOf) lo = m + 1; else hi = m; } return lo; };

export function planFor(kind, ev, ctx, params) {
  const s = ev.dir === 'LONG' ? 1 : -1, risk = Math.abs(ev.entry - ev.stop);
  if (kind === 'single') return [];
  if (kind === 'fixed') return [0.3, 0.6].map(k => ev.entry - s * risk * k);
  const asOf = ctx.asOf, take = (bars, step, n) => { const e = lastClosed(bars, step, asOf); return bars.slice(Math.max(0, e - n), e); };
  const p = buildEntryPlan({ dir: ev.dir, entry: ev.entry, stop: ev.stop, atr: ev.atr, costPct: ev.costPct, asOf, level: ev.level, m15: take(ctx.c15, M15, 200), h1: take(ctx.c1h, H1, 130), h4: take(ctx.c4h, H4, 100), params });
  if (p.stop !== ev.stop) throw new Error('손절이 바뀜');
  return p.extras.map(x => x.price);
}
// 한 신호의 시뮬레이션. 반환: {skipped}|{net(R, 비용 포함), units, fills:[bool], kind, stopAfterAdd, tp1, tp2, reachedAfterStop}
export function simulate(c15, i, ev, extras, { horizon = 192, costBps = 15 } = {}) {
  const ent = c15[i + 1]; if (!ent) return { skipped: 'no-bar' };
  const s = ev.dir === 'LONG' ? 1 : -1, e1 = ent.o, stop = ev.stop, risk = (e1 - stop) * s;
  if (!(risk > 0)) return { skipped: 'already-invalid' };
  const adds = extras.filter(p => (e1 - p) * s > 0 && (p - stop) * s > 0).map(price => ({ price, filled: false, at: -1 }));
  const fills = [{ price: e1, at: i + 1 }], tp1 = ev.t1, tp2 = ev.t2 ?? null, last = Math.min(c15.length - 1, i + horizon);
  let exit = null, kind = 'time', exitAt = last, tp2Hit = false;
  for (let j = i + 1; j <= last; j++) {
    const b = c15[j];
    for (const a of adds) if (!a.filled && (s > 0 ? b.l <= a.price : b.h >= a.price)) { a.filled = true; a.at = j; fills.push({ price: a.price, at: j }); }
    const stopHit = s > 0 ? b.l <= stop : b.h >= stop, tgtHit = tp1 != null && (s > 0 ? b.h >= tp1 : b.l <= tp1);
    if (tp2 != null && (s > 0 ? b.h >= tp2 : b.l <= tp2)) tp2Hit = true;
    if (stopHit) { exit = (b.o - stop) * s < 0 ? b.o : stop; kind = 'stop'; exitAt = j; break; }
    if (tgtHit) { exit = tp1; kind = 'target'; exitAt = j; break; }
  }
  if (exit === null) exit = c15[last].c;
  const net = fills.reduce((x, f) => x + ((exit - f.price) * s - f.price * costBps / 10000) / risk, 0), gross = fills.reduce((x, f) => x + (exit - f.price) * s / risk, 0);
  const stopAfterAdd = kind === 'stop' && fills.slice(1).some(f => exitAt - f.at <= 3);
  let afterStop = null;
  if (kind === 'stop' && tp1 != null) { afterStop = false; for (let j = exitAt + 1; j <= Math.min(c15.length - 1, exitAt + 32); j++) if (s > 0 ? c15[j].h >= tp1 : c15[j].l <= tp1) { afterStop = true; break; } }
  return { net, gross, units: fills.length, planned: 1 + adds.length, addFilled: adds.map(a => a.filled), addCount: adds.length, kind, stopAfterAdd, afterStop, tp2Hit, t: c15[i].t };
}
const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export function mdd(seq) { let eq = 0, pk = 0, m = 0; for (const x of seq) { eq += x; pk = Math.max(pk, eq); m = Math.max(m, pk - eq); } return m; }
export function summarize(rows) {
  const ok = rows.filter(r => !r.skipped), n = ok.length, by = k => ok.filter(r => r.planned === k).length;
  const adds = ok.flatMap(r => r.addFilled), ord = [...ok].sort((a, b) => a.t - b.t);
  const stops = ok.filter(r => r.kind === 'stop'), withAdd = ok.filter(r => r.addCount > 0);
  const units = ok.reduce((x, r) => x + r.units, 0), net = ok.reduce((x, r) => x + r.net, 0);
  return { n, single: by(1), double: by(2), triple: by(3), addFillRate: adds.length ? adds.filter(Boolean).length / adds.length : null,
    e2Reach: ok.filter(r => r.addCount >= 1).length ? ok.filter(r => r.addCount >= 1 && r.addFilled[0]).length / ok.filter(r => r.addCount >= 1).length : null,
    e3Reach: ok.filter(r => r.addCount >= 2).length ? ok.filter(r => r.addCount >= 2 && r.addFilled[1]).length / ok.filter(r => r.addCount >= 2).length : null,
    win: n ? ok.filter(r => r.net > 0).length / n : null, netR: net, netRperEvent: n ? net / n : null, netRperUnit: units ? net / units : null, avgUnits: n ? units / n : null,
    tp1: n ? ok.filter(r => r.kind === 'target').length / n : null, tp2: n ? ok.filter(r => r.tp2Hit).length / n : null, stopRate: n ? stops.length / n : null,
    mdd: mdd(ord.map(r => r.net)), stopAfterAddRate: withAdd.length ? withAdd.filter(r => r.stopAfterAdd).length / withAdd.length : null,
    stopThenTarget: stops.filter(r => r.afterStop !== null).length ? stops.filter(r => r.afterStop).length / stops.filter(r => r.afterStop !== null).length : null };
}
// events: [{symbol, bars(c15), i, dir, stop, plan:{entry,atr,level,t1,t2,costPct}}]
export function compare(events, variants) {
  const frames = new Map(), out = {};
  for (const v of variants) out[v.name] = [];
  for (const e of events) {
    if (!frames.has(e.symbol)) frames.set(e.symbol, buildFrames(e.bars));
    const f = frames.get(e.symbol), ev = { dir: e.dir, stop: e.stop, entry: e.plan.entry, atr: e.plan.atr, level: e.plan.level, t1: e.plan.t1, t2: e.plan.t2, costPct: e.plan.costPct };
    const ctx = { c15: e.bars, c1h: f.c1h, c4h: f.c4h, asOf: e.bars[e.i].t + M15 };
    for (const v of variants) out[v.name].push(simulate(e.bars, e.i, ev, planFor(v.kind, ev, ctx, v.params)));
  }
  return Object.fromEntries(Object.entries(out).map(([k, rows]) => [k, summarize(rows)]));
}
