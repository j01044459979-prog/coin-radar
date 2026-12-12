import test from 'node:test';
import assert from 'node:assert/strict';
import {independentSetups,independentCandidates,chooseIndependent,independentPaper,independentSummary,INDEPENDENT_LABELS} from '../signal/independent-entry.mjs';
const H=3600000,M=900000,N=200*H;
const make=(n,tf,price=100)=>Array.from({length:n},(_,i)=>({t:N-(n-i)*tf,o:price,h:price+1,l:price-1,c:price,q:100}));
test('independent box breakout does not require 4H trend or 1H pullback',()=>{
 const h=make(60,H);h[h.length-1]={...h.at(-1),o:100.5,h:102,l:100.3,c:101.7,q:180};
 const setups=independentSetups(h,[],N);
 assert.ok(setups.some(x=>x.strategy==='ind-box'&&x.side===1));
 const m=make(60,M,101.7);m[m.length-1]={...m.at(-1),h:102,l:101.3,q:120};
 const e=independentCandidates(setups,m,h,[],N);
 assert.ok(e.some(x=>x.strategy==='ind-box'&&x.dir==='LONG'&&x.t1.net>=1.2));
 const short=h.map(b=>({...b,o:200-b.o,c:200-b.c,h:200-b.l,l:200-b.h}));
 assert.ok(independentSetups(short,[],N).some(x=>x.strategy==='ind-box'&&x.side===-1));
 assert.deepEqual(independentCandidates(setups,m.slice(0,-1),h,[],N),[]);
 assert.deepEqual(independentCandidates(setups,m,h,[],N,{minRR:5}),[]);
 const long=e[0];assert.equal(chooseIndependent([long,{...long,dir:'SHORT'}]),null);
 const book=independentPaper(null,[{symbol:'ETHUSDT',ev:long}],{},N);
 assert.equal(book.open.length,1);assert.equal(book.open[0].strategy,long.strategy);
 assert.equal(independentPaper(book,[{symbol:'ETHUSDT',ev:long}],{},N).open.length,1);
});

import {signalStep} from '../signal/step.mjs';
import {sender,store,oppState} from './signal-fixture.mjs';
test('on routes an independent candidate through Telegram and feed, preview records without sending',async()=>{
 const h=make(60,H);h[h.length-1]={...h.at(-1),o:100.5,h:102,l:100.3,c:101.7,q:180};
 const m=make(60,M,101.7).map(b=>({...b,t:b.t+M}));
 const now=N+M+60000;
 for(const mode of ['on','preview']){
  const state=oppState(['ETHUSDT'],'LONG',1,N-H),sd=sender(),sv=store();
  const out=await signalStep({now,state,env:{RADAR_SIGNAL:'on',RADAR_INDEPENDENT_ENTRY:mode,RADAR_RICH300_FEED:'on',RADAR_SIGNAL_PAPER:'on'},send:sd.send,save:sv.save,
   collectHour:async()=>({coins:{'ETH-USDT-SWAP':{symbol:'ETHUSDT',status:'fresh',c1h:h,c4h:[]}},calls:2}),
   collectM15:async()=>({coins:{'ETH-USDT-SWAP':{status:'fresh',c15:m}},calls:1}),
   analyze:()=>({status:'ok',stage:0,dir:null,metrics:{atr1:2},checks:[]}),renderChart:null});
  assert.ok(out.independent.candidates>=1);
  assert.ok(state.signal.paper.independent.open.length>=1);
  assert.equal(sd.sent.length,mode==='on'?1:0);
  if(mode==='on'){assert.match(sd.sent[0].text,/박스권 돌파/);assert.equal(state.signal.coins.ETHUSDT.status,'active');assert.equal(state.signal.feed.length,1);}
 }
});

test('all six independent strategies have separate closed and open paper results',()=>{
 const keys=['ind-box','ind-squeeze','ind-level','ind-failed','ind-donchian','ind-accum'];
 assert.deepEqual(Object.keys(INDEPENDENT_LABELS).sort(),[...keys].sort());
 const closed=keys.map((strategy,i)=>({strategy,res:{wick:{kind:i%2?'stop':'target',net:i%2?-i:i+1}}}));
 const summary=independentSummary({open:[{strategy:'ind-level'}],closed});
 keys.forEach((key,i)=>assert.deepEqual(summary[key],{open:key==='ind-level'?1:0,n:1,meanNetR:i%2?-i:i+1,stop:i%2,target:1-i%2}));
});
