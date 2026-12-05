// Price-zone watch only. No orders, entry feed or position changes.
const H=3600000,D=24*H,F=4*H,M=60000,Q=15*M;
const windows=[3,7,14,30];
const good=x=>Number.isFinite(x)&&x>0;
const valid=b=>b&&Number.isSafeInteger(b.t)&&[b.o,b.h,b.l,b.c].every(good)&&b.h>=Math.max(b.o,b.c,b.l)&&b.l<=Math.min(b.o,b.c);
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const pct=(a,b)=>100*(a/b-1);
const price=x=>Number(x.toPrecision(8)).toString();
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
export function candidates(row,raw,hourly,now,quarterly=[]){
  if(!/^[A-Z0-9]+USDT$/.test(row?.symbol)||!good(row.price)||!fresh(row.priceAt,now,10*M))return [];
  const info=findZones(raw,now),p=row.price;
  const h=contiguous(hourly,now,H,3),last=h.at(-1),prev=h.at(-2);
  const q=contiguous(quarterly,now,Q,1),qLast=q.at(-1),qPrev=q.at(-2);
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
    const reaction=(a,b)=>a&&b&&a.l<=z.high&&a.h>=z.low&&side*(a.c-edge)>0&&side*(a.c-a.o)>0&&side*(a.c-b.c)>0;
    const retest=reaction(last,prev);
    const fast=reaction(qLast,qPrev);
    const breached=[last,qLast].some(b=>b&&side*(b.c-(side===1?z.low:z.high))<0);
    if(breached||(!original&&!retest))continue;
    result.push({symbol:row.symbol,side,phase:retest?'confirmed':fast?'confirmed15':'approach',zone:z,days:info.days,price:p,stop,targets,rr,distance});
  }
  return result;
}
function describe(x){
  const direction=x.side===1?'롱':'숏';
  return [x.symbol+' '+direction+' '+(x.phase==='confirmed'?'1H 반응 확인':x.phase==='confirmed15'?'15m 반응 확인':'가격 구간 접근')+' · '+x.zone.score+'점',
    '분석가 '+price(x.price)+' / '+(x.side===1?'지지':'저항')+' '+price(x.zone.low)+'~'+price(x.zone.high),
    '최근 '+x.days+'일 · 독립 반응 '+x.zone.touches+'일 · 중첩 '+(x.zone.spans.join('/')||'-')+'일',
    '무효 참고 '+price(x.stop)+' ('+pct(x.stop,x.price).toFixed(2)+'%)',
    '목표 참고 '+x.targets.map(t=>price(t)+' ('+pct(t,x.price).toFixed(2)+'%)').join(' / ')+' · 비용 반영 1차 R '+x.rr.toFixed(2),
    ...scaleLines(x),
    x.phase==='confirmed'?'확정 1시간봉 반응 확인, 추격 금지':x.phase==='confirmed15'?'15분봉 조기 반응 · 1시간봉 추가 확인 · 추격 금지':'15분/1시간 확정봉 반응 대기, 구간 붕괴 시 무효'].join('\n');
}
function scaleLines(x){
  const r=x.side*(x.price-x.stop);
  const stages=[0,.3,.6].map(k=>x.price-x.side*r*k);
  const average=mean(stages);
  return ['3단계 가격 참고 (동일 수량 가정)',
    ...stages.map((p,i)=>(i+1)+'차 '+price(p)+' · 누적 평균 '+price(mean(stages.slice(0,i+1)))),
    '3차 평균 기준 손절 '+(100*x.side*(x.stop/average-1)).toFixed(2)+'%',
    '추가 진입은 구간 유효성 재확인 후 검토 · 자동 주문 없음'];
}
const phaseRank=x=>x.phase==='confirmed'?2:x.phase==='confirmed15'?1:0;
const key=x=>x.symbol+'/'+x.side+'/'+x.phase;
const same=(a,b)=>a.symbol===b.symbol&&a.side===b.side&&a.phase===b.phase&&a.low<=b.zone.high&&a.high>=b.zone.low;
const signal=x=>({symbol:x.symbol,side:x.side,phase:x.phase,low:x.zone.low,high:x.zone.high,stop:x.stop});
export async function runZones({state,snapshot,now,send,save,mode='on',quiet=false}){
  if(mode==='off'||!snapshot||!fresh(snapshot.at,now,15*M))return {status:'off-or-stale'};
  const picks=(snapshot.rows??[]).flatMap(r=>candidates(r,snapshot.charts?.[r.symbol]?.zone4H,snapshot.charts?.[r.symbol]?.['1H'],now,snapshot.charts?.[r.symbol]?.['15m']));
  const coverage=(snapshot.rows??[]).map(r=>findZones(snapshot.charts?.[r.symbol]?.zone4H,now).days);
  const history=(state.priceZones?.history??[]).filter(a=>now-a.at<2*D);
  const active=(state.priceZones?.active??[]).filter(a=>now-a.at<D);
  const result={status:'idle',coverage:coverage.filter(Boolean).length,days30:coverage.filter(d=>d>=30).length,eligible:picks.length,count:0,invalidated:0};
  if(mode!=='on'||quiet||state.quiet?.hour===Math.floor(now/H))return {...result,status:'muted'};
  const selected=picks.filter(x=>!history.some(a=>now-a.at<4*H&&(Array.isArray(a.signals)?a.signals.some(b=>same(b,x)):a.keys?.includes(key(x)))))
    .sort((a,b)=>phaseRank(b)-phaseRank(a)||b.zone.score-a.zone.score||a.distance-b.distance);
  const expired=[];
  for(const a of active){
    const last=contiguous(snapshot.charts?.[a.symbol]?.['15m'],now,Q,1).at(-1);
    if(last&&last.t+Q>a.at&&a.side*(last.c-(a.side===1?a.low:a.high))<0)expired.push({...a,close:last.c});
  }
  // Batch for Telegram length only. Every eligible unique candidate is sent, without a daily quota or cross-symbol cooldown.
  const batches=[];
  for(let i=0;i<selected.length;i+=3)batches.push({items:selected.slice(i,i+3),invalid:[]});
  for(let i=0;i<expired.length;i+=10)batches.unshift({items:[],invalid:expired.slice(i,i+10)});
  if(!batches.length)return result;
  const old=state.priceZones;
  state.priceZones={history,active};
  let anyUnknown=false;
  for(const {items,invalid} of batches){
    const record={at:now,keys:items.map(key),signals:items.map(signal),status:'reserved'};
    history.push(record);
    state.priceZones.active=state.priceZones.active.filter(a=>!invalid.some(b=>a.symbol===b.symbol&&a.side===b.side&&a.at===b.at)&&!items.some(x=>a.symbol===x.symbol&&a.side===x.side));
    state.priceZones.active.push(...items.map(x=>({...signal(x),at:now})));
    try{await save(state);}catch{if(!result.count&&!result.invalidated)state.priceZones=old;return {...result,status:'save-failed'};}
    const message=invalid.length?['🚨 RICH300 지지·저항 관찰 무효',...invalid.map(a=>a.symbol+' '+(a.side===1?'롱':'숏')+' · 15분 확정 종가 '+price(a.close)+' · 구간 '+price(a.low)+'~'+price(a.high)+' 이탈'),'기존 관찰 구간 무효 · 실제 포지션/주문과 별개'].join('\n'):
      ['🔎 RICH300 지지·저항 관찰 · 미검증',...items.map(describe),'가격 구간 점수는 승률 아님 · 모의 검토용 · 실전 추천/주문 아님'].join('\n\n');
    try{await send(message);record.status='sent';}catch{record.status='unconfirmed';anyUnknown=true;}
    result.count+=items.length;result.invalidated+=invalid.length;
    await save(state);
  }
  return {...result,status:anyUnknown?'unconfirmed':'sent'};
}
