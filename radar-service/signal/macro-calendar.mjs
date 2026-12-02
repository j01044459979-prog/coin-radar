// Official release calendar, independent of trading signals. All timestamps converted to KST.
const M=60000,H=60*M,D=24*H;
export const SOURCES={
  BLS:'https://www.bls.gov/schedule/news_release/bls.ics',
  BEA:'https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics',
  FED:'https://www.federalreserve.gov/newsevents/2026-december.htm'
};
const format=(t,zone='Asia/Seoul')=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(t);
export function parseDate(value,zone){
  const m=/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if(!m)return null;
  const [,y,mo,d,h,mi,s,z]=m, base=Date.UTC(+y,+mo-1,+d,+h,+mi,+s);
  if(z)return base;
  if(!['America/New_York','US/Eastern'].includes(zone))return null;
  const desired=y+'-'+mo+'-'+d+' '+h+':'+mi+':'+s;
  for(const offset of [4,5]){const t=base+offset*H;if(format(t,'America/New_York')===desired)return t;}
  return null;
}
export function classification(name){
  if(/^Consumer Price Index\b/i.test(name))return ['CPI 소비자물가',3];
  if(/^Employment Situation\b/i.test(name))return ['고용보고서(NFP·실업률)',3];
  if(/^Personal Income and Outlays\b/i.test(name))return ['PCE 물가·개인소득/지출',3];
  if(/^Producer Price Index\b/i.test(name))return ['PPI 생산자물가',2];
  if(/^Job Openings and Labor Turnover\b/i.test(name))return ['JOLTS 구인·이직',2];
  if(/^(GDP \(|Gross Domestic Product,)/i.test(name))return ['GDP 국내총생산',2];
  if(/^Employment Cost Index\b/i.test(name))return ['ECI 고용비용',2];
  if(/^U.S. International Trade in Goods and Services\b/i.test(name))return ['미국 무역수지',1];
  if(/^Productivity and Costs\b/i.test(name))return ['생산성·노동비용',1];
  if(/^Import and Export Price Indexes\b/i.test(name))return ['수출입 물가',1];
  return null;
}
export function parseCalendar(text,source,now){
  const unfolded=text.replace(/\r?\n[ \t]/g,'');
  if(!/BEGIN:VCALENDAR/.test(unfolded)||!/END:VCALENDAR/.test(unfolded))throw Error('invalid calendar');
  const zone=/^X-WR-TIMEZONE:(.*)$/m.exec(unfolded)?.[1]?.trim();
  const out=[];let latest=0,seen=0;
  for(const match of unfolded.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)){
    const body=match[1], name=/^SUMMARY(?:;[^:]*)?:(.*)$/m.exec(body)?.[1]?.trim(), dt=/^DTSTART((?:;[^:]*)?):(.*)$/m.exec(body);
    if(!name||!dt||/^STATUS:CANCELLED/m.test(body))continue;
    const tz=/TZID=([^;:]+)/.exec(dt[1])?.[1]??zone??'America/New_York',at=parseDate(dt[2].trim(),tz);
    if(!Number.isFinite(at))continue;
    latest=Math.max(latest,at);seen++;
    const c=classification(name);
    if(c&&at>=now-D&&at<=now+7*D)out.push({at,name:c[0],stars:c[1],source});
  }
  if(!seen||latest<now)throw Error('calendar expired or unreadable');
  return out;
}
// FED calendar manually verified 2026-12-02. Do not extrapolate future dates.
// Source confirms December 9 14:00/14:30 ET and December 30 14:00 ET.
export function fedCalendar(now){
  if(now>=Date.UTC(2027,0,1,5))throw Error('Fed schedule needs refresh');
  return [
    {at:Date.UTC(2026,11,9,19),name:'FOMC 금리 결정',stars:3,source:'FED'},
    {at:Date.UTC(2026,11,9,19,30),name:'연준 의장 기자회견',stars:3,source:'FED'},
    {at:Date.UTC(2026,11,30,19),name:'FOMC 의사록',stars:2,source:'FED'}
  ].filter(x=>x.at>=now-D&&x.at<=now+7*D);
}
export async function refreshCalendar(now,fetcher=fetch){
  const results=await Promise.all(['BLS','BEA','FED'].map(async source=>{
    try{
      if(source==='FED')return {source,events:fedCalendar(now)};
      const r=await fetcher(SOURCES[source],{signal:AbortSignal.timeout(7000),headers:{'User-Agent':'Mozilla/5.0 Calendar reader'}});
      if(!r.ok)throw Error('HTTP '+r.status);
      return {source,events:parseCalendar(await r.text(),source,now)};
    }catch{return {source,error:true,events:[]};}
  }));
  return {at:now,events:results.flatMap(x=>x.events).sort((a,b)=>a.at-b.at),failed:results.filter(x=>x.error).map(x=>x.source)};
}
export const eventKey=e=>e.source+':'+e.name+':'+e.at;
export function planMessages(st,now){
  const kst=new Date(now+9*H), hour=kst.getUTCHours(), day=kst.toISOString().slice(0,10), dayStart=Date.parse(day+'T06:00:00+09:00');
  const events=[...new Map((st.calendar?.events??[]).map(e=>[eventKey(e),e])).values()];
  const jobs=[];
  if(hour>=6&&hour<12&&!st.sent?.['daily:'+day]){
    const today=events.filter(e=>e.at>=dayStart&&e.at<dayStart+D);
    const lines=['🌐 RICH300 경제지표 일정',day+' 06:00 ~ 다음날 06:00 KST',...today.map(e=>'★'.repeat(e.stars)+' '+format(e.at).slice(5,16)+' '+e.name)];
    if(!today.length)lines.push(st.calendar.failed.length?'확인된 일정 없음 (일부 출처 미확인)':'현재 수집 범위 내 주요 발표 없음');
    if(st.calendar.failed.length)lines.push('⚠️ 미확인 출처: '+st.calendar.failed.join(', ')+' · 일정 없음으로 간주 금지');
    lines.push('수집 범위: BLS·BEA 및 확인된 12월 FOMC 일정. ISM·소매판매·실업수당 등 미포함.','★★★ 발표 전후 스프레드·증거금·손절거리 확인. 자동 청산 없음.',...Object.entries(SOURCES).map(([k,v])=>k+' '+v));
    jobs.push({keys:['daily:'+day],text:lines.join('\n')});
  }
  // Five-minute runner can deliver inside the time window, never after publication.
  for(const e of events.filter(e=>e.stars===3)){
    const remaining=(e.at-now)/M;
    const lead=remaining>5&&remaining<=30?30:remaining>0&&remaining<=5?5:null;
    if(lead===null)continue;
    const key=eventKey(e)+':'+lead;
    if(st.sent?.[key])continue;
    jobs.push({keys:[key],text:['🚨 RICH300 ★★★ 경제지표 경고',e.name+' · '+format(e.at).slice(0,16)+' KST','발표까지 약 '+Math.ceil(remaining)+'분','변동성 확대·슬리피지 주의 · 보유 포지션 및 손절 거리 점검',SOURCES[e.source]].join('\n')});
  }
  return jobs;
}
export async function runMacro({state,now,send,save,fetcher=fetch,env=process.env}){
  if(String(env.RADAR_MACRO??'on').toLowerCase()!=='on'||state.quiet?.hour===Math.floor(now/H))return {skipped:true};
  const st=state.macroCalendar??={sent:{}};
  if(!st.calendar||now-st.calendar.at>=H){
    st.calendar=await refreshCalendar(now,fetcher);
    for(const [key,at] of Object.entries(st.sent))if(now-at>8*D)delete st.sent[key];
    await save(state);
  }
  const jobs=planMessages(st,now);
  let sent=0,unconfirmed=0;
  for(const job of jobs){
    for(const k of job.keys)st.sent[k]=now;
    await save(state);
    try{await send(job.text);sent++;}catch{unconfirmed++;}
  }
  return {sent,unconfirmed,failed:st.calendar.failed};
}
