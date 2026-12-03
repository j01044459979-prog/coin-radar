// Independent, observation-only daily OKX momentum history. No orders or position changes.
const H=3600000,D=24*H;
const valid=x=>Number.isFinite(x)&&x>0;
const symbol=x=>typeof x==='string'&&/^[A-Z0-9]+-USDT-SWAP$/.test(x);
const short=x=>x.replace(/-USDT-SWAP$/,'USDT');
const pct=x=>Number.isFinite(x)?(x>=0?'+':'')+x.toFixed(1)+'%':'미확인';
export const kstDate=now=>new Date(now+9*H).toISOString().slice(0,10);
export function rankMarket(market,minTurnover=1000000){
  const seen=new Set();
  return (market??[]).filter(x=>symbol(x.instId)&&valid(x.last)&&Number.isFinite(x.change24h)&&x.change24h>0&&x.turnover>=minTurnover)
    .sort((a,b)=>b.change24h-a.change24h||a.instId.localeCompare(b.instId))
    .filter(x=>{if(seen.has(x.instId))return false;seen.add(x.instId);return true;})
    .slice(0,20).map(x=>({id:x.instId,price:x.last,change:x.change24h,turnover:x.turnover}));
}
export function updateRotation(prev,market,rows,now){
  const st=structuredClone(prev??{days:{},tracks:{},lastHour:null});
  st.days??={};st.tracks??={};
  const date=kstDate(now),hour=Math.floor(now/H),kstHour=new Date(now+9*H).getUTCHours();
  const daily=kstHour>=6&&kstHour<12&&!st.days[date];
  if(daily){
    const picks=rankMarket(market);
    st.days[date]={at:now,picks,status:'attempted'};
    for(const p of picks){
      let t=st.tracks[p.id];
      if(!t||now-t.lastSeen>30*D)t=st.tracks[p.id]={peak:p.price,low:p.price,phase:'watch',lastSeen:now,cycles:0};
      t.lastSeen=now;
    }
  }
  const alerts=[],blocked={};
  const miss=key=>{blocked[key]=(blocked[key]??0)+1;};
  if(st.lastHour!==hour){
    st.lastHour=hour;
    const quotes=new Map(market.map(x=>[x.instId,x])), analysis=new Map((rows??[]).map(x=>[x.instId,x]));
    for(const [id,t] of Object.entries(st.tracks)){
      if(now-t.lastSeen>30*D)continue;
      const q=quotes.get(id);if(!valid(q?.last)){miss('missingQuote');continue;}
      const price=q.last;
      if(price>=t.peak){
        if(t.phase==='rebound'){t.cycles++;t.phase='watch';}
        if(t.phase==='invalid'||t.phase==='pullback')t.phase='watch';
        t.peak=price;t.low=price;
      }
      const drop=100*(price/t.peak-1);
      if(t.phase==='watch'&&drop<=-8){t.phase='pullback';t.low=price;}
      if(t.phase==='pullback'){
        t.low=Math.min(t.low,price);
        if(100*(t.low/t.peak-1)<-25)t.phase='invalid';
        else {
          const r=analysis.get(id),h=r?.mtf?.['1H'],f=r?.mtf?.['4H'];
          const fresh=(v,span)=>Number.isFinite(v?.lastClosedAt)&&v.lastClosedAt<=now&&now-v.lastClosedAt<=span+120000;
          const rebound=100*(price/t.low-1);
          const checks={
            rebound:rebound>=3, distance:drop<=-3, fresh:fresh(h,H)&&fresh(f,4*H),
            trend:h?.dir==='UP'&&f?.dir==='UP',
            support:valid(h?.support?.at(-2))&&h.support.at(-1)>h.support.at(-2),
            volume:Number.isFinite(r?.volume)&&r.volume>=1.5
          };
          for(const [key,ok] of Object.entries(checks))if(!ok)miss(key);
          if(Object.values(checks).every(Boolean)){
            t.phase='rebound';t.reboundAt=now;
            alerts.push({id,price,drop,rebound});
          }
        }
      }
      t.lastPrice=price;t.drop=drop;t.checkedAt=now;
    }
  }
  return {state:st,daily,alerts,blocked};
}
export function dailyText(st,date){
  const d=st.days[date],p=d.picks;
  const dates=Object.keys(st.days).sort();
  const counts=(id,n)=>dates.filter(k=>{const age=(Date.parse(date)-Date.parse(k))/D;return age>=0&&age<n&&st.days[k].picks.some(x=>x.id===id);}).length;
  const labels={watch:'고점 추적',pullback:'눌림 관찰',rebound:'재상승 관찰',invalid:'깊은 조정'};
  const lines=['♻️ RICH300 순환 펌핑 TOP 20',date+' '+new Date(d.at+9*H).toISOString().slice(11,16)+' KST · 최근 24시간','OKX USDT 무기한 · 거래대금 100만 USDT 이상 · 상승 종목만','순위 / 24h 상승 / 7·14·30일 등장 / 현재 상태'];
  p.forEach((x,i)=>{const t=st.tracks[x.id];lines.push((i+1)+'. '+short(x.id)+' '+pct(x.change)+' | '+[7,14,30].map(n=>counts(x.id,n)).join('/')+'회 | '+(labels[t?.phase]??'미확인'));});
  if(!p.length)lines.push('조건을 충족한 상승 종목 없음');
  const candidates=Object.entries(st.tracks).filter(([,t])=>t.checkedAt&&d.at-t.checkedAt<H*2&&d.at-t.lastSeen<=30*D&&['pullback','rebound'].includes(t.phase)).sort((a,b)=>Number(b[1].phase==='rebound')-Number(a[1].phase==='rebound')||b[1].lastSeen-a[1].lastSeen).slice(0,5);
  lines.push('','최근 30일 눌림/재상승 관찰');
  for(const [id,t] of candidates)lines.push(short(id)+' '+pct(t.drop)+' · '+labels[t.phase]+' · 고점 회복 '+t.cycles+'회');
  if(!candidates.length)lines.push('현재 확인된 후보 없음');
  lines.push('누적 수집일 '+dates.length+'일 · 순위 등장 횟수는 별도 펌핑 횟수가 아님','관찰용 · 확정 진입 신호 아님');
  return lines.join('\n');
}
export async function runRotation({state,snapshot,now,send,save,env={}}){
  if(String(env.RADAR_ROTATION_DAILY??'on').toLowerCase()!=='on'||!Array.isArray(snapshot?.market)||!snapshot.market.length||!Number.isFinite(snapshot.at)||snapshot.at>now||now-snapshot.at>15*60000||state.quiet?.hour===Math.floor(now/H))return {skipped:true};
  const old=state.rotationPump;
  const r=updateRotation(old,snapshot.market,snapshot.rows,now);
  if(!r.daily&&r.state.lastHour===old?.lastHour)return {skipped:true};
  state.rotationPump=r.state;
  try{await save(state);}catch(e){state.rotationPump=old;throw e;}
  const date=kstDate(now);
  if(r.daily){
    try{await send(dailyText(r.state,date));r.state.days[date].status='sent';}
    catch{r.state.days[date].status='delivery-unconfirmed';}
  }
  // Observation alert is isolated from existing entry pipeline. At most one batch per hour.
  if(r.alerts.length)try{await send(['♻️ 순환 펌핑 재상승 관찰',...r.alerts.map(a=>short(a.id)+' · 고점 대비 '+pct(a.drop)+' · 저점 반등 '+pct(a.rebound)),'1H/4H 상승 구조 및 거래량 회복 확인 · 진입 신호 아님'].join('\n'));}catch{console.log('ROTATION rebound delivery unconfirmed');}
  if(r.daily)await save(state);
  return {daily:r.daily,status:r.daily?r.state.days[date].status:null,alerts:r.alerts.length,blocked:r.blocked};
}
