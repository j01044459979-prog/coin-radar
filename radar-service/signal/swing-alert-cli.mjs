// Isolated public-data scan; output only. Sender runs separately after duplicate reservation.
import {readFileSync,writeFileSync} from 'node:fs';
import {jsonRequest} from '../service.mjs';
import {scanMarket} from '../universe.mjs';
import {parseCandles} from '../opportunity/collect.mjs';
import {swingSignals} from './swing.mjs';
import {H4,MAX_AGE,qualifiedCohorts,forwardCohorts,selectSwingCandidates,swingAlertText} from './swing-alert.mjs';
const [reportPath,outPath]=process.argv.slice(2), mode=process.env.RADAR_SWING_MODE||'gated';
if(!['gated','forward'].includes(mode))throw Error('Invalid RADAR_SWING_MODE');
const report=mode==='gated'?JSON.parse(readFileSync(reportPath,'utf8')):null, started=Date.now(),slot=Math.floor(started/H4)*H4;
const write=rows=>writeFileSync(outPath,JSON.stringify({slot,rows}));
const cohorts=mode==='forward'?forwardCohorts():qualifiedCohorts(report,started);
if(started-slot>MAX_AGE){write([]);console.log('Stale swing slot');process.exit(0);}
if(!Object.keys(cohorts).length){write([]);console.log('No qualified cohorts');process.exit(0);}
const base='https://www.okx.com/api/v5', pause=ms=>new Promise(r=>setTimeout(r,ms));
async function get(p){const r=await jsonRequest(base+p,{timeoutMs:10000});if(r.code!=='0'||!Array.isArray(r.data))throw Error('OKX data unavailable');await pause(150);return r.data;}
async function candles(id){
 let rows=[],after='';
 for(let j=0;j<7;j++){
  const page=await get('/market/history-candles?instId='+id+'&bar=4H&limit=100'+(after?'&after='+after:''));
  if(!page.length)break;const next=String(page.at(-1)[0]);if(after&&Number(next)>=Number(after))throw Error('pagination stalled');rows.push(...page);after=next;
  if(rows.length>=600)break;
 }
 return parseCandles(rows,H4).candles.filter(x=>x.t+H4<=slot).slice(-600);
}
const btc=await candles('BTC-USDT-SWAP');
if(btc.at(-1)?.t+H4!==slot||btc.length<360){write([]);process.exit(0);}
const instruments=await get('/public/instruments?instType=SWAP'),tickers=await get('/market/tickers?instType=SWAP');
const eligible=scanMarket({instruments,tickers}).eligible.filter(x=>x.turnover>=1e6&&(mode==='forward'||report.symbols.includes(x.instId))).sort((a,b)=>b.turnover-a.turnover).slice(0,30);
const found=[];let errors=0;
for(const x of eligible){
 if(Date.now()-slot>MAX_AGE)break;
 try{const b=await candles(x.instId);for(const signal of swingSignals({coin:b,btc,at:slot}))if(cohorts[signal.strategy+':'+signal.dir])found.push({symbol:x.instId,signal,bars:b.slice(-48)});}
 catch{errors++;}
}
if(errors>Math.max(2,eligible.length*.2)){write([]);console.log('Excessive data errors');process.exit(0);}
const fresh=await get('/market/tickers?instType=SWAP'),prices=new Map(fresh.map(x=>[x.instId,x]));
const now=Date.now(), rows=selectSwingCandidates(found.map(x=>({...x,price:Number(prices.get(x.symbol)?.last),priceAt:Number(prices.get(x.symbol)?.ts)})),cohorts,now);
write(rows.map(x=>({symbol:x.symbol,signal:x.signal,bars:x.bars,text:swingAlertText(x)})));
console.log('Swing mode:',mode,'cohorts:',Object.keys(cohorts).join(','),'raw candidates:',found.length,'selected:',rows.length);
