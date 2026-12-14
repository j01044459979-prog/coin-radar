import test from 'node:test';
import assert from 'node:assert/strict';
import {entryExplanation} from '../signal/message.mjs';
import {independentSetups,independentCandidates} from '../signal/independent-entry.mjs';
const H=3600000,M=900000,N=200*H;
const make=(n,tf,price=100)=>Array.from({length:n},(_,i)=>({t:N-(n-i)*tf,o:price,h:price+1,l:price-1,c:price,q:100}));
test('confirmed box facts and direction explanation are derived from actual candles',()=>{
 for(const side of [1,-1]){
  let h=make(60,H);h[h.length-1]={...h.at(-1),o:100.5,h:102,l:100.3,c:101.7,q:180};
  if(side<0)h=h.map(b=>({...b,o:200-b.o,c:200-b.c,h:200-b.l,l:200-b.h}));
  const m=make(60,M,100+side*1.7);m[m.length-1]={...m.at(-1),h:100+side*1.7+.3,l:100+side*1.7-.4,q:120};
  const e=independentCandidates(independentSetups(h,[],N),m,h,[],N).find(e=>e.strategy==='ind-box');
  assert.ok(e);assert.equal(e.entryReason.lower,99);assert.equal(e.entryReason.upper,101);
  assert.equal(e.entryReason.level,side===1?101:99);assert.equal(e.entryReason.setupVol,1.8);
  assert.equal(e.entryReason.confirmationVol,1.2);assert.equal(e.entryReason.afterCount,0);
  const lines=entryExplanation(e).join('\n');assert.match(lines,/99~101/);
  assert.match(lines,side===1?/왜 LONG: 상단/:/왜 SHORT: 하단/);
  assert.match(lines,/별도 재시험 봉 없음/);assert.match(lines,/정식 무효/);
 }
});
test('missing details are disclosed, never presented as a successful retest',()=>{
 const ev={dir:'SHORT',entry:1,stop:1.1,t1:{price:.8},evidence:[]};
 const lines=entryExplanation(ev).join('\n');
 assert.match(lines,/상세 근거 미수집/);assert.match(lines,/목표 근거 미확인/);
 assert.doesNotMatch(lines,/재시험 성공/);
});

import {candidateMessage} from '../signal/message.mjs';
import {signalCaption,buildSignalSvg} from '../signal/chart.mjs';
import {INDEPENDENT_LABELS} from '../signal/independent-entry.mjs';
test('CHIP archived prices: simultaneous win/loss cost and no target-only R in chart',()=>{
 const entry=.01861,stop=.01882,fee=entry*.0015,risk=stop-entry;
 const target=price=>({price,structure:true,source:'4H 확정 스윙',pct:(price-entry)*100/entry,
   rr:(entry-price)/risk,net:(entry-price-fee)/risk,netPayoff:(entry-price-fee)/(risk+fee)});
 const e={strategy:'ind-box',status:'CANDIDATE',dir:'SHORT',entry,stop,costPct:.15,riskPct:risk/entry*100,
  triggerT:N-M,triggerCloseT:N,validUntil:N+3*M,t1:target(.018249305),t2:target(.017819305),
  entryReason:{setupVol:1.84},evidence:['1H 20봉 박스 종가 돌파','거래대금 ×1.84','15m 확정']};
 const msg=candidateMessage('CHIPUSDT',e,{now:N}).plain;
 assert.match(msg,/양쪽 비용 포함 손익비 1:1.40 · 2차 1:3.21/);
 assert.match(msg,/1.84배 \(\+84.0%\)/);
 assert.ok(msg.indexOf('양쪽 비용')<msg.indexOf('가격 손익비'));
 const svg=buildSignalSvg('CHIPUSDT',e,make(60,M,entry).map(b=>({...b,l:.0185,h:.0188})));
 for(const text of [msg,svg,signalCaption('CHIPUSDT',e)])assert.doesNotMatch(text,/1\.58R|NaN|undefined/);
});
for(const strategy of [...Object.keys(INDEPENDENT_LABELS),'ema-pullback','pullback','breakout']){
 for(const dir of ['LONG','SHORT']){
  if(strategy==='ind-accum'&&dir==='SHORT')continue;
  test(strategy+' '+dir+' explanation preserves candidate prices',()=>{
   const s=dir==='LONG'?1:-1;
   const e={strategy,dir,entry:100,stop:100-s,t1:{price:100+2*s,source:'1H'},level:100-s*.1,
     evidence:['4H 추세','15m 확정'],volRel:1.1,zone:{lo:99,hi:101}};
   if(strategy.startsWith('ind-'))e.entryReason={level:e.level,setupClose:100,confirmationClose:100,confirmationVol:1.1,
    upper:101,lower:99,afterCount:1,afterTouched:true,testedLevel:e.level,indicatorFacts:{previous:29,current:31}};
   if(strategy==='ema-pullback')e.emaFacts={e20:100,e50:100-s,previous:100-s,chase:0};
   const before=structuredClone(e),text=entryExplanation(e).join('\n');
   for(const key of ['왜 이 종목','왜 '+dir,'왜 지금','예상 경로','정식 무효','직전 20봉 평균'])assert.ok(text.includes(key),key);
   assert.doesNotMatch(text,/NaN|undefined/);assert.deepEqual(e,before);
  });
 }
}
