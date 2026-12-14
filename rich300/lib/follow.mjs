// RICH300 2-hour Telegram follow-up: ONLY user-confirmed "entered" signals.
// An entered response is not a Fill; this module never creates trades, profit or exchange orders.
// State in the existing tg: KV namespace (Script Properties), entirely separate from trading ledger.
// Explicit opt-in via response button; explicit stop with "closed" is irreversible from old cards.
// Safe default OFF. Every send has a pre-send attempt marker to prevent scheduler duplicates.
import { storeList } from './store.mjs';
import { pnlComputeAll } from './pnl.mjs';
import { watchAssessMarket, watchTrend, watchVolRatio, wAligned, wAgainst, wFmt, wHhmm } from './watch.mjs';

export const FOLLOW_HOUR_MS = 3600000;
export const FOLLOW_REPORT_INTERVAL_MS = 2 * FOLLOW_HOUR_MS; // regular reports every 2 hours; emergency 15m monitoring remains unchanged
export const FOLLOW_MAX_POSITIONS = 12; // prevent unlimited API calls or alert floods per run
export const FOLLOW_RETRY_MS = 10 * 60000;
export const FOLLOW_MAX_STALE_MS = 10 * 60000;

export const followKey = sid => 'follow:' + sid;
export function followRead(kv, sid) {
  let s; try { s = JSON.parse(kv.get(followKey(sid)) || 'null'); } catch (e_) { s = null; }
  return s && s.v === 1 && (s.status === 'open' || s.status === 'closed') ? s : null;
}
export function followStart(kv, sid, at) {
  const cur = followRead(kv, sid);
  if (cur) return { status: cur.status === 'closed' ? 'closed' : 'duplicate', state: cur };
  const s = { v: 1, status: 'open', enteredAt: at, confirmedAt: at, lastSentAt: null, pendingHour: null, retryAt: null };
  kv.put(followKey(sid), JSON.stringify(s));
  return { status: 'added', state: s };
}
export function followChoice(kv, sid, choice, now) {
  const s = followRead(kv, sid);
  if (!s) return { status: 'not-tracked' };
  if (s.status === 'closed') return { status: 'already-closed' };
  if (choice !== 'keep' && choice !== 'close') return { status: 'invalid' };
  if (choice === 'close') {
    kv.put(followKey(sid), JSON.stringify({ ...s, status: 'closed', closedAt: now, pendingHour: null }));
    return { status: 'closed' };
  }
  kv.put(followKey(sid), JSON.stringify({ ...s, confirmedAt: now }));
  return { status: 'kept' };
}
export function followKeyboard(sid) {
  if (!/^[A-Za-z0-9_.-]{1,54}$/.test(sid)) return null;
  return { inline_keyboard: [[
    { text: '유지 중', callback_data: 'h1:' + sid + ':k' },
    { text: '정리했어', callback_data: 'h1:' + sid + ':c' }
  ]] };
}
const followTrendLabel = t => t === 'up' ? '상승' : t === 'down' ? '하락' : t === 'flat' ? '횡보' : '판단 보류';
const followPrice = value => {
  if (value === null || value === undefined || String(value).trim() === '') return NaN;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : NaN;
};
const followPct = (value, price) => Number.isFinite(value) && price > 0 ? (100 * Math.abs(value) / price).toFixed(2) + '%' : '계산 불가';
const followSigned = value => Number.isFinite(value) ? (value >= 0 ? '+' : '') + value.toFixed(2) : '계산 불가';

