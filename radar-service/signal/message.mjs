// 신호 Telegram 메시지(HTML <b>만 사용, 외부 문자열은 이스케이프). 모바일 가독성 우선: 한 줄 약 30자 안팎, 가격 줄은 아이콘으로 구분, 근거는 3개 이내.
// 표현 원칙: 주문 권고가 아니다. '진입 관심가'는 관찰 가격이며 체결을 보장하지 않는다. 승률·수익 확률을 말하지 않는다.
import { bold, escHtml, fmtPrice, htmlToPlain } from '../format.mjs';
import { btcContextLines } from './btc-context.mjs';
import { INDEPENDENT_LABELS, isResearchRoute } from './independent-entry.mjs';
import {structureTargetLines} from './structure-targets.mjs';

export const SIGNAL_DISCLAIMER = '※ 판단 보조용 · 주문 권고 아님\n※ 미검증 규칙 · 비용 왕복 {cost}% 가정';
// 화면 폭 근사(한글·전각·이모지 2, 그 밖 1). 모바일 말풍선은 대략 폭 40~44에서 줄이 꺾인다.
export const displayWidth = s => [...String(s)].reduce((n, ch) => { const c = ch.codePointAt(0); return n + (c === 0xfe0f ? 0 : (c > 0x2e80 || (c >= 0x1100 && c <= 0x11ff) || c >= 0x1f000 || (c >= 0x2600 && c <= 0x27bf)) ? 2 : 1); }, 0);
export const baseName = symbol => String(symbol).replace(/USDT$/, '');
const kst = t => new Date(t + 9 * 3600000).toISOString().slice(11, 16);
import {entryReturn} from './entry-format.mjs';
const icon = dir => (dir === 'LONG' ? '🟢' : '🔴');

