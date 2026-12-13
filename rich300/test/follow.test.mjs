import test from 'node:test';
import assert from 'node:assert/strict';
import { memEnv } from './helpers/memenv.mjs';
import { storeInit, storeCreate, storeList } from '../lib/store.mjs';
import { followStart, followRead, followChoice, followKeyboard, followTick, followReport, followImageData, followAssess, followLevels, followDetailedPlan, followVolumeDecision, FOLLOW_HOUR_MS, FOLLOW_REPORT_INTERVAL_MS } from '../lib/follow.mjs';
import { dayStartMs } from '../lib/time.mjs';

const NOW = dayStartMs('2026-11-05') + 12 * 3600000 + 12 * 60000;
const AT = NOW - FOLLOW_REPORT_INTERVAL_MS - 60000;
const SIG = { sid:'SG-ONDO-S-123', strategy:'S', symbolId:'ONDOUSDT', dir:'SHORT', signalAt: AT - 600000, entry:'1', stop:'1.1', tp1:'0.9', tp2:'0.8' };
const candle = (t,c) => ({t,o:c,h:c*1.002,l:c*0.998,c,v:100});
function market(now=NOW, price=.98) {
  const hour0 = Math.floor(now / 3600000) * 3600000 - 3600000;
  const four0 = Math.floor(now / (4*3600000)) * (4*3600000) - 4*3600000;
  const m150 = Math.floor(now / 900000) * 900000 - 900000;
  return {ok:true,source:'OKX',price,priceAt:now-60000,
    bars1h:Array.from({length:60},(_,i)=>candle(hour0-(59-i)*3600000, 1.2-.003*i)),
    bars4h:Array.from({length:60},(_,i)=>candle(four0-(59-i)*4*3600000, 1.3-.004*i)),
    bars15m:Array.from({length:60},(_,i)=>candle(m150-(59-i)*900000,1.04-.001*i)) };
}
function setup(){
  const m=memEnv();storeInit(m.env);
  storeCreate(m.env,'signal',SIG,{actor:'test'});
  storeCreate(m.env,'response',{sid:SIG.sid,choice:'entered',at:AT},{actor:'test'});
  const map=new Map(),calls=[];let t=NOW;
  const kv={get:k=>map.has(k)?map.get(k):null,put:(k,v)=>map.set(k,String(v)),del:k=>map.delete(k)};
  const env={now:()=>t,mode:()=> 'on',storeEnv:()=>m.env,kv,market:()=>market(t),send:(msg,sid)=>{calls.push({msg,sid});return {ok:true}}};
  return {m,map,calls,kv,env,setNow:v=>{t=v}};
}
test('최초 진입 확인부터 2시간 뒤 첫 보고, 5분 재실행은 중복 전송하지 않는다',()=>{
  const x=setup(),r=followStart(x.kv,SIG.sid,AT);
  assert.equal(FOLLOW_REPORT_INTERVAL_MS,2*FOLLOW_HOUR_MS);
  assert.equal(r.status,'added');assert.equal(followStart(x.kv,SIG.sid,AT).status,'duplicate');
  x.setNow(AT+FOLLOW_REPORT_INTERVAL_MS-1);
  assert.equal(followTick(x.env).sent,0); // first regular report must not arrive early
  x.setNow(NOW);
  let out=followTick(x.env);assert.equal(out.sent,1);assert.equal(x.calls.length,1);
  assert.match(x.calls[0].msg,/포지션 관리 · 2시간 점검/);
  assert.match(x.calls[0].msg,/4H 추세·1H 눌림/);assert.match(x.calls[0].msg,/실제 체결 미확인/);
  assert.match(x.calls[0].msg,/손절/);assert.match(x.calls[0].msg,/TP1/);
  assert.equal(storeList(x.m.env,'fill').length,0); // fake Telegram entry != exchange execution
  x.setNow(NOW+5*60000);out=followTick(x.env);assert.equal(out.sent,0);assert.equal(x.calls.length,1);
  x.setNow(NOW+FOLLOW_HOUR_MS+5000);out=followTick(x.env);assert.equal(out.sent,0);assert.equal(x.calls.length,1);
  x.setNow(NOW+FOLLOW_REPORT_INTERVAL_MS+5000);out=followTick(x.env);assert.equal(out.sent,1);assert.equal(x.calls.length,2);
});
test('유지 중을 눌러도 2시간 주기 유지, 정리했어는 완전히 중단, 이전 버튼으로 재활성화 불가',()=>{
  const x=setup();followStart(x.kv,SIG.sid,AT);followTick(x.env);
  assert.equal(followChoice(x.kv,SIG.sid,'keep',NOW+1000).status,'kept');
  assert.equal(followRead(x.kv,SIG.sid).confirmedAt,NOW+1000);
  assert.equal(followChoice(x.kv,SIG.sid,'close',NOW+2000).status,'closed');
  assert.equal(followChoice(x.kv,SIG.sid,'keep',NOW+3000).status,'already-closed');
  x.setNow(NOW+5*FOLLOW_HOUR_MS);assert.equal(followTick(x.env).sent,0);assert.equal(x.calls.length,1);
});
test('모드는 기본 차단, 미리보기는 상태·전송을 변경하지 않고 시세가 오래됐으면 분석하지 않는다',()=>{
  const x=setup();followStart(x.kv,SIG.sid,AT);
  const before=x.map.size;
  x.env.mode=()=> 'off';assert.equal(followTick(x.env).status,'off');assert.equal(x.calls.length,0);
  x.env.mode=()=> 'preview';let o=followTick(x.env);assert.equal(o.due,1);assert.equal(o.sent,0);assert.equal(x.map.size,before);
  x.env.mode=()=> 'on';x.env.market=()=>({...market(NOW),priceAt:NOW-20*60000});
  o=followTick(x.env);assert.equal(o.stale,1);assert.equal(o.sent,0);
});
test('초기 상태가 없는 과거 버튼·미진입 신호는 후속 분석하지 않고, 실제 청산이 기록되면 중단한다',()=>{
  const x=setup();assert.equal(followTick(x.env).sent,0);assert.equal(x.calls.length,0);
  followStart(x.kv,SIG.sid,AT);
  const fee={state:'entered',amount:'0'},funding={state:'entered',amount:'0'};
  storeCreate(x.m.env,'fill',{origin:'real',fillId:'e1',sid:SIG.sid,kind:'entry',dir:'SHORT',at:AT,price:'1',qty:'10',margin:'10',leverage:'1',fee,funding},{actor:'test'});
  storeCreate(x.m.env,'fill',{origin:'real',fillId:'c1',sid:SIG.sid,kind:'close',dir:'SHORT',at:AT+1000,price:'0.95',qty:'10',fee,funding},{actor:'test'});
  const out=followTick(x.env);assert.equal(out.closed,1);assert.equal(out.sent,0);
  assert.equal(followRead(x.kv,SIG.sid).status,'closed');
});
test('2시간 리포트는 SHORT 손절가 이탈을 먼저 알리고 실제 손익을 주장하지 않는다',()=>{
  const text=followReport({signal:SIG,market:market(NOW,1.13),now:NOW,enteredAt:AT});
  assert.match(text,/손절 기준 이탈/);assert.match(text,/실제 손익 아님/);
  assert.match(text,/진입 응답/);assert.match(text,/현재 공개 시세/);
});
test('버튼 callback_data는 64바이트 이하, 저장은 기존 텔레그램 KV를 쓴다',()=>{
  const kb=followKeyboard(SIG.sid);assert.deepEqual(kb.inline_keyboard[0].map(x=>x.text),['유지 중','정리했어']);
  assert.deepEqual(kb.inline_keyboard[0].map(x=>x.callback_data),['h1:SG-ONDO-S-123:k','h1:SG-ONDO-S-123:c']);
  assert.ok(kb.inline_keyboard[0].every(x=>Buffer.byteLength(x.callback_data)<=64));
  assert.equal(followKeyboard('hello world'),null);
});


