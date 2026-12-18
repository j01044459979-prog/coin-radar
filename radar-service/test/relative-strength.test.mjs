import test from 'node:test';
import assert from 'node:assert/strict';
import {H1,H4} from '../opportunity/indicators.mjs';
import {M15} from '../signal/evaluate.mjs';
import {RS,relativeRanks,evaluateRelative,relativeStudyStep,dueRelativeSymbols} from '../signal/relative-strength.mjs';
import {failureReviewStep} from '../signal/failure-review.mjs';
const now=H4*100000+M15+60000;
function frame(tf,drift=0,n=90,last=99.5){
 const end=Math.floor(now/tf)*tf;
 return Array.from({length:n},(_,i)=>{
  const c=last+(i-(n-1))*drift;
  return {t:end-(n-i)*tf,o:c,h:c+.45,l:c-.45,c,q:1000000};
 });
}
const mirror=b=>b.map(x=>({...x,o:200-x.o,h:200-x.l,l:200-x.h,c:200-x.c}));
function setup(dir='LONG',symbol='LEADERUSDT'){
 const h=frame(H1,.16),f=frame(H4,.21),m=frame(M15,0,36,99.45);
 // Historical confirmed 4H target above retest (not an R-derived target).
 f[30].h=102.5;
 for(const b of m){b.h=99.85;b.l=99.15;b.q=100;}
 const b=m.at(-2),x=m.at(-1);
 Object.assign(b,{o:99.6,l:99.58,h:100.45,c:100.15,q:150});
 Object.assign(x,{o:99.9,l:99.8,h:100.3,c:100.25,q:110});
 return {symbol,c1h:dir==='LONG'?h:mirror(h),c4h:dir==='LONG'?f:mirror(f),c15:dir==='LONG'?m:mirror(m),btcRegime:'RANGE'};
}
const fakeRank=(row,dir='LONG')=>({symbol:row.symbol,dir,rank:dir==='LONG'?1:15,peers:15,score:2,e24:.1,e72:.2});
test('relative ranks: same timestamp, liquidity and verified scope, no BTC row or unverified instruments; future bars ignored',()=>{
 const btc=frame(H1,0),scope=new Set(['BTCUSDT']),rows=[];
 for(let i=0;i<15;i++){
  const symbol='C'+i+'USDT';scope.add(symbol);
  const drift=(i-7)*.03;
  rows.push({symbol,c1h:frame(H1,drift),c4h:frame(H4,drift*2)});
 }
 rows.push({...rows[0],symbol:'NOTLISTEDUSDT'}, {...rows[0],symbol:'BTCUSDT'});
 const r=relativeRanks(rows,btc,now,scope);
 assert.equal(r.eligible,15);
 assert.ok(r.ranked[0].e24>0&&r.ranked.at(-1).e24<0);assert.ok(r.ranked.every((x,i)=>i===0||r.ranked[i-1].score>=x.score));
 assert.ok(r.selected.some(x=>x.dir==='LONG')&&r.selected.some(x=>x.dir==='SHORT'));
 const younger=rows.map(x=>({...x,c1h:[...x.c1h,{t:Math.floor(now/H1)*H1,o:1,h:1000000,l:1,c:1000000,q:1e9}]}));
 assert.deepEqual(relativeRanks(younger,btc,now,scope),r);
 assert.equal(relativeRanks(rows,btc,now,null).eligible,0);
 assert.equal(relativeRanks(rows.slice(0,8),btc,now,scope).selected.length,0);
 rows[0].c1h=rows[0].c1h.filter((_,i)=>i!==80);
 assert.equal(relativeRanks(rows,btc,now,scope).eligible,14);
});
test('confirmed retest standalone LONG/SHORT, actual structural target, no speculative fill before evaluation',()=>{
 for(const dir of ['LONG','SHORT']){
  const row=setup(dir),rank=fakeRank(row,dir),ev=evaluateRelative(row,rank,now);
  assert.equal(ev.status,'CANDIDATE',JSON.stringify(ev));assert.equal(ev.dir,dir);
  assert.ok(ev.t1.netPayoff>=1.2&&ev.t1.source.includes('스윙'));
  assert.ok(ev.triggerCloseT>now&&ev.snapshot);
  assert.equal(evaluateRelative({...row,c15:row.c15.slice(0,-1)},rank,now).status,'WAIT');
  const low=structuredClone(row);low.c15.at(-2).q=1;
  assert.equal(evaluateRelative(low,rank,now).status,'WAIT');
  assert.equal(evaluateRelative(row,rank,now,{minRR:100}).status,'WAIT');
 }
});
test('standalone book dedup and conservative forward fill, failure review integration, no data is not a loss',()=>{
 const row=setup(),rank=fakeRank(row),scope=new Set(['BTCUSDT',row.symbol]);
 const ranks={asOf:now,eligible:15,ranked:[rank],selected:[rank],reason:null},bars={[row.symbol]:row.c15};
 const first=relativeStudyStep(null,[row],ranks,bars,now,scope);
 assert.equal(first.summary.result.open,1,JSON.stringify(first.summary));
 const again=relativeStudyStep(JSON.parse(JSON.stringify(first.state)),[row],ranks,bars,now,scope);
 assert.equal(again.summary.result.open,1);assert.equal(again.summary.counts.candidate,1);
 const tr=again.state.book.open[0];assert.equal(tr.m.wick.entry,null);
 assert.deepEqual(dueRelativeSymbols(again.state,ranks,{},tr.startT+M15,scope),[row.symbol]);
 const loss={t:tr.startT,o:tr.m.wick.limit,h:tr.m.wick.limit+.1,l:tr.stop-.1,c:tr.stop-.05,q:100};
 const nextNow=tr.startT+M15+60000;
 const empty={...ranks,selected:[]};
 const next=relativeStudyStep(again.state,[],empty,{[row.symbol]:[loss]},nextNow,scope);
 assert.equal(next.summary.result.open,0);assert.equal(next.summary.result.n,1);assert.equal(next.summary.result.winRate,0);
 const review=failureReviewStep(null,{relativeStrengthStudy:next.state},{},[],nextNow,scope);
 assert.equal(review.summary.byBookStrategy['relative-strength:legacy'].losses,1);
 const gap=relativeStudyStep(again.state,[],empty,{},tr.startT+200*M15,scope);
 assert.equal(gap.summary.result.gaps,1);assert.equal(gap.summary.result.n,0);
 assert.deepEqual(dueRelativeSymbols(again.state,ranks,{},nextNow,new Set(['BTCUSDT'])),[]);
});

