// Reproduce the fixed OKX sample. Public candles only, no keys, no changes to radar state.
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
const dir=process.argv[2];
if(!dir)throw Error('Supply a new output directory');
await mkdir(dir);
for(const symbol of ['BTC','ETH','SOL','XRP','DOGE','ADA','AVAX','LINK']){
  const rows=[];
  let after=1796338800000;
  for(let page=0;page<24;page++){
    const url=new URL('https://www.okx.com/api/v5/market/history-candles');
    url.search=new URLSearchParams({instId:symbol+'-USDT-SWAP',bar:'4H',limit:'100',after:String(after)});
    const response=await fetch(url,{signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error('OKX HTTP '+response.status);
    const body=await response.json();
    if(body.code!=='0'||body.data?.length!==100||Number(body.data[0][0])>=after)throw Error('Incomplete OKX history');
    rows.push(...body.data);after=Number(rows.at(-1)[0]);
    await pause(350);
  }
  // The 20:00 UTC candle was unfinished at the original observation time.
  const done=rows.filter(x=>x[8]==='1'&&Number(x[0])+14400000<=1796338800000);
  await writeFile(join(dir,symbol+'.json'),JSON.stringify(done),{flag:'wx'});
}
