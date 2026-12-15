import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {makeBundle} from '../deploy/make-bundle.mjs';
import {fibResults} from '../lib/siglog.mjs';
import {pnlComputeAll} from '../lib/pnl.mjs';
const f={LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})}};
vm.runInNewContext(makeBundle().files['Code.gs'],f);
const now=Date.UTC(2026,11,14,3);
function path(seed){
  let price=100;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  return Array.from({length:672},(_,i)=>{
    const o=price,c=price+=rand()*2-1;
    return {t:now-(672-i)*900000,o,c,l:Math.min(o,c)-rand()/2,h:Math.max(o,c)+rand()/2};
  });
}
const plan=(seed,d,a=path(seed))=>f.fibPlan_(a,now,d,path(seed).at(-1).c);
test('independent long, short, overlapping signals and net gate',()=>{
  for(const [seed,d,dir] of [[53,3,'LONG'],[54,3,'SHORT'],[35,7,'LONG'],[95,7,'SHORT']]){
    const p=plan(seed,d);
    assert.equal(p.dir,dir);
    assert.equal(plan(seed,10-d),null);
    assert.ok(p.lo<=p.entry&&p.hi>=p.entry&&p.density>=2);
    assert.equal(new Set(p.matches.map(x=>x.tf)).size,2);
    const cost=p.entry*.0015;
    assert.equal(p.rr,(Math.abs(p.tp1-p.entry)-cost)/(Math.abs(p.stop-p.entry)+cost));
    assert.equal(f.fibPlan_(path(seed),now,d,p.entry,p.rr+.001),null);
    assert.ok((p.tp2-p.tp1)*(p.tp1-p.entry)>0);
  }
  for(const [seed,d] of [[53,3],[54,3],[35,7],[95,7]]){
    const p=plan(seed,d),txt=f.fibCaption_('BTCUSDT',[{...p,volume:2,threshold:d===3?1.2:1.5,reason:'확정'}]);
    assert.ok(txt.includes('진입 검토 '+p.dir+' | BTC'));
    assert.match(txt,/15분 .*% · 1시간 .*%\n피보 중첩/);
    assert.match(txt,/손절 기준 .*−[0-9.]+%\n🎯 1차 .*\(\+[0-9.]+%\) · 2차 .*\(\+[0-9.]+%\)/);
    assert.match(txt,/양쪽 비용 포함 손익비.*1차 근거.*2차 근거/s);
  }

});
test('no current/future bars, stale, incomplete, invalid and ambiguous data rejected',()=>{
  const a=path(35);
  assert.deepEqual(plan(35,7,[...a,{t:now,h:1e6,l:0},{t:now+900000}]),plan(35,7));
  for(const b of [a.slice(1),a.slice(0,-1),[...a.slice(1),a[1]],a.map(x=>({...x,l:0}))])assert.equal(plan(35,7,b),null);
  assert.equal(f.fibStructure_(a.map(x=>({...x,h:200,l:1})),'15m').legs.length,0);
});
test('same zone suppressed independently, expiration and quiet hours',()=>{
  const m=new Map(),props={getProperty:k=>m.get(k),setProperty:(k,v)=>m.set(k,v)};
  for(const d of [3,7]){
    const p=plan(284,d);
    assert.ok(f.fibReserve_(props,'BTCUSDT',p,now));
    assert.ok(!f.fibReserve_(props,'BTCUSDT',p,now+300000));
    assert.ok(f.fibReserve_(props,'BTCUSDT',p,now+8*86400000));
  }
  for(const hour of [0,5,6,23])assert.equal(f.fibHoursOpen_(Date.UTC(2026,11,14,hour-9)),hour>=6);
});
test('realized net from linked fills only, no fabricated stats for empty cohort',()=>{
  const sid='F3-BTCUSDT-a',sig={sid,strategy:'F3',dir:'LONG',tp1:'103',stop:'98'};
  const fills=['entry','close'].map((kind,i)=>({sid,kind,dir:'LONG',origin:'real',fillId:'fill'+i,at:now+i,qty:'1',price:i?'104':'100',fee:{state:'entered',amount:'0.1'}}));
  const result=()=>fibResults([sig],pnlComputeAll(fills,{}),new Map([[sid,fills]]));
  const [a,b]=result();
  assert.equal(a.meanR,'1.90R');assert.equal(a.target,'100.0%');assert.equal(a.stop,'0.0%');assert.equal(b.win,'—');
  delete fills[1].fee;assert.equal(result()[0].priced,0);
});
test('production scan pages, distinct callbacks, delivery records and replay isolation',()=>{
 const rows=combined(),price=rows.at(-1).c,cache=new Map(),props=new Map(),sent=[],saved=[];
 const ctx={...f,Date:class extends Date{static now(){return now;}}};
 const kv={getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)};
 const tick={instId:'BTC-USDT-SWAP',ts:now,last:price,volCcy24h:100};
 const cgDoc=()=>({name:'Binance (Futures)',tickers:[['BTC','bitcoin'],['ETH','ethereum']].map(([b,id])=>({base:b,symbol:b+'USDT',target:'USDT',contract_type:'perpetual',expired_at:null,coin_id:id,rwa_id:null,last_traded:now/1000,last:100}))}),cg=()=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify(cgDoc())});
 const env={storeEnv:()=>({}),http:{call:(method,p)=>{sent.push(p);return {status:200,body:{ok:true,result:{message_id:1}}};}}};
 const trend=(ms)=>Array.from({length:60},(_,i)=>({t:now-(60-i)*ms,c:price}));
 Object.assign(f,{fibQuote_:()=>({bid:price-.001,ask:price+.001,at:now,tick:.000001}),
  rich300WatchMarket_:()=>({ok:true,price,priceAt:now,bars1h:trend(3600000),bars4h:trend(14400000),bars15m:rows}),Utilities:{newBlob:b=>Buffer.from(b)},Date:ctx.Date,CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v),getAll:()=>Object.fromEntries(cache),putAll:o=>Object.entries(o).forEach(([k,v])=>cache.set(k,v))})},
  PropertiesService:{getScriptProperties:()=>kv},rich300TgEnv_:()=>env,rich300WatchCanSend_:()=>true,
  rich300WatchJson_:r=>({code:'0',data:r}),storeCreate:(se,kind,s)=>saved.push(s),UrlFetchApp:{
    fetch:url=>url.includes('coingecko')?cg():url.includes('instruments')?[{...tick,state:'live',instCategory:'1',ctType:'linear',settleCcy:'USDT'}]:[tick],
    fetchAll:jobs=>jobs.map(j=>{
      const u=new URL(j.url),after=Number(u.searchParams.get('after'))||now;
      const page=rows.filter(b=>b.t<after).slice(-300).map(b=>[b.t,b.o,b.h,b.l,b.c,b.v,0,0,'1']);
      return Object.assign(page,{getResponseCode:()=>200});
    })}});
 f.RICH300_ENGINE.tgPairedUser=()=>({chatId:1});
 assert.equal(f.fibScan_(true).sent,1);
 assert.equal(f.fibScan_(true).held,1);
 assert.deepEqual(saved.map(s=>s.strategy),['F3','F7']);
 assert.equal(sent.length,1);
 assert.equal(sent[0].photo.readUInt32BE(16),1080);assert.equal(sent[0].photo.readUInt32BE(20),1680);
 assert.match(sent[0].caption,/3일 피보.*7일 피보/s);
 saved.forEach((s,i)=>assert.equal(sent[0].reply_markup.inline_keyboard[i][0].callback_data,'r1:'+saved[i].sid+':e'));
});
function combined(){
 const a=path(284).map(b=>({...b,v:100}));
 const b=a.at(-1); b.o=b.c-.01;b.l=Math.min(b.l,b.o);a.at(-2).c=b.o;a.at(-2).l=Math.min(a.at(-2).l,b.o);b.v=150;
 return a;
}
test('volume boundaries exclude trigger and require recovery at touched zone',()=>{
 const bars=combined(),b=bars.at(-1);
 for(const [d,min] of [[3,120],[7,150]]){
  const p=plan(284,d,bars);
  b.v=min;assert.equal(f.fibConfirm_(p,bars).volume,min/100);
  b.v=min-.001;assert.equal(f.fibConfirm_(p,bars),null);
  b.v=min;assert.equal(f.fibConfirm_({...p,lo:b.h+1},bars),null);
  assert.equal(f.fibConfirm_({...p,dir:'SHORT'},bars),null);
  const mirror=bars.map(x=>({...x,o:200-x.o,h:200-x.l,l:200-x.h,c:200-x.c}));
  assert.ok(f.fibConfirm_({...p,dir:'SHORT',entry:200-p.entry,lo:200-p.hi,hi:200-p.lo},mirror));
  b.v=null;assert.equal(f.fibConfirm_(p,bars),null);
 }
});
test('generation failure sends one short fallback, unknown delivery never duplicates',()=>{
 const calls=[],env={http:{call:(m,p)=>{calls.push(m);return {status:200,body:{ok:true,result:{message_id:42}}}}}};
 let count=0;
 const r=f.fibNotify_(env,1,'test',{},()=>{if(++count===1)throw Error();return 'png'});
 assert.deepEqual(calls,['sendMessage']);assert.ok(!r.photo&&r.fallback);
 calls.length=0;env.http.call=m=>{calls.push(m);return {status:500}};
 assert.equal(f.fibNotify_(env,1,'test',{},()=>1).ok,false);
 assert.deepEqual(calls,['sendPhoto']);
});
test('oversized Fibonacci detail keeps one photo with buttons',()=>{
 const calls=[],env={http:{call:(method,p)=>{calls.push([method,p]);return {status:200,body:{ok:true,result:{message_id:4}}};}}};
 const caption='CHIP SHORT\n'+'근거'.repeat(620);
 const result=f.fibNotify_(env,1,caption,{inline_keyboard:[[{}]]},()=>[1]);
 assert.ok(result.ok&&result.photo);
 assert.deepEqual(calls.map(c=>c[0]),['sendPhoto']);
 assert.ok(calls[0][1].caption.length<=700);
 assert.equal(calls[0][1].reply_markup.inline_keyboard.length,1);
});

