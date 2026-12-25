// 신호 실행 단계: 관찰 후보(기회 레이더 2단계 이상) → 1H·4H·15m 확정 데이터 → 판정 → 상태 전이 → Telegram.
// 기능 플래그 RADAR_SIGNAL: 'off'(기본) | 'preview'(계산·메시지 생성만, 전송·상태 저장 없음) | 'on'(전송). 기회 레이더 플래그와 독립이다.
// 상태는 state.signal 아래에만 쓰며 state.opportunity 와 기존 정기 보고 상태는 읽기만 한다(관찰 후보 목록).
// 안정성 계약은 기회 레이더와 같다: 제한 시간이 지나면 새 요청·새 전송·새 상태 변경을 시작하지 않고, 전송 전에 장부(inflight)를 저장하며(최대 2회 시도),
// 저장이 안 되면 보내지 않고, 어떤 예외도 기존 레이더 실행에 번지지 않는다. 주문·계정 API는 사용하지 않는다.
import { RESTRICTED, sendText, waitMs, jsonRequest } from '../service.mjs';
import { scanMarket, selectTargets } from '../universe.mjs';
import { analyzeCoin } from '../opportunity/analysis.mjs';
import { collectOpportunity } from '../opportunity/collect.mjs';
import { H1 } from '../opportunity/indicators.mjs';
import { signalSettings, fibMode } from './config.mjs';
import { collect15, collect5 } from './collect.mjs';
import { evaluateMomentum5m, momentumMessage, momentumMode, allocateLongSlots, MOM5 } from './momentum5m.mjs';
import { ema as emaSeries } from '../opportunity/indicators.mjs';
import { evaluateSignal, M15, SIG } from './evaluate.mjs';
import {structureMode,structureCohort} from './structure-targets.mjs';
import { independentMode, independentSetups, independentCandidates, chooseIndependent, independentPaper, independentSummary, isResearchRoute, observationOnlyRoute, researchMode, researchGate, researchSummary } from './independent-entry.mjs';
import { btcContext, btcContextLines } from './btc-context.mjs';
import { briefingSymbols } from './top5-briefing.mjs';
import { btcGate, btcGateMode, btcGateLines, btcHardConflict } from './btc-gate.mjs';
import { collectBtcDerivatives } from './btc-derivatives.mjs';
import { escHtml } from '../format.mjs';
import { watchDecorate } from '../watch-button.mjs';
import { focusAlerts, quietHoursKst } from '../quiet.mjs';
import { accumulationAutoInterests } from './auto-interest.mjs';
import { ACCUMULATION, ACC_RETEST, accumulationMode, accumulationWatch, accumulationMessage,
  anchorOfBreakout, accumulationRetest, accumulationRetestMessage } from './accumulation.mjs';
import { renderAccumulationChart, accumulationCaption } from './accumulation-chart.mjs';
import { DONCHIAN, evaluateDonchian, donchianMessage } from './donchian.mjs';
import { renderDonchianChart, donchianCaption } from './donchian-chart.mjs';
import { evaluatePullback } from './pullback-alert.mjs';
import { emaSetup, evaluateEmaPullback, EMA_PRIORITY } from './ema-pullback.mjs';
import { evaluateFibPullback, applyFibGate } from './fib-pullback.mjs';
import { candidateMessage, summaryLine, strategyLabel, compactEntryCaption } from './message.mjs';
import { r9Decorate, r9Caption } from './rich300.mjs';
import { signalTransition } from './transition.mjs';
import { normalizePaper, paperStep, paperSummary, deliveryBook, recordDelivery, advanceDeliveryBook, deliverySummary } from './paper.mjs';
import { studyStep } from './entry-study.mjs';
import { regimeStudyStep, regime } from './regime-research.mjs';
import { failureReviewStep, dueReviewSymbols } from './failure-review.mjs';
import { relativeRanks, relativeStudyStep, dueRelativeSymbols } from './relative-strength.mjs';
import { adaptiveMode, qualityFor, chooseMarketRoute, performanceEvidence, prioritize, capDirection, approachUpdate, approachSymbols, calibration, contextGuardMode, contextGuardAssessment, guardCandidates, contextCalibration, matchedRouteCalibration, CONTEXT_GUARD, ADAPTIVE } from './adaptive-selection.mjs';
import { crossStudyStep } from './cross-study.mjs';
import { compareHigherFrames, comparisonOpen, comparisonStep } from './timeframe-comparison.mjs';
import { renderSignalChart, signalCaption } from './chart.mjs';
import {scopeAllows,trackedSymbols,restrictMarket} from '../binance-scope.mjs';
import { scaleDecorate, scaleCaption } from './scale-decorate.mjs';
import { buildEntryPlan } from './entry-plan.mjs';
import {discoverBinance} from '../binance-universe.mjs';
import {verifyEntry,executableQuote} from './verified.mjs';
import { feedEnabled, feedEntryOf, feedInvalidatedOf, feedPush } from './feed.mjs';

export const SETTLE_MS = 20000;            // 15분봉 마감 직후 거래소가 확정할 시간
export const MAX_ATTEMPTS = 2;             // 같은 메시지를 (전달 여부가 불확실한 채로) 보내 보는 최대 횟수
export const INFLIGHT_TTL_MS = 3600000;
export const PRUNE_MS = 7 * 24 * H1;
export const MAX_MESSAGES_PER_RUN = 6;
export const CHART_TIMEOUT_MS = 15000;
class DeadlineError extends Error { constructor() { super('signal deadline passed'); this.code = 'DEADLINE'; } }

const fresh = () => ({ v: 1, coins: {}, slot: null, retryAt: 0, failures: 0, lastError: null, inflight: null, daily: {}, health: null });
export function normalizeSignal(input) {
  let raw = input; try { raw = input === undefined ? undefined : structuredClone(input); } catch { raw = undefined; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.v !== 1 || !raw.coins || typeof raw.coins !== 'object' || Array.isArray(raw.coins)) return fresh();
  const out = { ...fresh(), ...raw, coins: {} };
  for (const [sym, c] of Object.entries(raw.coins)) {
    if (!/^[A-Z0-9]+USDT$/.test(sym) || !c || typeof c !== 'object' || !['active', 'closed'].includes(c.status) || ![null, 'LONG', 'SHORT'].includes(c.dir)) continue;
    out.coins[sym] = c;
  }
  if (raw.emaCoins && typeof raw.emaCoins === 'object' && !Array.isArray(raw.emaCoins))
    out.emaCoins = Object.fromEntries(Object.entries(raw.emaCoins).filter(([sym, c]) => validWatchSymbol(sym) && c && ['active', 'closed'].includes(c.status)));
  if (!out.daily || typeof out.daily !== 'object' || Array.isArray(out.daily)) out.daily = {};
  if (!(out.inflight && typeof out.inflight === 'object' && typeof out.inflight.key === 'string' && Number.isInteger(out.inflight.attempts))) out.inflight = null;
  return out;
}
const dayKey = now => new Date(now).toISOString().slice(0, 10);
const dayRec = (sg, now) => (sg.daily[dayKey(now)] ||= { candidates: 0, invalidated: 0, failures: 0, assumed: 0 });
const instOf = symbol => symbol.replace(/USDT$/, '-USDT-SWAP');

// 신호 정밀 감시: 활성 신호 > 2단계 눌림 > 1단계 접근 > 기본 레이더 상위 점수 > 기회 레이더 시세 상위.
// 15분봉 요청은 별도 필요 판정(stage >= 2) 뒤에만 수행한다. 감시 후보가 늘어도 손절·손익비/확정봉 게이트는 그대로다.
// 80개 유동성/변동성 후보는 시세 API 두 번으로 선별하고, 15분봉 슬롯당 최대 32개만 정밀 분석한다.
 // 확정 봉·손절/손익비 기준과 활성/모의 포지션 우선권은 기존과 동일하다.
export const SIGNAL_WATCH_LIMIT = 32;
export const SIGNAL_MARKET_LIMIT = 80;
export const EXPANDED_SIGNAL_LIMIT = 48;
export const EXTENDED_SIGNAL_LIMIT = 80;
export const COVERAGE_MAJORS = ['BTC','ETH','SOL','XRP','BNB','DOGE','ADA','AVAX','LINK','LTC'].map(s=>s+'USDT');
const expandedCoverage = env => String(env?.RADAR_EXPANDED_COVERAGE ?? 'off').toLowerCase() === 'on';
// Expansion consumes no extra overall runtime budget; roll back via RADAR_SIGNAL_DETAIL_LIMIT=48.
export function detailCoverage(env, market, remainingMs, budgetMs) {
  if (!expandedCoverage(env) || !market?.symbols?.length || remainingMs < 50000 || budgetMs < 30000) return SIGNAL_WATCH_LIMIT;
  const requested = Number(env?.RADAR_SIGNAL_DETAIL_LIMIT ?? EXTENDED_SIGNAL_LIMIT);
  const cap = Number.isInteger(requested) ? Math.max(EXPANDED_SIGNAL_LIMIT,Math.min(EXTENDED_SIGNAL_LIMIT,requested)) : EXTENDED_SIGNAL_LIMIT;
  return remainingMs >= 75000 && budgetMs >= 40000 ? cap : EXPANDED_SIGNAL_LIMIT;
}

