import test from 'node:test';
import assert from 'node:assert/strict';
import {M15} from '../signal/evaluate.mjs';
import {H1} from '../opportunity/indicators.mjs';
import {failureReviewStep,dueReviewSymbols} from '../signal/failure-review.mjs';
import {openTrade,advanceTrade,closedRecord} from '../signal/paper.mjs';
const exit=Date.UTC(2026,11,18,4);
const scope=new Set(['ETHUSDT','BTCUSDT','SOLUSDT']);
function loss(symbol='ETHUSDT',dir='LONG',id='a',at=exit){
 const s=dir==='LONG'?1:-1;
 return {id,symbol,dir,strategy:'ema-pullback',riskModel:'entry-price-v2',entry:100,stop:100-2*s,t1:100+4*s,
  reviewBars:[at/M15-2,at/M15],reviewBtcRegime:dir==='LONG'?'DOWN':'UP',
  res:{wick:{kind:'stop',net:-1.08,mfe:1.7}}};
}
const bars=(s=1,when=5)=>Array.from({length:96},(_,i)=>{
 const c=i>=when?100+5*s:100-3*s;
 return {t:exit+i*M15,o:c,h:c+.2,l:c-.2,c,q:1};
});
const book=(closed=[])=>( {closed,open:[]} );
test('delayed limit fill/stop uses exact candle boundaries; ignores same stop candle for post-exit follow-up',()=>{
 const ev={dir:'LONG',entry:100,stop:98,t1:{price:104,rr:2,net:1.9},t2:null,volRel:1,score:70,
  zoneKey:'test',triggerT:exit-4*M15,triggerCloseT:exit-3*M15,validUntil:exit,snapshot:{}};
 const t=openTrade('ETHUSDT',ev,exit-3*M15);
 const b=[{t:exit-3*M15,o:102,h:103,l:101,c:102,q:1},{t:exit-2*M15,o:101,h:101.5,l:99,c:100,q:1},
  {t:exit-M15,o:100,h:104.2,l:97.5,c:98,q:1}];
 assert.equal(advanceTrade(t,b),'closed');
 const r=closedRecord(t);
 assert.deepEqual(r.reviewBars,[exit/M15-2,exit/M15]);
 assert.equal(r.res.wick.kind,'stop');
 const v=failureReviewStep(null,book([r]),{ETHUSDT:b},[],exit+1,scope);
 assert.equal(v.state.pending.length,1);
 assert.equal(v.state.pending[0].h[0],null);
 assert.ok(v.state.pending[0].preExitProgress>=1); // same-candle order unknown, not counted as recovery
});
test('LONG and SHORT recover only in the subsequent confirmed 4h window, not the future 1h',()=>{
 const p=book([loss(),loss('SOLUSDT','SHORT','b')]);
 const b={ETHUSDT:bars(),SOLUSDT:bars(-1)};
 let r=failureReviewStep(null,p,b,[],exit+1,scope);
 assert.equal(r.state.pending.length,2);
 assert.deepEqual(dueReviewSymbols(r.state,exit+H1,scope),['ETHUSDT']);
 r=failureReviewStep(JSON.parse(JSON.stringify(r.state)),p,b,[],exit+H1,scope);
 for(const t of r.state.pending){assert.equal(t.h[0].status,'ok');assert.equal(t.h[0].targetReached,false);assert.equal(t.h[1],null);}
 r=failureReviewStep(r.state,p,b,[],exit+4*H1,scope);
 for(const t of r.state.pending){assert.equal(t.h[1].targetReached,true);assert.equal(t.h[2],null);}
 r=failureReviewStep(r.state,p,b,[],exit+24*H1,scope);
 assert.equal(r.state.pending.length,0);assert.equal(r.state.done.length,2);
 const g=r.summary.byBookStrategy['primary:ema-pullback'];
 assert.deepEqual([g.windows['1h'].stopThenTarget,g.windows['4h'].stopThenTarget,g.windows['24h'].stopThenTarget],[0,2,2]);
 assert.equal(g.fastStop,2);assert.equal(g.btcEntryAgainst,2);
 const again=failureReviewStep(r.state,p,b,[],exit+25*H1,scope);
 assert.equal(again.state.done.length,2);
});
test('gaps and unverified eligibility never become apparent failed recovery; old records without timing excluded',()=>{
 const old={...loss('BTCUSDT'),reviewBars:undefined};
 const p=book([loss(),old,loss('NOTLISTEDUSDT')]);
 let r=failureReviewStep(null,p,{},[],exit+1,scope);
 assert.equal(r.state.pending.length,1);
 const partial=bars().filter((_,i)=>i!==2);
 r=failureReviewStep(r.state,p,{ETHUSDT:partial},[],exit+4*H1,scope);
 assert.equal(r.state.pending[0].h[0],null);
 assert.equal(r.state.pending[0].h[1],null);
 r=failureReviewStep(r.state,p,{ETHUSDT:bars()},[],exit+30*H1,new Set());
 assert.equal(r.state.done[0].h[0].status,'missing');
 assert.equal(r.summary.byBookStrategy['primary:ema-pullback'].windows['1h'].known,0);
 assert.deepEqual(dueReviewSymbols(r.state,exit+31*H1,scope),[]);
});
test('same-slot grouping counts distinct symbols not duplicate arms; retained cohort includes wins',()=>{
 const a=loss(),b=loss('BTCUSDT','LONG','b'),w={...loss('SOLUSDT','LONG','w'),res:{wick:{kind:'target',net:2,mfe:2}}};
 const p={...book([a,b,w]),independent:book([a]),regimeStudy:{books:{emaControl:book([a,b])}}};
 const btc=[{t:exit-2*H1,c:102},{t:exit-H1,c:100}];
 const r=failureReviewStep(null,p,{},btc,exit+1,scope);
 assert.equal(r.state.pending.length,5);
 assert.equal(r.summary.sameSlot.maxSymbolsOneDirection,2);
 assert.equal(r.summary.sameSlot.multiSymbolSlots,1);
 const c=r.summary.retainedClosedCohort['primary:ema-pullback'];
 assert.deepEqual([c.n,c.wins,c.losses],[3,1,2]);
 assert.equal(r.summary.byBookStrategy['primary:ema-pullback'].btcExitAgainst,2);
});