// Pure advisory assessment. Signals are NOT verified Binance fills; all price-based
// levels are the original recommendation levels and must be confirmed by the owner.
export function followAssess({ signal, market, now }) {
  const dir = signal.dir, sign = dir === 'LONG' ? 1 : dir === 'SHORT' ? -1 : 0;
  const price = followPrice(market.price), entry = followPrice(signal.entry), stop = followPrice(signal.stop);
  const tp1 = followPrice(signal.tp1), tp2 = followPrice(signal.tp2);
  const risk = sign && Number.isFinite(entry) && Number.isFinite(stop) && (entry - stop) * sign > 0 ? Math.abs(entry - stop) : null;
  const rNow = risk ? (price - entry) * sign / risk : null;
  const movePct = sign && Number.isFinite(entry) ? (price - entry) * sign / entry * 100 : null;
  const stopGap = risk ? (price - stop) * sign : null;
  const stopBreach = risk && stopGap <= 0, stopNear = risk && stopGap > 0 && stopGap <= 0.25 * risk;
  const validTarget = t => Number.isFinite(t) && Number.isFinite(entry) && (t - entry) * sign > 0;
  const tp1Hit = validTarget(tp1) && (price - tp1) * sign >= 0;
  const tp2Hit = validTarget(tp2) && (price - tp2) * sign >= 0;
  const t1 = watchTrend(market.bars1h), t4 = watchTrend(market.bars4h);
  const v1 = watchVolRatio(market.bars1h);
  // Only CLOSED, recent 15m candles may determine a breakout. Compare the last
  // close to the previous four candles' extremes; not intrabar ticker noise.
  const bars = Array.isArray(market.bars15m) ? market.bars15m : [];
  const last = bars.length ? bars[bars.length - 1] : null;
  const closed15 = last && Number.isFinite(last.t) && last.t + 900000 <= now &&
    now - last.t <= 40 * 60000 && Number.isFinite(last.c) && last.c > 0 && bars.length >= 5;
  const prev = closed15 ? bars.slice(-5, -1) : [];
  const boundsOk = prev.length === 4 && prev.every(b => Number.isFinite(b.h) && Number.isFinite(b.l) && b.h > 0 && b.l > 0);
  const low15 = boundsOk ? Math.min(...prev.map(b => b.l)) : null;
  const high15 = boundsOk ? Math.max(...prev.map(b => b.h)) : null;
  const v15 = closed15 ? watchVolRatio(bars) : null;
  const favorable15 = boundsOk && (sign > 0 ? last.c > high15 : last.c < low15);
  const adverse15 = boundsOk && (sign > 0 ? last.c < low15 : last.c > high15);
  const adverse1 = wAgainst(t1, dir), adverse4 = wAgainst(t4, dir);
  const aligned1 = wAligned(t1, dir), aligned4 = wAligned(t4, dir);
  const opposite15 = adverse15 && v15 !== null && v15 >= 1.2;
  let status, verdict, why, next, urgent = null;
  if (stopBreach) {
    status = '손절 기준 이탈'; verdict = '청산 체결 여부 즉시 확인';
    why = '공개 시세가 최초 추천 손절선을 벗어났습니다.';
    next = '거래소에서 손절 주문·잔량을 확인하고 아직 보유 중이라면 청산 여부를 즉시 결정하세요. 손절 폭을 넓히지 마세요.';
    urgent = 'stop';
  } else if (tp2Hit) {
    status = '2차 목표 도달'; verdict = '잔량·익절 체결 확인';
    why = '현재 시세가 최초 TP2 기준에 도달했습니다(체결 확인 아님).';
    next = '계획한 잔량 정리와 실제 TP 체결 여부를 점검하세요. 추가 진입보다 수익 보호가 우선입니다.';
    urgent = 'tp2';
  } else if (tp1Hit) {
    status = '1차 목표 도달'; verdict = '부분 익절·수익 보호 검토';
    why = '현재 시세가 최초 TP1 기준에 도달했습니다(체결 확인 아님).';
    next = '예정된 부분 익절 체결과 잔량을 확인하세요. 실제 익절 후에만 본절·추적손절 조정을 검토하세요.';
    urgent = 'tp1';
  } else if (stopNear) {
    status = '손절선 근접'; verdict = '위험 축소·손절 주문 우선 확인';
    why = '현재가와 손절선 간격이 최초 위험폭 0.25R 이하입니다.';
    next = '거래소 손절 주문이 유효한지 먼저 확인하고, 추가 진입 없이 손절 계획을 유지하세요.';
    urgent = 'near-stop';
  } else if (adverse1 && adverse4) {
    status = '추세 역행'; verdict = '포지션 축소·청산 검토';
    why = '1시간봉과 4시간봉이 모두 최초 추천 방향에 역행합니다.';
    next = '15분봉이 반대 방향 돌파를 확정하면 청산·축소를 우선 재검토하세요. 신규 진입은 보류하세요.';
    urgent = 'reversal';
  } else if (opposite15 && (adverse1 || adverse4)) {
    status = '15분 반대 돌파'; verdict = '유지 근거 재검토';
    why = '확정된 15분봉이 직전 4개 봉의 반대쪽 범위를 거래량 1.2배 이상으로 돌파했습니다.';
    next = '다음 확정봉의 되돌림 여부를 확인하며 기존 손절 기준에 따라 축소·청산을 검토하세요. 추가 진입은 보류하세요.';
    urgent = 'reversal15';
  } else if (adverse1 || adverse4) {
    status = '추세 약화'; verdict = '방어적 유지·추가 진입 보류';
    why = (adverse1 ? '1시간봉' : '4시간봉') + '이 추천 방향과 반대입니다.';
    next = '추세 회복 또는 확정 15분봉의 반대 돌파를 확인하세요. 기존 손절선은 넓히지 마세요.';
  } else if (aligned1 && aligned4) {
    status = '추세 유지'; verdict = '계획대로 유지 우세';
    why = '1시간봉·4시간봉이 모두 추천 방향에 정렬되어 있습니다.' +
      (v1 !== null && v1 < 1 ? ' 다만 1시간 거래량이 평균보다 낮습니다.' : '');
    next = '확정 15분봉의 추세 방향 돌파와 거래량 회복을 확인하세요. TP1 도달 전 임의 본절 이동은 서두르지 마세요.';
  } else {
    status = '방향 혼조'; verdict = '유지 조건 재점검·관망';
    why = '상위 시간봉의 추세 정렬이 명확하지 않습니다.';
    next = '다음 1시간봉 마감과 15분봉의 방향·거래량을 확인하세요. 추가 진입은 보류하세요.';
  }
  const stopText = risk ? wFmt(stop, entry) + ' (현재가에서 ' + followPct(stopGap, price) + ', ' +
    (stopGap >= 0 ? (stopGap / risk).toFixed(2) + 'R 남음' : '기준 이탈') + ')' : '유효한 최초 손절선 없음 · R 계산 불가';
  const targetText = (t, name) => validTarget(t) ? name + ' ' + wFmt(t, price) + ' (' +
    ((t - price) * sign > 0 ? '남은 거리 ' : '현재가 기준 도달 · ') + followPct(t - price, price) + ')' : name + ' 미설정';
  const fifteenText = !closed15 || !boundsOk ? '최근 확정봉 비교 불가' : favorable15
    ? '추천 방향 15분봉 돌파' : adverse15 ? '반대 방향 15분봉 돌파' : '직전 4봉 범위 내';
  const volText = n => n === null ? '확인 불가' : '평균 ' + n.toFixed(2) + '배';
  const trigger = boundsOk ? '15분봉 종가 기준 ' +
    (sign > 0 ? '상단 ' + wFmt(high15, price) + ' 돌파 시 강화 / 하단 ' + wFmt(low15, price) + ' 이탈 시 경고' :
      '하단 ' + wFmt(low15, price) + ' 이탈 시 강화 / 상단 ' + wFmt(high15, price) + ' 돌파 시 경고') :
    '15분 확정봉 범위 재확인';
  return { status, verdict, why, next, urgent, price, entry, stop, tp1, tp2, rNow, movePct, t1, t4, v1, v15,
    fifteenText, trigger, stopText, targetText: targetText(tp1, 'TP1') + ' · ' + targetText(tp2, 'TP2'),
    trendText: '1H ' + followTrendLabel(t1.state) + ' · 4H ' + followTrendLabel(t4.state) + ' · 1H 거래량 ' + volText(v1),
    m15Text: fifteenText + ' · 15분 거래량 ' + volText(v15) };
}
// Confirmed-candle price structure for 2-hour reports only. These are observable
// historical zones, NOT verified order-book support/resistance or price forecasts.
// Bar integrity and recency are checked even when called independently of followTick.
const followLevelNumber = n => typeof n === 'number' && Number.isFinite(n) && n > 0;
export const FOLLOW_LEVEL_BUFFER = 0.001; // 0.1% before a visible target/behind a stop level; illustrative only
const followLevelFmt = (value, ref) => {
  if (!followLevelNumber(value)) return '확인 불가';
  const m = Math.abs(ref), d = m < 0.0001 ? 10 : m < 0.01 ? 8 : m < 1 ? 6 : m < 10 ? 4 : m < 100 ? 3 : 2;
  return value.toFixed(d);
};
const followLevelBars = (bars, count, step, now) => {
  if (!Array.isArray(bars) || bars.length < count) return null;
  const a = bars.slice(-count);
  if (!a.every((b, i) => Number.isFinite(b.t) && followLevelNumber(b.l) && followLevelNumber(b.h) &&
      followLevelNumber(b.c) && b.l <= b.c && b.c <= b.h &&
      (i === 0 || b.t - a[i - 1].t === step))) return null;
  const closedAt = a[a.length - 1].t + step;
  if (closedAt > now || now - closedAt > 2 * step + 10 * 60000) return null;
  return a;
};
export function followLevels({ market, now }) {
  const price = followPrice(market && market.price);
  if (!Number.isFinite(price) || !Number.isFinite(now)) return { ok: false, reason: '시세 확인 불가' };
  const h = followLevelBars(market.bars1h, Math.min(150, Math.max(36, (market.bars1h || []).length)), FOLLOW_HOUR_MS, now)
    || followLevelBars(market.bars1h, 36, FOLLOW_HOUR_MS, now);
  const f = followLevelBars(market.bars4h, Math.min(180, Math.max(18, (market.bars4h || []).length)), 4 * FOLLOW_HOUR_MS, now)
    || followLevelBars(market.bars4h, 18, 4 * FOLLOW_HOUR_MS, now);
  if (!h || !f) return { ok: false, reason: '확정 1H/4H 봉 누락·지연 또는 가격 오류' };
  const raw = [];
  const put = (priceValue, kind, source) => { if (followLevelNumber(priceValue)) raw.push({ price: priceValue, kind, source }); };
  const pivots = (bars, wing, source) => {
    for (let i = wing; i < bars.length - wing; i++) {
      const left = bars.slice(i - wing, i), right = bars.slice(i + 1, i + wing + 1);
      if (left.every(b => bars[i].h > b.h) && right.every(b => bars[i].h >= b.h)) put(bars[i].h, '저항', source + ' 확정 고점');
      if (left.every(b => bars[i].l < b.l) && right.every(b => bars[i].l <= b.l)) put(bars[i].l, '지지', source + ' 확정 저점');
    }
  };
  pivots(h, 2, '1H');
  pivots(f, 1, '4H');
  for (const [bars, source] of [[h.slice(-24), '1H 최근24봉'], [f.slice(-12), '4H 최근12봉']]) {
    put(Math.max(...bars.map(b => b.h)), '저항', source + ' 고점');
    put(Math.min(...bars.map(b => b.l)), '지지', source + ' 저점');
  }
  for (const days of [7,14,30]) {
    const n=days*6;if(f.length<n)continue;
    const b=f.slice(-n);
    put(Math.max(...b.map(x=>x.h)), '저항', days+'일 고점');
    put(Math.min(...b.map(x=>x.l)), '지지', days+'일 저점');
  }
  // Candle-volume concentration is only a proxy; do not call it actual trade-level volume profile.
  const profileBars=h.slice(-120), profile=new Map(), width=price*.002;
  const volumeKnown=profileBars.length>=48&&profileBars.every(b=>Number.isFinite(b.v)&&b.v>=0)&&profileBars.some(b=>b.v>0);
  if(volumeKnown)for(const b of profileBars){
    const k=Math.floor((b.h+b.l+b.c)/3/width);
    profile.set(k,(profile.get(k)||0)+b.v);
  }
  const avg=profile.size?[...profile.values()].reduce((a,b)=>a+b,0)/profile.size:null;
  const unique = (arr, desc) => {
    const sorted = arr.sort((a, b) => desc ? b.price - a.price : a.price - b.price);
    const out = [];
    for (const item of sorted) {
      const prior=out.find(x=>Math.abs(x.price-item.price)/price<.0015);
      if(prior){if(!prior.source.includes(item.source))prior.source+=' + '+item.source;continue;}
      const k=Math.floor(item.price/width);
      const volumeProxy=avg>0?Math.max(...[-1,0,1].map(d=>profile.get(k+d)||0))/avg:null;
      out.push({...item,volumeProxy});
    }
    return out.slice(0, 2);
  };
  const tolerance = 0.0005;
  // A price above all known highs/below all known lows has no confirmed level
  // on that side. Never extrapolate a target into an unobserved breakout.
  const support = unique(raw.filter(x => x.kind === '지지' && x.price < price * (1 - tolerance)), true);
  const resistance = unique(raw.filter(x => x.kind === '저항' && x.price > price * (1 + tolerance)), false);
  return { ok: true, support, resistance, price };
}
// Volume confirmation is advisory, symmetric, and based on closed candles only.
export function followVolumeDecision({ signal, market, now }) {
  const sign = signal.dir === 'LONG' ? 1 : signal.dir === 'SHORT' ? -1 : 0;
  const price = followPrice(market.price), entry = followPrice(signal.entry), stop = followPrice(signal.stop);
  const inspect = (key, step) => {
    const bars = followLevelBars(market[key], 21, step, now);
    if (!bars || !bars.every(b => Number.isFinite(b.v) && b.v >= 0) || now - (bars[20].t + step) > step + 5 * 60000) return null;
    const b = bars[20], p = bars.slice(16,20), ratio = watchVolRatio(bars,20);
    if (!Number.isFinite(ratio) || !followLevelNumber(b.o) || b.o < b.l || b.o > b.h || b.h <= b.l) return null;
    const edge = sign > 0 ? Math.max(...p.map(x=>x.h)) : Math.min(...p.map(x=>x.l));
    const opposite = sign > 0 ? Math.min(...p.map(x=>x.l)) : Math.max(...p.map(x=>x.h));
    const closeStrength = sign > 0 ? (b.c-b.l)/(b.h-b.l) : (b.h-b.c)/(b.h-b.l);
    return { ratio, close:b.c, edge, favorable:(b.c-edge)*sign>0 && (b.c-b.o)*sign>0 && closeStrength>=0.7,
      adverse:(b.c-opposite)*sign<0, rejection:closeStrength<0.4 };
  };
  const m = inspect('bars15m',900000), h = inspect('bars1h',FOLLOW_HOUR_MS);
  const fmt = n => followLevelFmt(n, price);
  const lines = ['거래량 모멘텀: 15m ' + (m ? m.ratio.toFixed(2)+'배' : '확인 불가') + ' · 1H ' + (h ? h.ratio.toFixed(2)+'배' : '확인 불가') + ' (직전 20봉 평균)'];
  if (!sign || !Number.isFinite(price) || !Number.isFinite(entry) || !Number.isFinite(stop) || (entry-stop)*sign<=0 || (price-stop)*sign<=0)
    return { extend:false, lines:[...lines,'목표 연장 금지: 손절 기준 또는 가격 확인 우선'] };
  if (!m || !h) return { extend:false, lines:[...lines,'거래량 근거 부족 · 기존 목표 유지'] };
  if ((m.ratio>=2 && (m.adverse||m.rejection)) || (h.ratio>=1.3 && h.adverse))
    return { extend:false, lines:[...lines,'거래량 급증에도 반대 돌파/종가 약세 · 수익 보호·축소 검토, 목표 연장 금지'] };
  const aligned = wAligned(watchTrend(market.bars1h),signal.dir) && wAligned(watchTrend(market.bars4h),signal.dir);
  const strong = m.ratio>=2 && h.ratio>=1.3 && m.favorable && h.favorable && aligned && (price-h.edge)*sign>0;
  const targets = [followPrice(signal.tp1),followPrice(signal.tp2)].filter(t=>Number.isFinite(t)&&(t-entry)*sign>0);
  const reached = targets.filter(t=>(h.close-t)*sign>=0 && (price-t)*sign>=0);
  if (!strong || !reached.length) return { extend:false, lines:[...lines, strong?'강한 방향 돌파 · 기존 TP 체결 유지, 1H 목표 돌파 확정 후 잔량 재평가':'목표 연장 근거 미충족 · 기존 익절 계획 유지'] };
  const levels = followLevels({market,now}), last = reached.reduce((a,b)=>(a-b)*sign>0?a:b);
  const remaining = levels.ok ? (sign>0?levels.resistance:levels.support) : [];
  const nearest=remaining[0];
  const proposed=nearest?nearest.price*(1-sign*FOLLOW_LEVEL_BUFFER):null;
  const candidate=Number.isFinite(proposed)&&(proposed-last)*sign>0&&(proposed-price)*sign/price>=0.0025&&(proposed-entry)*sign/entry>.0015?proposed:null;
  return { extend:true, candidate: candidate != null ? candidate : null, lines:[...lines,'강한 방향 돌파: 15m·1H 종가/거래량 확인 · 최초 TP 체결 먼저 확인',
    candidate ? '잔량 연장 목표 후보 '+fmt(candidate)+' · 돌파 기준 '+fmt(h.edge)+' · 1H 종가 재이탈 시 연장 취소 검토' : '다음 확정 목표 없음 · 임의 목표 생성 없이 잔량 추적손절 검토',
    '기존 익절 취소·손절 확대 금지 · 실제 체결 및 잔량은 직접 확인'] };
}

