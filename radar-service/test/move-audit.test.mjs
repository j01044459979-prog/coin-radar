import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyMove,updateMoveAudit } from '../signal/move-audit.mjs';
const M=60000,H=60*M,t=100*H;
const snapshot=(at,p)=>({marketAt:at,market:[{instId:'BTC-USDT-SWAP',last:p}]});
const result=(at,stage,deliveries=[])=>({moveAudit:{at,rows:{BTCUSDT:{stage,unmet:['trend']}},deliveries}});
test('only confirmed matching-direction delivery inside interval counts',()=>{
 const d=(at,direction,outcome)=>({at,audit:{rows:{},deliveries:[{symbol:'BTCUSDT',direction,outcome}]}});
 assert.equal(classifyMove('BTCUSDT','LONG',[d(t,'SHORT','sent'),d(t+H,'LONG','sent')],t,t+H).status,'not-in-recorded-watch');
 assert.equal(classifyMove('BTCUSDT','LONG',[d(t,'LONG','assumed')],t,t+H).status,'delivery-unconfirmed');
 assert.equal(classifyMove('BTCUSDT','LONG',[d(t,'LONG','sent')],t,t+H).status,'entry-sent');
});
test('records hour-gated BTC move without using ending decision',()=>{
 const a=updateMoveAudit(null,snapshot(t,100),result(t,'15m-not-requested'),t);
 const b=updateMoveAudit(a.state,snapshot(t+H,102),result(t+H,'15m-evaluated',[{symbol:'BTCUSDT',direction:'LONG',outcome:'sent'}]),t+H);
 assert.equal(b.report.events[0].status,'15m-not-requested');
 assert.equal(b.report.events[0].change.toFixed(1),'2.0');
 assert.equal(updateMoveAudit(b.state,snapshot(t+H,102),null,t+H),null);
});
test('missing and incomplete runs remain distinct from watch exclusion',()=>{
 assert.equal(classifyMove('BTCUSDT','LONG',[{at:t,skipped:'time-budget'}],t,t+H).status,'no-decision-record');
 assert.equal(classifyMove('BTCUSDT','LONG',[{at:t,incomplete:true,audit:{rows:{}}}],t,t+H).status,'no-decision-record');
 assert.equal(updateMoveAudit(null,snapshot(t,100),null,t+20*M),null);
});
test('no fabricated move without a nearby reference',()=>{
 const a=updateMoveAudit(null,snapshot(t,100),null,t);
 const b=updateMoveAudit(a.state,snapshot(t+40*M,110),null,t+40*M);
 assert.equal(b.report,null);
});