test('행동형 리포트는 R, 손절·익절까지 거리, 다음 확정봉 조건, 체결 미확인을 함께 표시한다',()=>{
  const msg=followReport({signal:SIG,market:market(NOW,.98),now:NOW,enteredAt:AT});
  for (const key of [/판단:/,/R \(최초 손절폭 기준\)/,/손절 기준/,/현재가에서/,/남은 거리/,/확인된 15분봉/,/지금 판단과 대응/,/다음 점검:/,/자동 주문·청산 없음/,/실제 Binance 체결 아님/]) assert.match(msg,key);
  assert.match(msg,/\+0\.20R/);assert.match(msg,/추세 유지/);
  assert.ok(msg.length < 3601);
});

test('SHORT과 LONG 손절 위험·TP 도달을 양방향에서 구분하고 거래소 체결로 착각하지 않는다',()=>{
  const S=p=>followAssess({signal:SIG,market:market(NOW,p),now:NOW});
  assert.equal(S(1.11).urgent,'stop');
  assert.match(S(1.11).verdict,/청산 체결 여부/);
  assert.equal(S(1.09).urgent,'near-stop');
  assert.equal(S(.89).urgent,'tp1');
  assert.equal(S(.79).urgent,'tp2');
  assert.equal(S(.98).urgent,null);
  const long={...SIG,dir:'LONG',entry:'100',stop:'90',tp1:'115',tp2:'120'};
  const assess=p=>followAssess({signal:long,market:market(NOW,p),now:NOW});
  assert.equal(assess(89).urgent,'stop');
  assert.equal(assess(92).urgent,'near-stop');
  assert.equal(assess(115).urgent,'tp1');
  assert.equal(assess(121).urgent,'tp2');
  assert.equal(assess(105).rNow,.5);
});