/** 후보 신호 종료 날짜와 분석 시각 기준 잔여시간(표시 전용). */
export function signalDeadline(ev, now) {
  const until = Number(ev.validUntil);
  const end = new Date(until + 9 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
  const left = Number.isFinite(now) ? Math.ceil((until - now) / 60000) : null;
  return {
    deadlineLine: `📅 유효 종료 ${end} KST`,
    remainingLine: left === null ? null : left > 0 ? `⏳ 남은 ${left}분 (분석 시점)` : '⛔ 유효시간 경과 · 신규 진입 금지',
  };
}

// Shared text and chart label; only candidate alerts use the entry-recording workflow.
export function strategyLabel(ev) {
  if(INDEPENDENT_LABELS[ev.strategy])return INDEPENDENT_LABELS[ev.strategy]+' [실험]';
  if (ev.strategy === 'ema-pullback') return ev.earlyLongPattern === 'sweep' ? 'EMA 저점 회복' :
    ev.earlyLongPattern === 'cooling' ? 'EMA 조정 후 반등' : 'EMA20/50 눌림목';
  if (ev.strategy === 'pullback') return '지지·저항 눌림목';
  return '15분 거래량 돌파';
}

// Current forward paper results, never the old research-model win rate.
export function researchPerformanceLines(ev){
  if(!isResearchRoute(ev.strategy))return [];
  const s=ev.researchStats;
  return [s?.n?'모의 최근 '+s.n+'건 · 승률 '+(s.winRate*100).toFixed(1)+'% · 평균 '+s.meanNetR.toFixed(2)+'R':'신규 진입 모형 · 종료 표본 없음',
    '실험 전략 · 과거 4H 연구 결과와 별개 · 실제 승률 아님'];
}

/** Explanation uses only recorded confirmed candle facts; no inferred retest or probability. */
export function entryExplanation(ev) {
  const r=ev.entryReason, L=ev.dir==='LONG', direction=L?'상승':'하락';
  const p=x=>Number.isFinite(x)&&x>0?fmtPrice(x):'미확인';
  const n=(x,d=2)=>Number.isFinite(x)?x.toFixed(d):'미확인';
  const lines=[];
  if(r){
    switch(ev.strategy){
      case 'ind-box': lines.push('왜 이 종목: 1H 직전 20봉 박스 '+p(r.lower)+'~'+p(r.upper)+' · 폭 '+n(r.rangePct)+'%', '왜 '+ev.dir+': '+(L?'상단':'하단')+' '+p(r.level)+'을 1H 종가 '+p(r.setupClose)+'로 '+n(r.setupDistancePct)+'% 이탈');break;
      case 'ind-squeeze': lines.push('왜 이 종목: 1H 압축비 '+n(r.compression)+' · 12봉 범위 '+p(r.lower)+'~'+p(r.upper), '왜 '+ev.dir+': 경계 '+p(r.level)+'을 종가 '+p(r.setupClose)+'로 이탈');break;
      case 'ind-level': lines.push('왜 이 종목: 1H 40봉 주요 '+(L?'지지':'저항')+' '+p(r.testedLevel)+' 재시험 · 반전 꼬리 '+n(r.wickPct)+'%', '왜 '+ev.dir+': 확정 종가 '+p(r.setupClose)+'가 가격대에서 '+direction+' 반전');break;
      case 'ind-failed': lines.push('왜 이 종목: 4H 기존 박스 '+p(r.lower)+'~'+p(r.upper), '왜 '+ev.dir+': 돌파 실패 후 기존 범위 종가 '+p(r.setupClose)+' 재진입');break;
      case 'ind-donchian': lines.push('왜 이 종목: 4H Donchian 20봉 채널 '+p(r.lower)+'~'+p(r.upper), '왜 '+ev.dir+': 확정 채널 돌파 및 EMA200 방향 일치');break;
      case 'ind-accum': lines.push('왜 이 종목: 거래량 돌파 후 1H 재지지 '+p(r.testedLevel), '왜 '+ev.dir+': 재지지 확인 · 실제 매집 여부는 미확인');break;
      case 'ind-rsi': lines.push('왜 이 종목: 4H RSI14 '+n(r.indicatorFacts?.previous)+' → '+n(r.indicatorFacts?.current), '왜 '+ev.dir+': RSI '+(L?'30 상향 회복':'70 하향 이탈'));break;
      case 'ind-bollinger': lines.push('왜 이 종목: 4H 직전 종가 '+p(r.indicatorFacts?.previousClose)+' · 직전 밴드 '+p(r.indicatorFacts?.previousLower)+'~'+p(r.indicatorFacts?.previousUpper), '왜 '+ev.dir+': '+(L?'하단':'상단')+' 밖에서 현재 밴드 '+p(r.indicatorFacts?.lower)+'~'+p(r.indicatorFacts?.upper)+' 내부 종가 '+p(r.setupClose)+'로 복귀');break;
      case 'ind-wavetrend': lines.push('왜 이 종목: 4H WaveTrend '+n(r.indicatorFacts?.previous)+' → '+n(r.indicatorFacts?.current), '왜 '+ev.dir+': '+(L?'-53 미만 후 상향 교차':'53 초과 후 하향 교차')+' · 시그널 차이 '+n(r.indicatorFacts?.previousDelta)+' → '+n(r.indicatorFacts?.currentDelta));break;
      default: lines.push('왜 이 종목: 4H '+(r.indicator??'전략')+' 확정 반전', '왜 '+ev.dir+': 직전 종가 '+p(r.previousClose)+' → 확정 종가 '+p(r.setupClose));
    }
    if(Number.isFinite(r.setupVol))lines.push('설정 봉 거래대금 '+n(r.setupVol)+'배 (직전 20봉 평균)');
    lines.push('왜 지금: 15m 확정 종가 '+p(r.confirmationClose)+' · 경계 대비 '+n(r.levelDistancePct)+'% · 거래대금 '+n(r.confirmationVol)+'배');
    lines.push(r.afterCount>0?(r.afterTouched?'설정 확정 이후 경계 접촉 관찰 · 재시험 성공 단정 불가':'설정 확정 이후 경계 접촉 없음'):'설정 확정 이후 별도 재시험 봉 없음');
  }else{
    lines.push('왜 이 종목/방향: '+((ev.evidence??[]).slice(0,2).join(' · ')||'상세 근거 미수집'));
    lines.push('왜 지금: 확정 진입가 '+p(ev.entry)+' · 거래대금 '+n(ev.volRel)+'배');
  }
  lines.push('예상 경로: '+direction+' 구조 유지 시 '+p(ev.t1?.price)+' ('+(ev.t1?.source??'목표 근거 미확인')+')'+(ev.t2?' → 1차 돌파 확인 후 '+p(ev.t2.price):''));
  if(r&&Number.isFinite(r.level))lines.push('실패 위험: 경계 '+p(r.level)+' '+(L?'하향':'상향')+' 복귀 시 구조 재검토 (정식 손절과 별개)');
  lines.push('정식 무효: 15m 종가 '+p(ev.stop)+' '+(L?'하향':'상향')+' 이탈 · 신호 유효시간 경과');
  return lines;
}

// 진입 후보 메시지: 가격 기준 손절폭만 표시하며 자금 배분은 사용자가 결정한다.
export function candidateMessage(symbol, ev, { now, btc } = {}) {
  const L = ev.dir === 'LONG', lines = [];
  lines.push(`${icon(ev.dir)} ${bold('진입 검토 ' + ev.dir)} | ${bold(baseName(symbol))}`);
  lines.push(`상태 관찰 ▶ ${bold('진입 후보')} ▶ 무효화`);
  lines.push('📌 전략: ' + strategyLabel(ev),...researchPerformanceLines(ev));
  lines.push('🧭 지금: 실시간 호가 확인', '   유효시간 내만 검토 · 추격 금지');
  lines.push(`⏱ 생성 ${kst(ev.triggerCloseT)} KST (15분봉 확정)`, `   유효 ${kst(ev.triggerCloseT)}~${kst(ev.validUntil)} KST`);
  const timing = signalDeadline(ev, now);
  lines.push(timing.deadlineLine);
  if (timing.remainingLine) lines.push(timing.remainingLine);
  lines.push('', `💰 진입 관심가 ${fmtPrice(ev.entry)} (신호 당시 종가)`, `🛑 손절 기준 ${fmtPrice(ev.stop)} (${entryReturn(ev,ev.stop)})`);
  lines.push(`🎯 1차 ${fmtPrice(ev.t1.price)} (${entryReturn(ev,ev.t1.price)})`);
  lines.push(ev.t2 ? `🎯 2차 ${fmtPrice(ev.t2.price)} (${entryReturn(ev,ev.t2.price)})` : '🎯 2차 산정 불가');
  const r = x => x.toFixed(2);
  lines.push(`⚖️ 가격 손익비 1차 ${r(ev.t1.rr)}R${ev.t2 ? ` · 2차 ${r(ev.t2.rr)}R` : ''}`);
  if(!ev.t1.structure)lines.push(`   목표 비용 차감 1차 ${r(ev.t1.net)}R${ev.t2 ? ` · 2차 ${r(ev.t2.net)}R` : ''}`);
  if (ev.strategy === 'ema-pullback') lines.push(
    `📊 EMA 조건점수 ${Number.isFinite(ev.score) ? Math.round(ev.score) + '/100' : '미산정'}`,
    '   기존 돌파 점수와 별개 · 승률 아님'
  );
  if(ev.t1.structure)lines.push(...structureTargetLines(ev).map(escHtml));
  lines.push('', '📈 진입 판단', ...entryExplanation(ev).map(e => `• ${escHtml(e)}`), '', '📈 근거', ...ev.evidence.slice(0, 3).map(e => `• ${escHtml(e)}`));
  lines.push('', `⚠️ 가격 손절폭 ${ev.riskPct.toFixed(2)}%`, '   진입가 기준 · 실제 체결가와 다를 수 있음');
  lines.push('', ...btcContextLines(btc, symbol, ev.dir));
  // Preserve legacy BTC warning when the enriched context is missing; do not erase an existing risk flag.
  if (ev.btcAlign === '역방향' && (!btc || (!btc.trend4h && !Number.isFinite(btc.btc1hPct))))
    lines.push('⚠️ BTC 4H 방향과 반대');
  lines.push('', '🚫 무효화 조건', `   15분 종가 ${fmtPrice(ev.stop)} ${L ? '하향' : '상향'} 이탈`, '   또는 유효시간 경과');
  lines.push('', '⚠️ 만료 또는 추격 구간이면 진입 금지', '   실시간 시세·체결가 아님', escHtml(SIGNAL_DISCLAIMER.replace('{cost}', ev.costPct.toFixed(2))));
  const text = lines.join('\n');
  return { text, plain: htmlToPlain(text), html: true, kind: 'candidate' };
}

// 미리보기·로그용 한 줄 요약
export function summaryLine(symbol, ev) {
  if (!ev) return `${baseName(symbol)}: 분석 제외`;
  if (ev.status === 'CANDIDATE') return `${baseName(symbol)}: ${ev.dir} ${INDEPENDENT_LABELS[ev.strategy] ?? (ev.strategy === 'ema-pullback' ? 'EMA 눌림목 후보' : ev.strategy === 'pullback' ? '눌림목 반등 후보' : '진입 후보')} (진입 ${fmtPrice(ev.entry)} · 손절 ${fmtPrice(ev.stop)} · 1차 ${fmtPrice(ev.t1.price)} ${ev.t1.rr.toFixed(1)}R)`;
  if (ev.status === 'OBSERVE') return `${baseName(symbol)}: ${ev.dir} 관찰 — ${ev.blockers.join(' / ')}`;
  return `${baseName(symbol)}: WAIT — ${ev.why}`;
}
