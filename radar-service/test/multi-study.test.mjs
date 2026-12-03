import test from 'node:test';
import assert from 'node:assert/strict';
import {windowAt,reversal,ranks,funding8,arm,multiStep,settle,summary} from '../signal/multi-study.mjs';
const F=300000,H=12*F,B=4*H,T=Date.UTC(2026,1,1);
const bars=(step,n)=>Array.from({length:n},(_,i)=>({t:T-(n-i)*step,o:100,c:100,h:101,l:99,q:100}));
const funding={symbol:'BTCUSDT',funding:0.01,periodHours:2,fundingAt:T,settles:T+H,oiAt:T,oi15:3,change15:1.2};
test('single-sided false breaks require a directional return inside the prior range',()=>{
  const b=bars(B,21),x=b.at(-1);
  Object.assign(x,{h:103,o:101,c:100});
  assert.deepEqual(reversal(b),{side:-1,stop:103,level:101});
  x.l=98;assert.equal(reversal(b),null);
  Object.assign(x,{h:101,o:99,c:100});
  assert.equal(reversal(b).side,1);
  x.c=101;assert.equal(reversal(b),null);
});
test('closed 4h frames only, reject gaps and stale data',()=>{
  const b=bars(B,43);
  assert.equal(windowAt([...b,{t:T}],T+1,B,43).length,43);
  assert.equal(windowAt(b,T+B,B,43).length,0);
  b[3].t++;assert.equal(windowAt(b,T,B,43).length,0);
});
test('weekly rank compares contemporaneous peers and treats ties as neutral',()=>{
  const frames=Object.fromEntries(Array.from({length:8},(_,i)=>[i,bars(B,43)]));
  assert.equal(ranks(frames,T)[0],0);
  frames[0].at(-1).c=99;frames[7].at(-1).c=101;
  frames[1].at(-1).c=99.5;frames[6].at(-1).c=100.5;
  assert.equal(ranks(frames,T)[0],-1);assert.equal(ranks(frames,T)[7],1);
});
test('funding must be current and normalized, and OI must agree',()=>{
  assert.equal(funding8(funding,T),.04);
  assert.equal(funding8({...funding,periodHours:0},T),null);
  assert.equal(funding8(funding,T+H),null);
  assert.equal(arm(funding,bars(F,21),T)[0].side,-1);
  assert.equal(arm({...funding,oi15:-3},bars(F,21),T).length,0);
  assert.equal(arm({...funding,funding:-.01,change15:-2},bars(F,21),T)[0].side,1);
});
test('exhaustion needs OI contraction, a lower wick, a new low and elevated turnover',()=>{
  const b=bars(F,21);Object.assign(b.at(-1),{l:93,q:250});
  const row={...funding,change15:-3,oi15:-4};
  assert.equal(arm(row,b,T)[0].name,'exhaustion');
  b.at(-1).q=120;assert.equal(arm(row,b,T).length,0);
});
test('no same-bar confirmation, no duplicate entry, no retroactive fill',()=>{
  const b=bars(F,21),snapshot={rows:[funding],charts:{BTCUSDT:{'5m':b}}};
  let r=multiStep(null,snapshot,{},T+1000);
  assert.equal(r.report.armed,1);assert.equal(r.report.open,0);
  b.push({t:T,o:100,h:100,l:98,c:98,q:100});
  r=multiStep(r.state,snapshot,{},T+F+1000);
  assert.equal(r.report.open,0);
  b.push({t:T+F,o:99,h:99,l:97,c:98,q:100});
  r=multiStep(r.state,snapshot,{},T+2*F+1000);
  assert.equal(r.report.open,1);assert.equal(r.state.open[0].start,T+3*F);
  assert.equal(multiStep(JSON.parse(JSON.stringify(r.state)),snapshot,{},T+2*F+2000).report.opened.length,0);
});
test('paper stop includes costs, missing bars and invalid fills are censored',()=>{
  const p={start:T,next:T,side:-1,stop:102,level:101,name:'failedBreak',relative:'aligned'};
  const x={t:T,o:100,h:103,l:99,c:101};
  assert.equal(settle({...p},[{...x,t:T+F}],T+2*F),'gap');
  assert.equal(settle({...p},[{...x,o:102}],T+F),'invalidFill');
  const done=settle({...p},[x],T+F);
  assert.ok(done.netPct< -2&&done.stressPct<done.netPct);
  assert.equal(summary([done]).failedBreakShort.maxStops,1);
});
test('overlap is tagged at detection and does not double count the same strategy',()=>{
  const b=bars(B,43);Object.assign(b.at(-1),{o:101,h:102,c:100});
  const snapshot={charts:{BTCUSDT:{'5m':bars(F,21),'4H':b}}};
  const r=multiStep(null,snapshot,{},T+F);
  assert.equal(r.report.open,1);
  assert.equal(multiStep(r.state,snapshot,{},T+F).report.opened.length,0);
  assert.equal(multiStep(null,snapshot,{},T+H).report.open,0);
});
import {followBars} from '../signal/multi-follow.mjs';
test('follow only missing observations, bounded requests and exchange backoff',async()=>{
  const open=Array.from({length:6},(_,i)=>({symbol:'S'+i+'USDT',next:T-H}));
  const now=T+F;
  const a=await followBars({open},{},now,async()=>new Response('{"code":"0","data":[]}'));
  assert.equal(a.calls,3);
  const b=await followBars({open},{},now,async()=>new Response('',{status:429}));
  assert.equal(b.calls,1);assert.ok(b.retryAt>now);
  assert.equal((await followBars({open,retryAt:b.retryAt},{},now)).calls,0);
});
test('two simultaneous confirmations are labelled without affecting the original signal',()=>{
  const b=bars(B,43);Object.assign(b.at(-1),{o:101,h:102,c:100});
  const m=bars(F,21);Object.assign(m.at(-1),{o:100,l:97,c:98});
  const snapshot={rows:[funding],charts:{BTCUSDT:{'5m':m}}};
  const seed=multiStep(null,snapshot,{},T).state;
  seed.armed={x:{symbol:'BTCUSDT',name:'crowding',side:-1,level:99,stop:103,armed:T-2*F}};
  const r=multiStep(seed,snapshot,{BTCUSDT:b},T);
  assert.equal(r.state.open.length,2);
  assert.ok(r.state.open.every(p=>p.confirmed));
  assert.equal(seed.open.length,0);
});
