// Public smoke test using synthetic reference levels, not a real position or recommendation.
import {portableMarket,previewSnapshot} from './follow.mjs';
const markets=new Map();
for(const symbol of ['BTCUSDT','ETHUSDT'])markets.set(symbol,await portableMarket(symbol));
const now=Date.now(),positions=[];
for(const [symbol,m] of markets){
 if(!m.ok){console.log(symbol+' public data unavailable');continue;}
 const entry=m.price,dir=symbol==='BTCUSDT'?'LONG':'SHORT',sign=dir==='LONG'?1:-1;
 positions.push({status:'open',confirmed:true,enteredAt:now-7200000,signal:{sid:'SMOKE-'+symbol,symbolId:symbol,strategy:'S',dir,entry:String(entry),stop:String(entry*(1-sign*.02)),tp1:String(entry*(1+sign*.03)),tp2:String(entry*(1+sign*.04))}});
}
const result=await previewSnapshot({version:1,exportedAt:now,positions},{market:async s=>markets.get(s)});
for(const p of result.positions)console.log(JSON.stringify({synthetic:true,sid:p.sid,status:p.status,report:typeof p.report==='string',chart:Boolean(p.image)}));
if(result.positions.length!==2||result.positions.some(p=>p.status!=='preview'||!p.report))process.exitCode=1;