export function followDetailedPlan({ signal, market, now }) {
  const levels = followLevels({ market, now });
  const dir = signal.dir, sign = dir === 'LONG' ? 1 : dir === 'SHORT' ? -1 : 0;
  const entry = followPrice(signal.entry), stop = followPrice(signal.stop);
  const tp = [followPrice(signal.tp1), followPrice(signal.tp2)];
  const price = followPrice(market.price);
  const fmt = n => followLevelFmt(n, price);
  const old = n => Number.isFinite(n) ? fmt(n) : '미설정';
  const header = ['','③ 확정봉 지지·저항 (참고 구간)'];
  if (!levels.ok || !sign || !Number.isFinite(entry) || !Number.isFinite(stop) ||
      (entry - stop) * sign <= 0) {
    return [...header, '수치 분석 보류: ' + (levels.reason || '진입 방향·최초 손절 기준 불명확'),
      '④ 최초 계획과 조정 검토',
      'TP1 최초 ' + old(tp[0]) + ' · TP2 최초 ' + old(tp[1]) + ' → 변경 보류',
      '손절 최초 ' + old(stop) + ' → 변경 보류 (근거 부족)',
      '※ 가격 근거가 확인되기 전 목표·손절을 임의로 이동하지 마세요.'];
  }
  const show = (items, name) => items.length
    ? items.map(x => fmt(x.price) + ' (' + x.source + ')').join(' / ')
    : '확인 불가 (현재가 ' + (name === '지지' ? '아래' : '위') + ' 확정 구간 부족)';
  const risk = Math.abs(entry - stop);
  const favorable = dir === 'LONG' ? levels.resistance : levels.support;
  const defensive = dir === 'LONG' ? levels.support : levels.resistance;
  const failed = (price - stop) * sign <= 0;
  const volume = followVolumeDecision({signal,market,now});
  const tpLines = tp.map((original, i) => {
    const base = 'TP' + (i + 1) + ' 최초 ' + old(original) + ' → ';
    if (failed) return base + '재설정 보류 (최초 손절선 이탈, 체결 확인 우선)';
    const level = favorable[i];
    if (!level) return base + '조정 보류 (다음 ' + (dir === 'LONG' ? '저항' : '지지') + ' 확인 불가)';
    const candidate = level.price * (1 - sign * FOLLOW_LEVEL_BUFFER);
    const ahead = (candidate - price) * sign / price;
    const hit = Number.isFinite(original) && (price - original) * sign >= 0;
    const fee=entry*.0015, netPayoff=((candidate-entry)*sign-fee)/(risk+fee);
    const reason = '(' + level.source.slice(0,60) + ' 앞 0.1%, 비용 포함 1:' + netPayoff.toFixed(2) + (Number.isFinite(level.volumeProxy)?', 봉 거래량 집중 '+level.volumeProxy.toFixed(1)+'배':'') + ')';
    const state = netPayoff <= 0 || ahead < 0.0025
      ? '변경 보류 · 보상/거리 부족'
      : (hit || (Number.isFinite(original) && (candidate - original) * sign > 0))
        ? (volume.extend ? '연장 후보 · 체결 확인 후 잔량만, 거래량 돌파 충족' : '연장 보류 · 기존 TP 유지, 거래량 돌파 조건 미충족')
        : '보수적 조정 후보';
    return base + fmt(candidate) + ' ' + reason + ' · ' + state;
  });
  let stopLine = '손절 최초 ' + fmt(stop) + ' → 변경 보류 (원래 위험 한도 유지)';
  if (!failed && (price-entry)*sign/entry>.0015 && defensive.length) {
    const anchor = defensive[0], candidate = anchor.price * (1 - sign * FOLLOW_LEVEL_BUFFER);
    // Never widen stop; price must be beyond proposal by at least 0.3% to
    // avoid treating an already-crossed level as an actionable stop.
    if ((candidate - stop) * sign >= 0.25 * risk && (price - candidate) * sign / price >= 0.003) {
      stopLine = '손절 최초 ' + fmt(stop) + ' → 당기기 검토 ' + fmt(candidate) +
        ' (' + anchor.source + ' 뒤 0.1%, 비용 초과 유리한 움직임, 기존선보다 방어적)';
    }
  }
  const bearish = dir === 'LONG' ? levels.support[0] : levels.resistance[0];
  const bullish = dir === 'LONG' ? levels.resistance[0] : levels.support[0];
  const ifs = '⑤ 유지·축소 판단 기준';
  const long = dir === 'LONG';
  return [...header,
    '지지: ' + show(levels.support, '지지'),
    '저항: ' + show(levels.resistance, '저항'),
    '④ 최초 TP → 새 가격 조정 검토 (자동 수정 아님)',
    ...tpLines, stopLine,
    ifs,
    '유지 조건: ' + (bullish ? '1H 종가가 ' + fmt(bullish.price) + (long ? ' 위' : ' 아래') + ' 돌파·안착하면 목표 재평가' : '유리한 방향의 새 확정 구조가 생길 때만 목표 재평가'),
    '위험 조건: ' + (bearish ? '1H 종가가 ' + fmt(bearish.price) + (long ? ' 아래' : ' 위') + ' 이탈하면 유지 근거 약화·축소/정리 검토' : '가까운 방어 구간 미확인, 기존 손절·추세 역행 우선'),
    '※ 최초 목표는 거래소 주문과 자동 연동되지 않으며 변경 후보는 확정봉 기반 시나리오입니다.',
  ];
}