test('Binance 선물 필터: 목록에 없는 종목·확인 실패는 신규 분석 안 함, 마지막 정상 목록은 30분만 사용',()=>{
 const props=new Map(),kv={getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)};let mode='ok';
 const doc=(extra=[])=>({name:'Binance (Futures)',tickers:[['BTC','bitcoin'],['ETH','ethereum'],...extra].map(([b,id])=>({base:b,symbol:b+'USDT',target:'USDT',contract_type:'perpetual',expired_at:null,coin_id:id,rwa_id:null,last_traded:now/1000,last:1}))});
 Object.assign(f,{PropertiesService:{getScriptProperties:()=>kv},UrlFetchApp:{fetch:()=>mode==='fail'?{getResponseCode:()=>429,getContentText:()=>'{}'}:mode==='throw'?(()=>{throw Error('net');})():{getResponseCode:()=>200,getContentText:()=>JSON.stringify(doc([['SOL','solana']]))}}});
 assert.deepEqual([...f.fibBinanceScope_(now)].sort(),['BTCUSDT','ETHUSDT','SOLUSDT']);
 mode='fail';assert.deepEqual([...f.fibBinanceScope_(now+20*60000)].sort(),['BTCUSDT','ETHUSDT','SOLUSDT']);   // 20분: 마지막 정상 목록
 assert.equal(f.fibBinanceScope_(now+31*60000).length,0);mode='throw';assert.equal(f.fibBinanceScope_(now+31*60000).length,0);   // 30분 초과: 신규 분석 중단
 assert.equal(f.fibBinanceSymbols_({name:'Binance (Futures)',tickers:[]},now),null);                      // BTC/ETH 기준 없음
 assert.equal(f.fibBinanceSymbols_({name:'Other',tickers:doc().tickers},now),null);
 const d=doc([['SPOT','x']]);d.tickers.at(-1).contract_type='spot';d.tickers.push({...doc([['OLD','old']]).tickers.at(-1),last_traded:(now-2*3600000)/1000},{...doc([['DUP','a']]).tickers.at(-1)},{...doc([['DUP','b']]).tickers.at(-1)});
 assert.deepEqual([...f.fibBinanceSymbols_(d,now)].sort(),['BTCUSDT','ETHUSDT']);                              // 현물·오래된·모호한 심볼 제외
 const ticks=[{instId:'BTC-USDT-SWAP',ts:now,last:1,volCcy24h:1},{instId:'XYZ-USDT-SWAP',ts:now,last:1,volCcy24h:1}];
 const ids=['BTC-USDT-SWAP','XYZ-USDT-SWAP'],cache=new Map();
 Object.assign(f,{CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v)})},rich300WatchJson_:r=>({code:'0',data:r}),UrlFetchApp:{fetch:u=>u.includes('instruments')?ids.map(i=>({instId:i,state:'live',instCategory:'1',ctType:'linear',settleCcy:'USDT'})):ticks}});
 assert.deepEqual(f.fibUniverse_(now,['BTCUSDT']).map(x=>x.instId),['BTC-USDT-SWAP']);
 assert.equal(f.fibUniverse_(now,[]).length,0);
});