test('standalone cycle: stage-0 legacy coins admitted using one bounded post-save read; no new delivery or watch change',async()=>{
 const {signalStep}=await import('../signal/step.mjs');
 const {mkA,sender,oppState}=await import('./signal-fixture.mjs');
 const btc=frame(H1,0),f=frame(H4,0),rows=[];
 for(let i=0;i<15;i++){
  const symbol='P'+i+'USDT',dir=i<7?'SHORT':'LONG';
  const x=setup(dir,symbol),drift=(i-7)*.004;
  // Keep both selected tails aligned with the original retest fixtures, vary the hourly relative returns.
  if(i!==14&&i!==0){x.c1h=frame(H1,drift);x.c4h=frame(H4,drift*2);}
  rows.push(x);
 }
 const scope=new Set(['BTCUSDT',...rows.map(r=>r.symbol)]);
 const calls=[];
 const runs=[];
 for(const mode of ['on','off']){
  const state=oppState(),sd=sender(),trail=[];
  const out=await signalStep({now,state,scanAll:true,force:true,send:sd.send,
    env:{RADAR_SIGNAL:'on',RADAR_SIGNAL_PAPER:'on',RADAR_RELATIVE_STRENGTH:mode,RADAR_FAILURE_REVIEW:'off',RADAR_MOMENTUM_5M:'off'},
    fetcher:async()=>{throw Error('unexpected network');},getScope:async()=>scope,analyze:()=>mkA({stage:0}),save:async()=>{trail.push('save');},
    collectHour:async({ids})=>{trail.push('hour');calls.push(ids);return {coins:Object.fromEntries(rows.map(r=>[r.symbol.replace(/USDT$/,'-USDT-SWAP'),{...r,status:'fresh'}])),btc1h:btc,btc4h:f,calls:30};},
    collectM15:async({ids})=>{
      assert.ok(trail.includes('save'),'research is after primary save');
      assert.equal(ids.length,1);trail.push('research');
      const r=rows.find(r=>r.symbol===ids[0].replace('-USDT-SWAP','USDT'));
      return {coins:{[ids[0]]:{status:'fresh',c15:r.c15}},calls:1,stopped:null};
    }});
  runs.push({state,sd,trail,out});
 }
 assert.deepEqual(calls[0],calls[1]);
 assert.deepEqual(runs[0].sd.sent,runs[1].sd.sent);
 assert.equal(runs[0].trail.filter(x=>x==='research').length,1);
 assert.equal(runs[1].trail.includes('research'),false);
 assert.equal(runs[0].out.relativeStrength.peerCount,15);
 assert.equal(runs[0].out.relativeStrengthExtra.calls,1);
 assert.equal(runs[0].out.relativeStrength.result.open,1);
 assert.equal(runs[1].out.relativeStrength,undefined);
 assert.ok(runs[0].state.signal.paper.relativeStrengthStudy);
});
