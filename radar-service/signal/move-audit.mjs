// Observation only: compare market quote snapshots one hour apart with decisions
// recorded BEFORE the ending quote. Not a trade backtest or a claim of missed profit.
const M=60000, H=60*M, D=24*H;
const sym=id=>typeof id==='string'&&/^[A-Z0-9]+-USDT-SWAP$/.test(id)?id.replace('-USDT-SWAP','USDT'):null;
const price=x=>Number.isFinite(x)&&x>0;
export function marketQuotes(market){
  return Object.fromEntries((market??[]).filter(x=>sym(x.instId)&&price(x.last)).map(x=>[sym(x.instId),x.last]));
}
export function classifyMove(symbol,dir,history,start,end){
  const runs=history.filter(x=>x.at>=start&&x.at<end);
  const rows=runs.map(x=>x.audit?.rows?.[symbol]).filter(Boolean);
  const deliveries=runs.flatMap(x=>x.audit?.deliveries??[]).filter(x=>x.symbol===symbol&&x.direction===dir);
  if(deliveries.some(x=>x.outcome==='sent')) return {status:'entry-sent',stages:[],reasons:[]};
  if(deliveries.length) return {status:'delivery-unconfirmed',stages:[],reasons:deliveries.map(x=>x.outcome)};
  const stages=[...new Set(rows.map(x=>x.stage))];
  const reasons=[...new Set(rows.flatMap(x=>[x.reason,x.decisionReason,x.ema?.reason,...(x.unmet??[])].filter(y=>typeof y==='string')))].slice(0,12);
  const routes=rows.flatMap(x=>x.candidates??[]).filter(x=>x.direction===dir).map(x=>x.route);
  let status=routes.length?'candidate-not-confirmed':rows.some(x=>x.stage==='15m-evaluated')?'evaluated-no-confirmed-entry':rows.some(x=>x.stage==='15m-not-requested')?'15m-not-requested':rows.length?'data-unavailable':runs.some(x=>x.audit&&!x.incomplete)?'not-in-recorded-watch':'no-decision-record';
  return {status,stages,reasons,routes:[...new Set(routes)],runs:runs.length,skipped:[...new Set(runs.map(x=>x.skipped).filter(Boolean))]};
}
export function updateMoveAudit(previous,snapshot,result,now){
  const at=snapshot?.marketAt??snapshot?.at;
  if(!Number.isFinite(at)||at>now||now-at>15*M||!Array.isArray(snapshot.market))return null;
  const quotes=marketQuotes(snapshot.market);
  if(!Object.keys(quotes).length)return null;
  const old=previous??{};
  const history=(old.history??[]).filter(x=>x.at<=at&&at-x.at<=2*H);
  if(history.some(x=>x.at===at))return null;
  const rec={at,audit:result?.moveAudit??null,skipped:result?.skipped??(result?'none':'no-result'),incomplete:!!(result?.timedOut||result?.failed||result?.sendError||result?.saveError)};
  // Keep the quote timestamp separate from signal time: a later decision cannot
  // be attributed to an earlier quote. Missing decision time means unknown.
  rec.at=Number.isFinite(result?.moveAudit?.at)?result.moveAudit.at:now;
  rec.quoteAt=at;rec.quotes=quotes;
  if(history.some(x=>x.quoteAt===at))return null;
  const ref=history.filter(x=>Number.isFinite(x.quoteAt)&&Math.abs(at-x.quoteAt-H)<=7*M).sort((a,b)=>Math.abs(at-a.quoteAt-H)-Math.abs(at-b.quoteAt-H))[0];
  const hour=Math.floor(at/H), events=(old.events??[]).filter(x=>at-x.at<30*D);
  let report=null,lastHour=old.lastHour??null;
  if(ref&&lastHour!==hour){
    const moves=Object.entries(quotes).filter(([s])=>price(ref.quotes?.[s])).map(([symbol,p])=>({symbol,change:100*(p/ref.quotes[symbol]-1)}));
    const picks=moves.filter(x=>Math.abs(x.change)>=(x.symbol==='BTCUSDT'?1:3)).sort((a,b)=>Math.abs(b.change)-Math.abs(a.change));
    const btc=picks.find(x=>x.symbol==='BTCUSDT');
    const selected=[...(btc?[btc]:[]),...picks.filter(x=>x!==btc).slice(0,20)];
    const assessed=selected.map(x=>({...x,at,from:ref.quoteAt,direction:x.change>0?'LONG':'SHORT',...classifyMove(x.symbol,x.change>0?'LONG':'SHORT',history,ref.quoteAt,at)}));
    events.push(...assessed);
    const counts={};for(const x of assessed) counts[x.status]=(counts[x.status]??0)+1;
    report={at,from:ref.quoteAt,compared:moves.length,movers:picks.length,assessed:assessed.length,counts,events:assessed};
    lastHour=hour;
  }
  return {state:{history:[...history,rec].slice(-36),events:events.slice(-1600),lastHour},report};
}
