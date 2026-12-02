import test from 'node:test';
import assert from 'node:assert/strict';
import {applyBtcFilter} from '../analysis.mjs';
import {enrich} from '../enrich.mjs';
import {scoreRow,blockers} from '../scoring.mjs';
const row={symbol:'AAAUSDT',direction:'LONG',strong:true,trend:'상승',price:100,level:100,high:100,low:95,atr:2,atrPct:2,volume:2,oi15:1,funding:0.01};
const btc={symbol:'BTCUSDT',change15:-2};const opts={btcDirection:false};
test('production reference mode preserves coin-only strong condition and ranking regardless of BTC',()=>{
 assert.equal(applyBtcFilter([row,btc])[0].strong,false);
 for(const b of [btc,{...btc,change15:2},null]){
  assert.equal(applyBtcFilter(b?[row,b]:[row],opts)[0].strong,true);
  assert.deepEqual(blockers(row,'LONG',b,opts),[]);
  assert.deepEqual(scoreRow(row,'LONG',null,b,opts),scoreRow(row,'LONG',null,null,opts));
 }
 const e=enrich(applyBtcFilter([row,btc],opts),{},opts)[0];assert.equal(e.candidate.blockers.length,0);assert.equal(e.candidate.parts.btc,undefined);
});
