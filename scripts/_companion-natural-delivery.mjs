// Run against a private no-HMR Vite: SW_ORIGIN=http://127.0.0.1:5246
// node tools/run-diag.mjs --timeout=7200000 scripts/_companion-natural-delivery.mjs
// A clean Chrome profile, ordinary small world, one chat submission. The only
// accelerated operation is the game's own fixed update. No resources are seeded.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {resolveChromePath} from '../tools/probe/lib/env.mjs';

async function run(executable){
  const url=new URL(process.env.SW_ORIGIN??'http://127.0.0.1:5246');
  assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname) && url.port!=='5199','Use a private local game instance');
  url.search='companion=1';
  const profile=await mkdtemp(join(tmpdir(),'sw-companion-delivery-'));
  const chrome=spawn(executable,['--headless=new','--disable-background-timer-throttling','--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows','--remote-debugging-pipe','--user-data-dir='+profile,'about:blank'],
    {stdio:['ignore','ignore','ignore','pipe','pipe']});
  let sequence=0,buffer='',session;
  const pending=new Map();
  const exited=new Promise(resolve=>{
    const close=error=>{
      for(const {reject} of pending.values())reject(error);
      pending.clear();resolve();
    };
    chrome.once('exit',code=>close(new Error('Chrome exited with '+code)));
    chrome.once('error',close);
  });
  chrome.stdio[4].setEncoding('utf8').on('data',chunk=>{
    buffer+=chunk;
    for(let pos;(pos=buffer.indexOf('\0'))>=0;){
      const line=buffer.slice(0,pos);buffer=buffer.slice(pos+1);
      if(!line)continue;
      const msg=JSON.parse(line), request=pending.get(msg.id);
      if(!request)continue;
      pending.delete(msg.id);
      if(msg.error)request.reject(new Error(msg.error.message));else request.resolve(msg.result);
    }
  });
  function send(method,params={},sessionId){
    return new Promise((resolve,reject)=>{
      const id=++sequence;pending.set(id,{resolve,reject});
      chrome.stdio[3].write(JSON.stringify({method,id,sessionId,params})+'\0');
    });
  }
  async function evaluate(fn,...args){
    const expression='('+fn.toString()+')(...'+JSON.stringify(args)+')';
    const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},session);
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
    return result.result.value;
  }
  try{
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    ({sessionId:session}=await send('Target.attachToTarget',{targetId,flatten:true}));
    await send('Page.navigate',{url:url.href},session);
    for(let n=0;!await evaluate(()=>!!window.__swFlow);n++){
      assert(n<600,'Game startup timed out');await wait(200);
    }
    const initial=await evaluate(async seed=>{
      await window.__swFlow.newWorld(seed,4200,1200);
      const g=window.__swGame;g.paused=true;
      return {seed:g.world.seed,difficulty:g.world.difficulty,tools:g.companion.bag().map(i=>[i.id,i.quantity]),
        player:g.player.inv.countOf(120)};
    },process.env.SW_SEED??'600448024');
    assert.deepEqual(initial.tools.slice().sort((a,b)=>a[0]-b[0]),[[3506,1],[3509,1]]);
    assert.equal(initial.difficulty,0);assert.equal(initial.player,0);
    const order='给我一把熔火之怒';
    const chat=await evaluate(async message=>{
      const root=document.querySelector('#sw-companion')?.shadowRoot;
      const input=root?.querySelector('form input');
      if(!input)throw new Error('Companion chat is unavailable');
      input.value=message;root.querySelector('form').requestSubmit();
      await new Promise(resolve=>setTimeout(resolve,100));
      return root.querySelector('ol').innerText;
    },order);
    assert.equal(chat.split(order).length-1,1);
    let state,last='',events=[];
    const maxTicks=Number(process.env.SW_TICK_LIMIT??5_000_000);
    for(let elapsed=0;elapsed<maxTicks;elapsed+=600){
      state=await evaluate(async()=>{
        const g=window.__swGame,a=g.companion;
        g._tpVeil=false;g._entryFreeze=null;
        for(let n=0;n<600 && a.outcome==='running' && !g.player.inv.countOf(120);n++){
          // Keep elapsed provider time and ordinary game physics on the same
          // clock while the model considers a live observation.
          const pending=a.recovery.waiting,begin=performance.now();
          g.paused=false;g.fixedUpdate(1/60);g.paused=true;
          if(pending)await new Promise(resolve=>setTimeout(resolve,Math.max(0,1000/60-(performance.now()-begin))));
        }
        return {tick:g.simulationTick,status:a.status,outcome:a.outcome,goal:g.world.companionSave.command,
          player:g.player.inv.countOf(120),actor:a.body.inv.countOf(120),bag:a.bag().map(i=>[i.id,i.quantity]),
          distance:{x:Math.abs(a.body.cx-g.player.cx),y:Math.abs(a.body.cy-g.player.cy)},
          lessons:g.player.inv.countOf(120)>0?a.recovery.history:undefined,
          evidence:a.trace.entries.filter(e=>e.title==='实际交付'||e.title.startsWith('已制作')||
            e.from==='解困学习'||e.title==='收到模型回复' && e.requestId?.startsWith('R')).map(e=>[e.id,e.title,e.payload])};
      });
      const seen=events.at(-1)?.[0]??0;
      events.push(...state.evidence.filter(e=>e[0]>seen));delete state.evidence;
      if(last!==state.status || elapsed%30000===0){console.log(elapsed,state.status);last=state.status;}
      if(state.player || state.outcome!=='running')break;
    }
    const proof={initial,order,chat,events,final:state};
    if(process.env.SW_PROOF)await writeFile(process.env.SW_PROOF,JSON.stringify(proof,null,2)+'\n');
    assert.equal(state?.player,1,'Player still needs the requested bow');
    assert.equal(state.actor,0);
    // Auto can start its next job on the same tick as the requested handoff.
    assert(state.outcome==='done' || state.goal?.kind==='auto');
    assert(state.distance.x<=48 && state.distance.y<=64);
    assert(events.some(([,title,payload])=>{
      if(title!=='实际交付')return false;
      const receipt=JSON.parse(payload);
      return receipt.物品==='熔火之怒' && receipt.请求===1 && receipt.转入===1;
    }),'Missing the original one-bow transfer receipt');
    console.log(JSON.stringify({initial,order,final:state},null,2));
  }finally{
    chrome.kill('SIGTERM');await exited;
    await rm(profile,{recursive:true,force:true});
  }
}
const executable=resolveChromePath();
if(executable)await run(executable);
else console.warn('Skipped the browser probe. Install Chrome or set SW_CHROME to a local Chrome executable.');
