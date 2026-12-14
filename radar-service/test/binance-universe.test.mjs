import test from 'node:test';
import assert from 'node:assert/strict';
import {eligibleContracts,discoverBinance,summarizeContracts} from '../binance-universe.mjs';
const now=Date.UTC(2026,11,14);
const ticker=(base,coin_id,extra={})=>({base,symbol:base+'USDT',target:'USDT',coin_id,rwa_id:null,contract_type:'perpetual',expired_at:null,last_traded:now/1000,last:10,h24_percentage_change:2,converted_volume:{usd:'2000000'},...extra});
const btc=ticker('BTC','bitcoin'),eth=ticker('ETH','ethereum');
const doc=(...rows)=>({name:'Binance (Futures)',tickers:[btc,eth,...rows]});
test('only fresh crypto perpetual USDT contracts with known asset identity',()=>{
 const rows=eligibleContracts(doc(ticker('SOL','solana'),ticker('STALE','stale',{last_traded:now/1000-3601}),ticker('SPOT','spot',{contract_type:'spot'}),ticker('COIN','coin',{target:'USD'}),ticker('EXP','exp',{expired_at:now/1000+1000}),ticker('AAPL',null,{rwa_id:'apple'}),ticker('UNKNOWN',null),ticker('DUP','one'),ticker('DUP','two')),now);
 assert.deepEqual(rows.map(x=>x.symbol),['BTCUSDT','ETHUSDT','SOLUSDT']);
 assert.equal(summarizeContracts(rows).liquidContracts,3);
});
test('reject wrong venue, missing or stale benchmark',()=>{
 assert.throws(()=>eligibleContracts({name:'Bybit',tickers:[btc,eth]},now));
 assert.throws(()=>eligibleContracts({name:'Binance (Futures)',tickers:[btc]},now));
});
test('provider failure blocks discovery rather than reverting to unrestricted coins',async()=>{
 const r=await discoverBinance({clock:()=>now,fetcher:async()=>({ok:false,status:401})});
 assert.equal(r.source,null);assert.equal(r.eligibleContracts,undefined);
});
test('public or configured demo source is queried only at derivatives exchange endpoint',async()=>{
 const r=await discoverBinance({key:'test',clock:()=>now,fetcher:async(url,o)=>{assert.match(url,/derivatives\/exchanges\/binance_futures/);assert.equal(o.headers['x-cg-demo-api-key'],'test');return {ok:true,json:async()=>doc()};}});
 assert.equal(r.eligibleContracts,2);
});
