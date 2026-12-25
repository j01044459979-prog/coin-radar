import test from 'node:test';
import assert from 'node:assert/strict';
import {independentSetups,independentCandidates,chooseIndependent,independentPaper,independentSummary,INDEPENDENT_LABELS,RESEARCH_ROUTES,observationOnlyRoute,researchGate,researchSummary} from '../signal/independent-entry.mjs';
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
 assert.deepEqual(Object.keys(INDEPENDENT_LABELS).sort(),[...keys,...Object.keys(RESEARCH_ROUTES)].sort());
 const closed=keys.map((strategy,i)=>({strategy,res:{wick:{kind:i%2?'stop':'target',net:i%2?-i:i+1}}}));
 const summary=independentSummary({open:[{strategy:'ind-level'}],closed});
 keys.forEach((key,i)=>assert.deepEqual(summary[key],{open:key==='ind-level'?1:0,n:1,meanNetR:i%2?-i:i+1,stop:i%2,target:1-i%2}));
});

const narrow=(n,tf,p=100)=>make(n,tf,p).map(b=>({...b,h:p+.2,l:p-.2}));
const researchFrames=(side=1)=>{
 const h=narrow(60,H),f=narrow(96,4*H);
 const extreme=100-side*6;
 f[94]={...f[94],o:extreme,c:extreme,h:extreme+.2,l:extreme-.2};
 const m=narrow(60,M,100+side*.5).map(b=>({...b,t:b.t+M}));
 return {h,f,m,now:N+M+60000};
};
test('research setups reuse confirmed RSI and Bollinger rules, opt in only, both directions',()=>{
 for(const side of [1,-1]){
  const {h,f,m,now}=researchFrames(side);
  const names=['ind-rsi','ind-bollinger'];
  assert.ok(independentSetups(h,f,now).every(x=>!names.includes(x.strategy)));
  const p=independentSetups(h,f,now,null,{research:true});
  for(const name of names)assert.ok(p.some(x=>x.strategy===name&&x.side===side),name);
  const e=independentCandidates(p,m,h,f,now);
  for(const name of names)assert.ok(e.some(x=>x.strategy===name&&x.dir===(side>0?'LONG':'SHORT')&&x.t1.net>=1.2),name);
  assert.ok(independentSetups(h,f.slice(-95),now,null,{research:true}).every(x=>!names.includes(x.strategy)));
 }
});
test('pilot gate uses only current research-model outcomes, direction, fees, and rolling windows',()=>{
 const row=(strategy,net,dir='LONG',kind=net>0?'target':'stop')=>({strategy,dir,res:{wick:{kind,net,netStress:net-.1}}});
 const key='ind-rsi';
 assert.equal(researchGate(null,key,'LONG').ok,true);
 const losses=Array.from({length:5},()=>row(key,-1));
 assert.equal(researchGate({closed:losses},key,'LONG').ok,false);
 assert.equal(researchGate({closed:losses},'ind-box','LONG').ok,true);
 const low=Array.from({length:30},()=>row(key,.05,'SHORT','time'));
 assert.equal(researchGate({closed:low},key,'SHORT').ok,false);
 const recovered=[...losses,...Array.from({length:30},()=>row(key,1.5))];
 assert.equal(researchGate({closed:recovered},key,'LONG').ok,true);
 const summary=researchSummary({closed:recovered})[key];
 assert.equal(summary.long[30].wins,30);assert.equal(summary.all[50].n,35);assert.equal(summary.short[100].n,0);
});
test('research routes stay observation-only in preview and on, never entering feed',async()=>{
 const {h,f,m,now}=researchFrames();
 for(const mode of ['preview','on']){
  const state=oppState(['ETHUSDT'],'LONG',1,N-H),sd=sender(),sv=store();
  const out=await signalStep({now,state,env:{RADAR_SIGNAL:'on',RADAR_INDEPENDENT_ENTRY:'on',RADAR_RESEARCH_ENTRY:mode,RADAR_RICH300_FEED:'on',RADAR_SIGNAL_PAPER:'on'},send:sd.send,save:sv.save,
   collectHour:async()=>({coins:{'ETH-USDT-SWAP':{symbol:'ETHUSDT',status:'fresh',c1h:h,c4h:f}},calls:2}),
   collectM15:async()=>({coins:{'ETH-USDT-SWAP':{status:'fresh',c15:m}},calls:1}),
   analyze:()=>({status:'ok',stage:0,dir:null,metrics:{atr1:2},checks:[]}),renderChart:null});
  assert.ok(out.independent.research.eligible>=1);
  assert.ok(state.signal.paper.independent.open.some(x=>Object.hasOwn(RESEARCH_ROUTES,x.strategy)));
  assert.equal(sd.sent.length,0);
  assert.equal(state.signal.feed?.length??0,0);
  assert.ok(out.independent.observationOnly>=1);
 }
});


test('temporary observation routes are isolated from the remaining live routes',()=>{
 for(const k of ['ind-failed','ind-accum',...Object.keys(RESEARCH_ROUTES)])assert.equal(observationOnlyRoute(k),true);
 for(const k of ['ind-box','ind-squeeze','ind-level','ind-donchian'])assert.equal(observationOnlyRoute(k),false);
});
