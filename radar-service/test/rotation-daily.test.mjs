import test from 'node:test';
import assert from 'node:assert/strict';
import {rankMarket,updateRotation,runRotation,dailyText} from '../signal/rotation-daily.mjs';
const now=Date.parse('2026-12-02T21:00:00Z'), H=3600000,D=24*H;
const quote=(id,price=100,change24h=20,turnover=2000000)=>({instId:id+'-USDT-SWAP',last:price,change24h,turnover});
const market=[quote('AAA'),quote('BBB',20,30),quote('CCC',5,100,10),quote('DDD',20,-20)];
test('24h positive liquid ranks; daily dedupe; hourly tracking separate',()=>{
 assert.deepEqual(rankMarket(market).map(x=>x.id),['BBB-USDT-SWAP','AAA-USDT-SWAP']);
 let r=updateRotation(null,market,[],now);assert.equal(r.daily,true);
 assert.equal(updateRotation(r.state,market,[],now+H).daily,false);
 r=updateRotation(r.state,[quote('AAA',85)],[],now+H);
 assert.equal(r.state.tracks['AAA-USDT-SWAP'].phase,'pullback');
 r=updateRotation(r.state,[quote('AAA',70)],[],now+2*H);
 assert.equal(r.state.tracks['AAA-USDT-SWAP'].phase,'invalid');
 r=updateRotation(r.state,market,[],now+D);
 assert.match(dailyText(r.state,'2026-12-04'),/2\/2\/2회/);
});
test('daily send even in focus mode, no duplicate and no stale data',async()=>{
 let state={},messages=[];
 const opts={state,snapshot:{market,rows:[],at:now},now,send:async s=>messages.push(s),save:async()=>{},env:{RADAR_FOCUS_ALERTS:'on'}};
 assert.equal((await runRotation(opts)).daily,true);
 assert.equal((await runRotation(opts)).skipped,true);
 assert.equal((await runRotation({...opts,now:now+H})).skipped,true);
 assert.equal(messages.length,1);assert.match(messages[0],/TOP 20/);
});
test('rebound requires confirmed coin structure and volume, not BTC direction',()=>{
 let r=updateRotation(null,market,[],now);
 r=updateRotation(r.state,[quote('AAA',85)],[],now+H);
 const at=now+2*H-1, trend={dir:'UP',lastClosedAt:at,support:[80,85]};
 const rows=[{instId:'AAA-USDT-SWAP',mtf:{'1H':trend,'4H':trend},volume:2},{instId:'BTC-USDT-SWAP',mtf:{'1H':{...trend,dir:'DOWN'}}}];
 r=updateRotation(r.state,[quote('AAA',90)],rows,now+2*H);
 assert.equal(r.alerts.length,1);
 assert.equal(updateRotation(r.state,[quote('AAA',91)],rows,now+3*H).alerts.length,0);
});

test('rebound works without BTC data but not without coin volume',()=>{
 let r=updateRotation(null,market,[],now);
 r=updateRotation(r.state,[quote('AAA',85)],[],now+H);
 const trend={dir:'UP',lastClosedAt:now+2*H-1,support:[80,85]};
 const row={instId:'AAA-USDT-SWAP',mtf:{'1H':trend,'4H':trend},volume:1};
 assert.equal(updateRotation(r.state,[quote('AAA',90)],[row],now+2*H).alerts.length,0);
 assert.equal(updateRotation(r.state,[quote('AAA',90)],[{...row,volume:2}],now+2*H).alerts.length,1);
});
