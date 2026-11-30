import test from 'node:test';
import assert from 'node:assert/strict';
import { briefingSlot, briefingPicks, buildBriefing, briefingSymbols, sendBriefing } from '../signal/top5-briefing.mjs';
import { expandedWatchlist } from '../signal/step.mjs';
const now=Date.UTC(2026,10,29,21,7), env={RADAR_TOP5_BRIEFING:'on'};
function row(symbol,score=75,patch={}) {
  return {symbol,price:100,priceAt:now-60000,candleAt:now-120000,high:101,low:95,swingLow:97,swingHigh:102,volume:1.8,oi15:1,funding:.01,
    mtf:{'15m':{dir:'UP'},'1H':{dir:'UP',support:[98],resistance:[104]},'4H':{dir:'UP'}},
    candidate:{dir:'LONG',score,blockers:[],dist:{level:101,atrUnits:.5},parts:{mtf:{note:'trend aligned'},structure:{note:'near level'}},risk:{points:1}},...patch};
}
test('KST four hour windows and local date boundary',()=>{
  for(const h of [6,12,17,23]){const d=Date.UTC(2026,10,29,h-9,35);assert.equal(briefingSlot(d).hour,h);assert.equal(briefingSlot(d).key,'2026-11-29-'+String(h).padStart(2,'0'));}
  assert.equal(briefingSlot(Date.UTC(2026,10,29,20,59)),null);
  assert.equal(briefingSlot(now).key,'2026-11-30-06');
});
test('select max five unique qualifying candidates; no padding or stale data',()=>{
  const a=row('AAAUSDT',90);
  const input=[a,a,row('BBBUSDT',80),row('CCCUSDT',75),row('DDDUSDT',70),row('EEEUSDT',60),row('FFFUSDT',56),
    row('LOWUSDT',54),row('STALEUSDT',100,{priceAt:now-700000}),row('BLOCKUSDT',100,{candidate:{...a.candidate,blockers:['bad']}}),
    row('CONFLICTUSDT',100,{candidate:{...a.candidate,mtfConflict:true}})];
  assert.deepEqual(briefingPicks(input,now).map(p=>p.row.symbol),['AAAUSDT','BBBUSDT','CCCUSDT','DDDUSDT','EEEUSDT']);
  assert.equal(briefingPicks([row('LOWUSDT',54)],now).length,0);
});
test('brief has real evidence, reference levels, watch-only wording, and changed list',()=>{
  const a=row('AAAUSDT'), b=row('BTCUSDT',10);
  const m=buildBriefing([a,b],now,briefingSlot(now),[{symbol:'OLDUSDT',dir:'LONG'}]);
  assert.equal(m.items.length,1);assert.equal(m.items[0].support,98);assert.equal(m.items[0].resistance,101);
  for(const s of ['06:00 KST','1/5','1.80','OLDUSDT','관찰용','조건 충족 종목 부족'])assert.ok(m.text.includes(s),s);
  assert.ok(m.text.length<4000);
});
test('one attempted slot, durable before send, no repeat or quiet override',async()=>{
  const state={}, sent=[], saves=[];
  const args={state,snapshot:{rows:[row('AAAUSDT')],at:now},now,env,save:async s=>saves.push(structuredClone(s)),send:async s=>sent.push(s)};
  assert.equal((await sendBriefing({...args,quiet:true})).skipped,'off-or-not-due');
  assert.equal((await sendBriefing(args)).status,'sent');
  assert.equal(saves[0].top5Briefing.status,'attempted');
  assert.equal((await sendBriefing(args)).skipped,'already-attempted');assert.equal(sent.length,1);
  assert.deepEqual(briefingSymbols(state,now,env),['AAAUSDT']);
  assert.deepEqual(briefingSymbols(state,now+9*3600000,env),[]);
  assert.deepEqual(briefingSymbols(state,now,{}),[]);
  assert.deepEqual(expandedWatchlist(state,{coins:{ZZZUSDT:{status:'active'}}},now,null,['YYYUSDT'],5,false,env).slice(0,2),['ZZZUSDT','AAAUSDT']);
});
test('save failure prevents send, ambiguous delivery is not retried',async()=>{
  const state={}, args={state,snapshot:{rows:[row('AAAUSDT')],at:now},now,env,send:async()=>{throw Error('timeout');}};
  assert.equal((await sendBriefing({...args,save:async()=>{throw Error('disk');}})).skipped,'save-failed');
  assert.equal((await sendBriefing({...args,save:async()=>{}})).status,'delivery-unconfirmed');
  assert.equal((await sendBriefing({...args,save:async()=>{}})).skipped,'already-attempted');
});

test('focus: TOP5 remains internal and supplies scan priority without sending',async()=>{
  const state={}, sent=[], saves=[];
  const args={state,snapshot:{rows:[row('AAAUSDT')],at:now},now,env,save:async s=>saves.push(structuredClone(s)),send:async s=>sent.push(s),silent:true};
  assert.equal((await sendBriefing(args)).status,'internal-only');
  assert.equal(sent.length,0);assert.equal(saves[0].top5Briefing.status,'internal-only');
  assert.deepEqual(briefingSymbols(state,now,env),['AAAUSDT']);
  assert.equal((await sendBriefing(args)).skipped,'already-attempted');
});
