// Price-only reference plan. No allocation or assumed average shown to users.
import {C,esc,renderPng} from '../chart.mjs';
export const priceFmt=n=>Number(n.toPrecision(9)).toString();
export const signedPct=n=>(n>=0?'+':'-')+Math.abs(n).toFixed(2)+'%';
export function referencePlan({dir,entry,stop,targets=[],swing=false}){
 const s=dir==='LONG'?1:dir==='SHORT'?-1:0,r=(entry-stop)*s;
 if(!s||![entry,stop,r].every(x=>Number.isFinite(x)&&x>0))return null;
 // Swing references stay inside the existing 0.25R no-chase range.
 const stages=(swing?[0,.125,.25]:[0,.3,.6]).map(k=>entry-s*k*r);
 if(stages.some(x=>!(x>0)))return null;
 const pct=(p,a)=>(p-a)*s/a*100;
 const rows=stages.map((price,i)=>{const average=stages.slice(0,i+1).reduce((a,b)=>a+b,0)/(i+1);return {price,average,stopPct:pct(stop,average)};});
 const valid=targets.filter(x=>Number.isFinite(x)&&x>0&&(x-entry)*s>0);
 return {dir,entry,stop,rows,targets:valid.map(price=>({price,firstPct:pct(price,entry),averagePct:pct(price,rows.at(-1).average)})),firstStop:pct(stop,entry),averageStop:rows.at(-1).stopPct,swing};
}
export function referenceLines(p){
 if(!p)return [];
 const fmt=priceFmt;
 return ['가격 기준 · 비용 제외',...p.rows.map((x,i)=>`${i+1}차 ${fmt(x.price)} / 손절 ${signedPct((p.stop-x.price)*(p.dir==='LONG'?1:-1)/x.price*100)}`),
  ...p.targets.map((x,i)=>`TP${i+1} ${fmt(x.price)} / 1차 기준 ${signedPct(x.firstPct)}`),
  ...(p.targets.length?[]:['고정 익절폭 없음 · 채널 이탈 청산']),
  '2·3차는 구조 확인 후 검토 · 분할 성과 미검증'];
}
export function buildReferenceSvg(symbol,p,bars,{tf='15m',closeAt,validUntil,strategy='',reasons=[],test=false}={}){
 if(!p||!Array.isArray(bars)||bars.length<20||!Number.isFinite(closeAt))throw Error('missing chart data');
 const a=bars.slice(-48),step=tf==='4H'?14400000:900000;
 if(a.at(-1).t+step!==closeAt||a.some((b,i)=>![b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)||b.h<Math.max(b.o,b.c)||b.l>Math.min(b.o,b.c)||(i&&b.t-a[i-1].t!==step)))throw Error('bad confirmed bars');
 const levels=[...p.rows.map((x,i)=>({key:'E'+(i+1),v:x.price,c:C.entry})),{key:'SL',v:p.stop,c:C.stop},...p.targets.map((x,i)=>({key:'TP'+(i+1),v:x.price,c:C.tp}))];
 const high=Math.max(...a.map(b=>b.h),...levels.map(x=>x.v)),low=Math.min(...a.map(b=>b.l),...levels.map(x=>x.v)),pad=(high-low)*.08||high*.01;
 const y=v=>660-(v-low+pad)/(high-low+2*pad)*480, cw=820/a.length;
 const brief=Array.isArray(reasons)?reasons.slice(0,3).map(r=>({label:r.label,lines:(Array.isArray(r.lines)&&r.lines.length?r.lines:[String(r.text??'미확인')]).slice(0,2)})):[],rowH=r=>r.lines.length*33+16,panelH=brief.reduce((n,r)=>n+rowH(r),0)+14,height=brief.length?1091+panelH+80:1180;
 const out=[],add=x=>out.push(x),t=(x,y,v,size=26,c=C.text)=>add(`<text x="${x}" y="${y}" font-size="${size}" fill="${c}">${esc(String(v))}</text>`);
 add('<rect width="1080" height="'+height+'" fill="'+C.bg+'"/>');
 t(24,56,symbol+'  '+p.dir+'  '+tf,44,p.dir==='LONG'?C.tp:C.stop);
 if(test)t(680,56,'TEST / NO TRADE',25,C.stop);
 const kst=x=>new Date(x+9*3600000).toISOString().slice(5,16).replace('T',' ');
 t(24,100,'KST '+kst(closeAt)+(Number.isFinite(validUntil)?' ~ '+kst(validUntil):''),26,C.muted);
 t(24,140,strategy|| (p.swing?'SWING / PAPER / PRICE ONLY':'SIGNAL / PRICE ONLY'),25,C.muted);
 for(const [i,b] of a.entries()){const x=28+(i+.5)*cw,c=b.c>=b.o?C.up:C.down;add(`<line x1="${x}" x2="${x}" y1="${y(b.h)}" y2="${y(b.l)}" stroke="${c}" stroke-width="2"/><rect x="${x-cw*.3}" y="${Math.min(y(b.o),y(b.c))}" width="${cw*.6}" height="${Math.max(2,Math.abs(y(b.o)-y(b.c)))}" fill="${c}"/>`);}
 levels.sort((a,b)=>y(a.v)-y(b.v));for(let i=0;i<levels.length;i++)levels[i].ty=Math.max(y(levels[i].v),i?levels[i-1].ty+34:185);
 for(let i=levels.length-1;i>=0;i--)levels[i].ty=Math.min(levels[i].ty,i<levels.length-1?levels[i+1].ty-34:660);
 for(const l of levels){add(`<path d="M24 ${y(l.v)} H850 L865 ${l.ty}" stroke="${l.c}" stroke-width="2" fill="none" stroke-dasharray="6 4"/>`);t(870,l.ty+7,l.key+' '+priceFmt(l.v),22,l.c);}
 t(24,720,'3단계 분할 진입 관심가',33);
 t(24,762,'단계',24,C.muted);t(180,762,'진입가',24,C.muted);t(500,762,'손절 기준',24,C.muted);t(825,762,'손절폭',24,C.muted);
 p.rows.forEach((x,i)=>{const yy=807+i*48;t(24,yy,'E'+(i+1),28,C.entry);t(180,yy,priceFmt(x.price),28);t(500,yy,priceFmt(p.stop),28);t(825,yy,signedPct((p.stop-x.price)*(p.dir==='LONG'?1:-1)/x.price*100),28,C.stop);});
 t(24,965,'SL '+priceFmt(p.stop)+'  |  1차 '+signedPct(p.firstStop),28,C.stop);
 p.targets.forEach((x,i)=>t(24,1009+i*43,'TP'+(i+1)+' '+priceFmt(x.price)+'  |  1차 '+signedPct(x.firstPct),28,C.tp));
 if(!p.targets.length)t(24,1009,'TP: 20-bar channel exit / no fixed %',28,C.tp);
 if(brief.length){
  add('<rect x="20" y="1091" width="1040" height="'+panelH+'" rx="12" fill="'+C.panel+'"/>');
  let yy=1091+14;
  brief.forEach((r,i)=>{
   t(36,yy+27,r.label,25,i===1?C.stop:i===2?C.tp:C.entry);
   r.lines.forEach((ln,j)=>{
    const value=String(ln),units=[...value].reduce((n,c)=>n+(c.codePointAt(0)>127?1:.56),0);
    t(232,yy+27+j*33,value,Math.min(25,Math.max(17,Math.floor(805/Math.max(1,units)))),C.text);
   });
   yy+=rowH(r);
  });
  t(24,1091+panelH+44,'가격 기준 · 비용 제외 · 2·3차 구조 재확인 · 실제 체결 아님',23,C.muted);
 }else{
  t(24,1112,'가격 기준 · 비용 제외 · 실제 체결 아님',24,C.muted);
  t(24,1152,'E2/E3: confirm structure again / no automatic add',24,C.muted);
 }
 return '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="'+height+'" viewBox="0 0 1080 '+height+'">'+out.join('')+'</svg>';
}
export const renderReferenceChart=(symbol,p,bars,opts)=>renderPng(buildReferenceSvg(symbol,p,bars,opts),1080);
