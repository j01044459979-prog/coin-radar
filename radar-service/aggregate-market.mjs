// Independent personal-use market discovery; no trade signals and no asset identity assumptions.
const n=x=>x===null||x===undefined||x===''?NaN:Number(x);
const positive=x=>Number.isFinite(x)&&x>0;
export function normalizeMarket(rows,source,now){
 if(!Array.isArray(rows))throw Error('invalid market response');
 const result=new Map();
 for(const x of rows){
  const q=source==='coinpaprika'?x.quotes?.USD:x;
  const at=Date.parse(x.last_updated),price=n(source==='coinpaprika'?q?.price:q?.current_price),cap=n(q?.market_cap),volume=n(source==='coinpaprika'?q?.volume_24h:q?.total_volume),change=n(source==='coinpaprika'?q?.percent_change_24h:q?.price_change_percentage_24h);
  if(typeof x.id!=='string'||!x.id||typeof x.symbol!=='string'||!x.symbol||!positive(price)||!positive(cap)||!positive(volume)||!Number.isFinite(change)||!Number.isFinite(at)||at>now+60000||now-at>60*60000)continue;
  result.set(x.id,{id:x.id,symbol:x.symbol.toUpperCase(),price,cap,volume,change,at,turnoverRatio:volume/cap});
 }
 return [...result.values()];
}
export function marketSummary(rows){
 const liquid=rows.filter(x=>x.cap>=1000000&&x.volume>=1000000);
 const sort=(a,fn)=>[...a].sort((x,y)=>fn(y)-fn(x)||x.id.localeCompare(y.id)).slice(0,20);
 const symbols=new Map();
 for(const x of rows)symbols.set(x.symbol,(symbols.get(x.symbol)||0)+1);
 // Aggregate counts for public CI; do not publish raw provider data or user-specific watchlists.
 return {validAssets:rows.length,liquidAssets:liquid.length,duplicateTickerCount:[...symbols.values()].filter(x=>x>1).length,up:liquid.filter(x=>x.change>0).length,down:liquid.filter(x=>x.change<0).length,
  gainers:sort(liquid,x=>x.change),losers:sort(liquid,x=>-x.change),turnover:sort(liquid,x=>x.turnoverRatio),disclaimer:'24h volume / market cap is turnover, not volume acceleration or a trading signal'};
}
async function json(url,fetcher,headers={}){
 const r=await fetcher(url,{headers,signal:AbortSignal.timeout(12000),redirect:'error'});
 if(!r.ok)throw Error('HTTP '+r.status);return r.json();
}
export async function discoverMarket({fetcher=fetch,clock=Date.now,geckoKey=''}={}){
 const errors={};
 if(geckoKey){
  try{
   const rows=[];
   for(let page=1;page<=4;page++){
    const v=await json('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page='+page,fetcher,{'x-cg-demo-api-key':geckoKey});
    if(!Array.isArray(v))throw Error('invalid page');
    rows.push(...v);if(v.length<250)break;
   }
   const normalized=normalizeMarket(rows,'coingecko',clock());
   if(!normalized.some(x=>x.id==='bitcoin'))throw Error('BTC missing or stale');
   return {source:'coingecko',errors,...marketSummary(normalized)};
  }catch(e){errors.coingecko=/^HTTP \d+$/.test(e.message)?e.message:'unavailable';}
 }else errors.coingecko='not configured';
 try{
  const data=await json('https://api.coinpaprika.com/v1/tickers?quotes=USD',fetcher);
  const rows=normalizeMarket(data,'coinpaprika',clock());
  if(!rows.some(x=>x.id==='btc-bitcoin'))throw Error('BTC missing or stale');
  return {source:'coinpaprika',errors,...marketSummary(rows)};
 }catch(e){errors.coinpaprika=/^HTTP \d+$/.test(e.message)?e.message:'unavailable';return {source:null,errors};}
}