test('추세 역행·유효하지 않은 위험 가격·오래된 15분봉을 보수적으로 처리한다',()=>{
  const x=market(NOW,.97);
  const rising=arr=>arr.map((b,i)=>({...b,o:1+i*.004,c:1+i*.004,h:(1+i*.004)*1.002,l:(1+i*.004)*.998}));
  const r=followAssess({signal:SIG,market:{...x,bars1h:rising(x.bars1h),bars4h:rising(x.bars4h)},now:NOW});
  assert.equal(r.urgent,'reversal');assert.match(r.next,/청산·축소/);
  const invalid=followAssess({signal:{...SIG,stop:'0.8'},market:x,now:NOW});
  assert.equal(invalid.rNow,null);assert.match(invalid.stopText,/R 계산 불가/);
  const stale=followAssess({signal:SIG,market:{...x,bars15m:x.bars15m.map(b=>({...b,t:b.t-3*3600000}))},now:NOW});
  assert.match(stale.fifteenText,/비교 불가/);assert.equal(stale.v15,null);
});

test('15분 단위 긴급 변경만 추가 전송하고 정상 2시간 보고 주기는 유지한다',()=>{
  const x=setup();followStart(x.kv,SIG.sid,AT);
  let r=followTick(x.env);assert.equal(r.sent,1);assert.equal(r.alerts,0);
  x.setNow(NOW+20*60000);x.env.market=()=>market(NOW+20*60000,1.09);
  r=followTick(x.env);assert.equal(r.alerts,1);assert.equal(r.sent,1);
  assert.match(x.calls[1].msg,/포지션 관리 · 전략 변경 경고/);assert.match(x.calls[1].msg,/손절선 근접/);
  x.setNow(NOW+25*60000);r=followTick(x.env);assert.equal(r.sent,0);assert.equal(x.calls.length,2);
  x.setNow(NOW+40*60000);r=followTick(x.env);assert.equal(r.sent,0);assert.equal(x.calls.length,2);
  x.setNow(NOW+FOLLOW_HOUR_MS+5000);x.env.market=()=>market(NOW+FOLLOW_HOUR_MS+5000,1.09);r=followTick(x.env);
  assert.equal(r.sent,0);assert.equal(r.alerts,0);assert.equal(x.calls.length,2);
  x.setNow(NOW+FOLLOW_REPORT_INTERVAL_MS+5000);x.env.market=()=>market(NOW+FOLLOW_REPORT_INTERVAL_MS+5000,1.09);r=followTick(x.env);
  assert.equal(r.sent,1);assert.equal(r.alerts,0);assert.equal(x.calls.length,3);
  assert.equal(storeList(x.m.env,'fill').length,0);
});

