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

export function wrapEntry(line) {
  const rows=[''];
  for(const word of line.split(' ')){
    const next=(rows.at(-1)+' '+word).trim();
    if(displayWidth(next)>44)rows.push(word);else rows[rows.length-1]=next;
  }
  return rows;
}

/** Explanation uses only recorded confirmed candle facts; no inferred retest or probability. */
// 이미지가 담는 가격·손익률·세 가지 이유와 겹치지 않게, 본문에는 구체적 판단 근거·거래량·BTC 환경·비용 반영 손익비·무효화 조건만 둔다.
export function compactEntryCaption(symbol, ev, { gate = null, btc = null, preview = false, reference = null } = {}) {
  const pf = n => Number(Number(n).toPrecision(9)).toString();
  const lines = entryExplanation(ev), pick = re => lines.find(x => re.test(x)), cutTo = (t, n) => { const a = [...String(t).replace(/\s+/g, ' ').trim()]; return a.length > n ? a.slice(0, n - 1).join('') + '…' : a.join(''); };
  const strip = (t, re) => String(t || '').replace(re, '');
  const dirWhy = strip(pick(/^왜 (LONG|SHORT): /), /^왜 (LONG|SHORT): /), nowWhy = strip(pick(/^왜 지금: /), /^왜 지금: /);
  const volLine = pick(/^(?!왜 ).*(거래대금|거래량)/), rr1 = ev.t1?.structure ? ev.t1.netPayoff : ev.t1?.net, rr2 = ev.t2 ? (ev.t2.structure ? ev.t2.netPayoff : ev.t2.net) : null;
  const sign = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
  const btcPart = btc && (btc.trend4h || Number.isFinite(btc.btc1hPct)) ? 'BTC 4H ' + (btc.trend4h ?? '확인 불가') + (Number.isFinite(btc.btc1hPct) ? ' · 1H ' + sign(btc.btc1hPct) : '') : null;
  const gatePart = gate && Number.isFinite(gate.score) ? 'BTC 환경 ' + gate.score + '/100' + (preview ? ' (실험)' : '') : null;
  const invalid = strip(pick(/^정식 무효: /), /^정식 무효: /);
  const deadline = new Date(ev.validUntil + 9 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
  return [
    (ev.dir === 'LONG' ? '🟢' : '🔴') + ' 진입 검토 ' + ev.dir + ' | ' + String(symbol).replace(/USDT$/, ''),
    '전략: ' + strategyLabel(ev) + ' · 유효 ~' + deadline + ' KST',
    ...(reference ? [
      '매매 방식: ' + (reference.rows.length >= 3 ? '3분할 진입' : reference.rows.length === 2 ? '2분할 진입' : '단일 진입'),
      '1차 진입 ' + pf(reference.rows[0].price) + ' · 손절 기준 ' + pf(reference.stop),
      ...(reference.rows.length > 1 ? reference.rows.slice(1).map((x, i) => (i + 2) + '차 진입 ' + pf(x.price) + ' · ' + cutTo(x.basis, 40)) : ['추가 진입: 유효한 ' + (ev.dir === 'LONG' ? '지지' : '저항') + ' 구간 미확인']),
    ] : []),
    '판단: ' + cutTo([dirWhy, nowWhy].filter(Boolean).join(' / ') || '상세 근거 미수집', 150),
    '거래량·시장: ' + cutTo(volLine || (Number.isFinite(ev.volRel) ? '거래량 ' + ev.volRel.toFixed(2) + '배' : '거래량 미확인'), 60) + ' · ' + (btcPart || gatePart || 'BTC 환경 미확인') + (btcPart && gatePart ? ' · ' + gatePart : ''),
    ...(Number.isFinite(rr1) ? ['비용 반영 손익비 1차 ' + rr1.toFixed(2) + 'R' + (Number.isFinite(rr2) ? ' · 2차 ' + rr2.toFixed(2) + 'R' : '') + ' (최소 기준 충족)'] : []),
    '무효화: ' + cutTo(invalid || '15m 종가 손절선 이탈 · 유효시간 경과', 90),
    '가격·근거 세부는 이미지 확인 · ' + (reference && reference.rows.length > 1 ? '추가 진입 구조 재확인 · ' : '') + '추격 금지 · 실제 체결 아님',
  ].join('\n');
}
export const WHY_STOCK_PREFIX = '왜 이 종목: ';   // 차트 모듈(글꼴 부분집합 시험 대상)이 한글 리터럴을 직접 쓰지 않도록 여기서 내보낸다
export function entryExplanation(ev) {
  const r=ev.entryReason, L=ev.dir==='LONG', direction=L?'상승':'하락';
  const p=x=>Number.isFinite(x)&&x>0?String(Number(fmtPrice(x))):'미확인';
  const n=(x,d=2)=>Number.isFinite(x)?x.toFixed(d):'미확인';
  const lines=[];
  const volume=v=>Number.isFinite(v)?n(v)+'배 ('+(v>=1?'+':'')+n((v-1)*100,1)+'%)':'미확인';
  if(r){
    switch(ev.strategy){
      case 'ind-box': lines.push('왜 이 종목: 1H 직전 20봉 박스 '+p(r.lower)+'~'+p(r.upper)+' · 폭 '+n(r.rangePct)+'%', '왜 '+ev.dir+': '+(L?'상단':'하단')+' '+p(r.level)+'을 1H 종가 '+p(r.setupClose)+'로 '+n(r.setupDistancePct)+'% 이탈');break;
      case 'ind-squeeze': lines.push('왜 이 종목: 1H 압축비 '+n(r.compression)+' · 12봉 범위 '+p(r.lower)+'~'+p(r.upper), '왜 '+ev.dir+': 경계 '+p(r.level)+'을 종가 '+p(r.setupClose)+'로 이탈');break;
      case 'ind-level': lines.push('왜 이 종목: 1H 40봉 주요 '+(L?'지지':'저항')+' '+p(r.testedLevel)+' 재시험 · 반전 꼬리 '+n(r.wickPct)+'%', '왜 '+ev.dir+': 확정 종가 '+p(r.setupClose)+'가 가격대에서 '+direction+' 반전');break;
      case 'ind-failed': lines.push('왜 이 종목: 4H 기존 박스 '+p(r.lower)+'~'+p(r.upper), '왜 '+ev.dir+': 돌파 실패 후 기존 범위 종가 '+p(r.setupClose)+' 재진입');break;
      case 'ind-donchian': lines.push('왜 이 종목: 4H Donchian 20봉 채널 '+p(r.lower)+'~'+p(r.upper), '왜 '+ev.dir+': 종가 '+p(r.setupClose)+' 채널 돌파 · EMA200 '+p(r.ema200)+' '+(L?'위':'아래')+'');break;
      case 'ind-accum': lines.push('왜 이 종목: 1H 돌파선 '+p(r.testedLevel)+' 재시험 · 종가 '+p(r.setupClose), '왜 '+ev.dir+': 재지지 확인 · 실제 매집 여부는 미확인');break;
      case 'ind-rsi': lines.push('왜 이 종목: 4H RSI14 '+n(r.indicatorFacts?.previous)+' → '+n(r.indicatorFacts?.current), '왜 '+ev.dir+': RSI '+(L?'30 상향 회복':'70 하향 이탈'));break;
      case 'ind-bollinger': lines.push('왜 이 종목: 4H 직전 종가 '+p(r.indicatorFacts?.previousClose)+' · 직전 밴드 '+p(r.indicatorFacts?.previousLower)+'~'+p(r.indicatorFacts?.previousUpper), '왜 '+ev.dir+': '+(L?'하단':'상단')+' 밖에서 현재 밴드 '+p(r.indicatorFacts?.lower)+'~'+p(r.indicatorFacts?.upper)+' 내부 종가 '+p(r.setupClose)+'로 복귀');break;
      case 'ind-wavetrend': lines.push('왜 이 종목: 4H WaveTrend '+n(r.indicatorFacts?.previous)+' → '+n(r.indicatorFacts?.current), '왜 '+ev.dir+': '+(L?'-53 미만 후 상향 교차':'53 초과 후 하향 교차')+' · 시그널 차이 '+n(r.indicatorFacts?.previousDelta)+' → '+n(r.indicatorFacts?.currentDelta));break;
      default: lines.push('왜 이 종목: 4H '+(r.indicator??'전략')+' 확정 반전', '왜 '+ev.dir+': 직전 종가 '+p(r.previousClose)+' → 확정 종가 '+p(r.setupClose));
    }
    if(['ind-rsi','ind-wavetrend'].includes(ev.strategy))lines.push('4H 확정 종가 '+p(r.setupClose));
    if(Number.isFinite(r.setupVol))lines.push('설정 봉 거래대금 '+volume(r.setupVol)+' · 직전 20봉 평균 대비');
    lines.push('왜 지금: 15m 확정 종가 '+p(r.confirmationClose)+' · 경계 대비 '+n(r.levelDistancePct)+'%', '15m 거래대금 '+volume(r.confirmationVol)+' · 직전 20봉 평균 대비', '15m 최근 24봉 지지 '+p(r.support)+' · 저항 '+p(r.resistance));
    lines.push(!Number.isInteger(r.afterCount)?'재시험 미확인':r.afterCount>0?(r.afterTouched?'설정 확정 이후 경계 접촉 관찰 · 재시험 성공 단정 불가':'설정 확정 이후 경계 접촉 없음'):'설정 확정 이후 별도 재시험 봉 없음');
  }else{
    const m=ev.emaFacts;
    if(m) lines.push('왜 이 종목: 4H·1H 추세 일치 · 1H EMA20 '+p(m.e20)+' / EMA50 '+p(m.e50),
      '왜 '+ev.dir+': 최근 15m 5봉 내 EMA20 구간 재접촉 · 종가 '+p(m.previous)+' → '+p(ev.entry)+' · 이격 '+n(m.chase)+' ATR',
      '손절 근거: 15m 12봉 극값과 EMA20 완충선 바깥');
    else if(ev.pullbackFacts)lines.push('왜 이 종목: 1H EMA20 '+p(ev.pullbackFacts.e20)+' / EMA50 '+p(ev.pullbackFacts.e50),
      '왜 '+ev.dir+': 15m 직전 4봉 극값 '+p(ev.pullbackFacts.priorExtreme)+' 부근 재시험 · '+direction+' 반전');
    else lines.push('왜 이 종목: '+(ev.evidence?.[0]||'상세 근거 미수집'),
      '왜 '+ev.dir+': '+(ev.evidence?.[1]||'방향 근거 미확인'),'별도 재시험 미확인');
    lines.push('왜 지금: 15m 확정 종가 '+p(ev.entry), '15m 거래대금 '+volume(ev.volRel)+' · 직전 20봉 평균 대비');
  }
  if(!r&&ev.zone)lines.push('1H '+(L?'지지':'저항')+' 구간 '+p(ev.zone.lo)+'~'+p(ev.zone.hi));
  if(!ev.t1?.structure&&ev.t2)lines.push('2차 근거 '+(ev.t2.source??'미확인'));
  if(!ev.t1?.structure&&ev.strategy==='pullback')lines.push('손절 근거: 눌림 극값 이탈');
  if(Number.isFinite(ev.level))lines.push('판단선 '+fmtPrice(ev.level));
  lines.push('추격 위험: 진입가보다 '+(L?'높으면':'낮으면')+' 손절폭 확대');
  lines.push('예상 경로: '+direction+' 구조 유지 시 '+p(ev.t1?.price)+' ('+(ev.t1?.source??'목표 근거 미확인')+')'+(ev.t2?' → 1차 돌파 확인 후 '+p(ev.t2.price):''));
  if(Number.isFinite(ev.level))lines.push('실패 위험: 경계 '+p(ev.level)+' '+(L?'하향':'상향')+' 복귀 시 구조 재검토 (정식 손절과 별개)');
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
  if(ev.t1.structure)lines.push(...structureTargetLines(ev).map(escHtml));
  else lines.push(`목표 비용 반영 1차 ${r(ev.t1.net)}R${ev.t2 ? ` · 2차 ${r(ev.t2.net)}R` : ''}`);
  lines.push(`⚖️ 가격 손익비 1차 ${r(ev.t1.rr)}R${ev.t2 ? ` · 2차 ${r(ev.t2.rr)}R` : ''}`);
  lines.push('※ 1배 가격 변동 기준');
  if (ev.strategy === 'ema-pullback') lines.push(
    `📊 EMA 조건점수 ${Number.isFinite(ev.score) ? Math.round(ev.score) + '/100' : '미산정'}`,
    '   기존 돌파 점수와 별개 · 승률 아님'
  );
  lines.push('', '📈 진입 판단', ...entryExplanation(ev).flatMap(wrapEntry).map(escHtml), '', '📈 근거', ...ev.evidence.slice(0, 3).map(e => `• ${escHtml(e)}`));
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