// Numeric, confirmed-candle evidence for regular reports only; never changes orders.
export function followDecisionEvidence({ signal, market, btcMarket, now, assessment }) {
  const a = assessment || followAssess({ signal, market, now });
  const long = signal.dir === 'LONG', sign = long ? 1 : -1;
  const fmt = n => followLevelFmt(n, a.price);
  const lines = ['⑥ 유지·정리 판단 근거 (확정봉)'];
  const validBars = (m, key, step) => m && followLevelBars(m[key], 55, step, now);
  for (const [name, key, step] of [['1H','bars1h',FOLLOW_HOUR_MS],['4H','bars4h',4*FOLLOW_HOUR_MS]]) {
    const bars = validBars(market,key,step);
    const t = bars ? watchTrend(market[key]) : null;
    if (!t || ![t.fast,t.slow,t.last].every(followLevelNumber)) { lines.push(name + ': 확정 EMA 근거 확인 불가'); continue; }
    const relation = (t.last-t.slow)*sign > 0 && (t.fast-t.slow)*sign > 0 ? '추천 방향 정렬' : '추천 방향 정렬 미충족';
    lines.push(name + ' 종가 ' + fmt(t.last) + ' · EMA20 ' + fmt(t.fast) + ' · EMA50 ' + fmt(t.slow) + ' (' + relation + ')');
  }
  const bars15 = market && followLevelBars(market.bars15m, 8, 900000, now);
  if (bars15) {
    const older = bars15.slice(0,4), newer = bars15.slice(4);
    const extrema = b => long ? Math.min(...b.map(x=>x.l)) : Math.max(...b.map(x=>x.h));
    const prior = extrema(older), latest = extrema(newer);
    lines.push('15분 4봉씩 비교: ' + (long ? '저점 ' : '고점 ') + fmt(prior) + ' → ' + fmt(latest) + ' (' + ((latest-prior)*sign>0?'유리한 구조':(latest-prior)*sign<0?'불리한 구조':'동일') + ')');
  } else lines.push('15분 구조: 확인 불가');
  const levels = followLevels({market,now});
  const anchor = levels.ok ? (long ? levels.support[0] : levels.resistance[0]) : null;
  if (anchor) lines.push('방어 기준 ' + fmt(anchor.price) + ' (' + anchor.source + ', 현재가와 ' + followPct(a.price-anchor.price,a.price) + ' 거리) · 1H 종가 ' + (long?'하향':'상향') + ' 이탈 시 유지 근거 재평가');
  else lines.push('방어 구간: 확인 불가 · 최초 손절 기준 우선');
  const btcOk = btcMarket && btcMarket.ok && watchAssessMarket(btcMarket,now).ok &&
    validBars(btcMarket,'bars1h',FOLLOW_HOUR_MS) && validBars(btcMarket,'bars4h',4*FOLLOW_HOUR_MS);
  let btcAgainst = false, btcKnown = false;
  if (btcOk) {
    const b1 = watchTrend(btcMarket.bars1h), b4 = watchTrend(btcMarket.bars4h);
    btcKnown = [b1,b4].every(t=>[t.fast,t.slow,t.last].every(followLevelNumber));
    btcAgainst = btcKnown && (wAgainst(b1,signal.dir)||wAgainst(b4,signal.dir));
    if (btcKnown) lines.push('BTC (' + btcMarket.source + ') 1H ' + followTrendLabel(b1.state) + ' · 4H ' + followTrendLabel(b4.state) + ' · ' + (btcAgainst?'일부 역행, 유지 근거 약화':wAligned(b1,signal.dir)&&wAligned(b4,signal.dir)?'양쪽 방향 일치':'방향 혼조') );
  }
  if (!btcKnown) lines.push('BTC: 확정 데이터 확인 불가 (일치로 간주하지 않음)');
  let conclusion;
  if (a.urgent === 'stop') conclusion = '손절 기준 이탈 · 체결/잔량 확인';
  else if (a.urgent === 'tp2') conclusion = '전량 익절 계획·잔량 확인';
  else if (a.urgent === 'tp1') conclusion = '부분 익절 계획·체결 확인';
  else if (a.urgent || a.status === '추세 약화') conclusion = '위험 축소·정리 조건 검토';
  else if (a.status === '추세 유지' && !btcAgainst && btcKnown && anchor && bars15 &&
           validBars(market,'bars1h',FOLLOW_HOUR_MS) && validBars(market,'bars4h',4*FOLLOW_HOUR_MS))
    conclusion = '조건부 유지 · 방어 기준 및 최초 손절 유효성 확인';
  else conclusion = '판단 보류 · 추가 진입 없이 근거 재확인';
  lines.push('종합 판단: ' + conclusion);
  return lines;
}

