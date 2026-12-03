// Backfill only existing observations that rotated out of the normal sample.
import {jsonRequest,RESTRICTED,waitMs} from '../service.mjs';
import {parseCandles} from '../opportunity/collect.mjs';
export async function followBars(previous,snapshot,now,fetcher=fetch){
  const bars={},F=300000;
  let retryAt=previous?.retryAt??0,calls=0;
  if(snapshot.limit||snapshot.backoffMs||now<retryAt)return {bars,retryAt,calls};
  const pending=[...(previous?.open??[])].sort((a,b)=>a.next-b.next);
  const checked=new Set();
  for(const p of pending){
    const symbol=p.symbol;
    if(checked.has(symbol)||!(/^[A-Z0-9]+USDT$/).test(symbol)||now-p.next<3*F)continue;
    if(snapshot.charts?.[symbol]?.['5m']?.some(b=>b.t===p.next))continue;
    if(calls>=3)break;
    checked.add(symbol);calls++;
    try{
      const id=symbol.slice(0,-4)+'-USDT-SWAP';
      const r=await jsonRequest('https://www.okx.com/api/v5/market/candles?instId='+id+'&bar=5m&limit=300',{timeoutMs:2500},fetcher);
      if(r.code==='50011'){retryAt=now+300000;break;}
      if(r.code==='0'&&Array.isArray(r.data))bars[symbol]=parseCandles(r.data,F).candles;
    }catch(e){
      if(RESTRICTED.includes(e.status)){retryAt=now+waitMs(e.status,e.retryAfter);break;}
    }
  }
  return {bars,retryAt,calls};
}
