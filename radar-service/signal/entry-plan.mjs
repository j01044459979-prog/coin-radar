// 구조 기반 선택적 분할 진입 계획(순수 함수, 네트워크·주문·저장 없음).
//
// 원칙
//  · 최초 진입가(E1)와 구조적 손절가(SL)는 입력 그대로 쓰고 이 모듈에서 절대 바꾸지 않는다(결과의 stop 은 입력 stop 과 같은 값이며 테스트가 확인한다).
//  · 추가 진입(E2·E3)은 신호 시각까지 *확정된* 15분·1시간·4시간 봉에서 실제로 관찰된 가격 구조에서만 만든다. 고정 비율·보간·억지 근거 없음.
//    구조 근거 = ① 1H·4H 스윙 저점/고점 ② 서로 다른 시점에 2회 이상 반응한 접촉(15m·1H·4H 혼합) ③ 돌파선의 재시험(기록된 돌파선 근처에서 실제 접촉이 확인될 때)
//    거래량 매물대·피보나치·주요 이동평균은 *겹침 근거*일 뿐, 단독으로 후보가 되지 못한다. 15m 스윙 하나뿐인 자리는 겹침 근거가 함께 있어야 한다.
//  · 후보는 E1 과 SL 사이에 있어야 하며 ATR 기준 최소 간격(E1·후보 사이, 후보 사이)과 SL 까지의 변동성 여유, 왕복 비용을 넘는 간격이 필요하다. 부족하면 삭제한다.
//  · 이미 종가로 깨진 구조(반응 뒤 종가가 구간을 이탈), 반응이 ATR 에 못 미치는 구조는 쓰지 않는다. 비슷한 가격은 하나로 합친다.
//  · 유효한 추가 자리가 없으면 E1 단일 진입이다(2·3차를 만들기 위해 SL 을 옮기지 않는다).
//  임계값(ENTRY_PLAN)은 과거 데이터 비교(entry-plan-compare-cli.mjs, gap·buf·react 격자)로 정했다: gapAtr 0.5·minReactAtr 0.5 는 격자 안 최적/동률, stopBufAtr 0.8 은 격자 최적.
const M15 = 900000, H1 = 3600000, H4 = 14400000;
export const ENTRY_PLAN = Object.freeze({
  gapAtr: 0.5,          // E1·후보, 후보·후보 사이 최소 간격(1H ATR 배수)
  stopBufAtr: 0.8,      // 후보와 손절가 사이 최소 변동성 여유(1H ATR 배수) — 비교 백테스트(30종목·120일·신호 184건)에서 0.3·0.5·0.8 중 이벤트당 순R·추가 직후 손절률(11.1%)·MDD 가 가장 좋아 선택
  touchTolAtr: 0.25,    // 같은 구간으로 묶는 허용 오차(1H ATR 배수)
  minReactAtr: 0.5,     // 스윙 이후 반응 최소 크기(1H ATR 배수)
  pivotWing: 2,         // 스윙 판정 좌우 봉 수
  maxExtra: 2,          // 추가 진입 최대 개수
  lookback: Object.freeze({ m15: 192, h1: 120, h4: 90 }),
  minTouchGapBars: 4,   // 같은 구간 접촉으로 세려면 15m 기준 이 봉 수 이상 떨어져야 함
});
const good = x => Number.isFinite(x) && x > 0;
const validBar = b => b && Number.isFinite(b.t) && [b.o, b.h, b.l, b.c].every(good) && b.h >= Math.max(b.o, b.c, b.l) && b.l <= Math.min(b.o, b.c, b.h);
// 신호 시각(asOf = 신호 15분봉 마감 시각, ms)까지 마감된 봉만 사용한다. 미확정·미래 봉은 걸러낸다.
export function closedBars(bars, step, asOf, limit) {
  const a = (Array.isArray(bars) ? bars : []).filter(b => validBar(b) && b.t + step <= asOf).sort((x, y) => x.t - y.t);
  return a.slice(-limit);
}
const tfName = { m15: '15분', h1: '1시간', h4: '4시간' };
const stepOf = { m15: M15, h1: H1, h4: H4 };

