import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMarket,marketSummary,discoverMarket} from '../aggregate-market.mjs';
const now=Date.UTC(2026,11,14),at=new Date(now).toISOString();
const row=(id='btc-bitcoin',symbol='BTC',extra={})=>({id,symbol,last_updated:at,quotes:{USD:{price:100,market_cap:2000000,volume_24h:1000000,percent_change_24h:2,...extra}}});
test('market rows validate time, retain distinct asset IDs and compute turnover not acceleration',()=>{
 const rows=normalizeMarket([row(),row('different','BTC'),row('bad','X',{market_cap:0}),{...row('old'),last_updated:new Date(now-3600001).toISOString()}],'coinpaprika',now);
 assert.equal(rows.length,2);const s=marketSummary(rows);assert.equal(s.duplicateTickerCount,1);assert.equal(s.liquidAssets,2);assert.equal(s.turnover[0].turnoverRatio,.5);
});
test('keyless provider works without CoinGecko and never assumes ticker identity',async()=>{
 const r=await discoverMarket({clock:()=>now,fetcher:async(url,options)=>{assert.match(url,/api.coinpaprika.com/);assert.deepEqual(options.headers,{});return {ok:true,json:async()=>[row()]};}});
 assert.equal(r.source,'coinpaprika');assert.equal(r.validAssets,1);assert.equal(r.errors.coingecko,'not configured');
});
test('configured CoinGecko failure falls back without exposing key',async()=>{
 const r=await discoverMarket({clock:()=>now,geckoKey:'test-key',fetcher:async(url,options)=>{if(url.includes('coingecko')){assert.equal(options.headers['x-cg-demo-api-key'],'test-key');return {ok:false,status:429};}return {ok:true,json:async()=>[row()]};}});
 assert.equal(r.source,'coinpaprika');assert.equal(r.errors.coingecko,'HTTP 429');
});
test('failed providers do not fabricate zero assets',async()=>{
 const r=await discoverMarket({clock:()=>now,fetcher:async()=>({ok:false,status:403})});
 assert.equal(r.source,null);assert.equal(r.validAssets,undefined);
});
