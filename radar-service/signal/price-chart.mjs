// Price-only reference plan. No allocation or assumed average shown to users.
import {C,esc,renderPng} from '../chart.mjs';
import {verifiedPrice} from './rich300.mjs';
export const priceFmt=n=>Number(n.toPrecision(9)).toString();
export const signedPct=n=>(n>=0?'+':'-')+Math.abs(n).toFixed(2)+'%';
// extras: buildEntryPlan 이 만든 구조 기반 추가 진입 [{price,basis}]. 고정 비율·보간은 없다. 없으면 E1 하나뿐인 단일 진입.
export function referencePlan({dir,entry,stop,targets=[],swing=false,extras=[]}){
 const s=dir==='LONG'?1:dir==='SHORT'?-1:0,r=(entry-stop)*s;
 if(!s||![entry,stop,r].every(x=>Number.isFinite(x)&&x>0))return null;
 const pct=(p,a)=>(p-a)*s/a*100;
 // 추가 진입은 E1 과 손절 사이에 있고 가까운 순서로만 허용한다(검증은 buildEntryPlan 에서 이미 끝났지만 여기서도 방어).
 const ex=[];
 for(const x of extras){const p=Number(x?.price);if(Number.isFinite(p)&&p>0&&(entry-p)*s>0&&(p-stop)*s>0&&(!ex.length||(ex.at(-1).price-p)*s>0))ex.push({price:p,basis:String(x.basis??''),tfs:x.tfs??[],kinds:x.kinds??[]});if(ex.length>=2)break;}
 const stages=[{price:entry,basis:'전략 진입 조건'},...ex];
 const rows=stages.map(x=>({price:x.price,basis:x.basis,stopPct:pct(stop,x.price)}));
 const valid=targets.filter(x=>Number.isFinite(x)&&x>0&&(x-entry)*s>0);
 return {dir,entry,stop,rows,targets:valid.map(price=>({price,firstPct:pct(price,entry)})),firstStop:pct(stop,entry),swing,mode:rows.length>=3?'triple':rows.length===2?'double':'single'};
}
export const modeText=p=>p.rows.length>=3?'3분할 진입':p.rows.length===2?'2분할 진입':'단일 진입';
export function referenceLines(p){
 if(!p)return [];
 const fmt=priceFmt;
 return ['가격 기준 · 비용 제외 · 매매 방식 '+modeText(p),...p.rows.map((x,i)=>`${i+1}차 ${fmt(x.price)} / 손절 ${signedPct((p.stop-x.price)*(p.dir==='LONG'?1:-1)/x.price*100)}`),
  ...(p.rows.length>1?p.rows.slice(1).map((x,i)=>`${i+2}차 근거: ${x.basis}`):['추가 진입: 유효한 '+(p.dir==='LONG'?'지지':'저항')+' 구간 미확인']),
  ...p.targets.map((x,i)=>`TP${i+1} ${fmt(x.price)} / 1차 기준 ${signedPct(x.firstPct)}`),
  ...(p.targets.length?[]:['고정 익절폭 없음 · 채널 이탈 청산']),
  ...(p.rows.length>1?['추가 진입은 구조 재확인 후에만 검토 · 분할 성과 미검증']:[])];
}
export function buildReferenceSvg(symbol,p,bars,{tf='15m',closeAt,validUntil,strategy='',reasons=[],test=false}={}){
 if(!p||!Array.isArray(bars)||bars.length<20||!Number.isFinite(closeAt))throw Error('missing chart data');
 const fmt=p.net?n=>verifiedPrice(n)??priceFmt(n):priceFmt;
 const a=bars.slice(-48),step=tf==='4H'?14400000:900000;
 if(a.at(-1).t+step!==closeAt||a.some((b,i)=>![b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)||b.h<Math.max(b.o,b.c)||b.l>Math.min(b.o,b.c)||(i&&b.t-a[i-1].t!==step)))throw Error('bad confirmed bars');
 const levels=[...p.rows.map((x,i)=>({key:'E'+(i+1),v:x.price,c:C.entry})),{key:'SL',v:p.stop,c:C.stop},...p.targets.map((x,i)=>({key:'TP'+(i+1),v:x.price,c:C.tp}))];
 const high=Math.max(...a.map(b=>b.h),...levels.map(x=>x.v)),low=Math.min(...a.map(b=>b.l),...levels.map(x=>x.v)),pad=(high-low)*.08||high*.01;
 const y=v=>660-(v-low+pad)/(high-low+2*pad)*480, cw=820/a.length;
 const nRows=p.rows.length,bodyH=46+(nRows===1?44+46:45+48*nRows+2)+44+44*Math.max(1,p.targets.length),topY=720+bodyH+14;
 const brief=Array.isArray(reasons)?reasons.slice(0,4).map(r=>({label:r.label,lines:(Array.isArray(r.lines)&&r.lines.length?r.lines:[String(r.text??'미확인')]).slice(0,2)})):[],rowH=r=>r.lines.length*33+16,panelH=brief.reduce((n,r)=>n+rowH(r),0)+14,height=brief.length?topY+panelH+80:topY+120;
 const out=[],add=x=>out.push(x),t=(x,y,v,size=26,c=C.text)=>add(`<text x="${x}" y="${y}" font-size="${size}" fill="${c}">${esc(String(v))}</text>`);
 add('<rect width="1080" height="'+height+'" fill="'+C.bg+'"/>');
 t(24,56,symbol+'  '+p.dir+'  '+tf,44,p.dir==='LONG'?C.tp:C.stop);
 if(test)t(680,56,'TEST / NO TRADE',25,C.stop);
 const kst=x=>new Date(x+9*3600000).toISOString().slice(5,16).replace('T',' ');
 t(24,100,'KST '+kst(closeAt)+(Number.isFinite(validUntil)?' ~ '+kst(validUntil):''),26,C.muted);
 if(p.net)t(24,140,strategy+' · 추천 '+p.score+'점   |   '+p.structure,25,C.text);
 else t(24,140,strategy|| (p.swing?'SWING / PAPER / PRICE ONLY':'SIGNAL / PRICE ONLY'),25,C.muted);
 for(const [i,b] of a.entries()){const x=28+(i+.5)*cw,c=b.c>=b.o?C.up:C.down;add(`<line x1="${x}" x2="${x}" y1="${y(b.h)}" y2="${y(b.l)}" stroke="${c}" stroke-width="2"/><rect x="${x-cw*.3}" y="${Math.min(y(b.o),y(b.c))}" width="${cw*.6}" height="${Math.max(2,Math.abs(y(b.o)-y(b.c)))}" fill="${c}"/>`);}
 levels.sort((a,b)=>y(a.v)-y(b.v));for(let i=0;i<levels.length;i++)levels[i].ty=Math.max(y(levels[i].v),i?levels[i-1].ty+34:185);
 for(let i=levels.length-1;i>=0;i--)levels[i].ty=Math.min(levels[i].ty,i<levels.length-1?levels[i+1].ty-34:660);
 for(const l of levels){add(`<path d="M24 ${y(l.v)} H850 L865 ${l.ty}" stroke="${l.c}" stroke-width="2" fill="none" stroke-dasharray="6 4"/>`);t(870,l.ty+7,l.key+' '+fmt(l.v),22,l.c);}
 // 단일 진입이면 표 없이 E1·손절만, 2·3분할이면 존재하는 단계만 표로 보여 준다(없는 단계의 줄·선은 만들지 않는다).
 const n=p.rows.length;let cy=720;
 t(24,cy,'매매 방식: '+modeText(p),33);cy+=46;
 if(n===1){
  t(24,cy,'1차 진입 '+fmt(p.rows[0].price),28,C.entry);cy+=44;
  if(p.net)t(24,cy,'바이낸스 선물 · '+p.limit,26,C.muted);
  else t(24,cy,'추가 진입: 유효한 '+(p.dir==='LONG'?'지지':'저항')+' 구간 미확인',26,C.muted);cy+=46;
 }else{
  t(24,cy,'단계',24,C.muted);t(180,cy,'진입가',24,C.muted);t(500,cy,'손절 기준',24,C.muted);t(825,cy,'손절폭',24,C.muted);cy+=45;
  p.rows.forEach((x,i)=>{t(24,cy,'E'+(i+1),28,C.entry);t(180,cy,fmt(x.price),28);t(500,cy,fmt(p.stop),28);t(825,cy,signedPct((p.stop-x.price)*(p.dir==='LONG'?1:-1)/x.price*100),28,C.stop);cy+=48;});
  cy+=2;
 }
 t(24,cy,'SL '+fmt(p.stop)+'  |  1차 '+signedPct(p.firstStop),28,C.stop);cy+=44;
 p.targets.forEach((x,i)=>{t(24,cy,'TP'+(i+1)+' '+fmt(x.price)+'  |  1차 '+signedPct(x.firstPct)+(p.net?'   |   비용 반영 '+p.net[i].toFixed(2)+'R':''),28,C.tp);cy+=44;});
 if(!p.targets.length){t(24,cy,'TP: 20-bar channel exit / no fixed %',28,C.tp);cy+=44;}
 if(brief.length){
  add('<rect x="20" y="'+topY+'" width="1040" height="'+panelH+'" rx="12" fill="'+C.panel+'"/>');
  let yy=topY+14;
  brief.forEach((r,i)=>{
   t(36,yy+27,r.label,25,/손절/.test(r.label)?C.stop:/익절/.test(r.label)?C.tp:C.entry);
   r.lines.forEach((ln,j)=>{
    const value=String(ln),units=[...value].reduce((n,c)=>n+(c.codePointAt(0)>127?1:.56),0);
    t(232,yy+27+j*33,value,Math.min(25,Math.max(17,Math.floor(805/Math.max(1,units)))),C.text);
   });
   yy+=rowH(r);
  });
  t(24,topY+panelH+44,p.net?'손절선 도달 또는 기한 경과 시 무효 · '+(nRows>1?p.limit+' · ':'')+'가상 추적 전용':'가격 기준 · 비용 제외 · '+(nRows>1?'추가 진입 구조 재확인 · ':'')+'실제 체결 아님',23,C.muted);
 }else{
  t(24,topY+40,'가격 기준 · 비용 제외 · 실제 체결 아님',24,C.muted);
 }
 return '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="'+height+'" viewBox="0 0 1080 '+height+'">'+out.join('')+'</svg>';
}
export const renderReferenceChart=(symbol,p,bars,opts)=>renderPng(buildReferenceSvg(symbol,p,bars,opts),1080);