// 스윙 점: 좌우 wing 개 봉보다 저가가 낮은(또는 고가가 높은) 봉. 이후 wing 개 봉이 모두 확정돼 있어야 한다. 반응 = 이후 3개 봉 안에서 벗어난 최대 폭.
function swings(bars, tf, side, wing) {
  const out = [];
  for (let i = wing; i < bars.length - wing; i++) {
    const b = bars[i], near = bars.slice(i - wing, i + wing + 1);
    const ok = side === 'low' ? near.every(x => b.l <= x.l) : near.every(x => b.h >= x.h);
    if (!ok) continue;
    const after = bars.slice(i + 1, i + 4);
    const react = side === 'low' ? Math.max(...after.map(x => x.h)) - b.l : b.h - Math.min(...after.map(x => x.l));
    out.push({ tf, side, price: side === 'low' ? b.l : b.h, t: b.t, react });
  }
  return out;
}
// 이후 15분 종가가 구간 반대편으로 허용 오차 이상 이탈했다면 깨진 구조다.
function broken(p, side, m15, tol) {
  return m15.some(b => b.t > p.t && (side === 'low' ? b.c < p.price - tol : b.c > p.price + tol));
}
const sum = a => a.reduce((x, y) => x + y, 0);

// 입력: { dir, entry, stop, atr, costPct, asOf, m15, h1, h4, level, params }
//  atr = 해당 전략 손절 기준 1H ATR(가격 단위). 없거나 이상하면 추가 진입은 만들지 않는다(E1 만).
// 출력: { dir, entry, stop, extras:[{price,basis,tfs,kinds,touches,at}], mode:'single'|'double'|'triple', note, rejected:[{price,why}] }
export function buildEntryPlan(input) {
  const P = { ...ENTRY_PLAN, ...(input.params || {}) };
  const dir = input.dir, s = dir === 'LONG' ? 1 : dir === 'SHORT' ? -1 : 0, entry = Number(input.entry), stop = Number(input.stop), atr = Number(input.atr);
  const out = { dir, entry, stop, extras: [], mode: 'single', note: '', rejected: [], params: P };
  const single = note => ({ ...out, note });
  if (!s || !good(entry) || !good(stop) || (entry - stop) * s <= 0) return single('구조적 손절 기준이 유효하지 않음');
  if (!good(atr)) return single('변동성(ATR) 미확인');
  const asOf = Number(input.asOf);
  if (!Number.isFinite(asOf)) return single('신호 시각 미확인');
  const m15 = closedBars(input.m15, M15, asOf, P.lookback.m15), h1 = closedBars(input.h1, H1, asOf, P.lookback.h1), h4 = closedBars(input.h4, H4, asOf, P.lookback.h4);
  if (m15.length < 40 && h1.length < 40) return single('추가 진입 근거 데이터 미확인');
  const tol = P.touchTolAtr * atr, gap = Math.max(P.gapAtr * atr, entry * (Number(input.costPct) || 0) / 100 * 2), buf = P.stopBufAtr * atr, minReact = P.minReactAtr * atr;
  const side = s > 0 ? 'low' : 'high';                       // LONG 은 아래쪽 지지(스윙 저점), SHORT 는 위쪽 저항(스윙 고점)
  const nearE1 = p => (entry - p) * s;                         // E1 에서 손절 방향으로 떨어진 거리(양수)
  const inRoom = p => nearE1(p) >= gap && (p - stop) * s >= buf;
  // ① 스윙 + ② 접촉 근거 수집
  const piv = [];
  for (const [tf, bars] of [['m15', m15], ['h1', h1], ['h4', h4]]) for (const p of swings(bars, tf, side, P.pivotWing)) piv.push(p);
  const alive = piv.filter(p => p.react >= minReact && !broken(p, side, m15, tol) && nearE1(p.price) > 0 && (p.price - stop) * s > 0);
  const zones = [];
  for (const p of alive.sort((a, b) => nearE1(a.price) - nearE1(b.price))) {
    const z = zones.find(q => Math.abs(q.price - p.price) <= tol);
    if (z) { z.pts.push(p); z.price = sum(z.pts.map(x => x.price)) / z.pts.length; } else zones.push({ price: p.price, pts: [p] });
  }
  const cands = [];
  for (const z of zones) {
    const times = [...new Set(z.pts.map(p => Math.floor(p.t / (P.minTouchGapBars * M15))))];
    const touches = times.length, htf = z.pts.filter(p => p.tf !== 'm15');
    const kinds = [], tfs = [...new Set(z.pts.map(p => p.tf))];
    if (htf.length) kinds.push('swing');
    if (touches >= 2) kinds.push('touch');
    cands.push({ price: z.price, kinds, tfs, touches, at: Math.max(...z.pts.map(p => p.t)), base: z.pts.length });
  }
  // ③ 기록된 돌파선 재시험: 돌파선 근처에서 실제 접촉(스윙)이 이미 확인된 경우에만 구조로 본다.
  const lvl = Number(input.level);
  if (good(lvl) && nearE1(lvl) > 0 && (lvl - stop) * s > 0) {
    const c = cands.find(x => Math.abs(x.price - lvl) <= tol);
    if (c) { if (!c.kinds.includes('retest')) c.kinds.push('retest'); } else if (piv.some(p => Math.abs(p.price - lvl) <= tol * 2 && p.react >= minReact)) cands.push({ price: lvl, kinds: ['retest'], tfs: ['m15'], touches: 1, at: asOf, base: 1 });
  }
  // 겹침 근거(단독 후보 불가): 거래량 매물대, 피보나치 중첩, 주요 이동평균
  const conf = c => {
    const out2 = [];
    const src = h1.length >= 30 ? h1.slice(-72) : [];
    if (src.length >= 30) {
      const bin = Math.max(P.touchTolAtr * atr, entry * 0.0008), vol = new Map();
      for (const b of src) { const v = Number.isFinite(b.q) && b.q > 0 ? b.q : Number.isFinite(b.v) && b.v > 0 ? b.v : 0; const k = Math.floor(((b.h + b.l + b.c) / 3) / bin); vol.set(k, (vol.get(k) || 0) + v); }
      const arr = [...vol.values()].filter(x => x > 0).sort((a, b) => a - b), med = arr.length ? arr[Math.floor(arr.length / 2)] : 0;
      const mine = vol.get(Math.floor(c.price / bin)) || 0;
      if (med > 0 && mine >= 2 * med) out2.push('volume');
    }
    const top = h4.length >= 12 ? h4 : h1;
    if (top.length >= 20) {
      const hi = Math.max(...top.slice(-60).map(b => b.h)), lo = Math.min(...top.slice(-60).map(b => b.l)), span = hi - lo;
      if (span > 0) for (const r of [0.382, 0.5, 0.618]) { const fp = s > 0 ? hi - span * r : lo + span * r; if (Math.abs(fp - c.price) <= tol) { out2.push('fib'); break; } }
    }
    for (const [bars, n, name] of [[h4, 50, 'ma'], [h1, 50, 'ma'], [h4, 200, 'ma']]) {
      if (bars.length >= n + 5) { const m = sum(bars.slice(-n).map(b => b.c)) / n; if (Math.abs(m - c.price) <= tol) { out2.push(name); break; } }
    }
    return [...new Set(out2)];
  };
  const pool = [];
  for (const c of cands) {
    c.conf = conf(c);
    const structural = c.kinds.length > 0 || c.conf.length > 0;       // 1H·4H 스윙, 반복 접촉, 돌파 재시험 중 하나 — 15분 스윙 하나뿐이면 겹침 근거가 필요
    if (!structural) { out.rejected.push({ price: c.price, why: '구조 근거 부족' }); continue; }
    if (nearE1(c.price) < gap) { out.rejected.push({ price: c.price, why: '1차 진입가와 간격 부족' }); continue; }
    if ((c.price - stop) * s < buf) { out.rejected.push({ price: c.price, why: '손절가까지 변동성 여유 부족' }); continue; }
    pool.push(c);
  }
  // 가까운 순(E1 에 가까운 것부터)으로 고르되 후보 사이 간격이 부족한 것은 더 강한 근거 하나로 합친다.
  const strength = c => c.kinds.length * 2 + c.conf.length + Math.min(3, c.touches);
  pool.sort((a, b) => nearE1(a.price) - nearE1(b.price));
  const picked = [];
  for (const c of pool) {
    const last = picked.at(-1);
    if (last && Math.abs(c.price - last.price) < gap) { if (strength(c) > strength(last)) picked[picked.length - 1] = c; else out.rejected.push({ price: c.price, why: '비슷한 구간 통합' }); continue; }
    picked.push(c);
  }
  const chosen = picked.slice(0, P.maxExtra);
  for (const c of picked.slice(P.maxExtra)) out.rejected.push({ price: c.price, why: '추가 진입 최대 개수 초과' });
  const kindText = { swing: '스윙', touch: '반복 접점', retest: '돌파 재시험' }, confText = { volume: '거래량 매물대', fib: '피보나치', ma: '이동평균' };
  const label = c => {
    const tf = c.tfs.slice().sort((a, b) => stepOf[b] - stepOf[a]).map(t => tfName[t]).join('·');
    const sw = c.kinds.includes('swing') ? (s > 0 ? '스윙 저점' : '스윙 고점') : '';
    const rest = c.kinds.filter(k => k !== 'swing').map(k => (k === 'touch' ? '접점 ' + c.touches + '회' : kindText[k]));
    return [tf + ' ' + (sw || (s > 0 ? '지지' : '저항')), ...rest, ...c.conf.map(k => confText[k] + ' 겹침')].join(' · ');
  };
  out.extras = chosen.map(c => ({ price: c.price, basis: label(c), tfs: c.tfs, kinds: c.kinds, conf: c.conf, touches: c.touches, at: c.at }));
  out.mode = out.extras.length === 0 ? 'single' : out.extras.length === 1 ? 'double' : 'triple';
  out.note = out.extras.length ? '' : '유효한 ' + (s > 0 ? '지지' : '저항') + ' 구간 미확인';
  return out;
}
// 이미 만든 계획의 단계 요약(이미지·본문 공용). E1 + extras 를 가격 순서(E1 에서 손절 쪽으로)로 돌려준다.
export function planStages(plan) {
  return [{ key: 'E1', price: plan.entry, basis: '전략 진입 조건' }, ...plan.extras.map((x, i) => ({ key: 'E' + (i + 2), price: x.price, basis: x.basis }))];
}
export const modeLabel = n => (n >= 3 ? '3분할 진입' : n === 2 ? '2분할 진입' : '단일 진입');

