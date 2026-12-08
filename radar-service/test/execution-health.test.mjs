import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nextHealth, recordHealth } from '../execution-health.mjs';

test('only actual attempts count; failure alert at three, reset on success',()=>{
 let s={};
 for(let i=1;i<=3;i++){
  const r=nextHealth(s,'failure','skipped',String(i));
  assert.equal(r.state.failures,i); assert.equal(r.notify,i===3); s=r.state;
 }
 assert.equal(nextHealth(s,'skipped','skipped','4').state,s);
 assert.equal(nextHealth(s,'failure','skipped','3').state,s);
 s.notified=true;
 assert.equal(nextHealth(s,'success','failure','5').notify,false);
 assert.deepEqual(nextHealth(s,'success','success','6').state,{failures:0,notified:false,attempt:'6'});
});
test('delivery failure retains streak, next attempt retries; no spam after confirmed delivery',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'radar-health-'));
 try{
  const file=join(dir,'health.json'); let calls=0;
  const send=async()=>{calls++;if(calls===1)throw Error('offline');};
  for(let i=1;i<=5;i++)await recordHealth({file,tests:'failure',radar:'skipped',attempt:String(i),send});
  const s=JSON.parse(await readFile(file,'utf8'));
  assert.equal(calls,2); assert.equal(s.failures,5); assert.equal(s.notified,true);
 }finally{await rm(dir,{recursive:true,force:true});}
});
