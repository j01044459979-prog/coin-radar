import test from 'node:test';
import assert from 'node:assert/strict';
import {H1,H4} from '../opportunity/indicators.mjs';
import {M15} from '../signal/evaluate.mjs';
import {regime,rangeSweep,researchVariants,regimeStudyStep} from '../signal/regime-research.mjs';
import {mkA,mk15,NOW} from './signal-fixture.mjs';
const at=24*H4*100;
function frame(tf,side=0,until=at){
 const end=Math.floor(until/tf)*tf;
 return Array.from({length:60},(_,i)=>{
   const c=100+side*(i-30)*.3+(side===0?.08*Math.sin(i):0);
   return {t:end-(60-i)*tf,o:c,h:c+.5,l:c-.5,c,q:1000};
 });
}
test('regime uses confirmed contiguous 1H and 4H bars; future bars do not affect classification',()=>{
 for(const [side,want] of [[1,'UP'],[-1,'DOWN'],[0,'RANGE']]){
   const h=frame(H1,side),f=frame(H4,side);
   assert.equal(regime(h,f,at),want);
   assert.equal(regime([...h,{t:at,o:100,h:300,l:10,c:280}],f,at),want);
   assert.equal(regime(h.slice(0,-1),f,at),'UNKNOWN');
 }
 assert.equal(regime(frame(H1,1),frame(H4,-1),at),'MIXED');
});
test('unknown market blocks research filter without changing original candidate',()=>{
 const input={symbol:'BTCUSDT',a:mkA(),c15:mk15(),now:NOW};
 const v=researchVariants(input);
 assert.equal(v.breakoutControl.status,'CANDIDATE');
 assert.equal(v.breakoutRegime.status,'OBSERVE');
 assert.match(v.breakoutRegime.blockers[0],/BTC/);
 assert.equal(v.rangeSweep.status,'WAIT');
});
test('research maintains isolated fresh control and filtered books; dedup and missing data do not become losses',()=>{
 const input={symbol:'BTCUSDT',a:mkA(),c15:mk15(),now:NOW};
 const result=regimeStudyStep(null,[input],{BTCUSDT:input.c15},NOW);
 assert.equal(result.summary.mode,'research-only');
 assert.equal(result.summary.results.breakoutControl.open,1);
 assert.equal(result.summary.results.breakoutRegime.open,0);
 const next=regimeStudyStep(JSON.parse(JSON.stringify(result.state)),[input],{BTCUSDT:input.c15},NOW);
 assert.equal(next.summary.counts.breakoutControl.candidate,1);
 const end=regimeStudyStep(next.state,[],{},NOW+200*M15);
 assert.equal(end.summary.results.breakoutControl.gaps,1);
 assert.equal(end.summary.results.breakoutControl.n,0);
});
test('range strategy rejects trend, incomplete candle and data gaps, not a live trade',()=>{
 const h=frame(H1),f=frame(H4),m=frame(M15).slice(-22);
 const x={c1h:h,c4h:f,btc1h:h,btc4h:f,c15:m,now:at};
 assert.equal(rangeSweep({...x,now:at-1}).status,'WAIT');
 assert.match(rangeSweep({...x,btc1h:frame(H1,1),btc4h:frame(H4,1)}).why,/횡보/);
 assert.match(rangeSweep({...x,c15:m.filter((_,i)=>i!==2)}).why,/공백/);
 assert.equal(rangeSweep(x).status,'WAIT');
});

test('range sweep symmetric LONG/SHORT: frozen repeated 1H boundaries, 15m reclaim and retest, structural stop and cost-adjusted TP',()=>{
 const now=at+45*60000;
 function flat(tf){
  const end=Math.floor(now/tf)*tf;
  return Array.from({length:60},(_,i)=>({t:end-(60-i)*tf,o:100,h:100.4,l:99.6,c:100,q:1000}));
 }
 const h=flat(H1),f=flat(H4),m=flat(M15).slice(-22),edge=98;
 for(const i of [42,52])h[i].l=edge;
 for(const i of [45,55])h[i].h=200-edge;
 Object.assign(m.at(-2),{o:edge+.15,h:edge+.2,l:edge-.12,c:edge+.08});
 Object.assign(m.at(-1),{o:edge+.08,h:edge+.3,l:edge+.05,c:edge+.24});
 const mirror=b=>b.map(x=>({...x,o:200-x.o,h:200-x.l,l:200-x.h,c:200-x.c}));
 const input={c1h:h,c4h:f,btc1h:flat(H1),btc4h:f,c15:m,now};
 for(const [dir,v,s] of [['LONG',input,1],['SHORT',{...input,c1h:mirror(h),c4h:mirror(f),c15:mirror(m)},-1]]){
  const e=rangeSweep(v);
  assert.equal(e.status,'CANDIDATE',e.why);
  assert.equal(e.dir,dir);
  assert.equal(e.targetModel,'structure-v1');
  assert.ok((e.entry-e.stop)*s>0&&e.t1.netPayoff>=1.2&&e.t1.atrDistance<=4);
  assert.ok((e.stop-(dir==='LONG'?v.c15.at(-2).l:v.c15.at(-2).h))*s<0);
  const lowTurnover=structuredClone(v);lowTurnover.c15.at(-2).q=1;
  assert.equal(rangeSweep(lowTurnover).status,'WAIT');
  const notReconfirmed=structuredClone(v);notReconfirmed.c15.at(-1).c=notReconfirmed.c15.at(-1).o;
  assert.equal(rangeSweep(notReconfirmed).status,'WAIT');
 }
 const next=regimeStudyStep(null,[{...input,symbol:'ABCUSDT',a:mkA()}],{},now);
 assert.equal(next.summary.results.rangeSweep.open,1);
 assert.equal(next.summary.results.rangeSweep.n,0);
});
