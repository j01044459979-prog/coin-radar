// Binance USD-M crypto perpetual universe, from CoinGecko's derivatives exchange endpoint.
const num=x=>x==null||x===''?NaN:Number(x);
export function eligibleContracts(doc,now){
 if(doc?.name!=='Binance (Futures)'||!Array.isArray(doc.tickers))throw Error('invalid venue');
 const out=new Map(),ambiguous=new Set();
 for(const x of doc.tickers){
  const t=num(x.last_traded)*1000;
  if(typeof x.base!=='string'||! /^[A-Z0-9]{1,30}$/.test(x.base)||x.symbol!==x.base+'USDT'||x.target!=='USDT'||x.contract_type!=='perpetual'||x.expired_at!==null||typeof x.coin_id!=='string'||!x.coin_id||x.rwa_id!=null||!Number.isFinite(t)||t>now+60000||now-t>60*60000||!(num(x.last)>0))continue;
  if(out.has(x.symbol)&&out.get(x.symbol).coinId!==x.coin_id)ambiguous.add(x.symbol);
  out.set(x.symbol,{symbol:x.symbol,coinId:x.coin_id,at:t,price:num(x.last),change:num(x.h24_percentage_change),volume:num(x.converted_volume?.usd),funding:num(x.funding_rate),oi:num(x.open_interest_usd)});
 }
 for(const s of ambiguous)out.delete(s);
 if(out.get('BTCUSDT')?.coinId!=='bitcoin'||out.get('ETHUSDT')?.coinId!=='ethereum')throw Error('missing fresh BTC/ETH baseline');
 return [...out.values()];
}
export function summarizeContracts(rows){
 const liquid=rows.filter(x=>Number.isFinite(x.volume)&&x.volume>=1000000&&Number.isFinite(x.change));
 const rank=(f)=>[...liquid].sort((a,b)=>f(b)-f(a)).slice(0,20);
 return {eligibleContracts:rows.length,liquidContracts:liquid.length,gainers:rank(x=>x.change),losers:rank(x=>-x.change),contracts:rows,scope:'CoinGecko-reported fresh Binance crypto USDT perpetual contracts; not a direct exchange trading-status check'};
}
export async function discoverBinance({fetcher=fetch,clock=Date.now,key=''}={}){
 try{
  const r=await fetcher('https://api.coingecko.com/api/v3/derivatives/exchanges/binance_futures?include_tickers=unexpired',{headers:key?{'x-cg-demo-api-key':key}:{},signal:AbortSignal.timeout(12000),redirect:'error'});
  if(!r.ok)return {source:null,error:'HTTP '+r.status};
  return {source:'coingecko-binance-futures',...summarizeContracts(eligibleContracts(await r.json(),clock()))};
 }catch{return {source:null,error:'unavailable or unverifiable'};}
}
