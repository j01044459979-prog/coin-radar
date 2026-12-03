// Separate from the live entry feed. Only newly confirmed paper observations qualify.
const F=300000,H=12*F,D=24*H;
const labels={failedBreak:'4시간 가짜 돌파',crowding:'펀딩 과열 후 반전',exhaustion:'매도세 소진 후 반등'};
const strength={aligned:'방향 일치',opposed:'방향 반대',middle:'중립',unknown:'자료 부족'};
const kst=t=>new Date(t+9*H).toISOString().slice(5,16).replace('T',' ');
const price=x=>Number(x.toPrecision(8)).toString();
const id=p=>[p.symbol,p.name,p.start].join('/');
const day=t=>Math.floor((t+9*H)/D);
const pct=x=>(x>0?'+':'')+x.toFixed(2)+'%';

function candidate(p,bars,now){
  if(!labels[p.name]||!['aligned','opposed','middle','unknown'].includes(p.relative)||
    !/^[A-Z0-9]+USDT$/.test(p.symbol)||![1,-1].includes(p.side))return null;
  const x=bars?.filter(b=>b.t+F<=now).at(-1);
  if(!x||x.t<p.start||now-x.t-F>2*F||now-p.start>4*F)return null;
  if(![x.c,p.stop,p.level,p.entry].every(v=>Number.isFinite(v)&&v>0))return null;
  const risk=p.side*(x.c-p.stop)/x.c*100;
  if(!(risk>0&&risk<=3.5&&p.side*(x.c-p.level)>0))return null;
  return {p,x,risk,priority:2*Number(!!p.confirmed)+Number(p.relative==='aligned')};
}

function describe({p,x,risk}){
  const line=[p.symbol+' '+(p.side>0?'롱':'숏')+' 관찰 · '+labels[p.name],
    '5분 종가 '+price(x.c)+' USDT ('+kst(x.t+F)+')',
    '확인선 '+price(p.level)+' · 무효 '+price(p.stop)+' ('+risk.toFixed(2)+'% 거리)',
    '7일 상대강도 '+strength[p.relative]+(p.confirmed?' · 다른 전략도 같은 방향':'')];
  if(Number.isFinite(p.oi15))line.push('감지 당시 15분 미결제약정 '+pct(p.oi15)+
    (Number.isFinite(p.rate)?' · 예상 펀딩 '+pct(p.rate)+' (8시간 환산)':''));
  line.push('모의 추적 종료 예정 '+kst(p.start+D)+' 또는 무효선 도달');
  return line.join('\n');
}

export async function notifyStudy({state,previous,charts,follow={},now,send,save,enabled=true}){
  const s=state.multiStudy;
  const history=(s.notices??[]).filter(a=>now-a.at<2*D);
  s.notices=history;
  const prior=new Set((previous?.open??[]).map(id));
  const fresh=s.open.filter(p=>!prior.has(id(p)));
  const result={status:'idle',newSignals:fresh.length,eligible:0,count:0};
  if(!enabled||state.quiet?.hour===Math.floor(now/H)){
    result.status='muted';await save(state);return result;
  }
  // Never reopen older observations when the feature is enabled or a cache is restored.
  const picks=s.open.filter(p=>p.noticeSince&&p.entry&&now-p.noticeSince<=5*F)
    .map(p=>candidate(p,follow[p.symbol]??charts?.[p.symbol]?.['5m'],now)).filter(Boolean)
    .filter(({p})=>!history.some(a=>a.ids.includes(id(p))||
      (now-a.at<4*H&&a.symbols.includes(p.symbol))))
    .sort((a,b)=>b.priority-a.priority||a.risk-b.risk||a.p.symbol.localeCompare(b.p.symbol));
  for(const p of fresh)p.noticeSince=now;
  result.eligible=picks.length;
  if(!picks.length){await save(state);return result;}
  if(history.filter(a=>day(a.at)===day(now)).length>=4||history.some(a=>now-a.at<15*60000)){
    result.status='limited';await save(state);return result;
  }
  const batch=[];
  for(const x of picks){
    if(batch.some(y=>y.p.symbol===x.p.symbol))continue;
    batch.push(x);
    if(batch.length===3)break;
  }
  const message=['🔎 리치 전략 관찰 · 검증 중',...batch.map(describe),
    '한국시간 기준 · 실전 진입 추천이나 주문이 아닙니다. 고정 익절가 없이 모의 추적합니다.'].join('\n\n');
  const record={at:now,ids:batch.map(x=>id(x.p)),symbols:batch.map(x=>x.p.symbol),status:'reserved'};
  history.push(record);
  result.count=batch.length;
  await save(state);
  try{await send(message);record.status='sent';}
  catch{record.status='unconfirmed';}
  result.status=record.status;
  await save(state);
  return result;
}
