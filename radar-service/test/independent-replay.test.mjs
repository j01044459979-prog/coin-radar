import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../signal/independent-replay.mjs',import.meta.url));
test('independent replay synthetic safety checks',()=>{
  assert.match(execFileSync(process.execPath,[cli,'--self-test'],{encoding:'utf8'}),/passed 8/);
});
test('cancelled signals enter independent comparison, latest revision wins, missing history is not a loss',()=>{
  const dir=mkdtempSync(join(tmpdir(),'rich-replay-'));
  try{
    const s={sid:'fixture-1',symbolId:'BTCUSDT',dir:'LONG',entry:100,stop:98,createdAt:1,updatedAt:2,x:{kind:'virtual',validUntil:1800000,reason:'margin-cap-total',evidence:['4H·1H EMA20/50 같은 방향']}};
    const signals=join(dir,'signals.json'),candles=join(dir,'candles.json');
    writeFileSync(signals,JSON.stringify([{...s,updatedAt:1,stop:90},s,{...s,sid:'fixture-2',symbolId:'ETHUSDT'}]));
    writeFileSync(candles,JSON.stringify({BTCUSDT:[[900000,100,105,99,104,0,0,0,'1']]}));
    const out=JSON.parse(execFileSync(process.execPath,[cli,signals,candles],{encoding:'utf8'}));
    assert.equal(out.inputCandidates,2);
    assert.equal(out.variants.length,4);
    for(const v of out.variants){
      assert.equal(v.total.closed,1);
      assert.equal(v.total.wins,1);
      assert.equal(v.total.counts['missing-entry-candle'],1);
      assert.equal(v.rows.find(r=>r.sid==='fixture-1').stop,98);
      assert.equal(v.rows.find(r=>r.sid==='fixture-1').reason,'margin-cap-total');
    }
    assert.ok(out.variants.find(v=>v.fee===0.003&&v.rr===1.5).total.meanR<out.variants.find(v=>v.fee===0.0015&&v.rr===1.5).total.meanR);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
