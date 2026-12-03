import test from 'node:test';
import assert from 'node:assert/strict';
import {quarters,detect,runShock} from '../signal/shock.mjs';
const F=300000,Q=3*F,T=Date.UTC(2026,1,1);
function series(sign=-1){
  const a=Array.from({length:63},(_,i)=>({t:T-63*F+i*F,o:100,h:100.5,l:99.5,c:100,q:100}));
  Object.assign(a.at(-1),sign<0?{c:99,l:98.9,q:500}:{c:101,h:101.1,q:500});
  return a;
}
function fixture(sign=-1){
  const sent=[],state={},snapshot={at:T,charts:{BTCUSDT:{'5m':series(sign)}}};
  return {sent,state,snapshot,now:T+60000,save:async()=>{},send:async m=>sent.push(m)};
}
test('only complete contiguous quarters and known volume can trigger',()=>{
  const a=series();
  assert.equal(quarters(a.slice(1),T).length,0);
  assert.equal(quarters([...a,{t:T}],T).length,21);
  assert.equal(quarters(a,T+Q).length,0);
  a[6].q=null;assert.equal(quarters(a,T).length,0);
});
test('symmetric BTC warnings deduplicate across saved state',async()=>{
  for(const sign of [-1,1]){
    const f=fixture(sign);
    assert.equal((await runShock(f)).delivery,'sent');
    assert.match(f.sent[0],sign>0?/상승 경보/:/하락 경보/);
    await runShock({...f,state:JSON.parse(JSON.stringify(f.state))});
    assert.equal(f.sent.length,1);
    assert.equal(f.state.shock.open.length,1);
  }
});
test('market can trigger independently of BTC and reports matched breadth',async()=>{
  const f=fixture();
  f.snapshot.charts={};
  f.snapshot.market=Array.from({length:60},(_,i)=>({instId:'S'+i,last:100}));
  await runShock({...f,now:T-Q,snapshot:{...f.snapshot,at:T-Q}});
  for(const x of f.snapshot.market)x.last=98;
  for(let i=0;i<20;i++)f.snapshot.charts['S'+i+'USDT']={'5m':series()};
  const r=await runShock(f);
  assert.equal(r.market.down,60);assert.equal(r.delivery,'sent');
  assert.match(f.sent[0],/시장 60개 중 60개/);
  assert.match(f.sent[0],/동시 하락/);
});
test('quiet, stale, paper mode and failed reservation cannot send',async()=>{
  const f=fixture();
  await runShock({...f,mode:'paper'});
  await runShock({...f,now:T+Q});
  await runShock({...f,state:{quiet:{hour:Math.floor(T/3600000)}}});
  await assert.rejects(runShock({...f,state:{},save:async()=>{throw Error('storage');}}));
  assert.equal(f.sent.length,0);
});
test('ambiguous Telegram response does not cause an immediate duplicate',async()=>{
  const f=fixture();f.send=async()=>{throw Error('timeout');};
  assert.equal((await runShock(f)).delivery,'unconfirmed');
  assert.equal((await runShock(f)).delivery,'none');
});
test('paper starts after observation, counts adverse same-bar collision first and charges costs',async()=>{
  const f=fixture();await runShock(f);
  const p=f.state.shock.open[0];assert.equal(p.start,T+F);
  f.snapshot.charts.BTCUSDT['5m'].push({t:T,o:99,h:120,l:70,c:99,q:100},
    {t:T+F,o:99,h:102,l:90,c:101,q:100});
  f.now=T+2*F;f.snapshot.at=f.now;
  const r=await runShock(f);
  assert.equal(r.paper.closed,1);
  assert.equal(f.state.shock.closed[0].kind,'stop');
  assert.ok(r.paper.stats.breakShort.meanR< -1);
  assert.ok(r.paper.stats.breakShort.stressR<r.paper.stats.breakShort.meanR);
});
test('a missing fill bar is censored',async()=>{
  const f=fixture();await runShock(f);
  f.snapshot.charts.BTCUSDT['5m'].push({t:T+2*F,o:99,h:102,l:90,c:101,q:100});
  f.now=T+3*F;f.snapshot.at=f.now;
  assert.equal((await runShock(f)).paper.gap,1);
});
test('short continuation requires impulse, falling highs, quieter consolidation and renewed flow',()=>{
  const b=quarters(series(),T);
  for(const x of b.slice(-9,-5))Object.assign(x,{o:104,h:104,l:100,c:100,q:600});
  b.at(-2).h=100.2;
  b.at(-1).q=440;
  assert.equal(detect('SOLUSDT',b).kind,'continuation');
  b.at(-2).h=100.6;
  assert.equal(detect('SOLUSDT',b),null);
});
