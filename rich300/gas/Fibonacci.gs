// F3/F7: separate from legacy ranking, feed and watch state. Klines are UTC start times.
const FIB_MS = 900000, FIB_NAMES = {F3:'3일 피보 공격형', F7:'7일 피보 스윙형'};
function fibFrames_(raw, now, days) {
  const end = Math.floor(now/FIB_MS)*FIB_MS;
  const bars = raw.filter(b=>b.t<end && b.t>=end-days*86400000).sort((a,b)=>a.t-b.t);
  if (bars.length!==96*days || !bars.every((b,i)=>b.t===end-(bars.length-i)*FIB_MS &&
    [b.o,b.h,b.l,b.c].every(v=>Number.isFinite(v)&&v>0) && b.h>=Math.max(b.o,b.c) && b.l<=Math.min(b.o,b.c))) return null;
  const hours=[];
  for(let i=0;i+3<bars.length;i++) if(bars[i].t%3600000===0){
    const a=bars.slice(i,i+4);
    hours.push({t:a[0].t,o:a[0].o,h:Math.max(...a.map(b=>b.h)),l:Math.min(...a.map(b=>b.l)),c:a[3].c});
  }
  return [bars,hours];
}
function fibAtr_(bars) {
  return bars.slice(-14).reduce((sum,b,i)=>{
    const prev=bars[bars.length-15+i].c;
    return sum+Math.max(b.h,prev)-Math.min(b.l,prev);
  },0)/14;
}
// Strict unique extrema with 2 (F3) or 4 (F7) completed bars each side. Reject ambiguous outside bars.
// Retain only unbroken levels and alternating legs >= 1.5 ATR, no extrapolated last leg.
function fibStructure_(bars, tf, radius=2) {
  const atr=fibAtr_(bars), pivots=[], levels=[], legs=[];
  for(let i=radius;i<bars.length-radius;i++){
    const b=bars[i], ns=bars.slice(i-radius,i).concat(bars.slice(i+1,i+radius+1));
    const high=ns.every(x=>x.h<b.h), low=ns.every(x=>x.l>b.l);
    if(high===low)continue;
    const p={i,tf,t:b.t,side:high?1:-1,value:high?b.h:b.l};
    if(!bars.slice(i+1).some(x=>high?x.h>b.h:x.l<b.l))levels.push(p);
    const last=pivots[pivots.length-1];
    if(last&&last.side===p.side){
      if((p.value-last.value)*p.side>=0)pivots[pivots.length-1]=p;
    }else pivots.push(p);
  }
  for(let i=1;i<pivots.length;i++){
    const a=pivots[i-1], b=pivots[i], s=b.side;
    if((b.value-a.value)*s<1.5*atr || !levels.includes(b))continue;
    if(bars.slice(a.i+1).some(x=>s===1?x.l<=a.value:x.h>=a.value))continue;
    legs.push({a,b,s,tf});
  }
  return {legs,levels,atr};
}
function fibPlan_(raw,now,days,entry,minRR=1.2) {
  const frames=fibFrames_(raw,now,days);
  if(!frames||!(entry>0&&Number.isFinite(entry)))return null;
  const radius=days===7?4:2;
  const m=fibStructure_(frames[0],'15m',radius), h=fibStructure_(frames[1],'1H',radius);
  // Closed 15m bars since the last full hour can already invalidate an hourly leg.
  const tail=frames[0].filter(b=>b.t>=Math.floor(now/3600000)*3600000);
  h.levels=h.levels.filter(p=>!tail.some(x=>p.side===1?x.h>p.value:x.l<p.value));
  h.legs=h.legs.filter(l=>h.levels.includes(l.b)&&!tail.some(x=>l.s===1?x.l<=l.a.value:x.h>=l.a.value));
  const tol=Math.min(entry*0.004,m.atr*0.3,h.atr*0.16);
  if(!(tol>0))return null;
  const plans=[];
  for(const s of [1,-1]){
    const matches=[];
    for(const leg of m.legs.concat(h.legs)){
      if(leg.s!==s||(entry-leg.a.value)*s<=0||(leg.b.value-entry)*s<=0)continue;
      // One vote per swing. Only intervals containing the live quote can contribute.
      const ratios=[0.382,0.5,0.618,0.786].map(r=>({r,v:leg.b.value+(leg.a.value-leg.b.value)*r}));
      const nearest=ratios.sort((a,b)=>Math.abs(entry-a.v)-Math.abs(entry-b.v))[0];
      if(Math.abs(entry-nearest.v)<=tol)matches.push({...leg,...nearest});
    }
    if(!matches.some(x=>x.tf==='1H')||!matches.some(x=>x.tf==='15m'))continue;
    const density=new Set(matches.map(x=>[x.a.value,x.b.value].join('/'))).size;
    if(density<2)continue;
    const lo=Math.max(...matches.map(x=>x.v-tol)),hi=Math.min(...matches.map(x=>x.v+tol));
    const levels=m.levels.concat(h.levels);
    const targets=levels.filter(p=>p.side===s&&(p.value-entry)*s>0).sort((a,b)=>(a.value-b.value)*s);
    const support=levels.filter(p=>p.side===-s&&(p.value-(s===1?lo:hi))*s<0).sort((a,b)=>(b.value-a.value)*s)[0];
    if(!support||!targets.length)continue;
    const first=targets[0],second=targets.find(p=>(p.value-first.value)*s>tol);
    if(!second)continue;
    const stop=support.value-s*0.2*m.atr, buffer=0.1*m.atr;
    const tp1=first.value-s*buffer,tp2=second.value-s*buffer;
    const cost=entry*0.0015, rr=((tp1-entry)*s-cost)/(Math.abs(entry-stop)+cost);
    if(!(stop>0&&tp1>0&&tp2>0&&rr>=minRR))continue;
    plans.push({strategy:'F'+days,dir:s===1?'LONG':'SHORT',lo,hi,density,entry,stop,tp1,tp2,rr,support,first,second,matches});
  }
  return plans.sort((a,b)=>b.density-a.density||b.rr-a.rr)[0]||null;
}
function fibPrice_(v){return v.toFixed(12).replace(/\.?0+$/,'');}
function fibHoursOpen_(now){return new Date(now+9*3600000).getUTCHours()>=6;}
// 신규 분석은 CoinGecko 가 보고한 Binance USDT 무기한 선물 상장 종목에만 한다(radar-service/binance-universe.mjs 와 같은 규칙).
// 확인 실패 시 마지막 정상 목록을 30분까지만 쓰고, 그 이후에는 빈 목록(신규 분석 중단)을 돌려준다. 기존 포지션 추적은 이 함수와 무관하다.
function fibBinanceSymbols_(doc,now){
  if(!doc||doc.name!=='Binance (Futures)'||!Array.isArray(doc.tickers))return null;
  const out={},bad={};
  doc.tickers.forEach(function(x){
    const t=Number(x.last_traded)*1000;
    if(typeof x.base!=='string'||!/^[A-Z0-9]{1,30}$/.test(x.base)||x.symbol!==x.base+'USDT'||x.target!=='USDT'||x.contract_type!=='perpetual'||x.expired_at!==null||typeof x.coin_id!=='string'||!x.coin_id||(x.rwa_id!=null)||!isFinite(t)||t>now+60000||now-t>3600000||!(Number(x.last)>0))return;
    if(out[x.symbol]&&out[x.symbol]!==x.coin_id)bad[x.symbol]=1;
    out[x.symbol]=x.coin_id;
  });
  Object.keys(bad).forEach(function(k){delete out[k];});
  if(out.BTCUSDT!=='bitcoin'||out.ETHUSDT!=='ethereum')return null;
  return Object.keys(out);
}
function fibBinanceScope_(now){
  const props=PropertiesService.getScriptProperties(),KEY='fib:binscope';
  let c=null;try{c=JSON.parse(props.getProperty(KEY)||'null');}catch(err){c=null;}
  const cached=c&&c.v===1&&typeof c.symbols==='string'&&c.symbols&&c.at<=now&&now-c.at<=1800000?c.symbols.split(','):null;
  if(cached&&now-c.at<900000)return cached;
  try{
    const r=UrlFetchApp.fetch('https://api.coingecko.com/api/v3/derivatives/exchanges/binance_futures?include_tickers=unexpired',{muteHttpExceptions:true});
    if(r.getResponseCode()===200){
      const syms=fibBinanceSymbols_(JSON.parse(r.getContentText()),now);
      if(syms&&syms.length){props.setProperty(KEY,JSON.stringify({v:1,at:now,symbols:syms.join(',')}));return syms;}
    }
  }catch(err){/* 확인 실패 → 아래에서 캐시 또는 빈 목록 */}
  return cached||[];
}
function fibUniverse_(now,scope) {
  const cache=CacheService.getScriptCache(),key='fib:crypto';
  let ids=JSON.parse(cache.get(key)||'null');
  if(!ids){
    const list=rich300WatchJson_(UrlFetchApp.fetch('https://www.okx.com/api/v5/public/instruments?instType=SWAP',{muteHttpExceptions:true}));
    if(!list||list.code!=='0')throw Error('instruments');
    ids=list.data.filter(x=>x.state==='live'&&String(x.instCategory)==='1'&&x.ctType==='linear'&&x.settleCcy==='USDT').map(x=>x.instId);
    if(ids.length)cache.put(key,JSON.stringify(ids),900);
  }
  const res=rich300WatchJson_(UrlFetchApp.fetch('https://www.okx.com/api/v5/market/tickers?instType=SWAP',{muteHttpExceptions:true}));
  if(!res||res.code!=='0')throw Error('tickers');
  const allow={};(scope||[]).forEach(function(k){allow[k]=1;});
  return res.data.filter(x=>ids.includes(x.instId)&&/^[A-Z0-9]{2,20}-USDT-SWAP$/.test(x.instId)&&allow[x.instId.replace('-USDT-SWAP','USDT')]===1&&Number(x.last)>0&&Number(x.volCcy24h)>0&&
    now-Number(x.ts)<90000&&Number(x.ts)<=Date.now()+2000)
    .sort((a,b)=>b.last*b.volCcy24h-a.last*a.volCcy24h).slice(0,40);
}
// Three pages for a cold start. Reuse closed history and refresh the tail once per 15m slot.
function fibHistory_(ticks,now) {
  const cache=CacheService.getScriptCache(),end=Math.floor(now/FIB_MS)*FIB_MS;
  const key=x=>'fib15v:'+x.instId, saved=cache.getAll(ticks.map(key)), result={};
  const jobs=[];
  for(const x of ticks){
    const a=saved[key(x)]?JSON.parse(saved[key(x)]):[];
    result[x.instId]=a;
    if(a.length===672&&a[a.length-1].t===end-FIB_MS)continue;
    const warm=a.length===672&&a[a.length-1].t>=end-96*FIB_MS;
    for(const n of warm?[0]:[0,299,599]){
      jobs.push({id:x.instId,url:'https://www.okx.com/api/v5/market/candles?instId='+x.instId+'&bar=15m&limit='+(warm?100:300)+(n?'&after='+(end-n*FIB_MS):'')});
    }
  }
  const start=Date.now();
  for(let i=0;i<jobs.length&&Date.now()-start<35000;i+=16){
    if(i)Utilities.sleep(1050);
    const batch=jobs.slice(i,i+16);
    const pages=UrlFetchApp.fetchAll(batch.map(j=>({url:j.url,muteHttpExceptions:true})));
    if(pages.some(r=>[403,429].includes(r.getResponseCode())))break;
    pages.forEach((r,k)=>{
      const json=rich300WatchJson_(r);
      if(!json||json.code!=='0')return;
      for(const b of json.data)if(b[8]==='1'&&+b[0]<end&&+b[0]>=end-672*FIB_MS){
        result[batch[k].id].push({t:+b[0],o:+b[1],h:+b[2],l:+b[3],c:+b[4],q:b[7]==null||b[7]===''?null:+b[7],v:b[5]==null||b[5]===''?null:+b[5]});
      }
    });
  }
  const updates={};
  for(const x of ticks){
    const a=Array.from(new Map(result[x.instId].map(b=>[b.t,b])).values()).sort((a,b)=>a.t-b.t).slice(-672);
    result[x.instId]=a;
    if(fibFrames_(a,now,7)&&jobs.some(j=>j.id===x.instId))updates[key(x)]=JSON.stringify(a);
  }
  if(Object.keys(updates).length)cache.putAll(updates,21600);
  return result;
}
// Reserve before Telegram, including ambiguous timeouts. Separate namespaces for both routes.
function fibReserve_(props,symbol,p,now){
  const key='fibZone:'+p.strategy+':'+symbol+':'+p.dir;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return false;
  try {
    const zones=JSON.parse(props.getProperty(key)||'[]').filter(z=>z[2]>now);
    if(zones.some(z=>z[0]<=p.hi&&z[1]>=p.lo))return false;
    const expiry=Math.max(...p.matches.map(x=>x.a.t))+(p.strategy==='F3'?3:7)*86400000;
    props.setProperty(key,JSON.stringify(zones.concat([[p.lo,p.hi,expiry]])));
    return true;
  }finally{lock.releaseLock();}
}
// Last closed 15m volume vs 20 prior closes. The forming bar never enters the baseline.
function fibConfirm_(p,bars) {
  if(!p||bars.length<21)return null;
  const a=bars.slice(-21), b=a[20], side=p.dir==='LONG'?1:-1;
  if(!a.every(x=>Number.isFinite(x.v)&&x.v>=0)||b.h<p.lo||b.l>p.hi)return null;
  const mean=a.slice(0,20).reduce((s,x)=>s+x.v,0)/20;
  const fast=p.strategy==='F3', threshold=fast?1.2:1.5;
  if(!(mean>0&&b.v>=threshold*mean))return null;
  // F3 reclaims the lower (short: upper) body edge on a live quote.
  // F7 requires a directional body and a close improving on the prior close.
  if(fast){
    if(side*(p.entry-(side===1?Math.min(b.o,b.c):Math.max(b.o,b.c)))<=0)return null;
  }else if(side*(b.c-b.o)<=0||side*(b.c-a[19].c)<=0)return null;
  const base=a.slice(0,20).reduce((s,x)=>s+x.q,0)/20;
  const amount=a.every(x=>Number.isFinite(x.q)&&x.q>=0)&&base>0?b.q/base:null;
  return {...p,amount,confirmed:b.c,prior:a[19].c,bodyEdge:side===1?Math.min(b.o,b.c):Math.max(b.o,b.c),volume:b.v/mean,threshold,reason:fast?'구간 가격 회복':side===1?'15분 확정 반등':'15분 확정 반락'};
}
function fibImage_(symbol,plans,raw,now) {
  const bars=raw.slice(-32),p=plans[0];
  if(bars.length!==32||!bars.every(b=>Number.isFinite(b.v)&&b.v>=0))throw Error('volume');
  const label=t=>new Date(t+32400000).toISOString().slice(11,16);
  const ma=bars.map((b,i)=>raw.slice(raw.length-52+i,raw.length-32+i).reduce((s,x)=>s+x.v,0)/20);
  return {labels:bars.map(b=>label(b.t)),chart:{fib:plans,bars,ma,symbol,dir:p.dir,time:label(now),
    price:p.entry,entry:p.entry,stop:p.stop,tp1:p.tp1,tp2:p.tp2,ema20:[],ema50:[]}};
}
// Keep ledger precision intact. Shorten only the text visible in Telegram.
function fibDisplay_(v){return fibPrice_(Number(v.toPrecision(8)));}
function fibEntryView_(p) {
  const ratios=tf=>Array.from(new Set(p.matches.filter(m=>m.tf===tf).map(m=>(100*m.r).toFixed(1)+'%'))).join('/');
  return {dir:p.dir,entry:p.entry,stop:p.stop,volRel:p.volume,costPct:0.15,
    t1:{price:p.tp1,structure:true,netPayoff:p.rr},t2:{price:p.tp2},
    ratios:'15분 '+ratios('15m')+' · 1시간 '+ratios('1H'),
    zone:'피보 중첩 '+fibDisplay_(p.lo)+' ~ '+fibDisplay_(p.hi)};
}
function fibCaption_(symbol,plans) {
  return plans.map((p,index)=>{
    const ev=fibEntryView_(p),target=p.dir==='LONG'?'저항':'지지';
    const caption=entryCaption(symbol,ev,FIB_NAMES[p.strategy],fibDisplay_,[
      '⚖️ 양쪽 비용 포함 손익비 1:'+p.rr.toFixed(2)+' · 가격 '+(Math.abs(p.tp1-p.entry)/Math.abs(p.stop-p.entry)).toFixed(2)+'R',
      '15m 중첩 접촉 · '+(p.strategy==='F3'?'몸통 경계 '+(p.bodyEdge?fibDisplay_(p.bodyEdge):'미확인')+' 회복(호가)':(p.prior?fibDisplay_(p.prior):'미확인')+' → 종가 '+(p.confirmed?fibDisplay_(p.confirmed):'미확인')),
      '직전 20봉 평균 대비 거래대금 '+(Number.isFinite(p.amount)?((p.amount-1)*100).toFixed(1)+'%':'미확인')+' · BTC '+(p.btc||'미확인'),
      '중첩 유지 시 '+(p.dir==='LONG'?'상승':'하락')+' · 1차 돌파 후 2차 검토',
      '손절 근거: '+p.support.tf+' '+(p.dir==='LONG'?'지지 ':'저항 ')+fibDisplay_(p.support.value)+' 이탈 · 손절가 도달 시 무효',
      '1차 근거: '+p.first.tf+' '+target+' '+fibDisplay_(p.first.value)+' 직전',
      '2차 근거: '+p.second.tf+' '+target+' '+fibDisplay_(p.second.value)+' 직전',
      '📈 '+p.reason+' · 거래량 ×'+p.volume.toFixed(2)+' (기준 ×'+p.threshold+')',
      '⚠️ 구간 내에서만 검토 · 추격 금지 · 주문 권고 아님'
    ],[],['📐 '+ev.ratios,ev.zone]);
    // Cost assumption and timing are identical for a combined notification.
    return index===0?caption:caption.split('\n').filter(line=>!/^🧭|^※|^⚠/.test(line)).join('\n');
  }).join('\n\n');
}
// A transport error may mean Telegram already accepted the photo.
function fibNotify_(env,chat,caption,keyboard,makeImage){
  let blob;
  try{blob=makeImage();}catch(err){blob=null;}
  const message=caption.slice(0,700);
  const r=env.http.call(blob?'sendPhoto':'sendMessage',{chat_id:chat,reply_markup:keyboard,
    ...(blob?{photo:blob,caption:message}:{text:message})});
  if(!(r&&r.status===200&&r.body&&r.body.ok&&r.body.result&&r.body.result.message_id))return {ok:false};
  return {ok:true,photo:!!blob,fallback:!blob,result:r.body.result};
}
function fibQuote_(symbol){
  const get=path=>{
    const r=UrlFetchApp.fetch('https://fapi.binance.com/fapi/v1/'+path,{muteHttpExceptions:true});
    return r.getResponseCode()===200?JSON.parse(r.getContentText()):null;
  };
  const info=get('exchangeInfo');
  if(!info){
    const res=UrlFetchApp.fetch('https://api.coingecko.com/api/v3/derivatives/exchanges/binance_futures?include_tickers=unexpired',{muteHttpExceptions:true});
    if(res.getResponseCode()!==200)return null;
    const doc=JSON.parse(res.getContentText()),symbols=fibBinanceSymbols_(doc,Date.now());
    if(!symbols||!symbols.includes(symbol))return null;
    const row=doc.tickers.find(v=>v.symbol===symbol&&v.base+'USDT'===symbol&&v.target==='USDT'&&v.contract_type==='perpetual'&&v.expired_at===null&&v.converted_volume&&Number(v.converted_volume.usd)>0);
    if(!row||!(Number(row.last)>0))return null;
    const last=Number(row.last);
    return {reference:true,bid:last,ask:last,at:Number(row.last_traded)*1000,tick:Math.pow(10,Math.floor(Math.log10(last))-8)};
  }
  const c=info&&info.symbols.find(v=>v.symbol===symbol&&v.contractType==='PERPETUAL'&&v.status==='TRADING'&&v.quoteAsset==='USDT');
  if(!c)return null;
  const q=get('ticker/bookTicker?symbol='+symbol);
  if(!q||q.symbol!==symbol)return null;
  return {bid:+q.bidPrice,ask:+q.askPrice,at:+q.time,tick:+c.filters.find(v=>v.filterType==='PRICE_FILTER').tickSize};
}
function fibVerified_(symbol,plans,bars,otherAt){
  const market=rich300WatchMarket_(symbol),q=fibQuote_(symbol),now=Date.now();
  if(!market.ok||!watchAssessMarket(market,now).ok||!q||!(q.tick>0&&q.bid>0&&q.ask>=q.bid)||
     ![q.at,otherAt].every((t,i)=>Number.isFinite(t)&&now-t<=(!i&&q.reference?300000:30000)&&now-t>=-5000))return [];
  const a=watchTrend(market.bars1h),b=watchTrend(market.bars4h);
  if([a.state,b.state].includes('unknown'))return [];
  const labels={up:'UP',down:'DOWN',flat:'FLAT'};
  const out=[];
  for(const p of plans){
    const s=splanSign(p.dir),mid=(q.bid+q.ask)/2;
    if(Math.abs(p.entry/mid-1)>.003)continue;
    if(wAgainst(a,p.dir)&&wAgainst(b,p.dir)){
      const prev=bars.slice(-21,-1),last=bars[bars.length-1];
      if(p.volume<1.5||!prev.every(x=>s*(last.c-(s>0?x.h:x.l))>0))continue;
    }
    const round=(v,d)=>Number(((d===0?Math.round:d>0?Math.ceil:Math.floor)(v/q.tick-d*1e-8)*q.tick).toPrecision(12));
    const entry=round(p.entry,0),stop=round(p.stop,s),tp1=round(p.tp1,-s),tp2=round(p.tp2,-s);
    if(entry<p.lo||entry>p.hi||(entry-stop)*s<=0||(tp2-tp1)*s<=0||(tp1-mid)*s<=0||(s>0?q.bid<=stop:q.ask>=stop))continue;
    const rr=sgyTargetNetR({dir:p.dir,stop,params:SPLAN,stages:[{execPrice:splanExec(p.dir,entry,SPLAN.entrySlipBps)}]},tp1);
    if(!(rr>=1.2))continue;
    const score=Math.min(100,40+10*p.density+Math.floor(10*p.volume));
    out.push({...p,entry,stop,tp1,tp2,rr,score,structure:'1H '+labels[a.state]+' / 4H '+labels[b.state],
      limit:(q.reference?'최근가 기준 · ':'')+((s>0?entry>=q.ask:entry<=q.bid)?'즉시 체결 가능':q.reference?'호가 확인 필요':'대기 지정가'),
      until:new Date(bars[bars.length-1].t+4*FIB_MS+32400000).toISOString().slice(11,16)});
  }
  return out;
}
function fibDeliver_(env,chat,symbol,plans,now,bars){
  if(!fibHoursOpen_(Date.now()))return 'held';
  const fresh=plans.filter(p=>fibReserve_(PropertiesService.getScriptProperties(),symbol,p,now));
  if(!fresh.length)return 'held';
  const signals=fresh.map(p=>({
    sid:p.strategy+'-'+symbol+'-'+now.toString(36),symbolId:symbol,signalAt:now,strategy:p.strategy,dir:p.dir,
    entry:fibPrice_(p.entry),stop:fibPrice_(p.stop),tp1:fibPrice_(p.tp1),tp2:fibPrice_(p.tp2),
    summary:FIB_NAMES[p.strategy]+' '+p.reason+' '+p.volume.toFixed(2)+'배 / '+p.threshold+'배 · '+fibPrice_(p.lo)+' ~ '+fibPrice_(p.hi)
  }));
  const keyboard={inline_keyboard:signals.map(s=>tgFibRow(s.sid))};
  const caption=symbol+' · 가상 검토 · 실제 체결 아님'+fresh.map(p=>'\n'+FIB_NAMES[p.strategy]+' '+p.dir+' · '+p.limit+' · 진입 '+fibDisplay_(p.entry)+' / 손절 '+fibDisplay_(p.stop)+' / TP '+fibDisplay_(p.tp1)+' / '+fibDisplay_(p.tp2)+' · '+p.rr.toFixed(2)+'R · '+p.until+' KST까지').join('');
  const report=fibNotify_(env,chat,caption,keyboard,()=>Utilities.newBlob(
    rich300ChartPng_(fibImage_(symbol,fresh,bars,now)),'image/png','fib.png'));
  if(!report.ok)return 'failed';
  for(const signal of signals)storeCreate(env.storeEnv(),'signal',signal,{actor:'fib'});
  return report.photo?'sent':'textOnly';
}
function fibScan_(live){
  const now=Date.now(),env=rich300TgEnv_(),pair=RICH300_ENGINE.tgPairedUser(env);
  const report={build:RICH300_BUILD,at:now,F3:0,F7:0,matched:0,textOnly:0,sent:0,held:0,failed:0};
  if(live&&(!fibHoursOpen_(now)||!pair||!rich300WatchCanSend_()))return {...report,blocked:true};
  const scope=fibBinanceScope_(now);
  if(!scope.length)return {...report,blocked:true,scope:'unverified'};   // Binance 선물 상장을 확인하지 못하면 신규 분석을 하지 않는다
  report.scope=scope.length;
  const ticks=fibUniverse_(now,scope),data=fibHistory_(ticks,now);
  report.tickers=ticks.length;
  for(const x of ticks){
    if(Date.now()-Number(x.ts)>90000||Math.floor(Date.now()/FIB_MS)!==Math.floor(now/FIB_MS))continue;
    const symbol=x.instId.replace('-USDT-SWAP','USDT'),bars=data[x.instId],plans=[];
    for(const days of [3,7]){
      if(!fibFrames_(bars,now,days))continue;
      report['F'+days]++;
      const p=fibConfirm_(fibPlan_(bars,now,days,+x.last),bars);
      if(p){
        const btc=data['BTC-USDT-SWAP'];
        if(btc&&btc.length>=5&&btc[btc.length-1].t===Math.floor(now/FIB_MS)*FIB_MS-FIB_MS&&btc[btc.length-5].t===btc[btc.length-1].t-4*FIB_MS){
          const diff=btc[btc.length-1].c/btc[btc.length-5].c-1;
          if(Number.isFinite(diff))p.btc='1H '+(diff*100).toFixed(2)+'% '+(!diff?'보합':(diff>0)===(p.dir==='LONG')?'동행':'역행 주의');
        }
        plans.push(p);
      }
    }
    report.matched+=plans.length;
    if(live&&plans.length){
      try{
        const verified=fibVerified_(symbol,plans,bars,Number(x.ts));
        if(!verified.length){report.held++;continue;}
        report[fibDeliver_(env,pair.chatId,symbol,verified,Date.now(),bars)]++;
      }
      catch(err){report.failed++;}
    }
  }
  return report;
}
function fibTick_(){
  if(rich300WatchMode_()!=='on'||rich300StrategyMode_()!=='on'||!fibHoursOpen_(Date.now()))return;
  let report;
  try{report=fibScan_(true);}catch(err){report={at:Date.now(),build:RICH300_BUILD,error:err.message==='tickers'?'tickers':'scan'};}
  PropertiesService.getScriptProperties().setProperty('fib:last',JSON.stringify(report));
  console.log(JSON.stringify(report));
}
