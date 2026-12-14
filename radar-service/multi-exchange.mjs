// Public, read-only shadow market scan. No Telegram, order, position or legacy state writes.
import {scanMarket} from './universe.mjs';
const bases={okx:'https://www.okx.com/api/v5',binance:'https://fapi.binance.com/fapi/v1',bybit:'https://api.bybit.com/v5/market'};
const numeric=x=>x===null||x===undefined||x===''?NaN:Number(x);
const pos=x=>Number.isFinite(x)&&x>0;
const symbolOk=s=>typeof s==='string'&&/^[A-Z0-9]+USDT$/.test(s);
const list=x=>{if(!Array.isArray(x))throw Error('invalid list');return x;};
const venueRow=(venue,symbol,price,turnover,change,at)=>({venue,symbol,price,turnover,change: Number.isFinite(change)?change:null,at});
export function binanceRows(info,tickers,now){
 const t=new Map(list(tickers).map(x=>[x.symbol,x]));
 return list(info.symbols).flatMap(x=>{
  if(x.status!=='TRADING'||x.contractType!=='PERPETUAL'||x.quoteAsset!=='USDT'||x.marginAsset!=='USDT'||x.underlyingType!=='COIN'||!symbolOk(x.symbol)||x.symbol!==x.baseAsset+'USDT')return [];
  const k=t.get(x.symbol),p=numeric(k?.lastPrice),q=numeric(k?.quoteVolume),at=numeric(k?.closeTime);
  return pos(p)&&pos(q)&&Number.isFinite(at)&&at<=now+60000&&now-at<=180000?[venueRow('binance',x.symbol,p,q,numeric(k.priceChangePercent),at)]:[];
 });
}
export function bybitRows(info,tickers,at,now){
 if(!Number.isFinite(at)||at>now+60000||now-at>180000)throw Error('stale Bybit snapshot');
 const t=new Map(list(tickers).map(x=>[x.symbol,x]));
 return list(info).flatMap(x=>{
  if(x.status!=='Trading'||x.contractType!=='LinearPerpetual'||x.quoteCoin!=='USDT'||x.settleCoin!=='USDT'||!['','innovation'].includes(x.symbolType)||!symbolOk(x.symbol)||x.symbol!==x.baseCoin+'USDT')return [];
  const k=t.get(x.symbol),p=numeric(k?.lastPrice),q=numeric(k?.turnover24h);
  return pos(p)&&pos(q)?[venueRow('bybit',x.symbol,p,q,100*numeric(k.price24hPcnt),at)]:[];
 });
}
export function okxRows(info,tickers,now){
 const t=new Map(list(tickers).map(x=>[x.instId,x]));
 return scanMarket({instruments:list(info),tickers}).eligible.flatMap(x=>{
  const at=numeric(t.get(x.instId)?.ts);
  return Number.isFinite(at)&&at<=now+60000&&now-at<=180000?[venueRow('okx',x.name+'USDT',x.last,x.turnover,x.change24h,at)]:[];
 });
}
export async function request(venue,path,fetcher=fetch){
 const r=await fetcher(bases[venue]+path,{signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error(venue+' HTTP '+r.status);
 const j=await r.json();
 if(venue==='okx'&&j.code!=='0'||venue==='bybit'&&j.retCode!==0)throw Error(venue+' API error');
 return j;
}
export async function collectVenue(venue,fetcher=fetch,clock=Date.now){
 const get=p=>request(venue,p,fetcher);
 if(venue==='okx'){
  const [i,t]=await Promise.all([get('/public/instruments?instType=SWAP'),get('/market/tickers?instType=SWAP')]);
  return okxRows(i.data,t.data,clock());
 }
 if(venue==='binance'){
  const [i,t]=await Promise.all([get('/exchangeInfo'),get('/ticker/24hr')]);
  return binanceRows(i,t,clock());
 }
 if(venue!=='bybit')throw Error('unsupported venue');
 const ticker=get('/tickers?category=linear'); // attach rejection immediately
 const tickResult=ticker.then(value=>({value}),error=>({error}));
 let cursor='',rows=[],seen=new Set();
 for(let i=0;i<10;i++){
  const j=await get('/instruments-info?category=linear&status=Trading&limit=1000'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
  rows.push(...list(j.result?.list));cursor=j.result?.nextPageCursor||'';
  if(!cursor){const t=await tickResult;if(t.error)throw t.error;return bybitRows(rows,t.value.result?.list,numeric(t.value.time),clock());}
  if(seen.has(cursor))throw Error('repeated Bybit cursor');seen.add(cursor);
 }
 throw Error('Bybit pagination incomplete');
}
export function summarize(results){
 const groups=new Map(),counts={},errors={};
 for(const [venue,result] of Object.entries(results)){
  if(result.error){counts[venue]=null;errors[venue]=result.error;continue;}
  const unique=new Map(result.rows.map(r=>[r.symbol,r]));counts[venue]=unique.size;
  for(const r of unique.values()){
   if(!groups.has(r.symbol))groups.set(r.symbol,[]);
   groups.get(r.symbol).push(r);
  }
 }
 const all=[...groups].map(([symbol,rows])=>({symbol,venues:rows.map(r=>r.venue),rows,maxTurnover:Math.max(...rows.map(r=>r.turnover)),priceSpreadPct:rows.length>1?(Math.max(...rows.map(r=>r.price))/Math.min(...rows.map(r=>r.price))-1)*100:null}));
 // Exact symbols are tentative matches only, never assume token identity or multiplier equivalence.
 const common=all.filter(r=>r.venues.length>1);
 const eligible=all.filter(r=>r.maxTurnover>=1000000);
 const rank=a=>[...a].sort((x,y)=>y.maxTurnover-x.maxTurnover||x.symbol.localeCompare(y.symbol));
 const extra=eligible.filter(r=>!r.venues.includes('okx'));
 const complete=Object.values(counts).every(Number.isFinite), otherAvailable=Number.isFinite(counts.binance)||Number.isFinite(counts.bybit);
 return {counts,errors,complete,uniqueSymbols:all.length,commonSymbols:Object.values(counts).filter(Number.isFinite).length>=2?common.length:null,withoutOkx:counts.okx==null||!otherAvailable?null:all.filter(r=>!r.venues.includes('okx')).length,top:rank(eligible).slice(0,20),outsideOkx:counts.okx==null?[]:rank(extra).slice(0,20),identity:'exact symbol only; not verified asset identity; no entry signals'};
}
export async function scanExchanges(fetcher=fetch,clock=Date.now){
 const pairs=await Promise.all(Object.keys(bases).map(async venue=>{
  try{const rows=await collectVenue(venue,fetcher,clock);if(!rows.some(r=>r.symbol==='BTCUSDT'))throw Error('BTC missing or stale');return [venue,{rows}];}
  catch(e){return [venue,{error:String(e.message).slice(0,120)}];}
 }));
 return summarize(Object.fromEntries(pairs));
}
