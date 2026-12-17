import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,at} from '../signal/stx-check.mjs';
import {r9Decorate,r9Caption,verifiedPrice} from '../signal/rich300.mjs';
import {feedEntryOf} from '../signal/feed.mjs';
import {r9ParseSignal} from '../../rich300/lib/r9.mjs';
import {buildSignalSvg} from '../signal/chart.mjs';
import {quietHoursKst} from '../quiet.mjs';
test('verified LONG/SHORT: R9 callback, exact feed and photo price are canonical, one optional target',()=>{
 for(const dir of ['LONG','SHORT']){
  const {plan,m}=fixture({dir,quote:{tick:.000000001}});
  const p=r9Decorate({kind:'candidate',text:plan.summary,plain:plan.summary},'STXUSDT',plan.ev,{RADAR_RICH300_BUTTONS:'on'},{sid:plan.sid});
  const caption=r9Caption('COIN RADAR',p),r=r9ParseSignal(caption),f=feedEntryOf('STXUSDT',plan.ev,{now:at});
  assert.deepEqual([r.sid,r.entry,r.stop,r.tp1,r.tp2],[f.sid,f.entry,f.stop,f.ref1,f.ref2]);
  assert.equal(p.markup.inline_keyboard[0][0].callback_data,'r1:'+f.sid+':e');
  const svg=buildSignalSvg('STXUSDT',plan.ev,m,{reference:plan.ref});
  for(const price of [f.entry,f.stop,f.ref1])assert.ok(svg.includes(price));
 }
 assert.equal(verifiedPrice(123.123456789),'123.123456789');
 assert.equal(verifiedPrice(0.00000001),'0.00000001');
});
test('intraday box pilot holds far target without moving stop; weak confirmation held; distant TP2 omitted',()=>{
 for(const dir of ['LONG','SHORT']){
  assert.equal(fixture({dir,strategy:'ind-box',riskAtr:2,volume:81}).plan,null);
  assert.equal(fixture({dir,strategy:'ind-box',riskAtr:2,target:.202}).plan,null);
  const p=fixture({dir,strategy:'ind-box',riskAtr:2,second:{structure:true,price:dir==='LONG'?.202:.1754,source:'4H'}}).plan;
  assert.ok(p);
  assert.equal(p.ev.stop,dir==='LONG'?.1846:.1928);
  assert.equal(p.ev.t2,null);
 }
});
test('KST overnight boundary is exactly midnight through 05:59:59.999',()=>{
 for(const [h,expected] of [[14,false],[15,true],[20,true],[21,false]])assert.equal(quietHoursKst(Date.UTC(2026,11,16,h)),expected);
 assert.equal(quietHoursKst(Date.UTC(2026,11,16,21)-1),true);
});

import {btcHardConflict} from '../signal/btc-gate.mjs';
test('only confirmed BTC hard conflicts veto a new verified candidate; missing context is not called a BTC conflict',()=>{
 assert.equal(btcHardConflict({hard:['BTC 15분 역방향 구조 이탈']}),true);
 assert.equal(btcHardConflict({hard:['BTC 급등락 위험']}),true);
 assert.equal(btcHardConflict({hard:['BTC 1H·4H 동시 역행']}),false);
 assert.equal(btcHardConflict(null),false);
});
