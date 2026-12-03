// Independent risk alerts and paper observations. No live trade feed or order path.
const M=60000,F=5*M,Q=15*M,H=60*M;
const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
const high=a=>Math.max(...a.map(x=>x.h)),low=a=>Math.min(...a.map(x=>x.l));
const valid=b=>Number.isSafeInteger(b.t)&&b.t%F===0&&[b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)
  &&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c)&&Number.isFinite(b.q)&&b.q>=0;
const kst=t=>new Date(t+9*H).toISOString().slice(5,16).replace('T',' ');
const price=x=>Number(x.toPrecision(7)).toLocaleString('en-US',{maximumSignificantDigits:7});
export function quarters(raw,now){
  const end=Math.floor(now/Q)*Q;
  const a=raw.filter(b=>b.t>=end-21*Q&&b.t<end);
  if(a.length!==63||a.some((b,i)=>!valid(b)||b.t!==end-21*Q+i*F))return [];
  const out=[];
  for(let i=0;i<a.length;i+=3){
    const g=a.slice(i,i+3);
    out.push({t:g[0].t,o:g[0].o,h:high(g),l:low(g),c:g[2].c,q:g.reduce((s,b)=>s+b.q,0)});
  }
  return out;
}
export function detect(symbol,b){
  if(b.length!==21)return null;
  const last=b.at(-1),prev=b.slice(0,-1),recent=prev.slice(-4);
  const q=avg(prev.map(x=>x.q)),range=avg(prev.map(x=>x.h-x.l));
  if(!(q>0&&range>0))return null;
  const sign=last.c>high(recent)?1:last.c<low(recent)?-1:0;
  if(!sign||sign*(last.c-last.o)<=0)return null;
  const level=sign>0?high(recent):low(recent),volume=last.q/q;
  const move=100*(last.c/last.o-1);
  // Impulse followed by four quieter bars with rising lows or falling highs.
  const impulse=prev.slice(-8,-4);
  const drift=sign*(impulse.at(-1).c-impulse[0].o);
  const continuation=drift>=2*range && high(recent)-low(recent)<=drift
    &&avg(recent.map(x=>x.q))<avg(impulse.map(x=>x.q))
    &&(sign>0?recent.at(-1).l>recent[0].l:recent.at(-1).h<recent[0].h)
    &&volume>=1.1;
  if(volume<1.5&&!continuation)return null;
  return {symbol,sign,level,volume,move,range,close:last.c,t:last.t+Q,
    kind:continuation?'continuation':'break',extended:Math.abs(last.c-level)>range||last.h-last.l>2.5*range};
}

function breadth(s,market,at){
  const prices=Object.fromEntries(market.filter(x=>Number.isFinite(x.last)&&x.last>0).map(x=>[x.instId,x.last]));
  s.history=s.history.filter(x=>at>x.at&&at-x.at<=22*M);
  const ref=s.history.filter(x=>Math.abs(at-x.at-Q)<=4*M)
    .sort((a,b)=>Math.abs(at-a.at-Q)-Math.abs(at-b.at-Q))[0];
  s.history.push({at,prices});
  const moves=Object.entries(prices).filter(([id])=>ref?.prices[id]>0).map(([id,p])=>p/ref.prices[id]-1);
  return {n:moves.length,minutes:ref?Math.round((at-ref.at)/M):0,
    up:moves.filter(x=>x>0).length,down:moves.filter(x=>x<0).length};
}

// Enter only at the first five-minute open after detection. Gaps are censored.
function advance(p,raw,now){
  for(const b of raw){
    if(b.t<p.next||b.t+F>now)continue;
    if(!valid(b)||b.t!==p.next)return 'gap';
    if(!p.entry){
      p.entry=b.o;
      p.risk=p.sign*(b.o-p.stop);
      if(p.risk<=0||p.risk/b.o>0.035||p.sign*(b.o-p.level)<=0||
        p.sign*(b.o-p.level)>p.range||2-0.0015*b.o/p.risk<1.5)return 'skip';
      p.target=b.o+p.sign*2*p.risk;
    }
    p.next+=F;
    if(p.next<=p.t+H&&p.sign*(b.c-p.level)<0)p.reclaimed=true;
    const hitStop=p.sign>0?b.l<=p.stop:b.h>=p.stop;
    const hitTarget=p.sign>0?b.h>=p.target:b.l<=p.target;
    const kind=hitStop?'stop':hitTarget?'target':p.next>=p.start+12*H?'time':null;
    if(kind){
      const exit=hitStop?(p.sign*(b.o-p.stop)<0?b.o:p.stop):hitTarget?p.target:b.c;
      const gross=p.sign*(exit-p.entry)/p.risk;
      return {kind,net:gross-0.0015*p.entry/p.risk,stress:gross-0.003*p.entry/p.risk};
    }
  }
  return now-p.start>13*H?'gap':null;
}
function paper(s,charts,events,now){
  s.open=s.open.filter(p=>{
    const outcome=advance(p,charts[p.symbol]?.['5m']??[],now);
    if(!outcome)return true;
    if(typeof outcome==='string')s[outcome]++;
    else s.closed.push({...p,setup:p.kind,...outcome});
    return false;
  });
  s.closed=s.closed.slice(-300);
  for(const e of events){
    const key=e.symbol+':'+e.sign;
    if(e.extended||s.open.some(p=>p.symbol===e.symbol)||e.t-(s.last[key]??0)<H)continue;
    if(s.open.length>=60){s.capacity++;continue;}
    const start=(Math.floor(now/F)+1)*F;
    s.open.push({...e,start,next:start,stop:e.level-e.sign*0.5*e.range});
    s.last[key]=e.t;
  }
  const stats={};
  for(const p of s.closed){
    const k=p.setup+(p.sign>0?'Long':'Short');
    const a=stats[k]??={n:0,wins:0,reclaimed:0,sum:0,stress:0};
    a.n++;a.wins+=Number(p.net>0);a.reclaimed+=Number(!!p.reclaimed);a.sum+=p.net;a.stress+=p.stress;
  }
  for(const a of Object.values(stats)){a.meanR=a.sum/a.n;a.stressR=a.stress/a.n;delete a.sum;delete a.stress;}
  return {open:s.open.length,closed:s.closed.length,gap:s.gap,skip:s.skip,capacity:s.capacity,stats};
}

