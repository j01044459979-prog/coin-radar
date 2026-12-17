// Historical entry/stop, synthetic candles and target. Never writes trading state.
import {verifyEntry} from './verified.mjs';
import {buildSignalSvg} from './chart.mjs';
import {renderPng} from '../chart.mjs';
import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export const at=Date.UTC(2026,11,15,13);
export function fixture({dir='LONG',adds=[],opposed=false,volume=200,missing=false,quote={},target=.196,second=null,strategy='ind-squeeze',riskAtr=4.1}={}){
 const sign=dir==='LONG'?1:-1,entry=.1887,price=p=>Number((entry+sign*(p-entry)).toFixed(6));
 const bars=ms=>Array.from({length:60},(_,i)=>{
  const point=k=>entry-sign*((59-k)*.000065+(k===59?0:.001+(.00072*Math.sin(k*.52)+.00031*Math.cos(k*1.53))*Math.min(1,(59-k)/12)));
  const c=ms===900000?point(i):entry-(59-i)*.0001*sign*(opposed?-1:1);
  const o=ms===900000?point(i-1):c-.00002*sign;
  return {o,c,l:Math.min(o,c)-.00015,h:Math.max(o,c)+.00012,v:i===59?volume:100,t:Math.floor(at/ms)*ms-(60-i)*ms};
 });
 const m=bars(900000);
 const ev={status:'CANDIDATE',strategy,dir,score:60,entry,stop:price(.1846),riskAbs:.0041,riskAtr,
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