test('긴급 알림도 정리 버튼·오래된 시세·preview 조건에서는 발송하지 않는다',()=>{
  const x=setup();followStart(x.kv,SIG.sid,AT);followTick(x.env);
  x.setNow(NOW+20*60000);
  x.env.market=()=>({...market(NOW+20*60000,1.09),priceAt:NOW-20*60000});
  assert.equal(followTick(x.env).sent,0);
  x.env.mode=()=> 'preview';x.env.market=()=>market(NOW+20*60000,1.09);
  const before=x.map.size;
  assert.equal(followTick(x.env).sent,0);assert.equal(x.map.size,before);
  x.env.mode=()=> 'on';followChoice(x.kv,SIG.sid,'close',NOW+21*60000);
  assert.equal(followTick(x.env).sent,0);
  assert.equal(x.calls.length,1);
});


test('2시간 리포트: 확정봉 지지·저항, 최초 TP1/TP2와 보수적 조정 후보, 손절 당기기 근거를 함께 제공한다',()=>{
  const now = NOW, hBase = Math.floor(now/3600000)*3600000-3600000,
    fBase = Math.floor(now/(4*3600000))*(4*3600000)-4*3600000;
  const bars = (size, last, step) => Array.from({length:size},(_,i)=>({
    t:last-(size-1-i)*step,o:100,c:100,h:101,l:99,v:100
  }));
  const a=bars(60,hBase,3600000),b=bars(60,fBase,4*3600000);
  a[a.length-28].h=112; a[a.length-12].h=108;
  a[a.length-19].l=95; a[a.length-8].l=97;
  b[b.length-13].h=120; b[b.length-7].l=90;
  b[b.length-1].h=103;b[b.length-1].l=98;
  const m={ok:true,source:'OKX',price:100,priceAt:now-60000,bars1h:a,bars4h:b,
    bars15m:market(now,100).bars15m};
  const levels=followLevels({market:m,now});
  assert.equal(levels.ok,true);
  assert.ok(levels.support.length>=1 && levels.support[0].price<100);
  assert.ok(levels.resistance.length>=2 && levels.resistance[0].price>100);
  const long={...SIG,dir:'LONG',entry:'94',stop:'90',tp1:'115',tp2:'122'};
  const msg=followReport({signal:long,market:m,now,enteredAt:AT});
  for(const re of [/포지션 관리 · 2시간 점검/,/③ 확정봉 지지·저항/,/지지: [0-9.]+/,/저항: [0-9.]+/,
    /TP1 최초 115/,/TP2 최초 122/,/조정 검토/,/손절 최초 90/,/당기기 검토/,/유지 조건:/,/위험 조건:/,/자동 수정 아님/,/실제 Binance 체결 아님/])
    assert.match(msg,re,String(re));
  assert.ok(msg.length<=3600);
  const plan=followDetailedPlan({signal:long,market:m,now}).join('\n');
  const l1=plan.match(/TP1 최초 [^\n]+ → ([0-9.]+)/);
  assert.ok(l1);
  assert.ok(Number(l1[1])>100 && Number(l1[1])<levels.resistance[0].price);
  const short={...SIG,dir:'SHORT',entry:'106',stop:'110',tp1:'91',tp2:'85'};
  const s=followDetailedPlan({signal:short,market:m,now}).join('\n');
  const s1=s.match(/TP1 최초 [^\n]+ → ([0-9.]+)/);
  assert.ok(s1);assert.ok(Number(s1[1])<100 && Number(s1[1])>levels.support[0].price);
});
test('지지·저항이 확인되지 않으면 새 TP를 지어내지 않고 변경 보류한다',()=>{
  const bad={...market(NOW),bars4h:[]};
  const s=followDetailedPlan({signal:SIG,market:bad,now:NOW}).join('\n');
  assert.match(s,/확정 1H\/4H 봉 누락/);
  assert.match(s,/TP1 최초 0\.900000 · TP2 최초 0\.800000 → 변경 보류/);
  assert.doesNotMatch(s,/당기기 검토/);
});
test('긴급 알림은 기존의 짧은 위험 경고 형식 그대로 유지한다',()=>{
  const s=followReport({signal:SIG,market:market(NOW,1.09),now:NOW,enteredAt:AT,urgent:true});
  assert.match(s,/포지션 관리 · 전략 변경 경고/);
  assert.doesNotMatch(s,/④ 최초 TP/);
  assert.match(s,/③ 지금 판단과 대응/);
});
test('작은 가격대 BONK 수준의 지지·저항 값도 충분한 소수점으로 표기한다',()=>{
  const m=market(NOW);
  const scaled={...m,price:.00001,bars1h:m.bars1h.map(x=>({...x,o:x.o/100000,c:x.c/100000,h:x.h/100000,l:x.l/100000})),
    bars4h:m.bars4h.map(x=>({...x,o:x.o/100000,c:x.c/100000,h:x.h/100000,l:x.l/100000}))};
  const sig={...SIG,entry:'0.000011',stop:'0.000012',tp1:'0.000009',tp2:'0.000008'};
  const mtxt=followDetailedPlan({signal:sig,market:scaled,now:NOW}).join('\n');
  assert.match(mtxt,/0\.0000[0-9]{6}/);
  assert.match(mtxt,/TP1 최초 0\.0000090000/);
});

