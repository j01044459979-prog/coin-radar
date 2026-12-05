// Price-zone watch only. No orders, entry feed or position changes.
const H=3600000,D=24*H,F=4*H,M=60000;
const windows=[3,7,14,30];
const good=x=>Number.isFinite(x)&&x>0;
const valid=b=>b&&Number.isSafeInteger(b.t)&&[b.o,b.h,b.l,b.c].every(good)&&b.h>=Math.max(b.o,b.c,b.l)&&b.l<=Math.min(b.o,b.c);
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const pct=(a,b)=>100*(a/b-1);
const price=x=>Number(x.toPrecision(8)).toString();
const day=t=>Math.floor((t+9*H)/D);
const fresh=(t,now,age)=>Number.isFinite(t)&&t<=now&&now-t<=age;
function contiguous(raw,now,step,days){
  const end=Math.floor(now/step)*step,start=end-days*D;
  const bars=(raw??[]).filter(b=>b.t>=start&&b.t+step<=end).sort((a,b)=>a.t-b.t);
  return bars.length&&bars.every((b,i)=>valid(b)&&b.t===end-(bars.length-i)*step)?bars:[];
}
export function findZones(raw,now){
  const bars=contiguous(raw,now,F,90);
  if(bars.length*F<3*D)return {days:0,zones:[]};
  const available=bars.length*F/D;
  const used=available>=90?90:available>=30?30:available>=14?14:available>=7?7:3;
  const recent=bars.filter(b=>b.t>=Math.floor(now/F)*F-used*D);
  const ranges=recent.slice(-42).map((b,i,a)=>Math.max(b.h-b.l,i?Math.abs(b.h-a[i-1].c):0,i?Math.abs(b.l-a[i-1].c):0)/b.c);
  const width=Math.max(.004,Math.min(.018,mean(ranges)*.35));
  const pivots=[];
  // Local extrema are confirmed by 8 hours on either side; the lookback is calendar time.
  for(let i=2;i<recent.length-2;i++){
    const b=recent[i],near=recent.slice(i-2,i+3),after=recent.slice(i+1,i+3);
    const volumeBase=recent.slice(Math.max(0,i-12),i).map(x=>x.q).filter(good);
    const volume=good(b.q)&&volumeBase.length>=6?b.q/mean(volumeBase):null;
    if(near.every(x=>b.l<=x.l))pivots.push({p:b.l,t:b.t,kind:'support',reaction:(Math.max(...after.map(x=>x.c))/b.l-1),volume});
    if(near.every(x=>b.h>=x.h))pivots.push({p:b.h,t:b.t,kind:'resistance',reaction:1-Math.min(...after.map(x=>x.c))/b.h,volume});
  }
  const groups=[];
  for(const p of pivots.sort((a,b)=>a.p-b.p)){
    const g=groups.at(-1);
    if(g&&p.p/g[0].p-1<=width*2)g.push(p);else groups.push([p]);
  }
  const zones=[];
  const end=Math.floor(now/F)*F;
  for(const g of groups){
    const independent=[...new Map(g.slice().sort((a,b)=>a.reaction-b.reaction).map(p=>[Math.floor(p.t/D),p])).values()];
    if(independent.length<2)continue;
    const center=mean(independent.map(p=>p.p)), low=Math.min(center*(1-width/2),...g.map(p=>p.p)),high=Math.max(center*(1+width/2),...g.map(p=>p.p));
    const last=Math.max(...g.map(p=>p.t));
    const spans=windows.filter(d=>available>=d&&independent.filter(p=>p.t>=end-d*D).length>=2);
    // Nested windows are a recency indicator, not independent confirmation.
    const reaction=mean(independent.map(p=>Math.max(0,p.reaction)));
    const volumes=independent.map(p=>p.volume).filter(good);
    const score=Math.min(100,Math.min(30,independent.length*8)+Math.min(20,spans.length*5)+Math.min(20,reaction/width*8)+
      (volumes.length?Math.min(15,mean(volumes)*7):0)+Math.max(0,15*(1-(end-last)/(used*D))));
    zones.push({low,high,center,score:Math.round(score),touches:independent.length,spans,last,
      support:g.some(p=>p.kind==='support'),resistance:g.some(p=>p.kind==='resistance'),volumeKnown:volumes.length>0});
  }
  return {days:used,zones,width};
}
export function candidates(row,raw,hourly,now){
  if(!/^[A-Z0-9]+USDT$/.test(row?.symbol)||!good(row.price)||!fresh(row.priceAt,now,10*M))return [];
  const info=findZones(raw,now),p=row.price;
  const h=contiguous(hourly,now,H,3),last=h.at(-1),prev=h.at(-2);
  const zones=info.zones.filter(z=>z.score>=55);
  const result=[];
  for(const side of [1,-1]){
    const eligible=zones.filter(z=>side===1?z.high<p:z.low>p).sort((a,b)=>side*(b.center-a.center));
    // A broken support becomes resistance only after a confirmed rejection, and vice versa.
    const z=eligible[0];if(!z)continue;
    const edge=side===1?z.high:z.low;
    const distance=Math.abs(p/edge-1);
    if(distance>.015)continue;
    const buffer=z.center*Math.max(.003,info.width/2);
    const stop=side===1?z.low-buffer:z.high+buffer;
    const opposite=zones.filter(x=>side===1?x.low>p:x.high<p).sort((a,b)=>side*(a.center-b.center));
    const targets=opposite.slice(0,3).map(x=>side===1?x.low:x.high);
    const risk=side*(p-stop),rr=targets.length?(side*(targets[0]-p)-p*.0015)/(risk+p*.0015):null;
    if(!good(stop)||risk<=0||risk/p>.05||!Number.isFinite(rr)||rr<1.5)continue;
    const original=side===1?z.support:z.resistance;
    const retest=last&&prev&&last.l<=z.high&&last.h>=z.low&&side*(last.c-edge)>0&&side*(last.c-last.o)>0&&side*(last.c-prev.c)>0;
    const breached=last&&side*(last.c-(side===1?z.low:z.high))<0;
    if(breached||(!original&&!retest))continue;
    result.push({symbol:row.symbol,side,phase:retest?'confirmed':'approach',zone:z,days:info.days,price:p,stop,targets,rr,distance});
  }
  return result;
}
function describe(x){
  const direction=x.side===1?'롱':'숏';
  return [x.symbol+' '+direction+' '+(x.phase==='confirmed'?'1H 반응 확인':'가격 구간 접근')+' · '+x.zone.score+'점',
    '분석가 '+price(x.price)+' / '+(x.side===1?'지지':'저항')+' '+price(x.zone.low)+'~'+price(x.zone.high),
    '최근 '+x.days+'일 · 독립 반응 '+x.zone.touches+'일 · 중첩 '+(x.zone.spans.join('/')||'-')+'일',
    '무효 참고 '+price(x.stop)+' ('+pct(x.stop,x.price).toFixed(2)+'%)',
    '목표 참고 '+x.targets.map(t=>price(t)+' ('+pct(t,x.price).toFixed(2)+'%)').join(' / ')+' · 비용 반영 1차 R '+x.rr.toFixed(2),
    x.phase==='confirmed'?'확정 1시간봉 반응 확인, 추격 금지':'확정 1시간봉 반응 대기, 구간 붕괴 시 무효'].join('\n');
}
export async function runZones({state,snapshot,now,send,save,mode='on',quiet=false}){
  if(mode==='off'||!snapshot||!fresh(snapshot.at,now,15*M))return {status:'off-or-stale'};
  const picks=(snapshot.rows??[]).flatMap(r=>candidates(r,snapshot.charts?.[r.symbol]?.zone4H,snapshot.charts?.[r.symbol]?.['1H'],now));
  const coverage=(snapshot.rows??[]).map(r=>findZones(snapshot.charts?.[r.symbol]?.zone4H,now).days);
  const history=(state.priceZones?.history??[]).filter(a=>now-a.at<2*D);
  const result={status:'idle',coverage:coverage.filter(Boolean).length,days30:coverage.filter(d=>d>=30).length,eligible:picks.length};
  if(mode!=='on'||quiet||state.quiet?.hour===Math.floor(now/H))return {...result,status:'muted'};
  if(history.filter(a=>day(a.at)===day(now)).length>=4||history.some(a=>now-a.at<30*M))return {...result,status:'limited'};
  const selected=picks.filter(x=>!history.some(a=>now-a.at<4*H&&a.keys.includes(x.symbol+'/'+x.side+'/'+x.phase)))
    .sort((a,b)=>Number(b.phase==='confirmed')-Number(a.phase==='confirmed')||b.zone.score-a.zone.score||a.distance-b.distance);
  const batch=[];for(const x of selected){if(!batch.some(y=>y.symbol===x.symbol))batch.push(x);if(batch.length===3)break;}
  if(!batch.length)return result;
  const record={at:now,keys:batch.map(x=>x.symbol+'/'+x.side+'/'+x.phase),status:'reserved'};
  const old=state.priceZones;
  state.priceZones={history:[...history,record]};
  try{await save(state);}catch{state.priceZones=old;return {...result,status:'save-failed'};}
  try{await send(['🔎 RICH300 지지·저항 관찰 · 미검증',...batch.map(describe),'가격 구간 점수는 승률 아님 · 모의 검토용 · 실전 추천/주문 아님'].join('\n\n'));record.status='sent';}
  catch{record.status='unconfirmed';}
  await save(state);
  return {...result,status:record.status,count:batch.length};
}