export async function runShock({state,snapshot,now,send,save,mode='on'}){
  if(!['on','paper'].includes(mode)||!snapshot?.charts||!Number.isFinite(snapshot.at)||
    now<snapshot.at||now-snapshot.at>10*M)return {skipped:true};
  const s=structuredClone(state.shock??{history:[],open:[],closed:[],last:{},alerts:{},gap:0,skip:0,capacity:0});
  const market=breadth(s,snapshot.market??[],snapshot.marketAt??snapshot.at);
  const events=[];let n=0,up=0,down=0,total=0,normal=0;
  for(const [symbol,chart] of Object.entries(snapshot.charts)){
    if(!/^[A-Z0-9]+USDT$/.test(symbol))continue;
    const bars=quarters(chart['5m']??[],now);
    if(!bars.length)continue;
    n++;
    const b=bars.at(-1);
    total+=b.q;normal+=avg(bars.slice(0,-1).map(x=>x.q));
    up+=Number(b.c>b.o);down+=Number(b.c<b.o);
    const event=detect(symbol,bars);
    if(event)events.push(event);
  }
  events.sort((a,b)=>Math.abs(b.move)-Math.abs(a.move));
  const volumeRatio=normal>0?total/normal:null;
  const result={market,n,up,down,volumeRatio,events:events.map(e=>[e.symbol,e.sign,e.kind,e.extended]),
    paper:paper(s,snapshot.charts,events,now),delivery:'none'};
  const groups=[];
  for(const sign of [-1,1]){
    const side=events.filter(e=>e.sign===sign),btc=side.find(e=>e.symbol==='BTCUSDT');
    const moving=sign>0?market.up:market.down,local=sign>0?up:down;
    const broad=n>=20&&volumeRatio>=1.2&&side.length>=Math.max(4,Math.ceil(n*0.12))&&local/n>=0.7
      &&(market.n<50||moving/market.n>=0.65);
    const major=btc&&Math.abs(btc.move)>=0.7&&btc.volume>=1.5;
    if(!broad&&!major)continue;
    const first=major?btc:side[0],severity=Number(broad)+Number(!!major)+Number(Boolean(major&&Math.abs(btc.move)>=2));
    const prior=s.alerts[sign];
    if(prior&&(first.t<=prior.t||first.t-prior.t<H&&severity<=prior.severity))continue;
    const direction=sign>0?'상승':'하락',verb=sign>0?'상향 돌파':'하향 이탈';
    const lines=[(sign>0?'🟢 ':'🔴 ')+(major?'BTC ':'')+(broad?'동시 ':'')+direction+' 경보',
      kst(first.t)+' 한국시간 · 15분봉 마감',
      first.symbol.replace(/USDT$/,'')+' '+price(first.close)+' USDT ('+first.move.toFixed(2)+'%)',
      '직전 1시간 '+(sign>0?'고점 ':'저점 ')+price(first.level)+' '+verb,
      '거래대금은 직전 20봉 평균의 '+first.volume.toFixed(2)+'배',
      '정밀 감시 '+n+'개 중 '+local+'개 '+direction+' · 거래대금 동반 돌파 '+side.length+'개',
      '정밀 감시 합산 거래대금 '+volumeRatio.toFixed(2)+'배'];
    if(market.n)lines.push('시장 '+market.n+'개 중 '+moving+'개 '+direction+' (약 '+market.minutes+'분 전 대비)');
    lines.push('관찰 '+[first,...side.filter(e=>e!==first)].slice(0,3).map(e=>e.symbol.replace(/USDT$/,'')+
      (e.kind==='continuation'?' 재돌파':'')+(e.extended?' 이격 주의':'')).join(' · '),
      (sign>0?'숏':'롱')+' 보유 위험 점검 · 급변 관찰용이며 진입 추천이 아닙니다.');
    groups.push({sign,t:first.t,severity,text:lines.join('\n')});
  }
  state.shock=s;
  const muted=mode!=='on'||state.quiet?.hour===Math.floor(now/H)||now%Q>10*M;
  if(!groups.length||muted){await save(state);if(groups.length)result.delivery='suppressed';return result;}
  // Persist reservation first. Never blindly retry an ambiguous Telegram response.
  for(const g of groups)s.alerts[g.sign]={t:g.t,severity:g.severity,status:'pending'};
  await save(state);
  try{await send(groups.map(g=>g.text).join('\n\n'));result.delivery='sent';}
  catch{result.delivery='unconfirmed';}
  for(const g of groups)s.alerts[g.sign].status=result.delivery;
  await save(state);
  return result;
}
