import test from 'node:test';
import assert from 'node:assert/strict';
import {spotComparison,recentTradeFlow} from '../multi-exchange-extra.mjs';
const now=1700000000000;
test('spot turnover is quote currency; swap turnover explicitly approximate; stale missing returns null',()=>{
 const spot={last:'100',volCcy24h:'2000000',ts:now},swap={price:101,turnover:4000000,at:now};
 const r=spotComparison(spot,swap,now);
 assert.equal(r.spotToSwapTurnover,.5);assert.ok(Math.abs(r.swapPremiumPct-1)<1e-9);
 assert.equal(spotComparison({...spot,ts:now-180001},swap,now),null);
 assert.equal(spotComparison(null,swap,now),null);
});
test('recent taker flow deduplicates and excludes stale, wrong instruments and unknown sides',()=>{
 const r=(id,side,sz,ts=now,instId='BTC-USDT-SWAP')=>({instId,tradeId:id,side,sz:String(sz),ts:String(ts)});
 const rows=[r('1','buy',3),r('1','buy',3),r('2','sell',1),r('3','buy',100,now-180001),r('4','buy',100,now,'ETH-USDT-SWAP'),r('5','bad',100)];
 const d=recentTradeFlow(rows,'BTC-USDT-SWAP',now);assert.equal(d.trades,2);assert.equal(d.netContracts,2);assert.equal(d.buyShare,.75);assert.match(d.scope,/not continuous CVD/);
 assert.equal(recentTradeFlow([],'BTC-USDT-SWAP',now),null);
});