function followOriginal(signal,a,close) {
  const summary=String(signal.summary||'');
  const match=/^경계 ([0-9.]+)/.exec(summary);
  const zone=/([0-9.]+) ~ ([0-9.]+)/.exec(summary);
  const level=match?Number(match[1]):zone?Number(zone[signal.dir==='LONG'?1:2]):null;
  const sign=signal.dir==='LONG'?1:-1;
  const state=a.urgent==='stop'?'손절 기준 이탈':!level||!Number.isFinite(close)?'최초 경계 비교 미확인':
    (close-level)*sign>0?'15분 종가가 최초 경계 유지':'15분 종가가 경계 복귀 · 재검토';
  return '최초 근거: '+(summary||'미저장')+'\n현재: '+state+' · 가격 도달과 실제 체결 별도';
}
export function followReport({ signal, market, btcMarket = null, now, enteredAt, urgent = false }) {
  const a = followAssess({ signal, market, now });
  const time = new Date(now + 9 * FOLLOW_HOUR_MS).toISOString().slice(5, 16).replace('T', ' ');
  const age = Math.round((now - market.priceAt) / 60000);
  const original = typeof signal.summary === 'string' && signal.summary.trim()
    ? signal.summary.trim().slice(0, 120) : signal.strategy === 'S'
      ? '4H 추세·1H 눌림 구간·15분 확정 트리거·거래량·비용 반영 손익비가 추천 당시 조건이었습니다.'
      : '추천 세부 설명 미저장. 최초 진입·손절·목표 기준을 비교합니다.';
  const dir = signal.dir;
  const evidence = urgent ? [] : followDecisionEvidence({ signal, market, btcMarket, now, assessment: a });
  return [
    urgent ? '🚨 포지션 관리 · 전략 변경 경고' : '🚨 포지션 관리 · 2시간 점검',
    signal.symbolId.replace(/USDT$/, '') + ' ' + dir + ' · ' + time + ' KST',
    '🔎 판단: [' + a.status + '] ' + (urgent ? a.verdict : evidence[evidence.length - 1].replace('종합 판단: ', '')),
    '진입 응답: ' + new Date(enteredAt + 9 * FOLLOW_HOUR_MS).toISOString().slice(11,16) + ' KST (실제 체결 미확인)',
    '',
    '① 현재 위치 (공개 시세 · 실제 손익 아님)',
    '현재 공개 시세 (' + market.source + ', ' + wHhmm(market.priceAt) + ' KST' +
      (age > 1 ? ', ' + age + '분 전' : '') + '): ' + wFmt(a.price, a.price),
    '추천 진입 ' + signal.entry + ' · 방향 변화 ' + followSigned(a.movePct) + '% · ' +
      (a.rNow === null ? 'R 계산 불가' : followSigned(a.rNow) + 'R (최초 손절폭 기준)'),
    '손절 기준 ' + a.stopText,
    a.targetText,
    '',
    '② 추세 · 확인된 15분봉',
    a.trendText,
    a.m15Text,
    ...(urgent ? [] : followVolumeDecision({signal,market,now}).lines),
    ...(urgent ? [''] : followDetailedPlan({ signal, market, now }).concat([''])),
    ...(urgent ? [] : evidence.concat([''])),
    urgent ? '③ 지금 판단과 대응' : '⑦ 지금 판단과 대응',
    '근거: ' + a.why,
    '대응: ' + (!urgent && a.status === '추세 유지' && !evidence[evidence.length - 1].includes('조건부 유지') ? '방어 구간·BTC 및 확정봉을 재확인하고 최초 손절 기준을 넓히지 마세요.' : a.next),
    '다음 점검: ' + a.trigger,
    '',
    ...(!urgent?[followOriginal(signal,a,((market.bars15m||[]).filter(b=>b.t+900000<=now).slice(-1)[0]||{}).c),
      '추가 진입은 방어선 유지·추세 재확인·거래량 동반 돌파 후에만 검토']:[]),
    '최초 추천 기준: ' + original,
    '※ 전략 기준 가상 추적 · 실제 Binance 체결 아님 · 자동 주문·청산 없음.',
    '※ 손익/수수료/증거금/레버리지는 거래소 체결 내역으로 별도 확인하세요.',
    '포지션이 종료됐다면 [정리했어]를 눌러 다음 보고를 중단하세요.'
  ].join('\n').slice(0, 3600);
}

