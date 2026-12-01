// Research candidate notification, never an order or a live-promotion certificate.
import {D, STRATEGIES, DIRECTIONS} from './swing.mjs';
import {referencePlan,referenceLines} from './price-chart.mjs';
export const H4=14400000, MAX_AGE=45*60000;
const good=x=>Number.isFinite(x)&&x>0;
export function qualifiedCohorts(report,now){
  if(!report||!Number.isFinite(report.end)||report.end>now||now-report.end>8*D||
    report.end-report.start<240*D||!Array.isArray(report.symbols)||new Set(report.symbols).size<20)return {};
  const out={};
  const ok=(x,n,pf)=>x&&x.trades>=n&&x.symbols>=5&&Number.isFinite(x.expectancyR)&&x.expectancyR>0&&Number.isFinite(x.profitFactor)&&x.profitFactor>=pf&&Number.isFinite(x.maxLossStreak)&&x.maxLossStreak<=8;
  for(const st of STRATEGIES)for(const dir of DIRECTIONS){
    const base=report.results?.[[st,dir,.30].join(':')],stress=report.results?.[[st,dir,.60].join(':')];
    if(ok(base?.train,40,1.25)&&ok(base?.holdout,25,1.3)&&ok(stress?.holdout,25,1.1))out[st+':'+dir]={expectancyR:base.holdout.expectancyR,profitFactor:base.holdout.profitFactor,trades:base.holdout.trades};
  }
  return out;
}
// Prospective observation does not assert any historical performance or live readiness.
export function forwardCohorts(){
  return Object.fromEntries(STRATEGIES.flatMap(st=>DIRECTIONS.map(dir=>[st+':'+dir,{forward:true}])));
}
export function selectSwingCandidates(rows,cohorts,now,limit=1){
  const slot=Math.floor(now/H4)*H4;
  if(now-slot>MAX_AGE)return [];
  const candidates=[];
  for(const row of rows??[]){
    const sig=row.signal, score=cohorts?.[sig?.strategy+':'+sig?.dir];
    if(!score||!/^([A-Z0-9]+)-USDT-SWAP$/.test(row.symbol)||sig.signalAt!==slot||!DIRECTIONS.includes(sig.dir)||
      ![sig.entry,sig.stop,sig.risk,row.price].every(good)||!Number.isFinite(row.priceAt)||row.priceAt>now||now-row.priceAt>120000)continue;
    const s=sig.dir==='LONG'?1:-1, dist=(row.price-sig.stop)*s;
    if(dist<=0||Math.abs(row.price-sig.entry)>.25*sig.risk)continue;
    const target=sig.strategy==='DONCHIAN'?null:sig.target;
    if(target!==null&&(!good(target)||((target-row.price)*s-row.price*.006)/dist<1.5))continue;
    candidates.push({...row,score,low:sig.entry-.25*sig.risk,high:sig.entry+.25*sig.risk,target});
  }
  const seen=new Set();
  return candidates.sort((a,b)=>a.score.forward&&b.score.forward
    ? (Number(b.signal.vol)||0)-(Number(a.signal.vol)||0)||a.symbol.localeCompare(b.symbol)
    : b.score.expectancyR-a.score.expectancyR||b.score.profitFactor-a.score.profitFactor||a.symbol.localeCompare(b.symbol)).filter(x=>{if(seen.has(x.symbol))return false;seen.add(x.symbol);return true;}).slice(0,limit);
}
export function swingAlertText(x){
  const s=x.signal,f=n=>Number(n.toPrecision(8)).toString(),names={EMA:'EMA 눌림목',DONCHIAN:'돈치안 터틀',SQUEEZE:'압축 리테스트'};
  const plan=referencePlan({dir:s.dir,entry:s.entry,stop:s.stop,targets:x.target===null?[]:[x.target],swing:true});
  return [`${s.dir==='LONG'?'🟢':'🔴'} RICH300 스윙 ${x.score.forward?'실시간 검증 후보 (미검증)':'진입 검토 (모의 검증)'}`,x.symbol.replace('-USDT-SWAP','USDT')+' '+s.dir+' · '+names[s.strategy],
    '일봉·4H / BTC 방향 일치','현재가 '+f(x.price),'검토 범위 '+f(x.low)+' ~ '+f(x.high),'무효화 '+f(s.stop),
    x.target===null?'청산 기준: 반대 20봉 채널 종가 이탈':'목표 참고가 '+f(x.target),
    '거래대금 '+s.vol.toFixed(2)+'배 · 검토 만료 '+new Date(s.signalAt+MAX_AGE).toLocaleString('sv-SE',{timeZone:'Asia/Seoul'})+' KST',
    x.score.forward?'실시간 전향 검증 · 과거 성과 합격 미확인':'표본 외 '+x.score.trades+'건 · PF '+x.score.profitFactor.toFixed(2)+' · 평균 '+x.score.expectancyR.toFixed(2)+'R',
    ...referenceLines(plan),'실거래 권고 아님 · 실제 펀딩·포트폴리오 검증 전 · 추격 금지'].join('\n');
}
