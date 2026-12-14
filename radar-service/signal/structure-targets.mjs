// Market-structure targets, never derived from a desired R multiple.
// All distances are price moves; leverage is deliberately not an input.
const H=3600000,M=900000;
const positive=x=>Number.isFinite(x)&&x>0;
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
function confirmed(raw,tf,now,max){
 const a=(raw??[]).filter(x=>x.t+tf<=now).slice(-max);
 const end=Math.floor(now/tf)*tf;
 if(!a.length||!a.every((b,i)=>b.t===end-(a.length-i)*tf&&[b.o,b.h,b.l,b.c].every(positive)&&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c)))return [];
 return a;
}
function pivots(b,k=2){
 const p=[];
 for(let i=k;i<b.length-k;i++){
  const x=b[i],a=b.slice(i-k,i+k+1),others=a.filter((_,j)=>j!==k);
  if(others.every(y=>x.h>=y.h)&&others.some(y=>x.h>y.h))p.push({price:x.h,side:1,t:x.t});
  if(others.every(y=>x.l<=y.l)&&others.some(y=>x.l<y.l))p.push({price:x.l,side:-1,t:x.t});
 }
 return p;
}
export function structureTargets({entry,stop,dir,c15,c1h,c4h,now,atr1,obstacles=[],strategy='',costPct=.15}){
 const s=dir==='LONG'?1:dir==='SHORT'?-1:0,risk=(entry-stop)*s;
 if(!s||![entry,stop,risk,atr1].every(positive)||!Number.isFinite(now)||!Number.isFinite(costPct)||costPct<0)return null;
 const h=confirmed(c1h,H,now,150),f=confirmed(c4h,4*H,now,180),m=confirmed(c15,M,now,96);
 if(h.length<24||f.length<24)return null;
 const candidates=[],extensions=[],add=(price,source,kind='structure')=>{
  if(positive(price)&&(price-entry)*s>0)candidates.push({price,source,kind});
 };
 const p1=pivots(h),p4=pivots(f),p15=pivots(m);
 for(const [p,label] of [[p1,'1H'],[p4,'4H']])for(const x of p)if(x.side===s)add(x.price,label+' 확정 스윙');
 // Intraday obstacles require two distinct nearby swing touches.
 const tol=Math.min(.15*atr1,entry*.0015);
 for(let i=0;i<p15.length;i++){
  const x=p15[i];if(x.side!==s)continue;
  if(p15.slice(0,i).some(y=>y.side===s&&x.t-y.t>=4*M&&Math.abs(x.price-y.price)<=tol))
   add(x.price,'15m 반복 스윙');
 }
 for(const days of [7,14,30]){
  const a=f.slice(-days*6);if(a.length!==days*6)continue;
  add(s>0?Math.max(...a.map(x=>x.h)):Math.min(...a.map(x=>x.l)),days+'일 고저점');
 }
 // Previous completed UTC day/week, with full contiguous 4H data only.
 const day=24*H,week=7*day;
 for(const [period,label,offset] of [[day,'전일',0],[week,'전주',3*day]]){
  const end=Math.floor((now+offset)/period)*period-offset;
  const a=f.filter(x=>x.t>=end-period&&x.t<end);
  if(a.length===period/(4*H))add(s>0?Math.max(...a.map(x=>x.h)):Math.min(...a.map(x=>x.l)),label+' 고저점(UTC)');
 }
 for(const x of obstacles??[])if(x?.source)add(x.price,String(x.source));
 // Approximate traded-value concentration: assign each closed 1H candle's quote
 // turnover to its typical-price bin. This is NOT exchange trade-level volume profile.
 const profileBars=h.slice(-120);
 const profileValid=profileBars.length>=48&&profileBars.every(b=>Number.isFinite(b.q)&&b.q>=0)&&profileBars.some(b=>b.q>0);
 const profile=new Map(),bin=Math.max(.15*atr1,entry*.001);
 if(profileValid)for(const b of profileBars){
  const k=Math.floor(((b.h+b.l+b.c)/3)/bin);
  profile.set(k,(profile.get(k)??0)+b.q);
 }
 const profileMean=profile.size?mean([...profile.values()]):null;
 // Confirmed opposite-to-direction impulse followed by a confirmed turning swing.
 for(const [p,label] of [[p1,'1H'],[p4,'4H']]){
  const turn=[...p].reverse().find(x=>x.side===-s);
  const from=turn&&[...p].reverse().find(x=>x.side===s&&x.t<turn.t);
  if(!from||!turn||(from.price-turn.price)*s<=0)continue;
  for(const ratio of [.382,.5,.618,.786])add(turn.price+(from.price-turn.price)*ratio,label+' 되돌림 '+ratio,'retracement');
  // Expansion beyond the origin is a conditional scenario, never TP1/TP2.
  for(const ratio of [1.272,1.618]){
   const price=turn.price+(from.price-turn.price)*ratio;
   if(positive(price)&&(price-entry)*s>0)extensions.push({price,breakout:from.price,source:label+' 확장 '+ratio});
  }
 }
 if(strategy==='ind-bollinger'){
  const a=f.slice(-20).map(x=>x.c),mid=mean(a),sd=Math.sqrt(mean(a.map(v=>(v-mid)**2)));
  add(mid,'4H 볼린저 중심선','indicator');add(mid+s*2*sd,'4H 반대편 볼린저 밴드','indicator');
 }
 if(strategy==='ind-failed'){
  const a=f.slice(-21,-1);
  if(a.length===20){const hi=Math.max(...a.map(x=>x.h)),lo=Math.min(...a.map(x=>x.l));add((hi+lo)/2,'4H 기존 박스 중앙','indicator');add(s>0?hi:lo,'4H 기존 박스 반대편');}
 }
 // The nearest objective/obstacle is never skipped to manufacture an attractive R.
 // A small execution buffer is a disclosed provisional rule, not a prediction.
 candidates.sort((a,b)=>(a.price-b.price)*s);
 const groups=[];
 for(const x of candidates){
  const g=groups.at(-1);
  if(g&&Math.abs(g.anchor-x.price)<=tol){if(!g.sources.includes(x.source))g.sources.push(x.source);}
  else groups.push({anchor:x.price,sources:[x.source]});
 }
 const fee=entry*costPct/100;
 const buffer=Math.min(.08*atr1,entry*.0005);
 const format=g=>{
  const price=g.anchor-s*buffer,dist=(price-entry)*s;
  if(!positive(price)||!(dist>0))return null;
  const structural=g.sources.some(x=>/스윙|고저점|저항|지지|고점|저점|박스 반대편/.test(x));
  const higher=g.sources.some(x=>/4H|[0-9]일|전일|전주/.test(x));
  const k=Math.floor(g.anchor/bin),concentration=profileMean>0?Math.max(...[-1,0,1].map(d=>profile.get(k+d)??0))/profileMean:null;
  const evidenceScore={structure:structural?30:0,higher:higher?20:0,volume:concentration!==null&&concentration>=1.5?20:0,
   distance:dist/atr1<=2?20:dist/atr1<=4?10:0,secondary:g.sources.some(x=>/되돌림|볼린저|박스 중앙/.test(x))?10:0};
  const basisScore=Object.values(evidenceScore).reduce((a,b)=>a+b,0);
  return {price,pct:(price-entry)/entry*100,rr:dist/risk,net:(dist-fee)/risk,netPayoff:(dist-fee)/(risk+fee),basisScore,evidenceScore,volumeProxy:concentration,
   source:g.sources.join(' + '),anchor:g.anchor,buffer,atrDistance:dist/atr1,structure:true};
 };
 const t1=groups.length?format(groups[0]):null;
 if(!t1)return null;
 const t2=groups.length>1?format(groups[1]):null;
 const conditionalExtension=extensions.filter(x=>(x.price-(t2?.anchor??t1.anchor))*s>0).sort((a,b)=>(a.price-b.price)*s)[0]??null;
 return {t1,t2,conditionalExtension,coverage:{h1:h.length,h4:f.length,m15:m.length},costR:fee/risk};
}
export function structureMode(env){return env?.RADAR_STRUCTURE_TARGETS==='on';}
export function structureTargetLines(ev){
 if(!ev?.t1?.structure)return [];
 const t=ev.t1,short=s=>Array.from(String(s)).slice(0,64).join(''),lines=['양쪽 비용 포함 손익비 1:'+t.netPayoff.toFixed(2)+(Number.isFinite(ev.t2?.netPayoff)?' · 2차 1:'+ev.t2.netPayoff.toFixed(2):''),'손절 근거: '+short(ev.stopReason??'구조 무효선'),'1차 근거: '+short(t.source),'가격 목표 '+Math.abs(t.pct).toFixed(2)+'% · 순가격 '+(Math.abs(t.pct)-ev.costPct).toFixed(2)+'%'];
 if(ev.t2?.structure)lines.push('2차 근거: '+short(ev.t2.source)+' (1차 돌파 확인 후)');
 if(Number.isFinite(t.basisScore))lines.push('1차 근거점수 '+t.basisScore+'/100 (확률 아님) · '+(Number.isFinite(t.volumeProxy)?'봉 거래대금 집중 '+t.volumeProxy.toFixed(1)+'배':'거래대금 근거 부족'));
 if(ev.conditionalExtension)lines.push('확장 관찰 '+ev.conditionalExtension.price.toPrecision(5)+' · '+short(ev.conditionalExtension.source)+' (확정 돌파 후 재검토, TP 아님)');
 return lines;
}

export function structureCohort(closed=[],strategy=null){
 const a=(closed??[]).filter(x=>x.targetModel==='structure-v1'&&(!strategy||x.strategy===strategy)&&Number.isFinite(x.res?.wick?.net));
 const n=a.length,wins=a.filter(x=>x.res.wick.net>0).length;
 const targets=a.filter(x=>x.res.wick.kind==='target').length;
 return {n,wins,winRate:n?wins/n:null,targetRate:n?targets/n:null,meanNetR:n?mean(a.map(x=>x.res.wick.net)):null,
   meanStressR:n&&a.every(x=>Number.isFinite(x.res.wick.netStress))?mean(a.map(x=>x.res.wick.netStress)):null};
}
