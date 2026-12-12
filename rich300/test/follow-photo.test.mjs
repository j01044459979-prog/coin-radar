import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../gas/Follow.gs',import.meta.url),'utf8');
function harness({renderError=false,status=200,network=false}={}){
 const calls=[],keyboard={inline_keyboard:[[{text:'유지 중',callback_data:'h1:s:k'}]]};
 const blob={setName(){return this;}};
 const Utilities={newBlob(bytes,type,name){
   if(renderError)throw Error('render');
   if(type!=='image/png'||name!=='rich300-position.png'||Buffer.from(bytes).readUInt32BE(0)!==0x89504e47)throw Error('invalid PNG');
   return blob;
 }};
 const context=vm.createContext({Utilities,followLevelFmt:n=>n.toFixed(2),RICH300_ENGINE:{followKeyboard:()=>keyboard,tgSendFollow:(env,id,text,sid)=>{calls.push({method:'text',id,text,sid});return {ok:true};}}});
 vm.runInContext(code,context);
 const env={msgPrefix:'[TEST] ',http:{call:(method,payload)=>{calls.push({method,payload});if(network)throw Error('unknown');return {status,body:{ok:status===200}};}}};
 const send=()=>context.rich300FollowPhoto_(env,'paired','full text','s',{caption:'summary',title:'BTC SHORT',labels:Array(32).fill('00:00'),chart:{symbol:'BTCUSDT',dir:'SHORT',time:'00:00',action:'판단 보류',flow:'수급 혼조',ratios:[1,1,1],up:0.4,down:0.6,cmf:0,obv:0,price:100,entry:102,stop:104,tp1:100,tp2:99,bars:Array(32).fill({o:100,c:101,h:102,l:99,v:100}),ema20:[],ema50:[],ma:[]}});
 return {calls,send,keyboard,blob};
}
test('photo with existing buttons and test prefix, exactly one send',()=>{
 const h=harness();assert.equal(h.send().ok,true);assert.equal(h.calls.length,1);
 assert.equal(h.calls[0].method,'sendPhoto');assert.equal(h.calls[0].payload.caption,'[TEST] summary');
 assert.equal(h.calls[0].payload.reply_markup,h.keyboard);assert.equal(h.calls[0].payload.photo,h.blob);
});
test('render error or definite photo rejection falls back to full text',()=>{
 for(const opts of [{renderError:true},{status:400}]){
  const h=harness(opts);assert.equal(h.send().ok,true);assert.equal(h.calls.at(-1).method,'text');assert.equal(h.calls.at(-1).text,'full text');
 }
});
test('uncertain network or server error never sends a second notification',()=>{
 for(const opts of [{network:true},{status:500}]){
  const h=harness(opts);assert.equal(h.send().ok,false);assert.equal(h.calls.length,1);
 }
});