// Structured regular-report photo data. Same assessment, no additional market reads,
// no guessed fills, no amount/weight/leverage. Price history is confirmed closes.
export function followImageData({signal,market,btcMarket=null,now,trade=null}) {
  if (!market || !market.ok || !watchAssessMarket(market,now).ok) return null;
  const bars=followLevelBars(market.bars15m,32,900000,now);
  if(!bars || bars[bars.length-1].t+900000!==Math.floor(now/900000)*900000) return null;
  const a=followAssess({signal,market,now}), levels=followLevels({market,now});
  if(![a.entry,a.price,a.stop].every(followLevelNumber)) return null;
  const avg=trade && trade.status==='open' && trade.dir===signal.dir ? followPrice(trade.avgEntry) : NaN;
  const fmt=n=>followLevelFmt(n,a.price), sign=signal.dir==='LONG'?1:-1;
  const series=[{label:'15분 확정 종가',color:'#E5E7EB',values:bars.map(b=>b.c)}];
  const add=(label,n,color)=>{if(followLevelNumber(n))series.push({label:label+' '+fmt(n),color,values:bars.map(()=>n)});};
  add('현재 공개가',a.price,'#FBBF24');
  add('최초 추천가',a.entry,'#60A5FA');
  add('기록 평균가',avg,'#A78BFA');
  add('최초 손절',a.stop,'#F87171');
  if((a.tp1-a.entry)*sign>0)add('TP1',a.tp1,'#34D399');
  if((a.tp2-a.entry)*sign>0)add('TP2',a.tp2,'#10B981');
  const support=levels.ok && levels.support[0], resistance=levels.ok && levels.resistance[0];
  if(support)add('지지',support.price,'#6EE7B7');
  if(resistance)add('저항',resistance.price,'#FB923C');
  const defensive=sign>0?support:resistance;
  // A structural level beyond the original stop must never imply waiting past it.
  const anchor=defensive && (defensive.price-a.stop)*sign>0 ? defensive : null;
  const evidence=followDecisionEvidence({signal,market,btcMarket,now,assessment:a});
  const verdict=evidence[evidence.length-1].replace('종합 판단: ','');
  const pct=(n,base)=>followLevelNumber(n)&&followLevelNumber(base)?followSigned((n-base)*sign/base*100)+'%':'미설정';
  const base=Number.isFinite(avg)?avg:a.entry;
  const volume=followVolumeDecision({signal,market,now});
  if(volume.extend && volume.candidate) add('잔량 연장 목표',volume.candidate,'#22D3EE');
  // Independent of alert thresholds. Only completed, contiguous OHLCV bars.
  const closed = (list,step,n) => {
    const xs=followLevelBars(list,n,step,now);
    return xs && xs[xs.length-1].t+step===Math.floor(now/step)*step &&
      xs.every(b=>Number.isFinite(b.o)&&b.o>=b.l&&b.o<=b.h&&Number.isFinite(b.v)&&b.v>=0) ? xs : null;
  };
  const candles=closed(market.bars15m,900000,Math.min(market.bars15m.length,120)) || closed(market.bars15m,900000,32);
  if(!candles)return null;
  const n=candles.length, last=candles[n-1], window20=candles.slice(-20);
  const total=window20.reduce((v,b)=>v+b.v,0);
  const fraction=dir=>total?window20.reduce((v,b)=>v+((b.c-b.o)*dir>0?b.v:0),0)/total:null;
  const cmf=total?window20.reduce((v,b)=>v+(b.h>b.l?b.v*(2*b.c-b.h-b.l)/(b.h-b.l):0),0)/total:null;
  const obv=candles.slice(-8).reduce((v,b,i)=>v+Math.sign(b.c-candles[n-9+i].c)*b.v,0);
  const drift=last.c-candles[n-9].c;
  const divergence=drift*obv<0;
  const up=fraction(1),down=fraction(-1);
  const pressure=up>0.55&&cmf>0&&obv>0?1:down>0.55&&cmf<0&&obv<0?-1:0;
  const trend4=candles.slice(-4).map(b=>b.v);
  const slope=trend4.slice(1).every((v,i)=>v>trend4[i])?1:trend4.slice(1).every((v,i)=>v<trend4[i])?-1:0;
  const ratio=xs=>xs?watchVolRatio(xs,20):null;
  const ratios=[ratio(candles),ratio(closed(market.bars1h,3600000,21)),ratio(closed(market.bars4h,14400000,21))];
  const ema=period=>{
    if(n<period)return [];
    let v=candles[0].c;
    return candles.map(b=>{v+=(b.c-v)*2/(period+1);return v;}).slice(-32);
  };
  const ma=candles.map((b,i)=>i<19?null:candles.slice(i-19,i+1).reduce((v,k)=>v+k.v,0)/20).slice(-32);
  const flow=!total?'거래량 미확인':divergence?'가격과 거래량 엇갈림':pressure===1?'매수 우세 추정':pressure===-1?'매도 우세 추정':'수급 혼조';
  const danger=a.urgent==='stop', protect=a.urgent==='near-stop'||a.urgent==='reversal'||a.urgent==='reversal15'||a.status==='추세 약화';
  const extend=!!(volume.extend&&volume.candidate&&!danger&&!protect);
  const action=danger?'정리 검토':protect?'축소 검토':extend?'추가 익절 검토':a.urgent==='tp2'?'잔량 확인':a.urgent==='tp1'?'일부 익절 검토':verdict.startsWith('조건부 유지')?'조건부 유지':'판단 보류';
  const hasAvg=followLevelNumber(avg);
  const reason=danger?'손절 이탈 · 체결 확인':protect?'손절과 잔량 확인':extend?'거래량 돌파 · 체결 후 잔량만':a.urgent?'목표 도달 · 체결 확인':flow;
  // Keep the photo and caption tied to the same assessment, without changing orders.
  const favorable=sign>0?resistance:support;
  const direction=sign>0?'상향':'하향';
  const adverseDirection=sign>0?'하향':'상향';
  const keep=danger?'손절 기준 이탈 · 체결과 잔량 확인 우선':favorable?'1H 종가 '+fmt(favorable.price)+' '+direction+' 돌파 시 유지 근거 재평가':'새 확정 구조 확인 필요';
  const invalid=anchor?'1H 종가 '+fmt(anchor.price)+' '+adverseDirection+' 이탈 시 유지 재검토':'최초 손절 '+fmt(a.stop)+' 우선 · 확정봉을 기다리지 않음';
  const plan=followDetailedPlan({signal,market,now});
  const adjustments=danger||protect?['최초 손절·익절 주문 및 잔량 확인 우선 · 가격 조정 보류']:plan.filter(s=>/^(TP[12] 최초|손절 최초)/.test(s));
  const stopProposal=adjustments.map(s=>s.match(/당기기 검토 ([0-9.]+)/)).find(Boolean);
  const tpProposal=adjustments.map(s=>s.includes('보수적 조정 후보')&&s.match(/^(TP[12]).*?→ ([0-9.]+)/)).find(Boolean);
  const planShort=danger||a.urgent&&!extend?'체결 확인':protect?'조정 보류':[
    stopProposal?'손절 후보 '+stopProposal[1]:'손절 유지',
    extend?'익절 연장 '+fmt(volume.candidate):tpProposal?tpProposal[1]+' 후보 '+tpProposal[2]:'TP 유지'
  ].join(' / ');
  const trendShort=t=>t.state==='up'?'상승':t.state==='down'?'하락':t.state==='flat'?'보합':'판단 보류';
  const btcLine=evidence.find(s=>s.startsWith('BTC'));
  const emaLines=evidence.filter(s=>/^[14]H( 종가|: 확정 EMA)/.test(s));
  const hold=action==='판단 보류' && a.status==='추세 유지'
    ? !btcLine||btcLine.startsWith('BTC:')?'BTC 미확인':btcLine.includes('역행')?'BTC 역행':!defensive?'지지 저항 미확인':'확정봉 미확인'
    : '';
  const footer=[
    '판단 근거: '+(a.urgent?reason.replace(/ · /g,' / '):'1H '+trendShort(a.t1)+' / 4H '+trendShort(a.t4)+' / '+(hold==='BTC 역행'?(sign>0?'BTC 하락':'BTC 상승'):hold||flow)),
    danger?'손절 이탈 / 체결 확인':'유지 조건: '+(favorable?'1H '+fmt(favorable.price)+(sign>0?' 위':' 아래')+' 돌파':'확정봉 확인'),
    '유지 재검토: '+(anchor?'1H '+fmt(anchor.price)+(sign>0?' 아래':' 위')+' 이탈':'최초 손절 '+fmt(a.stop)),
    '계획: '+planShort,
    '추가 보류 / '+(hasAvg?'기록 평균가':'실제 평균가 미확인')
  ];
  const caption=[
    (danger?'🔴':protect?'🟠':extend?'🔵':action==='조건부 유지'?'🟢':'🟡')+' '+signal.symbolId+' '+signal.dir+' · '+action,
    '판단 근거: '+a.why+' '+flow,
    ...(hold?['보류 사유: '+hold+(btcLine&&hold==='BTC 역행'?' · '+btcLine:'')]:[]),
    a.trendText+' · '+a.m15Text,
    followOriginal(signal,a,last.c),
    ...(btcLine&&hold!=='BTC 역행'?[btcLine]:[]),
    '유지 강화: '+keep,
    '유지 무효 점검: '+invalid,
    '손절 기준: '+fmt(a.stop)+' · 최초 계획, 실제 주문 확인',
    '추가 진입: 보류 · '+(hasAvg?'기록 평균가 기준 '+pct(a.price,avg)+' (비용·배율 전)':'실제 평균가 미확인'),
    ...(!protect&&!danger&&!a.urgent&&action==='조건부 유지'&&favorable?['추가 검토 조건: 위 돌파 후 재시험·거래량 증가·손절 유효 확인']:[]),
    '대응: '+(action==='판단 보류'?'확정봉 근거 재확인, 최초 손절 확대 금지.':a.next),
    '다음 점검: '+a.trigger,
    ...adjustments,
    ...(extend?['잔량 연장 후보 '+fmt(volume.candidate)+' · 실제 익절 체결 후만 검토']:[]),
    ...emaLines
  ].join('\n');
  // Keep the main risk/conditions above optional detail, inside Telegram photo limit.
  const safeCaption=Array.from(caption).slice(0,960).join('');
  const chart={footer,symbol:signal.symbolId,dir:signal.dir,time:wHhmm(now),action,danger,protect,flow,pressure,divergence,slope,ratios,up,down,cmf,obv,
    bars:candles.slice(-32),ema20:ema(20),ema50:ema(50),ma,price:a.price,entry:a.entry,avg:hasAvg?avg:null,stop:a.stop,
    tp1:(a.tp1-a.entry)*sign>0?a.tp1:null,tp2:(a.tp2-a.entry)*sign>0?a.tp2:null,
    support:support?support.price:null,resistance:resistance?resistance.price:null,target:extend?volume.candidate:null};
  return {title:signal.symbolId+' '+signal.dir+' | '+volume.lines[0].replace('거래량 모멘텀: ','').split(' (')[0],caption:safeCaption,chart,
    labels:bars.map(b=>wHhmm(b.t+900000)),series};
}

