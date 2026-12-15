import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEntryPlan, reviewAdditionalEntries, planStages, modeLabel, closedBars, ENTRY_PLAN } from '../signal/entry-plan.mjs';
import { referencePlan, referenceLines, buildReferenceSvg } from '../signal/price-chart.mjs';
import { readFileSync } from 'node:fs';

const M15 = 900000, H1 = 3600000, H4 = 14400000, T0 = 1_700_000_000_000 - (1_700_000_000_000 % H4);
// 합성 가격 경로(LONG 기준). mid(i) = base + amp*sin(i/period). 봉 폭은 ±0.5. SHORT 는 가격 축을 뒤집어(200-가격) 만든다.
const mkBars = (n, step, f, flip) => Array.from({ length: n }, (_, i) => {
  const m = f(i), lo = m - 0.5, hi = m + 0.5, o = flip ? 200 - m : m, c = flip ? 200 - m : m;
  return { t: T0 + i * step, o, h: flip ? 200 - lo : hi, l: flip ? 200 - hi : lo, c, v: 100 };
});
const world = (flip, f = i => 106 + 3 * Math.sin(i / 6)) => {
  const h1 = mkBars(120, H1, f, flip), m15 = mkBars(480, M15, i => f(i / 4), flip), h4 = mkBars(40, H4, i => f(i * 4), flip);
  return { h1, m15, h4, asOf: T0 + 120 * H1 };
};
const mapP = (flip, p) => (flip ? 200 - p : p);
for (const dir of ['LONG', 'SHORT']) {
  const flip = dir === 'SHORT';
  test(`${dir}: 구조(스윙·반복 접촉)가 있으면 추가 진입을 만들고 손절은 입력 그대로다`, () => {
    const w = world(flip), entry = mapP(flip, 104), stop = mapP(flip, 98.5);
    const p = buildEntryPlan({ dir, entry, stop, atr: 1, costPct: 0.1, asOf: w.asOf, m15: w.m15, h1: w.h1, h4: w.h4 });
    assert.equal(p.stop, stop); assert.equal(p.entry, entry);
    assert.ok(p.extras.length >= 1 && p.extras.length <= 2, JSON.stringify(p.extras));
    for (const x of p.extras) {
      assert.ok((entry - x.price) * (flip ? -1 : 1) > 0, 'E1 보다 불리한 쪽');
      assert.ok((x.price - stop) * (flip ? -1 : 1) > 0, '손절가 안쪽');
      assert.ok(x.basis && x.basis.length > 3);
    }
    assert.equal(p.mode, p.extras.length === 1 ? 'double' : 'triple');
    const prices = p.extras.map(x => Math.abs(entry - x.price)); assert.deepEqual(prices, [...prices].sort((a, b) => a - b), '가까운 순');
  });
  test(`${dir}: 근거 없는 평평한 시장에서는 단일 진입(추가 진입 없음)`, () => {
    const w = world(flip, () => 106);
    const p = buildEntryPlan({ dir, entry: mapP(flip, 104), stop: mapP(flip, 98.5), atr: 1, asOf: w.asOf, m15: w.m15, h1: w.h1, h4: w.h4 });
    assert.equal(p.extras.length, 0); assert.equal(p.mode, 'single'); assert.match(p.note, /미확인/); assert.equal(p.stop, mapP(flip, 98.5));
  });
  test(`${dir}: ATR 미확인·데이터 부족·손절 방향 오류면 단일 진입이고 손절은 그대로`, () => {
    const w = world(flip), entry = mapP(flip, 104), stop = mapP(flip, 98.5);
    for (const extra of [{ atr: 0 }, { atr: NaN }, { m15: [], h1: [], h4: [] }, { stop: entry + (flip ? -1 : 1) }, { asOf: NaN }]) {
      const p = buildEntryPlan({ dir, entry, stop, atr: 1, asOf: w.asOf, m15: w.m15, h1: w.h1, h4: w.h4, ...extra });
      assert.equal(p.extras.length, 0); assert.equal(p.mode, 'single'); assert.equal(p.stop, extra.stop ?? stop);
    }
  });
  test(`${dir}: 손절가에 너무 가까운 자리는 버리고 손절을 넓히지 않는다`, () => {
    const w = world(flip), entry = mapP(flip, 104), stop = mapP(flip, 102.2);       // 지지(≈102.5)가 손절가 0.3 위 = 변동성 여유 부족
    const p = buildEntryPlan({ dir, entry, stop, atr: 1, asOf: w.asOf, m15: w.m15, h1: w.h1, h4: w.h4 });
    assert.equal(p.extras.length, 0); assert.equal(p.stop, stop); assert.ok(p.rejected.some(r => /여유|간격/.test(r.why)));
  });
  test(`${dir}: 손절가 바깥(손절보다 먼 곳) 구조는 후보가 되지 않는다`, () => {
    const w = world(flip), entry = mapP(flip, 104), stop = mapP(flip, 103);
    const p = buildEntryPlan({ dir, entry, stop, atr: 0.3, asOf: w.asOf, m15: w.m15, h1: w.h1, h4: w.h4 });
    for (const x of p.extras) assert.ok((x.price - stop) * (flip ? -1 : 1) > 0);
    assert.equal(p.stop, stop);
  });
  test(`${dir}: 신호 시각 이후(미확정·미래) 봉에서 만든 구조는 쓰지 않는다 — 룩어헤드 없음`, () => {
    const w = world(flip), entry = mapP(flip, 104), stop = mapP(flip, 98.5);
    const early = w.asOf - 100 * H1;                                                  // 앞쪽 20개 1H 봉만 확정
    const a = buildEntryPlan({ dir, entry, stop, atr: 1, asOf: early, m15: w.m15, h1: w.h1, h4: w.h4 });
    const cut = buildEntryPlan({ dir, entry, stop, atr: 1, asOf: early, m15: w.m15.filter(b => b.t + M15 <= early), h1: w.h1.filter(b => b.t + H1 <= early), h4: w.h4.filter(b => b.t + H4 <= early) });
    assert.deepEqual(a.extras, cut.extras);
  });
  test(`${dir}: 이미 종가로 깨진 구간은 쓰지 않는다`, () => {
    const w = world(flip), entry = mapP(flip, 104), stop = mapP(flip, 98.5);
    const base = buildEntryPlan({ dir, entry, stop, atr: 1, asOf: w.asOf, m15: w.m15, h1: w.h1, h4: w.h4 });
    assert.ok(base.extras.length >= 1);
    const brk = w.m15.map((b, i) => (i >= w.m15.length - 6 ? { ...b, c: mapP(flip, 99.2), o: mapP(flip, 99.2), h: Math.max(mapP(flip, 99.2), b.h), l: Math.min(mapP(flip, 99.2), b.l) } : b));
    const p = buildEntryPlan({ dir, entry, stop, atr: 1, asOf: w.asOf, m15: brk, h1: w.h1, h4: w.h4 });
    assert.ok(p.extras.length < base.extras.length || p.extras.every((x, i) => x.price !== base.extras[i]?.price));
    assert.equal(p.stop, stop);
  });
}
test('비슷한 구간은 하나로 합쳐지고 추가 진입은 최대 2개다', () => {
  const w = world(false, i => 106 + 3 * Math.sin(i / 3));                      // 촘촘한 반복 저점
  const p = buildEntryPlan({ dir: 'LONG', entry: 104, stop: 96, atr: 1, asOf: w.asOf, m15: w.m15, h1: w.h1, h4: w.h4 });
  assert.ok(p.extras.length <= 2);
  if (p.extras.length === 2) assert.ok(Math.abs(p.extras[0].price - p.extras[1].price) >= ENTRY_PLAN.gapAtr * 1 - 1e-9);
});
test('BTC 회귀: E1 44730.3 · SL 45309.8809 SHORT — 근거 없이 44904.1743·45078.0485 를 만들지 않는다(고정 30%·60% 금지)', () => {
  const flat = Array.from({ length: 120 }, (_, i) => ({ t: T0 + i * H1, o: 44700, h: 44710, l: 44690, c: 44700, v: 1 }));
  const m15 = Array.from({ length: 480 }, (_, i) => ({ t: T0 + i * M15, o: 44700, h: 44710, l: 44690, c: 44700, v: 1 }));
  const p = buildEntryPlan({ dir: 'SHORT', entry: 44730.3, stop: 45309.8809, atr: 300, costPct: 0.1, asOf: T0 + 120 * H1, m15, h1: flat, h4: [] });
  assert.equal(p.stop, 45309.8809); assert.equal(p.mode, 'single'); assert.deepEqual(p.extras, []);
  const ref = referencePlan({ dir: 'SHORT', entry: 44730.3, stop: 45309.8809, targets: [44000], extras: p.extras });
  const text = JSON.stringify(ref) + referenceLines(ref).join('\n');
  assert.ok(!/44904\.17|45078\.04/.test(text));
  assert.equal(ref.rows.length, 1);
});
test('단일 진입 이미지: E2·E3·표 없이 단일 진입·추가 진입 미확인·E1·SL·TP 가 같은 가격으로 나온다', () => {
  const ref = referencePlan({ dir: 'LONG', entry: 100, stop: 95, targets: [108, 112], extras: [] });
  const bars = Array.from({ length: 30 }, (_, i) => ({ t: i * H4, o: 100, h: 101, l: 99, c: 100 }));
  const svg = buildReferenceSvg('ETHUSDT', ref, bars, { tf: '4H', closeAt: 30 * H4 });
  assert.match(svg, /단일 진입/); assert.match(svg, /추가 진입: 유효한/); assert.doesNotMatch(svg, />E2<|>E3<|3단계/);
  assert.match(referenceLines(ref).join(' '), /단일 진입/);
});
test('2·3단계 이미지·문구는 같은 가격·같은 단계 수를 쓰고 근거를 보여 준다', () => {
  for (const ex of [[{ price: 97, basis: '4시간 스윙 저점 · 접촉 2회' }], [{ price: 97, basis: '4시간 스윙 저점' }, { price: 95.5, basis: '1시간 반복 접촉' }]]) {
    const ref = referencePlan({ dir: 'LONG', entry: 100, stop: 94, targets: [108], extras: ex });
    assert.equal(ref.rows.length, 1 + ex.length); assert.equal(ref.firstStop, -6);
    const bars = Array.from({ length: 30 }, (_, i) => ({ t: i * H4, o: 100, h: 101, l: 99, c: 100 }));
    const svg = buildReferenceSvg('ETHUSDT', ref, bars, { tf: '4H', closeAt: 30 * H4 }), lines = referenceLines(ref).join('\n');
    for (const r of ref.rows) { assert.ok(svg.includes(String(r.price)) || svg.includes(r.price.toFixed(2)), 'img ' + r.price); }
    for (const x of ex) assert.ok(lines.includes(x.basis));
    assert.equal(/E3/.test(svg), ex.length === 2); assert.match(svg, /E2/);
  }
});
test('추가 진입 재검증: 원 전략 무효·손절 이탈·유효시간 경과면 미체결 추가 진입을 모두 취소', () => {
  const plan = { dir: 'LONG', entry: 100, stop: 94, extras: [{ price: 97 }, { price: 95.5 }] }, sigAt = T0;
  const bar = (k, l, c, h = 100) => ({ t: sigAt + k * M15, o: c, h, l, c });
  const base = { plan, now: sigAt + 20 * M15, validUntil: sigAt + 100 * M15, signalAt: sigAt, bars15: [bar(0, 99, 99.5), bar(1, 98.5, 99)] };
  assert.equal(reviewAdditionalEntries(base).cancelled, false);
  assert.ok(reviewAdditionalEntries(base).stages.every(s => s.status === '대기'));
  const inv = reviewAdditionalEntries({ ...base, signalValid: false }); assert.ok(inv.cancelled && inv.stages.every(s => s.status === '취소'));
  const sl = reviewAdditionalEntries({ ...base, bars15: [bar(0, 93, 93.5)] }); assert.ok(sl.cancelled && /손절/.test(sl.reason));
  const exp = reviewAdditionalEntries({ ...base, now: sigAt + 200 * M15 }); assert.ok(exp.cancelled && /유효시간/.test(exp.reason));
});
test('추가 진입 재검증: 닿기만 하면 통과가 아니다 — 확정봉 반등 + 거래량·BTC 환경이 맞아야 반응 확인', () => {
  const plan = { dir: 'LONG', entry: 100, stop: 94, extras: [{ price: 97 }] }, sigAt = T0;
  const mk = (l, c) => ({ t: sigAt + M15, o: 98, h: 99, l, c });
  const st = o => reviewAdditionalEntries({ plan, now: sigAt + 10 * M15, signalAt: sigAt, validUntil: sigAt + 99 * M15, ...o }).stages[0].status;
  assert.equal(st({ bars15: [mk(96.9, 97.4)], volRel: 1.3, btcOk: true }), '반응 확인');
  assert.equal(st({ bars15: [mk(96.9, 97.4)], volRel: 0.5 }), '접촉');
  assert.equal(st({ bars15: [mk(96.9, 97.4)], volRel: 1.3, btcOk: false }), '접촉');
  assert.equal(st({ bars15: [mk(96.5, 96.7)], volRel: 1.3 }), '취소');
  assert.equal(st({ bars15: [mk(98, 98.4)] }), '대기');
});
test('closedBars: 미확정 봉 제외, planStages/modeLabel', () => {
  const b = [{ t: 0, o: 1, h: 2, l: 1, c: 1 }, { t: M15, o: 1, h: 2, l: 1, c: 1 }];
  assert.equal(closedBars(b, M15, M15, 10).length, 1); assert.equal(closedBars(b, M15, 2 * M15, 10).length, 2);
  assert.equal(planStages({ entry: 5, extras: [{ price: 4, basis: 'x' }] }).length, 2);
  assert.deepEqual([1, 2, 3].map(modeLabel), ['단일 진입', '2분할 진입', '3분할 진입']);
});
test('생성 문구의 한글 글자가 이미지 글꼴 부분집합에 모두 들어 있다', () => {
  const charset = readFileSync(new URL('../fonts/charset.txt', import.meta.url), 'utf8');
  const w = world(false), p = buildEntryPlan({ dir: 'LONG', entry: 104, stop: 98.5, atr: 1, asOf: w.asOf, m15: w.m15, h1: w.h1, h4: w.h4 });
  const ref = referencePlan({ dir: 'LONG', entry: 104, stop: 98.5, targets: [112], extras: p.extras });
  const bars = Array.from({ length: 30 }, (_, i) => ({ t: i * H4, o: 100, h: 101, l: 99, c: 100 }));
  const text = referenceLines(ref).join('') + p.extras.map(x => x.basis).join('') + p.note + buildReferenceSvg('X', ref, bars, { tf: '4H', closeAt: 30 * H4 });
  const miss = [...new Set([...text].filter(ch => ch.charCodeAt(0) > 127 && !charset.includes(ch)))];
  assert.deepEqual(miss, [], '글꼴에 없는 글자: ' + miss.join(''));
});
import { simulate, planFor, summarize, mdd } from '../signal/entry-plan-compare.mjs';
test('비교 시뮬레이터: 가상 체결·같은 봉 손절 우선·손절 불변·추가 직후 손절 집계', () => {
  const bars = Array.from({ length: 60 }, (_, i) => ({ t: T0 + i * M15, o: 100, h: 100.5, l: 99.5, c: 100 }));
  bars[5] = { ...bars[5], l: 98.9 }; bars[6] = { ...bars[6], l: 96.9 };
  const ev = { dir: 'LONG', stop: 97, t1: 103 };
  const r = simulate(bars, 3, ev, [99, 98], {});
  assert.equal(r.kind, 'stop'); assert.deepEqual(r.addFilled, [true, false]); assert.equal(r.units, 2); assert.ok(r.net < 0); assert.equal(r.stopAfterAdd, true);
  const single = simulate(bars, 3, ev, [], {}); assert.equal(single.units, 1); assert.equal(single.kind, 'stop');
  const s = summarize([r, single]); assert.equal(s.n, 2); assert.equal(s.double, 1); assert.equal(s.single, 1); assert.ok(mdd([-1, 1, -2]) === 2);
  const ctx = { asOf: bars[3].t + M15, c15: bars, c1h: [], c4h: [] };
  assert.deepEqual(planFor('fixed', { dir: 'LONG', entry: 100, stop: 90 }, ctx), [97, 94]);
  assert.deepEqual(planFor('struct', { dir: 'LONG', entry: 100, stop: 97, atr: 1 }, ctx, {}), []);
});
