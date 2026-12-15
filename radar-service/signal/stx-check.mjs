// Historical entry/stop, synthetic candles and target. Never writes trading state.
import {verifyEntry} from './verified.mjs';
import {buildSignalSvg} from './chart.mjs';
import {renderPng} from '../chart.mjs';
import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export const at=Date.UTC(2026,11,15,13);
export function fixture({dir='LONG',adds=[],opposed=false,volume=200,missing=false,quote={},target=.196,second=null}={}){
 const sign=dir==='LONG'?1:-1,entry=.1887,price=p=>Number((entry+sign*(p-entry)).toFixed(6));
 const bars=ms=>Array.from({length:60},(_,i)=>{
  const c=entry-(59-i)*.0001*sign*(opposed&&ms>900000?-1:1);
  const o=c-.00002*sign;
  return {o,c,l:Math.min(o,c)-.00004,h:Math.max(o,c)+.00004,v:i===59?volume:100,t:Math.floor(at/ms)*ms-(60-i)*ms};
 });
 const m=bars(900000);
 const ev={status:'CANDIDATE',strategy:'ind-squeeze',dir,score:60,entry,stop:price(.1846),riskAbs:.0041,riskAtr:4.1,
  t1:{structure:true,price:price(target),source:'4H 스윙 고점 (가상)'},t2:second,
  triggerCloseT:at,triggerT:at-900000,validUntil:at+2700000,volRel:volume/100,
  evidence:['15분 압축 상단 돌파 후 종가 확인'],stopReason:'1H 압축 구간 하단 이탈'};
 const q={symbol:'STXUSDT',status:'TRADING',contractType:'PERPETUAL',bid:.1886,ask:.1888,other:entry,time:at,otherAt:at,tick:.0001,...quote};
 const plan=verifyEntry(q.symbol,ev,adds,m,missing?[]:bars(3600000),bars(14400000),q,at);
 return {plan,m};
}
export function stxSvg(){
 const {plan,m}=fixture();
 return buildSignalSvg('STXUSDT',plan.ev,m,{reference:plan.ref,test:true});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const png=await renderPng(stxSvg(),1080);
 writeFileSync(process.argv[2],png);
}