export const FOLLOW_MONITOR_MS = 15 * 60000;
export const FOLLOW_ALERT_COOLDOWN_MS = 30 * 60000;
export function followTick(env) {
  const mode = env.mode();
  if (mode !== 'on' && mode !== 'preview') return { status: 'off' };
  const now = env.now(), se = env.storeEnv();
  const signals = new Map(storeList(se, 'signal').map(r => [r.key, r.data]));
  const responses = storeList(se, 'response').map(r => r.data).filter(r => r.choice === 'entered').sort((a,b) => a.at - b.at);
  const tradeMap = pnlComputeAll(storeList(se, 'fill').map(r => r.data), {});
  const out = { status: 'ok', mode, entered: responses.length, active: 0, due: 0, scanned: 0,
    alerts: 0, sent: 0, failed: 0, stale: 0, closed: 0, missing: 0, capped: 0 };
  const h = Math.floor(now / FOLLOW_HOUR_MS), slot = Math.floor(now / FOLLOW_MONITOR_MS);
  let btcMarket = null, btcFetched = false;
  for (const r of responses) {
    // Only entered responses with an explicit opt-in may be assessed. Never forge fills.
    const st = followRead(env.kv, r.sid);
    if (!st || st.status === 'closed') continue;
    const trade = tradeMap.get(r.sid);
    if (trade && trade.status === 'closed') {
      out.closed++;
      if (mode === 'on') followChoice(env.kv, r.sid, 'close', now);
      continue;
    }
    const sig = signals.get(r.sid);
    if (!sig) { out.missing++; continue; }
    out.active++;
    const next = (st.lastSentAt === null ? Math.max(st.enteredAt, r.at) : st.lastSentAt) + FOLLOW_REPORT_INTERVAL_MS;
    // Quiet hours suppress regular confirmations only, not emergency monitoring (KST UTC+9).
    const kstHour = new Date(now + 9 * FOLLOW_HOUR_MS).getUTCHours();
    const hourly = kstHour >= 6 && now >= next && !(st.retryAt && now < st.retryAt) && st.pendingHour !== h;
    // Existing five-minute trigger evaluates market at most once per 15-minute slot
    // between regular 2-hour reports. Do not add a trigger or poll the exchange every five minutes.
    if (!hourly && (now < Math.max(st.enteredAt, r.at) || st.lastMonitorSlot === slot)) continue;
    if (out.scanned >= FOLLOW_MAX_POSITIONS) { out.capped++; continue; }
    out.scanned++;
    if (hourly) out.due++;
    let market; try { market = env.market(sig.symbolId); } catch (e_) { market = null; }
    if (!market || !market.ok || !watchAssessMarket(market, now).ok) { out.stale++; continue; }
    const assessment = followAssess({ signal: sig, market, now });
    if (mode === 'preview') continue; // No KV writes, no Telegram, no new fills.
    const observed = { ...st, lastMonitorSlot: slot };
    if (hourly) {
      // Mark attempt BEFORE send so concurrent triggers cannot duplicate messages.
      const pending = { ...observed, pendingHour: h, retryAt: null };
      env.kv.put(followKey(r.sid), JSON.stringify(pending));
      if (!btcFetched) {
        btcFetched = true;
        try { btcMarket = sig.symbolId === 'BTCUSDT' ? market : env.market('BTCUSDT'); } catch (e_) { btcMarket = null; }
      }
      const message = followReport({ signal: sig, market, btcMarket: sig.symbolId === 'BTCUSDT' ? market : btcMarket, now, enteredAt: r.at });
      let sent; try {
        let image=null;
        if(env.imageEnabled)try{image=followImageData({signal:sig,market,btcMarket:sig.symbolId==='BTCUSDT'?market:btcMarket,now,trade});}catch(e_){image=null;}
        sent = env.send(message, r.sid, image);
      } catch (e_) { sent = { ok: false, code: 'exception' }; }
      if (sent && sent.ok) {
        env.kv.put(followKey(r.sid), JSON.stringify({ ...pending, pendingHour: null, lastSentAt: now,
          lastUrgentKey: assessment.urgent, lastUrgentAt: assessment.urgent ? now : st.lastUrgentAt || null }));
        out.sent++;
      } else {
        env.kv.put(followKey(r.sid), JSON.stringify({ ...pending, retryAt: now + FOLLOW_RETRY_MS }));
        out.failed++;
      }
      continue;
    }
    // Significant changes outside the regular report: stop, TP, close-to-stop or
    // confirmed adverse trend. Alert only on a transition, with a cooldown.
    const changed = assessment.urgent && assessment.urgent !== st.lastUrgentKey;
    const cooldown = now - (st.lastUrgentAt || 0) >= FOLLOW_ALERT_COOLDOWN_MS;
    const shouldAlert = changed && (cooldown || assessment.urgent === 'stop');
    if (!shouldAlert) {
      env.kv.put(followKey(r.sid), JSON.stringify({
        ...observed, lastUrgentKey: assessment.urgent || null }));
      continue;
    }
    // At-most-once best-effort: reserve state before attempting delivery.
    const pending = { ...observed, lastUrgentKey: assessment.urgent, lastUrgentAt: now };
    env.kv.put(followKey(r.sid), JSON.stringify(pending));
    const message = followReport({ signal: sig, market, now, enteredAt: r.at, urgent: true });
    let sent; try { sent = env.send(message, r.sid); } catch (e_) { sent = { ok: false, code: 'exception' }; }
    if (sent && sent.ok) { out.sent++; out.alerts++; }
    else out.failed++;
  }
  return out;
}
