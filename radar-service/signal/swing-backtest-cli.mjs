// Public OKX only. No Telegram/account/order access.
import {writeFileSync} from 'node:fs';
import {jsonRequest} from '../service.mjs';
import {scanMarket} from '../universe.mjs';
import {parseCandles} from '../opportunity/collect.mjs';
import {H4} from '../opportunity/indicators.mjs';
import {D} from './swing.mjs';
import {backtestSwing} from './swing-backtest.mjs';
const BASE='https://www.okx.com/api/v5', pause=ms=>new Promise(r=>setTimeout(r,ms));
const end=Math.floor(Date.now()/D)*D,start=end-240*D,warm=start-100*D;
async function get(path){for(let n=0;;n++){try{const r=await jsonRequest(BASE+path);if(r.code!=='0'||!Array.isArray(r.data))throw Error('OKX '+r.code);await pause(250);return r.data;}catch(e){if(n>=3)throw e;await pause(1500*(n+1));}}}
async function load(id){
 let rows=[],after='';
 for(let n=0;n<30;n++){
  const p=await get('/market/history-candles?instId='+id+'&bar=4H&limit=100'+(after?'&after='+after:''));
  if(!p.length)break;const next=String(p.at(-1)[0]);if(after&&Number(next)>=Number(after))throw Error('pagination stalled');rows.push(...p);after=next;if(Number(after)<=warm)break;
 }
 const b=parseCandles(rows,H4).candles.filter(x=>x.t>=warm&&x.t+H4<=end);
 if(b[0]?.t!==warm||b.at(-1)?.t!==end-H4||b.some((x,i)=>i&&x.t-b[i-1].t!==H4))throw Error('incomplete 340-day series');
 return b;
}
const inst=await get('/public/instruments?instType=SWAP'),tick=await get('/market/tickers?instType=SWAP');
const ids=scanMarket({instruments:inst,tickers:tick}).eligible.filter(x=>x.instId!=='BTC-USDT-SWAP'&&x.turnover>=1e6).sort((a,b)=>b.turnover-a.turnover).slice(0,30).map(x=>x.instId);
const btc=await load('BTC-USDT-SWAP'),coins={},skipped=[];
for(const id of ids){try{coins[id]=await load(id);console.log('LOADED',id);}catch(e){skipped.push(id+': '+e.message);}}
if(Object.keys(coins).length<20)throw Error('insufficient complete symbols: '+skipped.join('; '));
const result={symbols:Object.keys(coins),skipped,...backtestSwing({coins,btc,start,end})};console.log(JSON.stringify(result,null,2));writeFileSync(process.argv[2]||'swing-backtest.json',JSON.stringify(result,null,2));
