// Price-only reference plan. Equal units, no balance, margin or leverage calculations.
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
 return ['동일 수량 가정 · 가격 기준 · 비용 제외',...p.rows.map((x,i)=>`${i+1}차 ${fmt(x.price)} / 누적 평균 ${fmt(x.average)} / 손절 ${signedPct(x.stopPct)}`),
  ...p.targets.map((x,i)=>`TP${i+1} ${fmt(x.price)} / 1차 기준 ${signedPct(x.firstPct)} / 3차 평균 ${signedPct(x.averagePct)}`),
  ...(p.targets.length?[]:['고정 익절폭 없음 · 채널 이탈 청산']),
  '2·3차는 구조 확인 후 검토 · 분할 성과 미검증'];
}
export function buildReferenceSvg(symbol,p,bars,{tf='15m',closeAt,validUntil}={}){
 if(!p||!Array.isArray(bars)||bars.length<20||!Number.isFinite(closeAt))throw Error('missing chart data');
 const a=bars.slice(-48),step=tf==='4H'?14400000:900000;
 if(a.at(-1).t+step!==closeAt||a.some((b,i)=>![b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)||b.h<Math.max(b.o,b.c)||b.l>Math.min(b.o,b.c)||(i&&b.t-a[i-1].t!==step)))throw Error('bad confirmed bars');
 const levels=[...p.rows.map((x,i)=>({key:'E'+(i+1),v:x.price,c:C.entry})),{key:'SL',v:p.stop,c:C.stop},...p.targets.map((x,i)=>({key:'TP'+(i+1),v:x.price,c:C.tp}))];
 const high=Math.max(...a.map(b=>b.h),...levels.map(x=>x.v)),low=Math.min(...a.map(b=>b.l),...levels.map(x=>x.v)),pad=(high-low)*.08||high*.01;
 const y=v=>660-(v-low+pad)/(high-low+2*pad)*480, cw=820/a.length;
 const out=[],add=x=>out.push(x),t=(x,y,v,size=26,c=C.text)=>add(`<text x="${x}" y="${y}" font-size="${size}" fill="${c}">${esc(String(v))}</text>`);
 add('<rect width="1080" height="1180" fill="'+C.bg+'"/>');
 t(24,56,symbol+'  '+p.dir+'  '+tf,44,p.dir==='LONG'?C.tp:C.stop);
 const kst=x=>new Date(x+9*3600000).toISOString().slice(5,16).replace('T',' ');
 t(24,100,'KST '+kst(closeAt)+(Number.isFinite(validUntil)?' ~ '+kst(validUntil):''),26,C.muted);
 t(24,140,p.swing?'SWING / PAPER / PRICE ONLY':'SIGNAL / PRICE ONLY',25,C.muted);
 for(const [i,b] of a.entries()){const x=28+(i+.5)*cw,c=b.c>=b.o?C.up:C.down;add(`<line x1="${x}" x2="${x}" y1="${y(b.h)}" y2="${y(b.l)}" stroke="${c}" stroke-width="2"/><rect x="${x-cw*.3}" y="${Math.min(y(b.o),y(b.c))}" width="${cw*.6}" height="${Math.max(2,Math.abs(y(b.o)-y(b.c)))}" fill="${c}"/>`);}
 levels.sort((a,b)=>y(a.v)-y(b.v));for(let i=0;i<levels.length;i++)levels[i].ty=Math.max(y(levels[i].v),i?levels[i-1].ty+34:185);
 for(let i=levels.length-1;i>=0;i--)levels[i].ty=Math.min(levels[i].ty,i<levels.length-1?levels[i+1].ty-34:660);
 for(const l of levels){add(`<path d="M24 ${y(l.v)} H850 L865 ${l.ty}" stroke="${l.c}" stroke-width="2" fill="none" stroke-dasharray="6 4"/>`);t(870,l.ty+7,l.key+' '+priceFmt(l.v),22,l.c);}
 t(24,720,'3단계 분할 진입 (동일 수량 가정)',33);
 t(24,762,'단계',24,C.muted);t(180,762,'진입가',24,C.muted);t(500,762,'평균 진입가',24,C.muted);t(825,762,'손절폭',24,C.muted);
 p.rows.forEach((x,i)=>{const yy=807+i*48;t(24,yy,'E'+(i+1),28,C.entry);t(180,yy,priceFmt(x.price),28);t(500,yy,priceFmt(x.average),28);t(825,yy,signedPct(x.stopPct),28,C.stop);});
 t(24,965,'SL '+priceFmt(p.stop)+'  |  1차 '+signedPct(p.firstStop)+'  /  3차 평균 '+signedPct(p.averageStop),28,C.stop);
 p.targets.forEach((x,i)=>t(24,1009+i*43,'TP'+(i+1)+' '+priceFmt(x.price)+'  |  1차 '+signedPct(x.firstPct)+'  /  3차 평균 '+signedPct(x.averagePct),28,C.tp));
 if(!p.targets.length)t(24,1009,'TP: 20-bar channel exit / no fixed %',28,C.tp);
 t(24,1112,'가격 기준 · 비용 제외 · 실제 체결 아님',24,C.muted);
 t(24,1152,'E2/E3: confirm structure again / no automatic add',24,C.muted);
 return '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1180" viewBox="0 0 1080 1180">'+out.join('')+'</svg>';
}
export const renderReferenceChart=(symbol,p,bars,opts)=>renderPng(buildReferenceSvg(symbol,p,bars,opts),1080);