// 추가 진입 재검증(순수 함수): 가격이 관심가에 닿았다는 이유만으로 진입 가능을 판정하지 않는다.
// st = { plan, now, validUntil, bars15(확정 15분봉, 오래된 순), signalValid(최초 전략·방향 근거 유지 여부), volRel, btcOk }
// 반환: { cancelled, reason, stages:[{key,price,status:'대기'|'접촉'|'반응 확인'|'취소',why}] }
export function reviewAdditionalEntries(st) {
  const plan = st.plan, s = plan.dir === 'LONG' ? 1 : -1, stages = [];
  const cancelAll = why => ({ cancelled: true, reason: why, stages: plan.extras.map((x, i) => ({ key: 'E' + (i + 2), price: x.price, status: '취소', why })) });
  if (st.signalValid === false) return cancelAll('최초 전략 근거 무효');
  const bars = (st.bars15 || []).filter(b => validBar(b) && b.t + M15 <= st.now);
  if (bars.some(b => b.t >= (st.signalAt ?? 0) && (b.c - plan.stop) * s <= 0)) return cancelAll('구조적 손절 기준 이탈');
  if (Number.isFinite(st.validUntil) && st.now > st.validUntil) return cancelAll('진입 유효시간 경과');
  for (const [i, x] of plan.extras.entries()) {
    const key = 'E' + (i + 2), after = bars.filter(b => b.t >= (st.signalAt ?? 0));
    const touchIdx = after.findIndex(b => (s > 0 ? b.l <= x.price : b.h >= x.price));
    if (touchIdx < 0) { stages.push({ key, price: x.price, status: '대기', why: '가격 미도달' }); continue; }
    const b = after[touchIdx], held = s > 0 ? b.c > x.price : b.c < x.price;       // 접촉 봉의 확정 종가가 구간 안쪽으로 돌아왔는가(반등·반락)
    const volOk = !Number.isFinite(st.volRel) || st.volRel >= 1, btcOk = st.btcOk !== false;
    if ((s > 0 ? b.c < x.price : b.c > x.price)) stages.push({ key, price: x.price, status: '취소', why: '구간 종가 이탈' });
    else if (held && volOk && btcOk) stages.push({ key, price: x.price, status: '반응 확인', why: '15분 확정봉 반등·반락 확인' });
    else stages.push({ key, price: x.price, status: '접촉', why: !held ? '확정봉 반응 미확인' : !volOk ? '거래량 부족' : 'BTC 환경 불리' });
  }
  return { cancelled: false, reason: '', stages };
}
