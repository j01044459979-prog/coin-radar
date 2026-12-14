// Shared eligibility cache for new market analysis; fail closed on unavailable evidence.
import {discoverBinance} from './binance-universe.mjs';
const REFRESH=15*60000,MAX_AGE=30*60000,QUOTE_AGE=60*60000;
const isSymbol=s=>typeof s==='string'&&/^[A-Z0-9]{1,30}USDT$/.test(s);
export function readScope(cache,now){
 if(!cache||cache.v!==1||!Number.isFinite(cache.at)||cache.at>now||now-cache.at>MAX_AGE||!Array.isArray(cache.rows))return new Set();
 const set=new Set(cache.rows.filter(x=>isSymbol(x?.symbol)&&Number.isFinite(x.at)&&x.at<=now+60000&&now-x.at<=QUOTE_AGE).map(x=>x.symbol));
 return set.has('BTCUSDT')&&set.has('ETHUSDT')?set:new Set();
}
export async function refreshScope(state,{clock=Date.now,discover=discoverBinance,log=console.log}={}){
 const now=clock(),old=readScope(state.binanceScope,now);
 if(old.size&&now-state.binanceScope.at<REFRESH)return old;
 if(Number.isFinite(state.binanceScopeAttempt)&&now>=state.binanceScopeAttempt&&now-state.binanceScopeAttempt<5*60000)return old;
 state.binanceScopeAttempt=now;
 try{
  const r=await discover();
  if(r.source&&Array.isArray(r.contracts)){
   const cache={v:1,at:clock(),rows:r.contracts.map(x=>({symbol:x.symbol,at:x.at}))};
   const scope=readScope(cache,clock());
   if(scope.size){state.binanceScope=cache;log('BINANCE-SCOPE '+JSON.stringify({status:'fresh',eligible:scope.size}));return scope;}
  }
 }catch{}
 const scope=readScope(state.binanceScope,clock());
 log('BINANCE-SCOPE '+JSON.stringify({status:scope.size?'cached':'unavailable',eligible:scope.size}));
 return scope;
}
export const scopeAllows=(scope,symbol)=>scope==null||scope.has(symbol);
export const scopeInst=(scope,id)=>scopeAllows(scope,String(id).replace(/-USDT-SWAP$/,'USDT'));
export function restrictMarket(market,scope){
 if(scope==null)return market;
 const reasons=new Map(market.reasons);
 const eligible=market.eligible.filter(e=>{if(scopeInst(scope,e.instId))return true;reasons.set(e.instId,'Binance USDT perpetual unverified');return false;});
 return {...market,eligible,reasons};
}
// Only existing confirmed signal and paper positions may be rechecked outside new-analysis scope.
export function trackedSymbols(sg,paper){
 const out=new Set();
 for(const book of [sg?.coins,sg?.emaCoins,paper?.coins,paper?.emaCoins])
  for(const [s,c] of Object.entries(book??{}))if(c?.status==='active')out.add(s);
 for(const p of paper?.open??[])if(isSymbol(p?.symbol))out.add(p.symbol);
 return out;
}