test('정기 점검은 EMA 수치·15분 구조·방어 가격·BTC 비교를 표시하며 BTC 누락/역행은 유지 판단을 보류한다',()=>{
  const m=market(NOW);
  const report=btcMarket=>followReport({signal:SIG,market:m,btcMarket,now:NOW,enteredAt:AT});
  const good=report(m);
  for(const re of [/1H 종가 .*EMA20 .*EMA50/,/4H 종가 .*EMA20 .*EMA50/,/15분 4봉씩 비교: 고점/,/방어 기준 .*1H 종가 상향 이탈/,/BTC \(OKX\) 1H 하락 · 4H 하락/,/종합 판단: 조건부 유지/]) assert.match(good,re);
  const missing=report(null);
  assert.match(missing,/BTC: 확정 데이터 확인 불가/);
  assert.match(missing,/종합 판단: 판단 보류/);
  const rising=bars=>bars.map((b,i)=>({...b,o:.85+.003*i,c:.85+.003*i,h:(.85+.003*i)*1.002,l:(.85+.003*i)*.998}));
  const against={...m,bars1h:rising(m.bars1h),bars4h:rising(m.bars4h)};
  assert.match(report(against),/일부 역행, 유지 근거 약화/);
  assert.match(report(against),/종합 판단: 판단 보류/);
  assert.match(report({...m,priceAt:NOW-3600000}),/BTC: 확정 데이터 확인 불가/);
  const urgent=followReport({signal:SIG,market:market(NOW,1.13),btcMarket:m,now:NOW,enteredAt:AT,urgent:true});
  assert.doesNotMatch(urgent,/유지·정리 판단 근거|BTC \(/);
});
test('BTC 조회 실패도 정기 보고를 막지 않으며 긴급 점검에는 BTC를 조회하지 않는다',()=>{
  const x=setup(), seen=[];
  x.env.market=symbol=>{seen.push(symbol);if(symbol==='BTCUSDT')throw Error('unavailable');return market(NOW);};
  followStart(x.kv,SIG.sid,AT);
  assert.equal(followTick(x.env).sent,1);
  assert.deepEqual(seen,[SIG.symbolId,'BTCUSDT']);
  assert.match(x.calls[0].msg,/BTC: 확정 데이터 확인 불가/);
  seen.length=0;
  x.setNow(NOW+15*60000);
  x.env.market=symbol=>{seen.push(symbol);return market(NOW+15*60000,1.09);};
  assert.equal(followTick(x.env).alerts,1);
  assert.deepEqual(seen,[SIG.symbolId]);
});

// Overnight silence applies to regular confirmations, not significant risk changes.
test('KST 자정~06시 정기 확인 차단, 06시 재개, 밀린 보고 중복 없음',()=>{
  const x=setup();followStart(x.kv,SIG.sid,AT);followTick(x.env);
  const midnight=dayStartMs('2026-11-06');
  x.setNow(midnight-1);assert.equal(followTick(x.env).sent,1);
  for(const t of [midnight,midnight+2*FOLLOW_HOUR_MS,midnight+5*FOLLOW_HOUR_MS+59*60000]){
    x.setNow(t);const out=followTick(x.env);assert.equal(out.due,0);assert.equal(out.sent,0);
  }
  x.setNow(midnight+6*FOLLOW_HOUR_MS);assert.equal(followTick(x.env).sent,1);
  x.setNow(midnight+6*FOLLOW_HOUR_MS+5*60000);assert.equal(followTick(x.env).sent,0);
  assert.equal(x.calls.length,3);
});
test('KST 야간에도 손절 위험 경고는 유지',()=>{
  const x=setup();followStart(x.kv,SIG.sid,AT);followTick(x.env);
  const night=dayStartMs('2026-11-06')+2*FOLLOW_HOUR_MS;
  x.setNow(night);x.env.market=()=>market(night,1.13);
  const out=followTick(x.env);assert.equal(out.due,0);assert.equal(out.alerts,1);
  assert.match(x.calls.at(-1).msg,/전략 변경 경고/);
});

test('photo data uses only recent confirmed closes and recorded average, never guessed fills',()=>{
 const m=market(NOW),input={signal:SIG,market:m,btcMarket:m,now:NOW};
 const image=followImageData(input);
 assert.ok(image);
 assert.equal(image.labels.length,32);
 assert.deepEqual(image.series[0].values,m.bars15m.slice(-32).map(b=>b.c));
 assert.match(image.caption,/실제 평균가 미확인/);
 assert.ok(!image.series.some(s=>s.label.startsWith('기록 평균가')));
 const recorded=followImageData({...input,trade:{status:'open',dir:'SHORT',avgEntry:'1.02'}});
 assert.ok(recorded);assert.match(recorded.caption,/기록 평균가/);
 assert.ok(recorded.series.some(s=>s.label.startsWith('기록 평균가')&&s.values.every(v=>v===1.02)));
 assert.ok(recorded.caption.length<=1000);
 assert.equal(followImageData({...input,market:{...m,priceAt:NOW-30*60000}}),null);
 assert.equal(followImageData({...input,market:{...m,bars15m:m.bars15m.slice(0,-1)}}),null);
});
test('regular follow sends image data once, urgent remains text and preview never sends',()=>{
 const x=setup();followStart(x.kv,SIG.sid,AT);x.env.imageEnabled=true;
 x.env.send=(msg,sid,image)=>{x.calls.push({msg,sid,image});return {ok:true}};
 assert.equal(followTick(x.env).sent,1);assert.ok(x.calls[0].image);
 assert.equal(followTick(x.env).sent,0);
 x.setNow(NOW+15*60000);x.env.market=()=>market(NOW+15*60000,1.13);
 assert.equal(followTick(x.env).alerts,1);assert.equal(x.calls[1].image,undefined);
 x.env.mode=()=> 'preview';x.setNow(NOW+FOLLOW_REPORT_INTERVAL_MS+60000);
 followTick(x.env);assert.equal(x.calls.length,2);
});


test('거래량 연장은 확정 방향 돌파와 상위 추세가 동반된 잔량에만 제안한다',()=>{
  const m=market(NOW,.85);
  const shock=(bars)=>bars.map((b,i)=>i===bars.length-1?{...b,o:.95,h:.96,l:.84,c:.85,v:300}:b);
  const strong={...m,bars15m:shock(m.bars15m),bars1h:shock(m.bars1h)};
  const a=followVolumeDecision({signal:SIG,market:strong,now:NOW});
  const photo=followImageData({signal:SIG,market:strong,now:NOW});
  assert.match(photo.title,/15m 3\.00배 · 1H 3\.00배/);
  assert.ok(photo.series.some(s=>s.label.startsWith('잔량 연장 목표')));
  assert.equal(a.extend,true); assert.match(a.lines.join(' '),/최초 TP 체결 먼저 확인/);
  const weak={...strong,bars15m:strong.bars15m.map(b=>({...b,v:100}))};
  assert.equal(followVolumeDecision({signal:SIG,market:weak,now:NOW}).extend,false);
  const reject={...strong,bars15m:strong.bars15m.map((b,i)=>i===strong.bars15m.length-1?{...b,c:.955}:b)};
  assert.match(followVolumeDecision({signal:SIG,market:reject,now:NOW}).lines.join(' '),/연장 금지/);
  const stale={...strong,bars15m:strong.bars15m.map(b=>({...b,t:b.t-3600000}))};
  assert.equal(followVolumeDecision({signal:SIG,market:stale,now:NOW}).extend,false);
  assert.equal(followVolumeDecision({signal:SIG,market:{...strong,price:1.11},now:NOW}).extend,false);
  const mirror=bars=>bars.map(b=>({...b,o:2-b.o,c:2-b.c,h:2-b.l,l:2-b.h}));
  const long={...SIG,dir:'LONG',stop:'0.9',tp1:'1.1',tp2:'1.2'};
  const lm={...strong,price:1.15,bars15m:mirror(strong.bars15m),bars1h:mirror(strong.bars1h),bars4h:mirror(strong.bars4h)};
  assert.equal(followVolumeDecision({signal:long,market:lm,now:NOW}).extend,true);
});

test('mobile review: decision footer, explicit risk conditions, closed candles and stop priority',()=>{
 const m=market(NOW), draw=market=>followImageData({signal:SIG,market,now:NOW});
 const img=draw(m);
 assert.deepEqual(img.chart.ratios,[1,1,1]);
 assert.equal(img.chart.bars.length,32);
 assert.equal(img.chart.ema50.length,32);
 assert.equal(img.chart.ma.at(-1),100);
 assert.ok(img.caption.length<=1000);
 assert.equal(img.chart.footer.length,5);
 for(const label of ['판단 근거','유지 강화','유지 무효 점검','손절 기준','추가 진입','다음 점검'])assert.ok(img.caption.includes(label),label);
 assert.match(img.caption,/추가 진입: 보류/);
 assert.match(img.caption,/보류 사유: BTC 미확인/);
 assert.match(img.chart.footer[0],/BTC 미확인/);
 assert.match(img.caption,/1H 종가 .*EMA20 .*EMA50 /);
 assert.match(img.caption,/4H 종가 .*EMA20 .*EMA50 /);
 assert.equal(followImageData({signal:SIG,market:m,btcMarket:m,now:NOW}).chart.action,'조건부 유지');
 assert.match(img.chart.footer[2],/유지 재검토/);
 assert.equal(img.chart.avg,null);
 assert.equal(draw({...m,price:1.12}).chart.action,'정리 검토');
 assert.doesNotMatch(draw({...m,price:1.12}).chart.footer[1],/유지 조건/);
 for(const [signal,price] of [[SIG,1.099],[{...SIG,dir:'LONG',stop:'0.9',tp1:'1.1',tp2:'1.2'},.901]]){
   const near=followImageData({signal,market:{...m,price},now:NOW});
   assert.match(near.chart.footer[2],/최초 손절/);
   assert.match(near.caption,/최초 손절 .*우선 · 확정봉을 기다리지 않음/);
 }
 assert.equal(draw({...m,bars4h:m.bars4h.slice(0,-1)}),null);
 assert.equal(draw({...m,bars4h:m.bars4h.map(b=>({...b,v:0}))}).chart.ratios[2],null);
 const flat=draw({...m,bars15m:m.bars15m.map(b=>({...b,v:0}))});
 assert.equal(flat.chart.cmf,null);
 assert.equal(flat.chart.flow,'거래량 미확인');
 const rally=m.bars15m.map((b,i)=>({...b,o:10+i,c:11+i,l:9+i,h:11+i,v:i+1}));
 const flow=draw({...m,bars15m:rally}).chart;
 assert.equal(flow.pressure,1);assert.equal(flow.slope,1);assert.equal(flow.cmf,1);
 assert.equal(flow.up,1);assert.equal(flow.divergence,false);
});

test('GAS mobile chart renders a valid 1080x1680 indexed PNG without network calls',async()=>{
 const {readFileSync}=await import('node:fs'),vm=await import('node:vm'),{inflateSync}=await import('node:zlib');
 const source=readFileSync(new URL('../apps-script/Code.gs',import.meta.url),'utf8');
 const render=vm.runInNewContext(source+'\nrich300ChartPng_',{}, {timeout:5000});
 const img=followImageData({signal:SIG,market:market(NOW),now:NOW});
 const bytes=Buffer.from(render(img));
 assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(bytes.readUInt32BE(16),1080);assert.equal(bytes.readUInt32BE(20),1680);
 const id=bytes.indexOf('IDAT'), raw=inflateSync(bytes.subarray(id+4,id+4+bytes.readUInt32BE(id-4)));
 assert.equal(raw.length,1081*1680);
 for(let i=0;i<1680;i++)assert.equal(raw[i*1081],0);
 assert.ok(raw.includes(4)&&raw.includes(5)&&raw.includes(7));
});
