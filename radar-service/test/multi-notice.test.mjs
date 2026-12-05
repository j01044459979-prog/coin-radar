import test from 'node:test';
import assert from 'node:assert/strict';
import {notifyStudy} from '../signal/multi-notice.mjs';
import {multiStep} from '../signal/multi-study.mjs';
import {telegramSender} from '../service.mjs';
const F=300000,T=Date.UTC(2026,11,4,1);
function fixture(){
  const p={symbol:'BTCUSDT',name:'failedBreak',side:-1,start:T,next:T,stop:102,level:101,relative:'aligned'};
  const b={t:T,o:100,h:101,l:99,c:100};
  const sent=[],saved=[];
  const state={multiStudy:{...multiStep(null,{}, {},T).state,open:[p]}};
  return {p,b,sent,saved,state,now:T-1000,charts:{BTCUSDT:{'5m':[b]}},
    save:async s=>saved.push(structuredClone(s)),send:async m=>sent.push(m)};
}
test('new observation survives cache roundtrip, fills on a confirmed bar and sends once via Telegram adapter',async()=>{
  const f=fixture();
  await notifyStudy(f);
  assert.equal(f.sent.length,0);
  f.previous=f.saved[0].multiStudy;f.now=T+F+30000;
  f.state.multiStudy=multiStep(f.previous,{charts:f.charts},{},f.now).state;
  f.send=telegramSender('test','123',async(_,opts)=>{
    f.sent.push(JSON.parse(opts.body).text);
    return Response.json({ok:true,result:{message_id:1}});
  });
  assert.equal((await notifyStudy(f)).status,'sent');
  assert.equal(f.saved.at(-2).multiStudy.notices[0].status,'reserved');
  await notifyStudy(f);
  assert.equal(f.sent.length,1);
  assert.match(f.sent[0],/검증 중/);assert.match(f.sent[0],/무효 102 \(2.00%/);
  assert.match(f.sent[0],/숏 관찰/);
});
test('no backlog, stale prices, invalid levels, excessive distance or muted sends',async()=>{
  for(const kind of ['old','stale','invalid','wide','quiet','disabled']){
    const f=fixture();f.now=T+F;f.p.entry=100;
    f.previous={open:[f.p]};
    if(kind!=='old')f.p.noticeSince=T;
    if(kind==='stale')f.now=T+4*F;
    if(kind==='invalid')f.b.c=101.5;
    if(kind==='wide')f.p.stop=110;
    if(kind==='quiet')f.state.quiet={hour:Math.floor(f.now/3600000)};
    if(kind==='disabled')f.enabled=false;
    await notifyStudy(f);assert.equal(f.sent.length,0,kind);
  }
});
test('send all distinct candidates across batches, prioritize agreement, ignore earlier daily counts',async()=>{
  const f=fixture();f.now=T+F;
  f.state.multiStudy.open=Array.from({length:5},(_,i)=>{
    const symbol='S'+i+'USDT';f.charts[symbol]={'5m':[f.b]};
    return {...f.p,symbol,entry:100,noticeSince:T,confirmed:i===4};
  });
  f.previous=structuredClone(f.state.multiStudy);
  f.state.multiStudy.notices=Array.from({length:4},()=>({at:T-60000,ids:[],symbols:[]}));
  const r=await notifyStudy(f);
  assert.equal(r.count,5);assert.equal(f.sent.length,2);assert.match(f.sent[0].split('\n')[2],/S4USDT/);
  assert.equal((await notifyStudy(f)).status,'idle');
});
test('failed reservation cannot send, ambiguous delivery cannot immediately repeat',async()=>{
  const f=fixture();f.p.entry=100;f.p.noticeSince=T;f.now=T+F;
  await assert.rejects(notifyStudy({...f,save:async()=>{throw Error('disk');}}));
  assert.equal(f.sent.length,0);
  f.state.multiStudy.notices=[];
  f.send=async()=>{throw Error('timeout');};
  assert.equal((await notifyStudy(f)).status,'unconfirmed');
  assert.equal((await notifyStudy(f)).status,'idle');
});