// 암호화폐 선형 USDT 무기한만 포함. 전체 시세를 우선 훑고(2회 API), 1H/4H는 여기서 받지 않는다.
export async function scanSignalMarket({ fetcher = fetch, now, sg = {}, env = {}, scope = null } = {}) {
  const base = 'https://www.okx.com/api/v5';
  const read = async path => {
    const body = await jsonRequest(base + path, { timeoutMs: 6000 }, fetcher);
    if (body?.code !== '0' || !Array.isArray(body.data)) throw new Error('시장 시세/계약 목록 응답 오류');
    return body.data;
  };
  const instruments = await read('/public/instruments?instType=SWAP');
  const tickers = await read('/market/tickers?instType=SWAP');
  const market = restrictMarket(scanMarket({ instruments, tickers }),scope); // 자산 분류, 계약 상태, 거래대금 검증
  if (expandedCoverage(env)) {
    const liquid = market.eligible.filter(e => e.turnover >= 1000000);
    const allowed = new Set(liquid.map(e=>e.instId.replace('-USDT-SWAP','USDT')));
    const majors = COVERAGE_MAJORS.filter(s=>allowed.has(s));
    const up = liquid.filter(e=>e.change24h>0).sort((a,b)=>b.change24h-a.change24h).slice(0,4);
    const down = liquid.filter(e=>e.change24h<0).sort((a,b)=>a.change24h-b.change24h).slice(0,4);
    const movers = [...up,...down].map(e=>e.instId.replace('-USDT-SWAP','USDT'));
    return {symbols:[...new Set([...majors,...movers,...liquid.map(e=>e.instId.replace('-USDT-SWAP','USDT'))])],eligible:market.eligible.length,calls:2,majors,movers,groups:{priority:majors.length,movers:movers.length,liquid:liquid.length}};
  }
  const rotation = { last: sg.breadth?.last ?? {}, lastRun: sg.breadth?.at ?? null };
  const picked = selectTargets({
    market, now, rotation,
    config: { max: SIGNAL_MARKET_LIMIT, topTurnover: 24, movers: 24, rotation: 32, minTurnover: 1000000 },
  });
  return { symbols: picked.ids.map(id => id.replace('-USDT-SWAP', 'USDT')), eligible: picked.eligibleCount,
    calls: 2, groups: Object.fromEntries(Object.entries(picked.groups).map(([k, v]) => [k, v.length])) };
}
const validWatchSymbol = sym => typeof sym === 'string' && /^[A-Z0-9]+USDT$/.test(sym);
export function watchlist(state, sg, now, paper = null, limit = SIGNAL_WATCH_LIMIT, prioritizeEma = false, env = process.env) {
  const max = Number.isInteger(limit) && limit >= 1 ? limit : SIGNAL_WATCH_LIMIT;
  const watch = [], seen = new Set();
  const add = (sym, pinned = false) => {
    if (!validWatchSymbol(sym) || seen.has(sym) || (!pinned && watch.length >= max)) return;
    seen.add(sym); watch.push(sym);
  };
  // 핀 고정: 현재 활성 신호와 모의 포지션은 알림 후 손절/무효화 판정이 누락되지 않아야 한다.
  for (const [sym, c] of Object.entries(sg.coins ?? {})) if (c?.status === 'active') add(sym, true);
  for (const [sym, c] of Object.entries(sg.emaCoins ?? {})) if (c?.status === 'active') add(sym, true);
  for (const t of paper?.open ?? []) add(t?.symbol, true);
  for (const [sym, c] of Object.entries(paper?.coins ?? {})) if (c?.status === 'active') add(sym, true);
  for (const [sym, c] of Object.entries(paper?.emaCoins ?? {})) if (c?.status === 'active') add(sym, true);
  // Keep stage-2 breakout symbols in the 32-slot 1H watch so stage-3 retest is not missed.
  for (const [sym, c] of Object.entries(sg.accumulation?.breakouts ?? {}))
    if (c?.status === 'watching' && Number.isFinite(c.breakoutAt) &&
        now >= c.breakoutAt && now - c.breakoutAt <= ACC_RETEST.maxAgeMs) add(sym, true);
  // Give requested majors priority while leaving the rest of the 80-coin rotation intact.
  if (prioritizeEma) for (const sym of EMA_PRIORITY) add(sym);

  const recent = (t, age) => Number.isFinite(t) && t <= now && now - t <= age;
  const opp = Object.entries(state.opportunity?.coins ?? {}).filter(([sym, c]) =>
    validWatchSymbol(sym) && c && c.dir && recent(c.lastBarT, 6 * H1));
  // 실제 눌림 진행 종목 우선, 그다음 근접 단계: 1단계 종목은 1H·4H 추적만 하고 15분봉은 stage >=2에서 요청.
  opp.filter(([, c]) => c.stage >= 2)
    .sort((a, b) => b[1].stage - a[1].stage || b[1].lastBarT - a[1].lastBarT || a[0].localeCompare(b[0]))
    .forEach(([sym]) => add(sym));
  for (const sym of briefingSymbols(state, now, env)) add(sym);
  if (focusAlerts(env)) Object.entries(sg.accumulation?.autoInterest ?? {})
    .filter(([sym, c]) => validWatchSymbol(sym) && recent(c?.lastSeenAt, 2 * H1))
    .sort((a, b) => b[1].lastSeenAt - a[1].lastSeenAt || a[0].localeCompare(b[0]))
    .slice(0, 8).forEach(([sym]) => add(sym));
  opp.filter(([, c]) => c.stage === 1 && recent(c.lastBarT, 2 * H1))
    .sort((a, b) => b[1].lastBarT - a[1].lastBarT || a[0].localeCompare(b[0]))
    .forEach(([sym]) => add(sym));

  // 매 5분 기본 레이더가 실제 점검한 최대 40종목 중 유망 후보를 추가.
  // 상태 캐시가 지연/손상된 때 오래된 종목을 재활용하지 않도록 최근 15분 자료만 사용한다.
  if (recent(state.lastSuccess, 15 * 60000) && Array.isArray(state.rows)) {
    state.rows.filter(r => validWatchSymbol(r?.symbol) && Number.isFinite(r.score) && r.score >= 40)
      .sort((a, b) => Number(Boolean(b.strong)) - Number(Boolean(a.strong)) ||
        b.score - a.score || a.symbol.localeCompare(b.symbol))
      .forEach(r => add(r.symbol));
  }
  // 남는 슬롯은 최근 시간대 기회 레이더가 수집한 거래대금 상위 코인으로 채운다.
  if (recent(state.opportunity?.lastScanAt, 2 * H1) && Array.isArray(state.opportunity?.universe)) {
    for (const id of state.opportunity.universe) {
      if (typeof id === 'string' && /^[A-Z0-9]+-USDT-SWAP$/.test(id)) add(id.replace('-USDT-SWAP', 'USDT'));
    }
  }
  return watch;
}

// 활성/모의 포지션과 2단계 이상 관찰을 매 슬롯 우선 검증한다.
// 나머지는 80개 후보 중 마지막 정밀 분석이 가장 오래된 순서로 순환한다.
export function expandedWatchlist(state, sg, now, paper = null, marketPool = null, limit = SIGNAL_WATCH_LIMIT, prioritizeEma = false, env = process.env, marketMeta = null) {
  const legacy = watchlist(state, sg, now, paper, limit, prioritizeEma, env);
  if (!Array.isArray(marketPool) || !marketPool.length) return legacy;
  const watch = [], seen = new Set(), add = sym => {
    if (!validWatchSymbol(sym) || seen.has(sym) || watch.length >= limit) return;
    seen.add(sym); watch.push(sym);
  };
  const pinned = new Set([
    ...Object.entries(sg.coins ?? {}).filter(([, c]) => c?.status === 'active').map(([sym]) => sym),
    ...Object.entries(sg.emaCoins ?? {}).filter(([, c]) => c?.status === 'active').map(([sym]) => sym),
    ...(paper?.open ?? []).map(p => p?.symbol),
    ...Object.entries(paper?.coins ?? {}).filter(([, c]) => c?.status === 'active').map(([sym]) => sym),
    ...Object.entries(paper?.emaCoins ?? {}).filter(([, c]) => c?.status === 'active').map(([sym]) => sym),
    ...Object.entries(sg.accumulation?.breakouts ?? {}).filter(([, c]) =>
      c?.status === 'watching' && Number.isFinite(c.breakoutAt) &&
      now >= c.breakoutAt && now - c.breakoutAt <= ACC_RETEST.maxAgeMs).map(([sym]) => sym),
  ]);
  // 기존 레이더와 동일하게 핀 고정 대상은 제한보다 많아도 우선 보존한다.
  for (const sym of legacy) if (pinned.has(sym) && !seen.has(sym)) { seen.add(sym); watch.push(sym); }
  for (const sym of legacy) {
    const c = state.opportunity?.coins?.[sym];
    if (c?.stage >= 2 && c.dir && Number.isFinite(c.lastBarT) && c.lastBarT <= now && now - c.lastBarT <= 6 * H1) add(sym);
  }
  if (expandedCoverage(env)) {
    const pool = new Set(marketPool);
    for (const sym of marketMeta?.majors ?? COVERAGE_MAJORS) if (pool.has(sym)) add(sym);
    // Preserve at least half of free slots for oldest-first rotation when possible.
    const priorityCeiling = Math.max(watch.length, Math.floor(limit/2));
    if(adaptiveMode(env)==='on') for(const sym of approachSymbols(sg,now)){if(watch.length>=priorityCeiling)break;if(pool.has(sym))add(sym);}
    for (const sym of marketMeta?.movers ?? []) { if (watch.length >= priorityCeiling) break; if (pool.has(sym)) add(sym); }
    for (const sym of legacy) { if (watch.length >= priorityCeiling) break; if (pool.has(sym)) add(sym); }
    const last = sg.breadth?.last ?? {};
    for (const sym of [...marketPool].sort((a,b)=>(Number(last[a])||0)-(Number(last[b])||0)||a.localeCompare(b))) add(sym);
    return watch;
  }
  for (const sym of briefingSymbols(state, now, env)) add(sym);
  if (prioritizeEma) for (const sym of EMA_PRIORITY) add(sym);
  const fastTarget = Math.min(limit, Math.max(12, watch.length));
  for (const sym of legacy) { if (watch.length >= fastTarget) break; add(sym); }
  const last = sg.breadth?.last ?? {};
  const rotated = marketPool.map((symbol, index) => ({ symbol, index }))
    .filter(x => validWatchSymbol(x.symbol))
    .sort((a, b) => (Number(last[a.symbol]) || 0) - (Number(last[b.symbol]) || 0) || a.index - b.index);
  for (const { symbol } of rotated) add(symbol);
  for (const sym of legacy) add(sym); // 시세 API 후보가 적으면 기존 우선 목록으로 부족분 보충
  return watch;
}

export async function signalStep({ now, state, observeFrames = null, env = process.env, fetcher = fetch, send = null, save = async () => {}, log = () => {}, collectHour = collectOpportunity, collectM15 = collect15, collectM5 = collect5, collectDerivatives = collectBtcDerivatives, sendPhoto = null, renderChart = renderSignalChart, analyze = analyzeCoin, paperRunner = paperStep, marketScan = scanSignalMarket, getScope = async()=>null, force = false, gapMs = 260, budgetMs = 60000, deadline = Infinity, clock = Date.now, scanAll = false, topN = 20, checkpoint = null } = {}) {
  const cfg = signalSettings(env), structure=structureMode(env), mode = cfg.mode, fibSetting = fibMode(env), emaEnabled = String(env.RADAR_EMA_PULLBACK ?? '').toLowerCase() === 'on';
  // Independent opt-in for *new live* EMA alerts. Paper tracking and prior alert invalidations stay active.
  const shortPaperOnly = String(env.RADAR_SHORT_TF_PAPER_ONLY ?? 'off').toLowerCase() === 'on';
  const compareTf = shortPaperOnly || String(env.RADAR_TF_COMPARISON ?? '').toLowerCase() === 'on';
  const emaLive = !shortPaperOnly && String(env.RADAR_EMA_LIVE ?? 'off').toLowerCase() === 'on';
  if (mode === 'off') return { mode, skipped: 'off' };
  const expired = name => { if (checkpoint) checkpoint(name); return clock() > deadline; };
  const hour = Math.floor(now / H1), slot = Math.floor(now / M15) * M15;
  if (state.quiet && state.quiet.hour === hour) return { mode, skipped: 'quiet' };              // 상태 연속성이 의심되는 시간대: 기존 레이더와 같이 쉰다
  if (now < (state.retryAt || 0)) return { mode, skipped: 'shared-backoff' };
  const live = mode === 'on';
  if (live && typeof send !== 'function') return { mode, skipped: 'no-sender' };
  const sg = normalizeSignal(state.signal), attach = () => { if (live) state.signal = sg; };
  if (emaEnabled) sg.emaCoins ??= {};
  if (now < sg.retryAt) return { mode, skipped: 'backoff', until: sg.retryAt };
  const paperOn = cfg.paper || shortPaperOnly, paper = paperOn ? normalizePaper(sg.paper) : null;
  const indMode=independentMode(env), pilotMode=researchMode(env), indOpen=Array.isArray(paper?.independent?.open)?paper.independent.open:[];
  const comparison = compareTf ? comparisonOpen(paper?.comparison) : [];
  const deliveries=paperOn?deliveryBook(paper.deliveries):null;
  const watchPaper = comparison.length || indOpen.length || deliveries?.open.length ? {...paper,open:[...(paper?.open??[]),...comparison,...indOpen,...(deliveries?.open??[])]} : paper;                    // 모의매매 추적(기본 off)
  let saveError = null;
  const safeSave = async () => { try { await save(state); return true; } catch (error) { saveError = String(error.message).slice(0, 80); sg.lastError = `state save: ${saveError}`; return false; } };

  const slotDone = live ? sg.slot === slot : Boolean(paperOn && paper.slot === slot);                 // preview는 슬롯 완료를 기록하지 않지만, 모의 추적이 켜져 있으면 paper.slot으로 같은 15분 슬롯의 반복 수집을 막는다
  if (!force && !(now - slot >= SETTLE_MS && !slotDone)) return { mode, skipped: 'not-due' };
  // 기본 레이더의 최근 성공을 확인한 경우에만 가벼운 전체시장 스캔 추가.
  // 시세 API가 실패/차단되거나 실행시간이 부족하면 기존 32종목 방식으로 안전하게 복귀한다.
  const scope=await getScope(), tracking=trackedSymbols(sg,watchPaper);
  const allowed=sym=>scopeAllows(scope,sym), monitored=sym=>allowed(sym)||tracking.has(sym);
  let market = null, marketError = null;
  if (!scanAll && Number.isFinite(state.lastSuccess) && now >= state.lastSuccess && now - state.lastSuccess <= 15 * 60000 && deadline - clock() >= 50000) {
    try { market = await marketScan({ fetcher, now, sg, env, scope }); }
    catch (error) { marketError = String(error.message).slice(0, 100); }
  }
  if (expired('afterMarket')) return { mode, timedOut: true };
  const coverageLimit = detailCoverage(env,market,deadline-clock(),budgetMs);
  const concurrency = coverageLimit > EXPANDED_SIGNAL_LIMIT ? 3 : 1;
  const candleGap = concurrency > 1 ? 160 : gapMs;
  const watch = scanAll ? null : expandedWatchlist(state, sg, now, watchPaper, market?.symbols, coverageLimit, emaEnabled, env, market).filter(monitored);
  if (!scanAll && !watch.length) return { mode, skipped: 'no-watchlist' };

  const base = { mode, targetModel:structure?'structure-v1':'legacy', watching: watch?.length ?? 0, analyzed: 0, candidates: 0, observing: 0, invalidated: 0, pending: 0, excluded: 0,
    calls: market?.calls ?? 0, marketPool: market?.symbols?.length ?? 0, marketEligible: market?.eligible ?? null, marketError, coverageLimit, candleConcurrency: concurrency, expandedCoverage: expandedCoverage(env),
    sendError: null, saveError: null, sentMessages: 0, held: 0, timedOut: false };
  const hourData = await collectHour({ fetcher, now, ids: watch ? watch.map(instOf) : null, scope, tracking, topN, budgetMs, gapMs: candleGap, concurrency, shouldStop: () => clock() > deadline });
  if (expired('afterCollect')) return { mode, timedOut: true };
  base.calls += hourData.calls ?? 0;
  if (hourData.fatal) {
    attach(); sg.failures += 1; sg.lastError = hourData.fatal.message; sg.retryAt = now + (hourData.fatal.status ? waitMs(hourData.fatal.status, hourData.fatal.retryAfter) : Math.min(300000 * sg.failures, 1800000));
    if (live) await safeSave();
    return { ...base, failed: hourData.fatal.message, saveError };
  }
  // 1H·4H 분석 → 15분봉이 필요한 코인만 추린다
  const rejected = {};
  // Diagnostic only: preserve the original decision and delivery path.
  const audit = base.moveAudit = { at: now, rows: {}, deliveries: [] };
  for (const sym of watch ?? []) audit.rows[sym] = { stage: 'hour-not-returned' };
  const track = prefix => key => {
    const name = prefix+'_'+key;
    rejected[name]=(rejected[name]??0)+1;
  };
  const rows = [];
  for (const [instId, entry] of Object.entries(hourData.coins)) {
    const symbol = entry.symbol;
    if(!monitored(symbol))continue;
    if (entry.status !== 'fresh') { rows.push({ symbol, instId, why: entry.reason ?? entry.status, pending: entry.status === 'pending' }); continue; }
    rows.push({ symbol, instId, a: analyze(entry.c1h, entry.c4h, hourData.btc4h), c1h: entry.c1h,
      ...(emaEnabled ? { ema: emaSetup(entry.c1h, entry.c4h, now, track('ema')) } : {}),
      c4h: entry.c4h, independent: indMode==='off'?[]:independentSetups(entry.c1h,entry.c4h,now,sg.accumulation?.breakouts?.[symbol],{research:pilotMode!=='off'&&paperOn,structure}) });
  }
  if (observeFrames) {
    try { observeFrames(Object.fromEntries(rows.filter(r=>r.c4h).map(r=>[r.symbol,r.c4h]))); }
    catch { /* Independent paper research must never interrupt live signals. */ }
  }
  const need = rows.filter(r => r.a?.status === 'ok' && (r.independent?.length || r.a.stage >= 2 || sg.coins[r.symbol]?.status === 'active' || watchPaper?.open.some(t => t.symbol === r.symbol) || paper?.coins[r.symbol]?.status === 'active' ||
    (emaEnabled && (r.ema || sg.emaCoins[r.symbol]?.status === 'active' || paper?.emaCoins?.[r.symbol]?.status === 'active'))));
  const m15 = hourData.stopped ? { coins: Object.fromEntries(need.map(r=>[r.instId,{status:'pending',reason:'상위 시간봉 수집 제한으로 중단'}])), calls: 0, stopped: hourData.stopped } : need.length ? await collectM15({ fetcher, now, ids: need.map(r => r.instId), gapMs: candleGap, concurrency, budgetMs: Math.max(5000, budgetMs / 2), shouldStop: () => clock() > deadline }) : { coins: {}, calls: 0, stopped: null };
  if (expired('afterCollect15')) return { ...base, timedOut: true };
  base.calls += m15.calls ?? 0;

  // 판정·전이 (동기 계산)
  const items = [], commitNow = {}, emaCommitNow = {}, lines = [], evaluations = [], barsMap = {}, higherEvaluations = {'15m':[],'1H':[],'4H':[]};
  const adaptive=adaptiveMode(env), guardMode=contextGuardMode(env,adaptive), rankCache=new Map(), performanceCache=new Map();
  const btcHour=hourData.coins?.['BTC-USDT-SWAP'];
  const btc1h=hourData.btc1h??(btcHour?.status==='fresh'?btcHour.c1h:null);
  const assess=(symbol,ev,fillModel=env.RADAR_BINANCE_ONLY==='on'?'verified-limit':'next-open')=>{
    const q={...qualityFor(symbol,ev,rows,btc1h,hourData.btc4h,scope,rankCache),fillModel};
    return {...q,...(guardMode!=='off'?{guardRule:CONTEXT_GUARD,guardAssessment:contextGuardAssessment(q,ev.dir,Boolean(hourData.stopped||m15.stopped))}:{}),performance:performanceEvidence(paper,q,ev,now,performanceCache)};
  };
  const routeChoices=[];
  if(adaptive!=='off'&&scope?.has('BTCUSDT')){
    try{
      const breadth=relativeRanks(rows,btc1h,now,scope).ranked;
      const n=breadth.length;
      const count=key=>({up:breadth.filter(r=>r[key]>0).length,down:breadth.filter(r=>r[key]<0).length,flat:breadth.filter(r=>r[key]===0).length});
      base.sampleBreadth={mode:'rotating eligible detailed sample; diagnostic only',n,scope:scope.size,
        r24:count('r24'),r72:count('r72'),excess24:count('e24'),excess72:count('e72')};
    }catch{base.sampleBreadthError=true;}
  }
  const independentRows=[]; base.independent={mode:indMode,setups:rows.reduce((n,r)=>n+(r.independent?.length??0),0),candidates:0,selected:0,conflicts:0,research:{mode:pilotMode,eligible:0,paused:0,selected:0}};
  base.emaObserved = 0; base.emaCandidates = 0; base.emaSetups = rows.filter(r => r.ema).length;
  for (const r of rows) {
    audit.rows[r.symbol] = { stage: !r.a ? 'hour-unavailable' : r.a.status !== 'ok' ? 'hour-analysis-unavailable' : 'hour-analyzed', reason: r.why ?? null, structure: r.a?.stage ?? null, direction: r.a?.dir ?? null, unmet: (r.a?.checks ?? []).filter(c => !c.ok).map(c => c.key) };
    if (!r.a) { lines.push(`${r.symbol.replace(/USDT$/, '')}: 분석 제외 — ${r.why}`); r.pending ? base.pending++ : base.excluded++; continue; }
    if (r.a.status !== 'ok') { lines.push(summaryLine(r.symbol, null)); base.excluded++; continue; }
    base.analyzed++;
    const c = m15.coins[r.instId], prev = sg.coins[r.symbol] ?? null, emaPrev = emaEnabled ? sg.emaCoins[r.symbol] ?? null : null;
    const activeContext=prev?.zoneKey?.startsWith('IND:')?{status:'independent'}:r.a;
    const emaContext = r.ema ? { status: 'ok', stage: 2, dir: r.ema.dir, price: r.ema.price, invalidation: emaPrev?.stop ?? null } : { status: 'ok', stage: 0 };
    if (!c || c.status !== 'fresh') {
      Object.assign(audit.rows[r.symbol], { stage: !c ? '15m-not-requested' : '15m-unavailable', reason: c?.reason ?? null });
      if (!c) lines.push(summaryLine(r.symbol, { status: 'WAIT', why: `4H·1H 단계 ${r.a.stage}(15분봉 점검 대상 아님)` }));
      else { lines.push(`${r.symbol.replace(/USDT$/, '')}: 15분봉 ${c.status === 'pending' ? '확정 대기' : '제외'} — ${c.reason}`); c.status === 'pending' ? base.pending++ : base.excluded++; }
      if (prev?.status === 'active') {                                                          // 15분봉이 없어도 활성 신호의 시간 만료·1H 구조 소멸 판정은 계속한다(15분 종가 판정만 건너뜀)
        const tr = signalTransition(prev, { status: 'WAIT' }, { symbol: r.symbol, a: activeContext, c15: [], now, cooldownMs: SIG.cooldownMs });
        if (tr.event) items.push({ symbol: r.symbol, event: tr.event, committed: tr.committed, score: 0, rr: 0 }); else if (tr.committed.status !== prev.status) commitNow[r.symbol] = tr.committed;
      }
      if (emaPrev?.status === 'active') {
        const tr = signalTransition(emaPrev, { status: 'WAIT' }, { symbol: r.symbol, a: emaContext, c15: [], now, cooldownMs: SIG.cooldownMs });
        if (tr.event) items.push({ symbol: r.symbol, channel: 'ema', event: tr.event, committed: tr.committed, score: 0, rr: 0 });
        else if (JSON.stringify(tr.next) !== JSON.stringify(emaPrev)) emaCommitNow[r.symbol] = tr.next;
      }
      continue;
    }
    const legacy = evaluateSignal({ a: r.a, c15: c.c15, c1h:r.c1h,c4h:r.c4h,now }, { minRR: cfg.minRR, validMin: cfg.validMin,structure });
    let fib = null;
    if (fibSetting !== 'off' && ['CANDIDATE', 'OBSERVE'].includes(legacy.status)) {
      try { fib = evaluateFibPullback({ a: r.a, c1h: r.c1h, c4h: r.c4h, c15: c.c15 }); }
      catch { fib = { ok: false, reasons: ['피보나치 계산 오류'], fib: null }; } // 기능 격리: 거래소/Telegram 오류 전파 금지
      lines.push(r.symbol.replace(/USDT$/, '') + ': FIB ' + (fib.ok ? '충족' : '미충족') + ' [' + fibSetting + '] ' + (fib.reasons.join(' / ') || fib.evidence) + (fib.context ? ' / ' + fib.context : ''));
    }
    const baseSignal = applyFibGate(legacy, fib, fibSetting);
    // Add a distinct pullback alert only when the original breakout has not already qualified.
    // FIB on remains a hard gate; FIB preview is diagnostics only. No orders are placed.
    const pullback = baseSignal.status !== 'CANDIDATE' && fibSetting !== 'on'
      ? evaluatePullback({ a: r.a, c1h: r.c1h,c4h:r.c4h,c15: c.c15, now }, { minRR: cfg.minRR, validMin: cfg.validMin,structure })
      : null;
    const original = pullback ?? baseSignal;
    const alternatives=indMode==='off'?[]:independentCandidates(r.independent??[],c.c15,r.c1h,r.c4h,now,{minRR:cfg.minRR,validMin:cfg.validMin,structure});
    for(const ev of alternatives)independentRows.push({symbol:r.symbol,ev});
    base.independent.candidates+=alternatives.length;
    // Preview/paused research routes never block the existing live strategies.
    const oldRoutes=alternatives.filter(e=>!observationOnlyRoute(e.strategy));
    base.independent.observationOnly=(base.independent.observationOnly??0)+alternatives.filter(e=>observationOnlyRoute(e.strategy)).length;
    const pilotRoutes=alternatives.filter(e=>isResearchRoute(e.strategy));
    for(const e of pilotRoutes){
      const gate=researchGate(paper?.independent,e.strategy,e.dir,structure?'structure-v1':null);
      if(!gate.ok){base.independent.research.paused++;continue;}
      base.independent.research.eligible++;
    } // Forward observation only until explicit reviewed promotion.
    const liveRoutes=oldRoutes;
    const directions=new Set([...oldRoutes.map(e=>e.dir),...(original.status==='CANDIDATE'?[original.dir]:[])]);
    const conflict=directions.size>1; if(conflict)base.independent.conflicts++;
    const independentLive=indMode==='on'&&fibSetting!=='on';
    // Prioritize existing routes; new pilot never vetoes an existing signal.
    let picked=independentLive&&!conflict&&original.status!=='CANDIDATE'&&emaPrev?.status!=='active'?
      chooseIndependent(oldRoutes.length?oldRoutes:liveRoutes):null;
    if(adaptive!=='off'&&independentLive&&!conflict&&prev?.status!=='active'&&emaPrev?.status!=='active'){
      const established=[...(original.status==='CANDIDATE'?[original]:[]),...oldRoutes];
      const fallback=original.status==='CANDIDATE'?original:picked;
      if(fallback&&established.length>1){
        try{
          const selected=chooseMarketRoute(established,fallback,e=>assess(r.symbol,e));
          routeChoices.push({symbol:r.symbol,available:established.map(e=>e.strategy??'legacy'),baseline:fallback.strategy??'legacy',preferred:selected.strategy??'legacy'});
          if(adaptive==='on')picked=selected===original?null:selected;
        }catch{/* retain the original eligible route */}
      }
    }
    const ev=independentLive&&conflict?{status:'WAIT',why:'전략 방향 충돌'}:picked??original;
    if(picked){base.independent.selected++;if(isResearchRoute(picked.strategy)){base.independent.research.selected++;picked.researchStats=structure?structureCohort(paper?.independent?.closed,picked.strategy):researchGate(paper?.independent,picked.strategy,picked.dir).all;}}
    Object.assign(audit.rows[r.symbol], { stage: '15m-evaluated', decision: ev.status, decisionReason: ev.why ?? ev.reason ?? null, signalDirection: ev.dir ?? r.a.dir ?? null });
    lines.push(summaryLine(r.symbol, ev));
    evaluations.push({ symbol: r.symbol, ev:original, a: r.a, c15: c.c15 }); barsMap[r.symbol] = c.c15;
    if(compareTf) for(const [tf, signal] of Object.entries(compareHigherFrames({a:r.a,c15:c.c15,c1h:r.c1h,c4h:r.c4h,now},{minRR:cfg.minRR,validMin:cfg.validMin}))) higherEvaluations[tf].push({symbol:r.symbol,ev:signal,a:r.a,c15:c.c15});
    if (ev.status === 'OBSERVE') base.observing++;
    const tr = signalTransition(prev, ev, { symbol: r.symbol, a: activeContext, c15: c.c15, now, cooldownMs: SIG.cooldownMs });
    if (tr.event && (!shortPaperOnly || tr.event.type !== 'candidate')) items.push({ symbol: r.symbol, event: tr.event, committed: tr.committed, score: ev.score ?? 0, rr: ev.t1?.net ?? 0 });
    else if (tr.event?.type === 'candidate' && shortPaperOnly) base.shortPaperCandidates=(base.shortPaperCandidates??0)+1;
    else if (JSON.stringify(tr.next) !== JSON.stringify(prev)) commitNow[r.symbol] = tr.next;
    if (emaEnabled) {
      const evEma = evaluateEmaPullback({ setup: r.ema ?? null, c15: c.c15, now }, { minRR: cfg.minRR, validMin: cfg.validMin });
      if (evEma.status === 'OBSERVE') base.emaObserved++;
      evaluations.push({ symbol: r.symbol, strategy: 'ema-pullback', ev: evEma, a: emaContext, c15: c.c15 });
      if (evEma.status === 'CANDIDATE') base.emaCandidates++;
      lines.push('EMA ' + summaryLine(r.symbol, evEma));
      audit.rows[r.symbol].ema = { decision: evEma.status, direction: evEma.dir ?? null, reason: evEma.why ?? evEma.reason ?? null };
      const et = signalTransition(emaPrev, evEma, { symbol: r.symbol, a: emaContext, c15: c.c15, now, cooldownMs: SIG.cooldownMs });
      if (et.event && (et.event.type !== 'candidate' || emaLive)) items.push({ symbol: r.symbol, channel: 'ema', event: et.event, committed: et.committed, score: evEma.score ?? 0, rr: evEma.t1?.net ?? 0 });
      else if (JSON.stringify(et.next) !== JSON.stringify(emaPrev)) emaCommitNow[r.symbol] = et.next;
      if (et.event?.type === 'candidate' && !emaLive) base.emaPreviewCandidates = (base.emaPreviewCandidates ?? 0) + 1;
    }
  }
  if (expired('afterAnalysis')) return { ...base, timedOut: true };
  const dy = dayRec(sg, now);
  // Standalone accumulation proxy: never affects legacy/EMA trade triggers or feed.
  const accMode = accumulationMode(env);
  const accSent = sg.accumulation?.sent && typeof sg.accumulation.sent === 'object' && !Array.isArray(sg.accumulation.sent)
    ? Object.fromEntries(Object.entries(sg.accumulation.sent).filter(([k, t]) =>
      /^[A-Z0-9]+USDT:(WATCH|BREAKOUT|RETEST)$/.test(k) && Number.isFinite(t) && now - t >= 0 && now - t <= 14 * 86400000)) : {};
  const btcRow = hourData.coins?.['BTC-USDT-SWAP'];
  const btcHourly = btcRow?.status === 'fresh' ? btcRow.c1h : null;
  const accAll = accMode === 'off' ? [] : rows.flatMap(r => {
    if (!allowed(r.symbol)||!r.c1h) return [];
    try {
      const entry = accumulationWatch(r.c1h, now, ACCUMULATION, track('acc'));
      if (!entry) return [];
      const context = btcContext({ btc4h: hourData.btc4h, btc1h: btcHourly,
        coin1h: r.c1h, dir: 'LONG', at: entry.asOf });
      return [{ symbol: r.symbol, entry, context, key: r.symbol + ':' + entry.stage }];
    } catch { return []; }
  }).sort((a, b) => b.entry.score - a.entry.score || a.symbol.localeCompare(b.symbol));
  // Anchor only genuine stage-2 detected breakouts. Persist anchors separately from
  // Telegram watch registration so a busy message quota does not hide a valid retest.
  const accBreakouts = Object.fromEntries(Object.entries(sg.accumulation?.breakouts ?? {})
    .filter(([sym, a]) => validWatchSymbol(sym) && a && a.status === 'watching' &&
      Number.isFinite(a.breakoutAt) && now >= a.breakoutAt &&
      now - a.breakoutAt <= ACC_RETEST.maxAgeMs));
  if (accMode === 'on') {
    for (const a of accAll.filter(e => e.entry.stage === 'BREAKOUT')) {
      const prior = accBreakouts[a.symbol];
      if (!prior || prior.breakoutAt < a.entry.asOf) accBreakouts[a.symbol] = anchorOfBreakout(a.entry);
    }
  }
  const accRetestAll = accMode === 'off' ? [] : rows.flatMap(r => {
    const anchor = accBreakouts[r.symbol];
    if (!allowed(r.symbol)||!anchor || !r.c1h) return [];
    try {
      const entry = accumulationRetest(r.c1h, anchor, now);
      if (entry?.status === 'expired' || entry?.status === 'invalidated') {
        delete accBreakouts[r.symbol];
        return [];
      }
      if (entry?.stage !== 'RETEST') return [];
      const context = btcContext({ btc4h: hourData.btc4h, btc1h: btcHourly,
        coin1h: r.c1h, dir: 'LONG', at: entry.asOf });
      return [{ symbol: r.symbol, entry, context, key: r.symbol + ':RETEST' }];
    } catch { return []; }
  }).sort((a, b) => b.entry.score - a.entry.score || a.symbol.localeCompare(b.symbol));
  const accRetestToday = Object.entries(accSent).filter(([k, t]) =>
    k.endsWith(':RETEST') && dayKey(t) === dayKey(now)).length;
  const accRetestEligible = accRetestAll.filter(a => now - (accSent[a.key] ?? -Infinity) >= ACC_RETEST.cooldownMs);
  const accRetestAlerts = accMode === 'on'
    ? accRetestEligible.slice(0, Math.min(2, Math.max(0, 4 - accRetestToday))) : [];
  // Persist every stage-1-qualified symbol, including those excluded from Telegram quotas.
  // This is a watch preference, not a trade signal or RICH300 position.
  const autoInterest = accMode === 'on' && live
    ? accumulationAutoInterests(sg.accumulation?.autoInterest, accAll, now)
    : { records: sg.accumulation?.autoInterest ?? {}, added: 0, total: Object.keys(sg.accumulation?.autoInterest ?? {}).length };
  const accEligible = accAll.filter(a => now - (accSent[a.key] ?? -Infinity) >= ACCUMULATION.cooldownMs);
  const accToday = Object.values(accSent).filter(t => dayKey(t) === dayKey(now)).length;
  const accLimit = Math.min(ACCUMULATION.maxPerRun, Math.max(0, ACCUMULATION.maxPerDay - accToday));
  base.accumulation = { mode: accMode, observed: accAll.length, eligible: accEligible.length,
    retestObserved: accRetestAll.length, retestEligible: accRetestEligible.length,
    watchingBreakouts: Object.keys(accBreakouts).length,
    autoInterestAdded: autoInterest.added, autoInterestTotal: autoInterest.total,
    preview: accAll.slice(0, 3).map(a => ({ symbol: a.symbol, stage: a.entry.stage, score: a.entry.score, btc: a.context.status })) };
  const accWatch = accMode === 'on' ? accEligible.slice(0, accLimit) : [];
  // Independent live Donchian alerts share confirmed 1H/4H candles; never place an order or alter RICH300 entries.
  const dcMode = String(env.RADAR_DONCHIAN ?? 'on').trim().toLowerCase();
  const dcSent = sg.donchian?.sent && typeof sg.donchian.sent === 'object' && !Array.isArray(sg.donchian.sent)
    ? Object.fromEntries(Object.entries(sg.donchian.sent).filter(([k, t]) =>
      /^[A-Z0-9]+USDT:(WATCH|BREAKOUT)$/.test(k) && Number.isFinite(t) && now >= t && now - t <= 14 * 86400000)) : {};
  const dcAll = dcMode !== 'on' ? [] : rows.flatMap(r => {
    if (!allowed(r.symbol)||!r.c1h || !r.c4h) return [];
    try {
      const entry = evaluateDonchian(r.c1h, r.c4h, now, DONCHIAN, track('dc'));
      return entry ? [{ symbol: r.symbol, entry, key: r.symbol + ':' + entry.stage }] : [];
    } catch { return []; }
  }).sort((a, b) => Number(b.entry.stage === 'BREAKOUT') - Number(a.entry.stage === 'BREAKOUT') ||
    b.entry.score - a.entry.score || a.symbol.localeCompare(b.symbol));
  const dcEligible = dcAll.filter(a => now - (dcSent[a.key] ?? -Infinity) >=
    (a.entry.stage === 'BREAKOUT' ? DONCHIAN.breakoutCooldownMs : DONCHIAN.watchCooldownMs));
  const dcToday = Object.values(dcSent).filter(t => dayKey(t) === dayKey(now)).length;
  const dcLimit = Math.min(DONCHIAN.maxPerRun, Math.max(0, DONCHIAN.maxPerDay - dcToday));
  const dcAlerts = dcEligible.slice(0, dcLimit);
  base.donchian = { mode: dcMode, observed: dcAll.length, eligible: dcEligible.length, selected: 0 };
  // 5분봉 상승 가속 모멘텀(LONG): 검증 전 '실험 관찰' 전용 채널. 1H 상승 추세 종목만 5분봉을 받아(최대 MOM_SCAN 종목) 평가한다. 진입 기록·장부·피드·주문 없음.
  const momMode = momentumMode(env), MOM_SCAN = 10, momSlots = allocateLongSlots(MAX_MESSAGES_PER_RUN).momentum, momDaySlots = allocateLongSlots(20).momentum;
  const momSent = sg.momentum?.sent && typeof sg.momentum.sent === 'object' && !Array.isArray(sg.momentum.sent)
    ? Object.fromEntries(Object.entries(sg.momentum.sent).filter(([k, t]) => validWatchSymbol(k) && Number.isFinite(t) && now >= t && now - t <= 14 * 86400000)) : {};
  let momAlerts = [];
  base.momentum = { mode: momMode, scanned: 0, signals: 0, selected: 0, promotion: 'blocked-until-validated' };
  if (momMode !== 'off' && !expired('beforeMomentum')) {
    try {
      const up = rows.filter(r => allowed(r.symbol)&&r.c1h?.length >= 55 && r.c1h.at(-1).c > emaSeries(r.c1h.map(b => b.c), 50).at(-1) && now - (momSent[r.symbol] ?? -Infinity) >= MOM5.cooldownMs).slice(0, MOM_SCAN);
      if (up.length) {
        const got = await collectM5({ fetcher, now, ids: up.map(r => instOf(r.symbol)), shouldStop: () => clock() > deadline });
        base.momentum.scanned = got.calls;
        for (const r of up) {
          const c5 = got.coins[instOf(r.symbol)]?.c5; if (!c5) continue;
          const e = evaluateMomentum5m(c5, r.c1h, now);
          if (e.status === 'SIGNAL') momAlerts.push({ symbol: r.symbol, entry: e, key: r.symbol, btc: btcContext({ btc4h: hourData.btc4h, btc1h: hourData.coins?.['BTC-USDT-SWAP']?.status === 'fresh' ? hourData.coins['BTC-USDT-SWAP'].c1h : null, coin1h: r.c1h, dir: 'LONG', at: e.asOf }) });
        }
      }
    } catch { momAlerts = []; }
    base.momentum.signals = momAlerts.length;
    const momToday = Object.values(momSent).filter(t => dayKey(t) === dayKey(now)).length;
    momAlerts = momAlerts.sort((a, b) => b.entry.net1 - a.entry.net1 || a.symbol.localeCompare(b.symbol)).slice(0, Math.max(0, Math.min(momSlots, momDaySlots - momToday)));
  }
  // 무효화 먼저, 그다음 진입 후보(점수·손익비 높은 순). 일일 상한은 진입 후보에만 적용하고 초과분은 보류(기록 없음 → 유효시간 안이면 다음 실행에서 다시 평가).
  const inv = items.filter(i => i.event.type === 'invalidated'), cand = items.filter(i => i.event.type === 'candidate' && allowed(i.symbol)).sort((x, y) => y.score - x.score || y.rr - x.rr || (x.symbol < y.symbol ? -1 : 1));
  const gateMode = btcGateMode(env);
  const btcFor = i => btcContext({btc4h:hourData.btc4h,btc1h,coin1h:rows.find(r=>r.symbol===i.symbol)?.c1h,dir:i.event.ev.dir,at:i.event.ev.triggerCloseT});
  const gates = new Map();
  if(gateMode !== 'off' && cand.length){
    let b15=m15.coins?.['BTC-USDT-SWAP']?.status==='fresh'?m15.coins['BTC-USDT-SWAP'].c15:null,b5=null,derivatives=null;
    try {
      if(!b15&&!m15.stopped&&!hourData.stopped&&!expired('beforeBtc15')){
        const x=await collectM15({fetcher,now,ids:['BTC-USDT-SWAP'],gapMs,budgetMs:5000,shouldStop:()=>clock()>deadline});
        base.calls+=x.calls??0;if(x.coins?.['BTC-USDT-SWAP']?.status==='fresh')b15=x.coins['BTC-USDT-SWAP'].c15;
        if(x.stopped)b15=null;
      }
      if(b15&&!m15.stopped&&!hourData.stopped&&!expired('beforeBtc5')){
        const x=await collectM5({fetcher,now,ids:['BTC-USDT-SWAP'],gapMs,budgetMs:5000,shouldStop:()=>clock()>deadline});
        base.calls+=x.calls??0;if(!x.stopped)b5=x.coins?.['BTC-USDT-SWAP']?.c5;
      }
      if(b15&&b5&&!expired('beforeBtcDerivatives')){
        derivatives=await collectDerivatives({fetcher,shouldStop:()=>clock()>deadline});base.calls+=derivatives.calls??0;
      }
    }catch{/* incomplete context never treated as a pass */}
    for(const i of cand)gates.set(i,btcGate({btc1h,btc4h:hourData.btc4h,btc15m:b15,btc5m:b5,derivatives,coin1h:rows.find(r=>r.symbol===i.symbol)?.c1h,dir:i.event.ev.dir,at:i.event.ev.triggerCloseT}));
  }
  const eligible=gateMode==='on'?cand.filter(i=>gates.get(i)?.allow).sort((a,b)=>gates.get(b).score-gates.get(a).score||b.score-a.score||b.rr-a.rr):cand;
  const room = Math.max(0, cfg.maxPerDay - dy.candidates);
  const quality=new Map();
  let rankedEligible=eligible, clusterHeld=new Set(), guardHeld=new Set(), approaches=null;
  if(adaptive!=='off'){
    try{
      for(const i of cand)quality.set(i,assess(i.symbol,i.event.ev));
      for(const r of [...evaluations,...independentRows])if(r.ev?.status==='CANDIDATE'&&scope?.has(r.symbol))
        r.ev={...r.ev,selectionQuality:assess(r.symbol,r.ev,'next-open')};
      const ranked=prioritize(eligible,quality,{gateScore:gateMode==='on'?i=>gates.get(i).score:null});
      const activeKey=sg.inflight&&Number.isFinite(sg.inflight.at)&&sg.inflight.at<=now&&now-sg.inflight.at<INFLIGHT_TTL_MS?sg.inflight.key:null;
      const guarded=guardCandidates(ranked,quality,guardMode,activeKey);
      guardHeld=new Set(guarded.held);
      base.contextGuard={mode:guardMode,rule:CONTEXT_GUARD,assessed:guardMode==='off'?0:ranked.length,wouldHold:guarded.wouldHold.length,held:guardHeld.size,
        examples:guarded.wouldHold.slice(0,10).map(i=>({symbol:i.symbol,dir:i.event.ev.dir,strategy:quality.get(i)?.strategy,btc:quality.get(i)?.btc,coin:quality.get(i)?.coin,relative:quality.get(i)?.relative}))};
      const capped=capDirection(guarded.eligible,sg,now);
      if(adaptive==='on'){rankedEligible=capped.selected;clusterHeld=new Set(capped.held);}
      approaches=approachUpdate(sg.adaptive?.approaches,rows,now,scope);
      base.adaptive={mode:adaptive,priority:'regime/negative-matched-evidence/strategy-fit/relative/paper-evidence/fee-adjusted-RR; not win probability',routeChoices,maxSameDirection:ADAPTIVE.maxSameDirection,
        windowMinutes:ADAPTIVE.windowMs/60000,wouldHold:capped.held.length,held:clusterHeld.size,approaches:Object.values(approaches),
        candidates:ranked.map(i=>({symbol:i.symbol,dir:i.event.ev.dir,...quality.get(i),wouldHold:capped.held.includes(i),contextHeld:guardHeld.has(i)}))};
    }catch{
      const fallback=capDirection(eligible.filter(i=>!guardHeld.has(i)),sg,now);
      if(adaptive==='on'){rankedEligible=fallback.selected;clusterHeld=new Set(fallback.held);}
      base.adaptive={mode:adaptive,error:'context unavailable',held:clusterHeld.size,wouldHold:fallback.held.length};
    }
  }
  const toSend = rankedEligible.slice(0, room).slice(0, MAX_MESSAGES_PER_RUN);
  if(adaptive==='on')for(const i of toSend)if(quality.has(i))
    i.event={...i.event,ev:{...i.event.ev,selectionQuality:quality.get(i)}};
  for (const i of cand) {
    const row = audit.rows[i.symbol];
    if (row) (row.candidates ??= []).push({ direction: i.event.ev.dir, strategy: i.event.ev.strategy ?? i.channel ?? 'legacy', route: !eligible.includes(i) ? 'btc-gate' : guardHeld.has(i) ? 'dual-context-guard' : clusterHeld.has(i) ? 'same-direction-cluster' : !toSend.includes(i) ? 'dispatch-limit' : 'selected' });
  }
  base.invalidated = inv.length; base.candidates = cand.length; base.held = cand.length - toSend.length;
  base.btcGate={mode:gateMode,assessed:gates.size,wouldBlock:[...gates.values()].filter(g=>!g.allow).length,preview:cand.slice(0,10).filter(i=>gates.has(i)).map(i=>({symbol:i.symbol,...gates.get(i)}))};
  const msgs = toSend.map(i => {
    const btc=btcFor(i),g=gates.get(i);
    let part=candidateMessage(i.symbol,i.event.ev,{now,btc});
    if(g){
      const ls=[gateMode==='preview'?'BTC 필터 실험 · 추천 제한 미적용':'BTC 필터 통과',...btcGateLines(g)];
      part={...part,text:part.text+'\n\n'+ls.map(escHtml).join('\n'),plain:part.plain+'\n\n'+ls.join('\n')};
    }
    // 구조 기반 추가 진입: 신호 시각까지 확정된 15m·1H·4H 봉에서만 찾는다. 근거가 없으면 E1 단일 진입(손절은 변경하지 않는다).
    const ev0=i.event.ev,row0=rows.find(r=>r.symbol===i.symbol);
    const entryPlan=buildEntryPlan({dir:ev0.dir,entry:ev0.entry,stop:ev0.stop,atr:ev0.riskAbs/ev0.riskAtr,costPct:ev0.costPct,asOf:ev0.triggerCloseT,m15:barsMap[i.symbol],h1:row0?.c1h,h4:row0?.c4h,level:ev0.level});
    return { i, btc, gate:g, entryPlan, m: r9Decorate(scaleDecorate(part,i.symbol,i.event.ev,env,{entryPlan}),i.symbol,i.event.ev,env) };
  });
  // Focus mode keeps the analysis/automatic interests above; observation-only events never reach Telegram.
  if(live && env.RADAR_BINANCE_ONLY==='on'){
    if(quietHoursKst(clock())){base.nightMuted=msgs.length;msgs.length=0;}
    let vendor;
    const backup=()=>vendor??=(discoverBinance({fetcher,clock}));
    const seen=new Set();
    sg.entryReceipts=Object.fromEntries(Object.entries(sg.entryReceipts??{}).filter(([,t])=>now-t<86400000));
    for(const x of [...msgs]){
      const {symbol,event}=x.i,row=rows.find(r=>r.symbol===symbol);
      if(btcHardConflict(x.gate)){msgs.splice(msgs.indexOf(x),1);base.held++;base.btcHardHeld=(base.btcHardHeld??0)+1;continue;}
      let plan=null;
      try {
        if(sendPhoto && scope?.has(symbol) && !expired('beforeChart')){
          const quote=await executableQuote(symbol,fetcher,backup);
          plan=verifyEntry(symbol,event.ev,x.entryPlan.extras,barsMap[symbol],row.c1h,row.c4h,quote,clock());
        }
      } catch { base.quoteFailed=(base.quoteFailed??0)+1; }
      if(!plan||seen.has(plan.sid)||sg.entryReceipts[plan.sid]){
        msgs.splice(msgs.indexOf(x),1);base.held++;continue;
      }
      seen.add(plan.sid);
      const {entry,stop,t1,t2}=plan.ev;
      x.i={...x.i,event:{...event,ev:plan.ev},committed:{...x.i.committed,entry,stop,t1:t1.price,t2:t2?.price??null}};
      x.m=r9Decorate({kind:'candidate',quoteUntil:plan.quoteUntil,verified:plan.sid,text:escHtml(plan.summary),plain:plan.summary,html:true,
        scale:{priceOnly:true,reference:plan.ref}},symbol,plan.ev,env,{sid:plan.sid});
    }
  }
  const focus = focusAlerts(env);
  // Stage 3 has priority over new watch alerts, but never displaces legacy entry/invalidation.
  if (!focus) for (const a of accRetestAlerts.slice(0, Math.max(0, MAX_MESSAGES_PER_RUN - msgs.length))) {
    msgs.push({
      i: { symbol: a.symbol, channel: 'accumulation', accKey: a.key, accSignal: a.entry,
        event: { type: 'watch', id: 'ACC:RETEST:' + a.symbol + ':' + a.entry.breakoutAt + ':' + a.entry.asOf },
        committed: null },
      m: watchDecorate(accumulationRetestMessage(a.symbol, a.entry, a.context),
        { symbol: a.symbol, source: 'C', dir: 'WATCH', at: a.entry.asOf }, env),
    });
  }
  if (!focus) for (const a of dcAlerts.slice(0, Math.max(0, MAX_MESSAGES_PER_RUN - msgs.length))) {
    msgs.push({
      i: { symbol: a.symbol, channel: 'donchian', dcKey: a.key, dcSignal: a.entry,
        event: { type: 'watch', id: 'DC:' + a.key + ':' + a.entry.asOf },
        committed: null },
      m: donchianMessage(a.symbol, a.entry),
    });
  }
  base.donchian.selected = msgs.filter(x => x.i.channel === 'donchian').length;
  if (!focus && !shortPaperOnly) for (const a of momAlerts.slice(0, Math.max(0, MAX_MESSAGES_PER_RUN - msgs.length))) {
    msgs.push({ i: { symbol: a.symbol, channel: 'momentum', momKey: a.key, event: { type: 'watch', id: 'MOM5:' + a.symbol + ':' + a.entry.asOf }, committed: null }, m: momentumMessage(a.symbol, a.entry, { btcLines: btcContextLines(a.btc, a.symbol, 'LONG') }) });
  }
  base.momentum.selected = msgs.filter(x => x.i.channel === 'momentum').length;
  if (!focus) for (const a of accWatch.slice(0, Math.max(0, MAX_MESSAGES_PER_RUN - msgs.length))) {
    msgs.push({
      i: { symbol: a.symbol, channel: 'accumulation', accKey: a.key, accSignal: a.entry,
        event: { type: 'watch', id: 'ACC:' + a.key + ':' + a.entry.asOf },
        committed: null },
      m: watchDecorate(accumulationMessage(a.symbol, a.entry, a.context),
        { symbol: a.symbol, source: 'C', dir: 'WATCH', at: a.entry.asOf }, env),
    });
  }
  base.accumulation.selected = msgs.filter(x => x.i.channel === 'accumulation').length;
  base.accumulation.retestSelected = msgs.filter(x => x.i.accSignal?.stage === 'RETEST').length;
  // 모의매매 추적: 실제 신호 경로와 완전히 격리한다(예외는 삼키고, 전송하지 않으며, state.signal.paper에만 쓴다).
  let paperChanged = false;
  const reviewOn=paperOn&&env.RADAR_FAILURE_REVIEW!=='off';
  if(reviewOn)for(const r of [...evaluations,...independentRows]){
    if(r.ev?.status==='CANDIDATE')r.ev={...r.ev,reviewBtcRegime:regime(btc1h,hourData.btc4h,r.ev.triggerCloseT)};
  }
  if (paperOn) {
    if(deliveries)try{advanceDeliveryBook(deliveries,barsMap,now);paper.deliveries=deliveries;base.deliveryPerformance=deliverySummary(deliveries);}catch{base.deliveryPerformanceError=true;}
    try { paperRunner(paper, { evaluations, bars: barsMap, now }); if(indMode!=='off'||indOpen.length){paper.independent=independentPaper(paper.independent,independentRows,barsMap,now);base.independent.performance=independentSummary(paper.independent);base.independent.research.performance=researchSummary(paper.independent,structure?'structure-v1':null);} if (base.pending === 0 && !m15.stopped) paper.slot = slot; sg.paper = paper; base.paper = paperSummary(paper, now); if(structure){base.structurePerformance=structureCohort([...(paper.closed??[]),...(paper.independent?.closed??[])]);base.structurePerformanceCorrected=structureCohort((paper.closed??[]).filter(t=>t.riskModel==='entry-price-v2'));} paperChanged = true;
      if(compareTf) { const comparison=comparisonStep(paper.comparison,higherEvaluations,barsMap,now); paper.comparison=comparison.books; base.timeframeComparison=comparison.summary; } }
    catch (error) { base.paperError = String(error.message).slice(0, 80); }
  }
  if (compareTf && paperChanged && env.RADAR_ENTRY_STUDY !== 'off') {
    try {
      const inputs = rows.filter(r => barsMap[r.symbol]).map(r => ({
        symbol:r.symbol, a:r.a, setup:emaEnabled ? r.ema : null, c15:barsMap[r.symbol],
        ...(reviewOn?{reviewBtcRegime:regime(btc1h,hourData.btc4h,barsMap[r.symbol].at(-1)?.t+M15)}:{})
      }));
      const routing = {...rejected,scanned:rows.length, analyzed:base.analyzed, evaluated:inputs.length,
        emaSetups:base.emaSetups, focusSlots:Number(focus),
        focusSuppressedDonchian:focus?dcAlerts.length:0, focusSuppressedAccumulation:focus?accWatch.length:0,
        donchianEligible:dcEligible.length, donchianSelected:base.donchian.selected,
        accumulationEligible:base.accumulation.eligible, accumulationSelected:base.accumulation.selected};
      for (const r of rows) {
        const key = r.a?.status === 'ok' ? 'stage'+r.a.stage : 'unavailable';
        routing[key]=(routing[key]??0)+1;
        for(const check of r.a?.checks??[]) if(!check.ok){
          const reason='unmet_'+check.key;
          routing[reason]=(routing[reason]??0)+1;
        }
      }
      const study=studyStep(paper.entryStudy,inputs,barsMap,now,{minRR:cfg.minRR,validMin:cfg.validMin},routing);
      paper.entryStudy=study.state;
      base.entryStudy=study.summary;
    } catch { base.entryStudyError=true; }
  }
  // New research uses only already-collected, Binance-eligible data; no extra requests,
  // watchlist changes, production gating, or messages. Missing follow-up is a gap, not a loss.
  if (compareTf && paperChanged && env.RADAR_REGIME_STUDY !== 'off') {
    try {
      const inputs = rows.filter(r => barsMap[r.symbol] && scope?.has(r.symbol)).map(r => ({
        symbol:r.symbol, a:r.a, setup:emaEnabled ? r.ema : null, c15:barsMap[r.symbol],
        c1h:r.c1h,c4h:r.c4h,btc1h,btc4h:hourData.btc4h
      }));
      const study=regimeStudyStep(paper.regimeStudy,inputs,barsMap,now,{minRR:cfg.minRR,validMin:cfg.validMin});
      paper.regimeStudy=study.state;
      base.regimeStudy=study.summary;
    } catch { base.regimeStudyError=true; }
  }
  if(adaptive!=='off'&&paperChanged){
    try{
      base.adaptive.calibration=calibration(paper); // legacy mixed-model diagnostic
      base.adaptive.matchedRouteCalibration=matchedRouteCalibration(paper,now);
      if(guardMode!=='off')base.adaptive.contextCalibration=contextCalibration(paper,now);
      const study=crossStudyStep(paper.crossStudy,rows,barsMap,now,scope,{minRR:cfg.minRR,validMin:cfg.validMin});
      paper.crossStudy=study.state;base.adaptive.crossStudy=study.summary;
    }catch{base.adaptive.studyError=true;}
  }
  if(reviewOn&&paperChanged){
    try{
      const result=failureReviewStep(paper.failureReview,paper,barsMap,btc1h,now,scope);
      paper.failureReview=result.state; base.failureReview=result.summary;
    }catch{base.failureReviewError=true;}
  }
  const relativeOn=paperChanged&&env.RADAR_RELATIVE_STRENGTH!=='off'&&(scope?.has('BTCUSDT')||Boolean(paper.relativeStrengthStudy));
  const relativeInputs=()=>rows.filter(r=>r.c1h&&r.c4h&&scope?.has(r.symbol)).map(r=>({
    symbol:r.symbol,c1h:r.c1h,c4h:r.c4h,btcRegime:regime(btc1h,hourData.btc4h,now)
  }));
  function relativeContext(){
    const inputs=relativeInputs(),ranks=relativeRanks(inputs,btc1h,now,scope);
    // Avoid learning a biased cross-section from a throttled collection.
    if(hourData.stopped||m15.stopped){ranks.selected=[];ranks.reason='limited-collection';}
    return {inputs,ranks};
  }
  const applyRelative=(inputs,ranks,bars)=>{
    const study=relativeStudyStep(paper.relativeStrengthStudy,inputs,ranks,bars,now,scope,{minRR:cfg.minRR,validMin:cfg.validMin});
    paper.relativeStrengthStudy=study.state;
    base.relativeStrength=study.summary;
  };
  // Separate relative-strength paper book: normal live processing has already saved.
  // At most one extra public 15m lookup, shared budget with failure-review diagnostics.
  // Research failure cannot create an alert, alter live selection or consume a live slot.
  async function postRelative(){
    if(!relativeOn||saveError||deadline-clock()<=5000)return;
    const prior=paper.relativeStrengthStudy;
    try{
      const {inputs,ranks}=relativeContext(),bars={...barsMap};
      if(!base.failureReviewExtra&&!base.failureReviewExtraError&&!hourData.stopped&&!m15.stopped&&base.pending===0&&deadline-clock()>16000){
        const ids=dueRelativeSymbols(prior,ranks,bars,now,scope);
        if(ids.length){
          const extra=await collectM15({fetcher,now,ids:ids.map(instOf),gapMs,budgetMs:4000,shouldStop:()=>deadline-clock()<12000});
          for(const sym of ids)if(extra.coins[instOf(sym)]?.status==='fresh')bars[sym]=extra.coins[instOf(sym)].c15;
          base.relativeStrengthExtra={calls:extra.calls??0,stopped:Boolean(extra.stopped)};
          if(extra.stopped){ranks.selected=[];ranks.reason='limited-collection';}
        }
      }
      if(deadline-clock()>3000){applyRelative(inputs,ranks,bars);await save(state);}
    }catch{paper.relativeStrengthStudy=prior;delete base.relativeStrength;base.relativeStrengthError=true;}
  }
  if (!live) {
    if (paperChanged) { const keep = normalizeSignal(state.signal); keep.paper = paper; state.signal = keep; if(await safeSave())await postRelative(); }   // preview only persists paper
    return { ...base, saveError, preview: { lines, messages: msgs.map(x => x.m.plain) } };
  }

  attach();
  if(adaptive==='on'&&approaches)sg.adaptive={approaches};
  if (accMode === 'on') sg.accumulation = { ...(sg.accumulation ?? {}), breakouts: accBreakouts, autoInterest: autoInterest.records };
  // 성공적으로 분석한 후보만 최종 시각을 기록한다. 실패/미분석 종목은 다음 슬롯에서 다시 앞선다.
  if (market?.symbols?.length && base.analyzed > 0) {
    const last = { ...(sg.breadth?.last ?? {}) }, pool = new Set(market.symbols);
    const required15 = new Set(need.map(r => r.symbol));
    for (const r of rows) if (pool.has(r.symbol) && r.a?.status === 'ok' && (!required15.has(r.symbol) || m15.coins[r.instId]?.status === 'fresh')) last[r.symbol] = now;
    const recent = Object.entries(last).filter(([sym, at]) => validWatchSymbol(sym) && Number.isFinite(at) && at <= now && now - at < 7 * 24 * H1)
      .sort((a, b) => b[1] - a[1]).slice(0, 1000);
    sg.breadth = { v: 1, at: now, last: Object.fromEntries(recent) };
  }
  for (const [sym, next] of Object.entries(commitNow)) sg.coins[sym] = next;
  for (const [sym, next] of Object.entries(emaCommitNow)) sg.emaCoins[sym] = next;
  // Retire invalid recommendations internally without a Telegram dispatch slot or retry.
  for (const i of inv) {
    (i.channel === 'ema' ? sg.emaCoins : sg.coins)[i.symbol] = i.committed;
    dy.invalidated += 1;
    if (feedEnabled(env)) feedPush(sg, feedInvalidatedOf(i.symbol, i.event, { now }), now);
  }
  if (sg.inflight?.key?.endsWith(':invalidated')) sg.inflight = null;
  if (inv.length && !(await safeSave())) return { ...base, sentMessages: 0, saveError };
  for (const [sym, c] of Object.entries(sg.coins)) if (c.status === 'closed' && now - (c.closedAt || c.lastBar15 || 0) > PRUNE_MS) delete sg.coins[sym];
  for (const [sym, c] of Object.entries(sg.emaCoins ?? {})) if (c.status === 'closed' && now - (c.closedAt || c.lastBar15 || 0) > PRUNE_MS) delete sg.emaCoins[sym];
  // 신호 이미지: 진입 후보마다 실제 확정 15분봉으로 PNG 1장을 만든다. 실패·시간 초과는 그 신호만 기존 텍스트 알림으로 대체한다(예외를 던지지 않는다).
  if (sendPhoto) {
    for (const x of msgs) {
      if (x.i.channel === 'accumulation' && !expired('beforeChart')) {
        let timer;
        try {
          const row = rows.find(r => r.symbol === x.i.symbol);
          const png = await Promise.race([
            renderAccumulationChart(x.i.symbol, x.i.accSignal, row?.c1h),
            new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('accumulation chart timeout')), CHART_TIMEOUT_MS); }),
          ]);
          x.m.photo = { png, caption: accumulationCaption(x.i.symbol, x.i.accSignal) };
          base.accumulation.photoRendered = (base.accumulation.photoRendered ?? 0) + 1;
        } catch (error) {
          x.m.chartError = String(error.message).slice(0, 80);
          base.accumulation.photoFailed = (base.accumulation.photoFailed ?? 0) + 1;
        } finally { clearTimeout(timer); }
        continue;
      }
      if (x.i.channel === 'donchian' && !expired('beforeChart')) {
        let timer;
        try {
          const row = rows.find(r => r.symbol === x.i.symbol);
          const png = await Promise.race([
            renderDonchianChart(x.i.symbol, x.i.dcSignal, row?.c1h, row?.c4h),
            new Promise((_, rej) => {
              timer = setTimeout(() => rej(new Error('Donchian chart timeout')), CHART_TIMEOUT_MS);
            }),
          ]);
          x.m.photo = { png, caption: donchianCaption(x.i.symbol, x.i.dcSignal) };
          base.donchian.chartRendered = (base.donchian.chartRendered ?? 0) + 1;
        } catch (error) {
          x.m.chartError = String(error.message).slice(0, 80);
          base.donchian.chartFailed = (base.donchian.chartFailed ?? 0) + 1;
        } finally { clearTimeout(timer); }
        continue; // Existing legacy and EMA chart handling stays unchanged.
      }
      if (x.i.event.type !== 'candidate' || expired('beforeChart')) continue;
      let timer;
      try {
        x.m.redrawLabel=x.i.symbol+" "+x.i.event.ev.dir;
        const draw = () => renderChart(x.i.symbol,x.i.event.ev,barsMap[x.i.symbol],x.m.scale ?
          {plan:x.m.scale.plan,...(x.m.scale.reference?{reference:x.m.scale.reference,btc:x.btc,gateLines:x.gate?btcGateLines(x.gate):[]}: {})}:{});
        x.m.redraw = async () => {
          let timeout;
          try {
            return await Promise.race([draw(),new Promise((_,reject)=>{
              timeout=setTimeout(()=>reject(new Error('chart timeout')),CHART_TIMEOUT_MS);
            })]);
          } finally { clearTimeout(timeout); }
        };
        const png = await x.m.redraw();
        if(x.m.verified){
          if(!png?.length)throw Error('empty image');
          const q=x.i.event.ev.selectionQuality, labels={UP:'상승',DOWN:'하락',RANGE:'횡보',MIXED:'혼조',UNKNOWN:'미확인'};
          const context=q?'\n선별: BTC '+(labels[q.btc]??'미확인')+' · 종목 '+(labels[q.coin]??'미확인')+
            (q.fit==='opposed'?' · 추세 역행 주의':q.preference>=3?' · 국면 적합 후보':''):'';
          const caption=r9Caption('COIN RADAR · 가상 추적 · 실제 체결 아님'+context,x.m);
          if(caption===null)throw Error('verified caption too long');
          x.m.photo={png,caption};
          continue;
        }
        if(x.m.scale?.reference){
          const ev=x.i.event.ev, full=compactEntryCaption(x.i.symbol,ev,{gate:x.gate,btc:x.btc,preview:gateMode==='preview',reference:x.m.scale.reference});
          const rows=full.split('\n'), caption=r9Caption(full,x.m);
          // Keep machine-readable R9 line with its record buttons, even under the caption budget: fall back to the essentials.
          x.m.photo={png,caption:caption??r9Caption([rows[0],rows[1],rows.find(r=>r.startsWith('매매 방식')),rows.find(r=>r.startsWith('1차 진입')),rows.find(r=>/^추가 진입|^2차 진입/.test(r)),rows.at(-1)].filter(Boolean).join('\n'),x.m)??[rows[0],rows[1]].join('\n')};
          continue;
        }
        const baseCaption = signalCaption(x.i.symbol, x.i.event.ev, { now, btc: x.btc, detailed: true });
        const gateCaption = x.gate ? baseCaption+'\n'+(gateMode==='preview'?'BTC 필터 실험 · 추천 제한 미적용':'BTC 필터 통과')+'\n'+btcGateLines(x.gate).join('\n') : baseCaption;
        const caption = x.m.scale?.reference ? [gateCaption,x.m.scale.compact].join('\n') : scaleCaption(gateCaption, x.m, x.m.r9 ? x.m.r9.plain.length : 0);
        const mergedCaption = caption===null || [...caption].length>1000 ? null : r9Caption(caption, x.m);
        if (mergedCaption === null) { x.m.chartError = 'caption too long'; x.m.supplement = png; }
        else x.m.photo = { png, caption: mergedCaption };
      }
      catch (error) { x.m.chartError = String(error.message).slice(0, 80); base.chartFailed = (base.chartFailed ?? 0) + 1; }
      finally { clearTimeout(timer); }
    }
  }
  const guardedSend = async (text, o) => { if (expired('beforeRequest')) throw new DeadlineError(); return send(text, o); };
  const guardedPhoto = async (png, caption, opts) => { if (expired('beforeRequest')) throw new DeadlineError(); return opts ? sendPhoto(png, caption, opts) : sendPhoto(png, caption); };
  // 사진 우선, 같은 신호를 이미 한 번 시도했거나(전달 불확실 재시도) 사진이 거절(HTTP 4xx)되면 텍스트로 대체한다. 429·5xx·네트워크 오류는 장부 규칙대로 재시도한다.
  async function dispatch(part, attempts) {
    if(part.verified){
      if(part.photo){
        await guardedPhoto(part.photo.png,part.photo.caption,part.markup?{markup:part.markup}:undefined);
        base.photoSent=(base.photoSent??0)+1;
        return;
      }
      if(part.chartError && part.chartError!=='chart timeout')return sendText(guardedSend,part);
      throw new DeadlineError();
    }
    if (!part.photo || !sendPhoto || attempts > 1) return sendText(guardedSend, part);
    try { await guardedPhoto(part.photo.png, part.photo.caption, part.markup ? { markup: part.markup } : undefined); base.photoSent = (base.photoSent ?? 0) + 1; }
    catch (error) {
      const rejected = error.status >= 400 && error.status < 500 && !RESTRICTED.includes(error.status);
      if (!rejected) throw error;
      base.photoFallback = (base.photoFallback ?? 0) + 1;
      return sendText(guardedSend, part);
    }
  }
  let sendFail = null, timedOut = false;
  async function deliver(part, key, onDelivered) {
    if (expired('beforeSend')) return 'deadline';
    const prevIn = sg.inflight && sg.inflight.key === key && now - (sg.inflight.at ?? 0) < INFLIGHT_TTL_MS ? sg.inflight : null, attempts = (prevIn?.attempts ?? 0) + 1;
    if ((part.verified && attempts>1) || attempts > MAX_ATTEMPTS) { sg.inflight = null; onDelivered(true); dy.assumed += 1; return (await safeSave()) ? 'assumed' : 'nosave'; }   // 두 번 시도했는데 확정되지 않음: 전달된 것으로 간주(무한 반복 방지)
    sg.inflight = { key, attempts, at: now };
    if (!(await safeSave())) return 'nosave';                                                  // 장부를 쓸 수 없으면 보내지 않는다
    try { await dispatch(part, attempts); }
    catch (error) {
      if (error.code === 'DEADLINE') { sg.inflight = null; return 'deadline'; }
      sendFail = error;
      if (error.status && (!part.verified||error.status<500)) sg.inflight = null;
      if (RESTRICTED.includes(error.status)) sg.retryAt = Math.max(sg.retryAt, now + waitMs(error.status, error.retryAfter));
      return 'failed';
    }
    checkpoint?.('afterSend');
    sg.inflight = null; onDelivered(false);
    // Commit the text before supplementing it. A failed redraw must not replay the entry.
    if (!(await safeSave())) return 'nosave';
    if(!part.verified && attempts===1 && !part.photo && part.redraw && !expired('beforeChart')){
      try {
        const png=part.supplement || await part.redraw();
        await guardedPhoto(png,'차트 보완 · '+part.redrawLabel);
        base.chartRecovered=(base.chartRecovered??0)+1;
      } catch(err){base.chartUnresolved=(base.chartUnresolved??0)+1;}
    }
    return 'sent';
  }
  let sent = 0;
  for (const { i, m } of msgs) {
    if(m.verified && clock()>=Math.min(m.quoteUntil,i.event.ev.validUntil))continue;
    if(env.RADAR_BINANCE_ONLY==='on' && i.event.type==='candidate' && quietHoursKst(clock())){
      base.nightMuted=(base.nightMuted??0)+1;continue;
    }
    const key = `${i.event.id}:${i.event.type}`;
    const out = await deliver(m, key, assumed => {
      if (i.channel === 'accumulation') {
        if (i.accSignal?.stage === 'RETEST') delete accBreakouts[i.symbol];
        sg.accumulation = { ...(sg.accumulation ?? {}),
          sent: { ...(sg.accumulation?.sent ?? accSent), [i.accKey]: now },
          breakouts: accBreakouts };
        base.accumulation.sent = (base.accumulation.sent ?? 0) + 1;
        return; // independent observation/entry-interest only: no auto order, RICH300 feed or trade journal
      }
      if (i.channel === 'momentum') {
        sg.momentum = { sent: { ...(sg.momentum?.sent ?? momSent), [i.momKey]: now } };
        base.momentum.sent = (base.momentum.sent ?? 0) + 1;
        return; // 실험 관찰만: 진입 기록·RICH300 장부·피드·EMA 상태·자동 주문 없음
      }
      if (i.channel === 'donchian') {
        sg.donchian = { sent: { ...(sg.donchian?.sent ?? dcSent), [i.dcKey]: now } };
        base.donchian.sent = (base.donchian.sent ?? 0) + 1;
        return; // separate live alert only: no trade journal, EMA state, RICH300 feed or auto-order
      }
      if(m.verified){
        sg.entryReceipts[m.verified]=now;
        if(paperChanged&&deliveries)try{
          recordDelivery(deliveries,i.symbol,i.event.ev,m.verified,clock(),assumed);
          base.deliveryPerformance=deliverySummary(deliveries);
        }catch{base.deliveryPerformanceError=true;}
      }
      (i.channel === 'ema' ? sg.emaCoins : sg.coins)[i.symbol] = i.committed;
      dy.candidates += 1;
      if (feedEnabled(env)) {                                                                    // RICH300 피드: Telegram 전달이 *확인된* 알림만. 두 번 시도해도 확정되지 않아 '전달된 것으로 간주'한 경우(assumed)는 자동 추적 대상에서 제외한다.
        if (assumed) base.feedExcluded = (base.feedExcluded ?? 0) + 1;
        else { try { feedPush(sg, feedEntryOf(i.symbol, i.event.ev, { now }), now); } catch { /* 피드 기록 실패가 알림 경로에 번지지 않는다 */ } }
      } });
    if (i.event.type === 'candidate') audit.deliveries.push({ symbol: i.symbol, direction: i.event.ev.dir, strategy: i.event.ev.strategy ?? i.channel ?? 'legacy', outcome: out });
    if (out === 'deadline') { timedOut = true; break; }
    if (out === 'failed' || out === 'nosave') break;
    sent++;
  }
  if (timedOut || expired('beforeFinalize')) return { ...base, sentMessages: sent, timedOut: true, saveError };
  if (sendFail) { sg.failures += 1; dy.failures += 1; sg.lastError = `Telegram: ${String(sendFail.message).slice(0, 80)}`; sg.retryAt = Math.max(sg.retryAt, now + Math.min(300000 * sg.failures, 1800000)); }
  else if (!saveError) { sg.failures = 0; sg.lastError = m15.stopped ? `거래소 제한 응답(${m15.stopped.status})` : null; }
  if (m15.stopped) sg.retryAt = Math.max(sg.retryAt, now + waitMs(m15.stopped.status, m15.stopped.retryAfter));
  if (!sendFail && !saveError && sent === msgs.length && base.pending === 0 && !m15.stopped) sg.slot = slot;       // 이 15분 슬롯 완료(확정 대기·실패가 있으면 다음 실행이 같은 슬롯을 이어서 처리)
  for (const k of Object.keys(sg.daily)) if (!Array.from({ length: 14 }, (_, d) => dayKey(now - d * 86400000)).includes(k)) delete sg.daily[k];
  sg.health = { at: now, analyzed: base.analyzed, candidates: base.candidates, calls: base.calls };
  await safeSave();
  // Optional single post-save read, never in the signal watchlist or delivery path.
  // Skip if core execution failed or remaining time cannot cover a public data request.
  if(reviewOn&&paperChanged&&!sendFail&&!saveError&&!m15.stopped&&base.pending===0&&deadline-clock()>16000){
    const ids=dueReviewSymbols(paper.failureReview,now,scope,barsMap);
    if(ids.length){
      const old=paper.failureReview;
      try{
        const extra=await collectM15({fetcher,now,ids:ids.map(instOf),gapMs,budgetMs:4000,shouldStop:()=>deadline-clock()<12000});
        const received=Object.fromEntries(ids.filter(sym=>extra.coins[instOf(sym)]?.status==='fresh').map(sym=>[sym,extra.coins[instOf(sym)].c15]));
        if(Object.keys(received).length&&deadline-clock()>3000){
          const result=failureReviewStep(old,paper,received,btc1h,now,scope);
          paper.failureReview=result.state;
          await save(state);
          base.failureReview=result.summary;
        }
        base.failureReviewExtra={calls:extra.calls??0,received:Object.keys(received).length,stopped:Boolean(extra.stopped)};
      }catch{paper.failureReview=old;base.failureReviewExtraError=true;}
    }
  }
  if(!sendFail)await postRelative();
  const summary = { ...base, sentMessages: sent, sendError: sendFail ? String(sendFail.message).slice(0, 80) : null, saveError, dailySent: dy.candidates };
  log(JSON.stringify({ signal: summary }));
  return summary;
}

// 기존 레이더 실행을 방해하지 않는 래퍼: 예외·시간 초과는 요약으로만 남긴다.
export async function runSignalSafe(args) {
  const timeoutMs = args.timeoutMs ?? 90000, clock = args.clock ?? Date.now, timers = args.timers ?? { set: setTimeout, clear: clearTimeout };
  let timer;
  try {
    const res = await Promise.race([signalStep({ ...args, clock, deadline: clock() + timeoutMs }), new Promise((_, reject) => { timer = timers.set(() => reject(new Error('signal step timeout')), timeoutMs); })]);
    return res?.timedOut ? { ...res, failed: 'signal step timeout' } : res;
  } catch (error) { return { mode: signalSettings(args.env).mode, failed: String(error.message).slice(0, 120) }; }
  finally { timers.clear(timer); }
}

