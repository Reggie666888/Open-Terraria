// Run after npm run build:companion. Uses a disposable game, profile and model service.
// node tools/run-diag.mjs --timeout=180000 scripts/_companion-teaching-probe.mjs
// Set SW_TEACHING_REPLAY to a sanitized, approved teacher/reviewer exchange to
// replay a real lesson locally. No request leaves the temporary local provider.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer as createVite} from 'vite';
import {resolveChromePath} from '../tools/probe/lib/env.mjs';

const prompts={
  wall:'在我身边建墙，阻挡怪物',
  lesson:'你可以的，学一下',
  stairs:'在我身边搭个两级小台阶',
  revision:'在我身边摆个训练标记',
  bad:'帮我搭一架悬在空中的望远镜',
  irrelevant:'请在我身边搭一间观星小屋',
};
const drawings={
  wall:[{dx:0,dy:0},{dx:0,dy:-1},{dx:0,dy:-2}],
  stairs:[{dx:0,dy:0},{dx:1,dy:0},{dx:1,dy:-1}],
};
async function main(chromePath){
  const housing=process.env.SW_HOUSING_TRIAL==='1'?await import('./_companion-housing-scenario.mjs'):undefined;
  const port=Number(process.env.SW_PORT??5286);
  assert(port>=5200 && port<5300 && port!==5272,'Choose a private 52xx port');
  const fixtureKey='local-teaching-fixture';
  const recording=process.env.SW_TEACHING_REPLAY?JSON.parse(await readFile(process.env.SW_TEACHING_REPLAY,'utf8')):undefined;
  const replay=recording?.liveLesson?.source??recording;
  let capturedPlan,capturedReview;
  if(replay){
    assert(replay.result?.plan?.steps?.length,'The source lesson was not approved');
    const approvedAt=replay.provider.findLastIndex(response=>response.verified===true);
    capturedReview=replay.provider[approvedAt];
    capturedPlan=replay.provider.slice(0,approvedAt).findLast(response=>response.steps?.length);
    assert(capturedPlan && capturedReview,'The original provider responses must include a plan and a passing review');
  }
  const directory=await mkdtemp(join(tmpdir(),'sw-barrier-proof-'));
  const calls=[];
  let finish,fail;
  const result=new Promise((resolve,reject)=>{finish=resolve;fail=reject;});
  // Keep a startup failure from racing with the eventual await.
  result.catch(()=>{});
  const http=createServer(async(req,res)=>{
    const json=(code,value)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(value));};
    if(req.headers.authorization!=='Bearer '+fixtureKey)return json(403,{});
    if(req.url==='/v1/models')return json(200,{data:[{id:'teacher'}]});
    if(req.url!=='/v1/chat/completions')return json(404,{});
    try {
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      const last=body.messages.at(-1).content;
      const input=JSON.parse(last);
      const verification=input.mode==='verify-lesson' || body.messages[0].content.includes('教案核对');
      const teaching=!verification && (body.messages[0].content.includes('教学') || input.mode==='teach');
      const message=input.message??'';
      calls.push({message,teaching,verification,companion:input.state?.companion,feedback:!!input.feedback,
        ...(housing?{followup:input.followup,completion:input.completed,history:input.history}:{}),
        ...(verification?{steps:input.steps,check:input.check,hadTeacherHistory:!!input.history?.length || body.messages.length>2}:{}),
        ...(input.feedback?{evidence:String(input.feedback).slice(-450)}:{})});
      let content;
      if(housing){
        content=JSON.stringify(housing.teacher(input,{verification,teaching}));
      }else if(replay){
        assert.equal(message,prompts.wall);
        assert(verification || teaching,'Unexpected chat outside the replay');
        content=JSON.stringify(verification?capturedReview:capturedPlan);
      }else if(verification){
        const verified=message!==prompts.irrelevant;
        content=JSON.stringify({verified,instruction:message,reason:verified?'操作图样与要求一致。':'原地跳跃无法建成玩家要求的观星小屋。'});
      }else if(teaching){
        const revised=message===prompts.revision && !!input.feedback;
        const pattern=revised?[{dx:0,dy:0},{dx:1,dy:0}]:message.includes('台阶')?drawings.stairs:drawings.wall;
        const steps=message===prompts.irrelevant?[{kind:'jump'}]:
          message.includes('望远镜')?[{kind:'nonexistent-optics-machine'}]:[{kind:'buildStructure',pattern}];
        if(revised)await new Promise(resolve=>setTimeout(resolve,150));
        const check={kind:message===prompts.irrelevant?'action':'structure',step:0};
        content=JSON.stringify({reply:'我按图逐格试搭，再检查结果。',instruction:message,steps,check});
      }else {
        const reply='我目前不会搭墙。';
        content=body.response_format?.type==='text'?reply:JSON.stringify({reply,steps:[]});
      }
      json(200,{model:'teacher',choices:[{message:{content}}]});
    } catch(error){json(400,{error:String(error)});}
  });
  let vite,chrome,timer,chromeExited;
  try {
    await new Promise((resolve,reject)=>{http.once('error',reject);http.listen(0,'127.0.0.1',resolve);});
    const config=join(directory,'config');await mkdir(config);
    await writeFile(join(config,'inherited-disabled.json'),'true');
    await writeFile(join(config,randomUUID()+'.profile.json'),JSON.stringify({name:'训练替身',created:1,
      baseUrl:'http://127.0.0.1:'+http.address().port+'/v1',apiKey:fixtureKey,models:['teacher']}));
    process.env.SW_COMPANION_CONFIG_DIR=config;
    process.env.SW_NO_HMR='1';process.env.SW_CACHE=join(directory,'vite-cache');
    const options={prompts,baseline:process.env.SW_TEACHING_BASELINE==='1',housing:housing?.inputs,
      replayPattern:replay?.result.plan.steps.find(step=>step.kind==='buildStructure')?.pattern};
    if(replay)assert(options.replayPattern?.length,'Expected a real construction lesson');
    const candidate=process.env.SW_TEACHING_PACK?await readFile(process.env.SW_TEACHING_PACK):undefined;
    vite=await createVite({logLevel:'error',server:{host:'127.0.0.1',port,strictPort:true,hmr:false},
      plugins:[{name:'teaching-proof-only',
        transformIndexHtml:()=>[{tag:'script',attrs:{type:'module',src:'/__teaching-proof/run.mjs'},injectTo:'body'}],
        configureServer(server){
          if(candidate)server.middlewares.use('/mods/dist/ai_companion.swmod',(req,res)=>{res.setHeader('content-type','application/octet-stream');res.end(candidate);});
          server.middlewares.use('/__teaching-proof/run.mjs',(req,res)=>{
            res.setHeader('content-type','application/javascript');
            res.end('('+(housing?.scene??browserScenario).toString()+')('+JSON.stringify(options)+').then(report=>fetch("/__teaching-proof/result",{method:"POST",body:JSON.stringify({report})})).catch(e=>fetch("/__teaching-proof/result",{method:"POST",body:JSON.stringify({error:String(e.stack||e)})}));');
          });
          server.middlewares.use('/__teaching-proof/calls',(req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(calls));});
          server.middlewares.use('/__teaching-proof/result',async(req,res)=>{
            const chunks=[];for await(const chunk of req)chunks.push(chunk);
            const data=JSON.parse(Buffer.concat(chunks).toString());res.end('ok');
            if(data.error)fail(Error(data.error));else finish(data.report);
          });
        }}]});
    await vite.listen();
    chrome=spawn(chromePath,['--headless=new','--remote-debugging-port=0','--disable-background-timer-throttling','--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows','--user-data-dir='+join(directory,'chrome'),'http://127.0.0.1:'+port+'/?companion=1'],{stdio:'ignore'});
    chromeExited=new Promise(resolve=>{chrome.once('exit',code=>{fail(Error('Chrome exited: '+code));resolve();});chrome.once('error',e=>{fail(e);resolve();});});
    timer=setTimeout(()=>fail(Error('Teaching probe timed out. Teacher calls: '+JSON.stringify(calls))),150000);
    const report=await result;
    const proof={...report,calls};
    console.log(JSON.stringify(proof,null,2));
    if(process.env.SW_PROOF)await writeFile(process.env.SW_PROOF,JSON.stringify(proof,null,2)+'\n');
  } finally {
    clearTimeout(timer);
    if(chrome){chrome.kill('SIGTERM');await chromeExited;}
    if(vite)await vite.close();
    await new Promise(resolve=>http.close(resolve));
    await rm(directory,{recursive:true,force:true,maxRetries:8,retryDelay:120});
  }
}

async function browserScenario({prompts,baseline,replayPattern}){
  const sleep=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
  const check=(ok,msg)=>{if(!ok)throw Error(msg);};
  const problems=[];
  window.addEventListener('error',e=>problems.push(e.message || e.target?.src || e.target?.href),true);
  window.addEventListener('unhandledrejection',e=>problems.push(String(e.reason)));
  async function waitFor(read,label,attempts=360){
    for(let i=0;i<attempts;i++){const value=read();if(value)return value;await sleep(35);}
    throw Error('Timed out: '+label+' '+JSON.stringify({problems:problems.slice(-4),
      flow:!!window.__swFlow,mods:!!window.__swMods,ready:document.readyState,body:document.body.innerText.slice(-250)}));
  }
  await waitFor(()=>window.__swFlow && window.__swMods?.result(),'game menu',2300);
  const {saveGame}=await import('/src/save/SaveFile.ts');
  const {VI_ID}=await import('/src/data/itemKeys.ts');
  const {T}=await import('/src/data/tiles.ts');
  const {Enemy}=await import('/src/entities/Enemy.ts');
  const {moveAndCollide}=await import('/src/physics/TileCollision.ts');
  await window.__swFlow.blankWorld(320,180);
  let g=window.__swGame;g.paused=true;
  const panel=()=>document.querySelector('#sw-companion').shadowRoot;
  const members=()=>g.companionMembers();
  const a=()=>members()[1].actor;
  const primary=()=>members()[0].actor;
  const logs=(actor)=>actor.save.chatHistory??[];
  const names=(actor)=>JSON.stringify(actor.save.learnedRoutines??[]);
  const stock=(actor)=>actor.body.inv.countOf(VI_ID(9));
  const grant=(actor,n)=>{actor.body.inv.add(VI_ID(9),n);actor.syncBag();};
  const calls=()=>fetch('/__teaching-proof/calls',{cache:'no-store'}).then(r=>r.json());
  const root=panel();root.querySelector('[data-open]').click();
  root.querySelector('[data-add]').click();root.querySelector('[data-member-name]').value='啦啦';
  root.querySelector('[data-confirm-add]').click();check(a().name==='啦啦','wrong named actor');
  grant(a(),5);a().command('follow');primary().command('wait');
  function submit(message){
    const p=panel();if(p.querySelector('.panel').hidden)p.querySelector('[data-open]').click();
    const input=p.querySelector('form input');input.value=message;input.form.requestSubmit();
  }
  function choose(id){
    const select=panel().querySelector('[data-chat-target]');select.value=id;
    select.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function sim(count){
    g._tpVeil=false;g._entryFreeze=null;
    try{g.paused=false;for(let i=0;i<count;i++)g.fixedUpdate(1/60);}
    finally{g.paused=true;}
  }
  const reload=async()=>{
    const saved=saveGame(g.world,g.player,1000);
    await window.__swFlow.quitToMenu();await window.__swFlow.loadJson(saved);
    g=window.__swGame;g.paused=true;
  };
  const profile=window.__swMods.result().loaded.find(m=>m.manifest.id==='ai_companion').manifest.version;
  const bytes=await(await fetch('/mods/dist/ai_companion.swmod',{cache:'no-store'})).arrayBuffer();
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
  const oldRefusals=[{role:'user',content:prompts.wall},{role:'assistant',content:'我还不能在你身边建挡怪的墙，这道墙得你自己搭。'},
    {role:'user',content:prompts.lesson},{role:'assistant',content:'谢谢你鼓励我！不过我现在没法学会新的建造动作，还不能替你搭墙。'}];
  const floor=g.world.spawnY;
  const tiles=()=>{
    const result=[];
    const st=g.world.store;
    for(let x=g.world.spawnX-45;x<=g.world.spawnX+45;x++)for(let y=floor-9;y<floor;y++)
      if(st.hasTile(x,y) && st.isSolid(x,y))result.push([x,y,st.get(x,y)]);
    return result;
  };
  if(baseline){
    for(const message of [prompts.wall,prompts.lesson]){
      const n=logs(a()).length;submit(message);
      await waitFor(()=>logs(a()).length>=n+2,message);
    }
    sim(36);
    check(tiles().length===0 && stock(a())===5,'baseline world changed');
    return {version:profile,sha256,baseline:true,action:a().action,wood:stock(a()),aboveGround:tiles(),conversation:logs(a()),routines:names(a())};
  }
  // Recreate the saved conversation visible in the user report; use the actual loader
  // to restore the live dialogue and actor before submitting the follow-up.
  if(!replayPattern){
    a().save.chatHistory=oldRefusals;await reload();
    check(logs(a()).length===4 && stock(a())===5,'legacy setup was not restored');
  }
  const receipts=[];
  async function run(actor,message,shape){
    const actorId=actor.id, before=tiles(),historyStart=logs(actor).length;
    const beforeCalls=(await calls()).length;
    submit(message);
    await waitFor(()=>actor.action==='buildStructure','teaching accepted '+message);
    const start=stock(actor),beforePlayer=g.player.inv.countOf(VI_ID(9));
    const oldCoords=new Set(before.map(([x,y])=>x+','+y));
    let added=[];
    for(let i=0;i<3120;i++){
      sim(1);
      added=tiles().filter(([x,y])=>!oldCoords.has(x+','+y));
      if(added.length>=shape.length)break;
      if(i%60===0)await sleep(4);
    }
    const woodAfter=stock(actor),playerAfter=g.player.inv.countOf(VI_ID(9));
    for(let i=0;i<36 && logs(actor).length<historyStart+3;i++)sim(1);
    const chat=logs(actor).slice(historyStart),newCalls=(await calls()).slice(beforeCalls);
    check(added.length===shape.length,'incorrect number of solid cells: '+JSON.stringify({message,added,chat,trace:actor.trace.entries.slice(-5),newCalls}));
    check(added.every(cell=>cell[2]===T.WOOD),'wood was spent on a different tile');
    check(woodAfter===start-added.length && playerAfter===beforePlayer,'placement debit mismatch: '+JSON.stringify({start,woodAfter,added,chat}));
    const minX=Math.min(...added.map(c=>c[0])),maxX=Math.max(...added.map(c=>c[0])),baseY=Math.max(...added.map(c=>c[1]));
    const reflect=(flip)=>added.map(([x,y])=>(flip?maxX-x:x-minX)+','+(y-baseY)).sort().join(';');
    const expected=shape.map(([x,y])=>x+','+y).sort().join(';');
    check(reflect(false)===expected || reflect(true)===expected,'world shape mismatch '+JSON.stringify(added));
    check(baseY===floor-1 && Math.abs(minX-Math.floor(g.player.cx/16))<10,'wall is not adjacent to the player and ground');
    const receipt={actor:actorId,message,newCalls,woodBefore:start,woodAfter,tiles:added,chat:chat.map(t=>t.content)};
    receipts.push(receipt);return receipt;
  }
  sim(12);
  const wallDrawing=replayPattern?.map(p=>[p.dx,p.dy])??[[0,0],[0,-1],[0,-2]];
  const first=await run(a(),replayPattern?prompts.wall:prompts.lesson,wallDrawing);
  function checkFreshLesson(requests,goal,id) {
    const [teacher,review]=requests;
    check(requests.length===2 && teacher.teaching && review.verification && !review.hadTeacherHistory &&
      review.check?.kind==='structure' && review.steps?.[0].kind==='buildStructure' &&
      requests.every(c=>c.message===goal && c.companion?.id===id),'lesson or independent review missing: '+JSON.stringify(requests));
  }
  checkFreshLesson(first.newCalls,prompts.wall,a().id);
  check(names(a())!=='[]' && names(primary())==='[]','teaching did not remain with the named actor');
  // Compare the game's real zombie hitbox using its real collision path with and
  // without the three built cells. This targets horizontal contact, not jumping AI.
  function walkZombie(x,wall){
    const body=new Enemy('zombie',x*16-72,floor*16-32);body.y=floor*16-body.h;
    for(let n=0;n<64;n++)moveAndCollide(body,g.world,2,0);
    return {right:body.x+body.w,blocked:body.x+body.w<=wall*16+0.1};
  }
  const barrierBase=first.tiles.find(([x,y])=>y===floor-1 && [1,2].every(h=>first.tiles.some(c=>c[0]===x && c[1]===y-h)));
  check(barrierBase,'No grounded three-high barrier in the proposed drawing');
  const wallX=barrierBase[0],hit=walkZombie(wallX,wallX);
  check(hit.blocked,'zombie hitbox passed through built wall');
  const st=g.world.store;
  for(const [x,y] of first.tiles)st.setTile(x,y,T.EMPTY);
  const clear=walkZombie(wallX,wallX);
  check(!clear.blocked,'control zombie also blocked with wall removed');
  for(const [x,y,id] of first.tiles)st.setTile(x,y,id);
  await reload();
  check(names(a())!=='[]' && names(primary())==='[]','per-actor experience lost or crossed after reload');
  function relocate(tiles){
    const x=(g.world.spawnX+tiles)*16;
    g.player.x=x;g.player.y=floor*16-g.player.h;
    a().body.x=x-20;a().body.y=floor*16-a().body.h;
    primary().body.x=x-65;primary().body.y=floor*16-primary().body.h;sim(2);
  }
  relocate(17);
  if(stock(a())<5)grant(a(),5-stock(a()));
  const replay=await run(a(),prompts.wall,wallDrawing);
  check(replay.newCalls.length===0,'learned wall triggered another request');
  if(replayPattern){
    check(first.woodBefore===5 && replay.woodBefore===5 &&
      JSON.stringify(a().save.learnedRoutines.routines[0].steps.at(-1).pattern)===JSON.stringify(replayPattern),
      'The saved drawing or initial inventory differs from the real lesson');
    return {version:profile,sha256,receipts,zombieCollision:{wallX,withWall:hit,removed:clear},routines:a().save.learnedRoutines};
  }
  relocate(-17);grant(primary(),5);choose(primary().id);
  const second=await run(primary(),prompts.stairs,[[0,0],[1,0],[1,-1]]);
  checkFreshLesson(second.newCalls,prompts.stairs,primary().id);
  // Disturb the first lesson after its real material debit. The next teacher response
  // uses the failure evidence to choose a different layout for this same goal.
  relocate(-34);grant(primary(),6);
  const initialMemory=names(primary()),initialCells=new Set(tiles().map(([x,y])=>x+','+y));
  const changed=()=>tiles().filter(([x,y])=>!initialCells.has(x+','+y));
  submit(prompts.revision);await waitFor(()=>primary().action==='buildStructure','revision trial admitted');
  const woodAtStart=stock(primary());
  for(let i=0;i<1500 && !changed().length;i++)sim(1);
  const partial=changed();
  check(partial.length===1 && stock(primary())===woodAtStart-1,'partial trial debit');
  g.world.store.setTile(partial[0][0],partial[0][1],T.EMPTY);
  let feedback=false;
  for(let i=0;i<60 && !feedback;i++){sim(1);await sleep(15);feedback=(await calls()).some(c=>c.message===prompts.revision && c.feedback);}
  check(feedback && names(primary())===initialMemory,'failed attempt taught a skill or omitted the real failure report');
  const teacherFeedback=(await calls()).find(c=>c.message===prompts.revision && c.feedback);
  check(/地基|方块发生变化|现场复核/.test(teacherFeedback.evidence),'teacher did not receive the missing-block evidence');
  await waitFor(()=>primary().action==='buildStructure','revised trial admitted');
  const beforeRevised=stock(primary());
  for(let i=0;i<1500 && changed().length<2;i++)sim(1);
  const rebuilt=changed();
  check(rebuilt.length===2 && rebuilt[0][1]===rebuilt[1][1] && Math.abs(rebuilt[0][0]-rebuilt[1][0])===1,'revised drawing did not reach the grid');
  check(stock(primary())===beforeRevised-2,'incorrect revised trial material debit');
  for(let i=0;i<20 && names(primary())===initialMemory;i++)sim(1);
  check(names(primary())!==initialMemory,'corrected trial failed to produce a verified memory');
  const correction={removed:partial[0],corrected:rebuilt,failedReceiptDebited:1,verifiedReceiptDebited:2};
  for(const member of members()){
    choose(member.id);submit('等我');await waitFor(()=>member.actor.action==='wait','idle for negative control');
  }
  choose(primary().id);sim(24);
  const beforeBad=names(primary()),beforeBadTiles=JSON.stringify(tiles()),woodBeforeBad=stock(primary());
  const begin=logs(primary()).length;
  submit(prompts.bad);
  await waitFor(()=>logs(primary()).length>begin+1,'invalid teaching reply');
  sim(90);
  check(names(primary())===beforeBad && JSON.stringify(tiles())===beforeBadTiles && stock(primary())===woodBeforeBad,
    'invalid lesson changed a waiting actor: '+JSON.stringify({memoryChanged:names(primary())!==beforeBad,
      tilesChanged:JSON.stringify(tiles())!==beforeBadTiles,stockBefore:woodBeforeBad,stockAfter:stock(primary()),chat:logs(primary()).slice(begin)}));
  const failed=logs(primary()).slice(begin);
  const rejectedCalls=(await calls()).filter(c=>c.message===prompts.bad);
  check(rejectedCalls.length===2 && rejectedCalls[0].teaching && rejectedCalls[1].feedback &&
    failed.some(row=>/没有得到能在现场验证的办法/.test(row.content)),'invalid lesson omitted feedback or failure receipt');
  const beforeOffTopic=logs(primary()).length;
  submit(prompts.irrelevant);
  await waitFor(()=>logs(primary()).length>=beforeOffTopic+2,'off-topic review');
  sim(90);
  const offTopicChat=logs(primary()).slice(beforeOffTopic);
  const offTopicCalls=(await calls()).filter(c=>c.message===prompts.irrelevant);
  const rejectedReviews=offTopicCalls.filter(c=>c.verification);
  check(rejectedReviews.length>0 && rejectedReviews.every(c=>!c.hadTeacherHistory && c.steps[0].kind==='jump') &&
    !offTopicChat.some(c=>/我会先试|已跳跃|我记住了/.test(c.content)) && primary().action==='wait' &&
    names(primary())===beforeBad && stock(primary())===woodBeforeBad && JSON.stringify(tiles())===beforeBadTiles,
    'a real but unrelated jump was accepted for a building request: '+JSON.stringify({offTopicChat,offTopicCalls}));
  choose(a().id);relocate(33);
  for(let i=0;i<90 && !a().body.onGround;i++)sim(1);
  check(a().body.onGround,'jump did not start on a physical floor');
  const startY=a().body.y,startCalls=(await calls()).length;
  const jumpChat=logs(a()).length;
  submit('跳起来');
  await waitFor(()=>logs(a()).length>=jumpChat+2,'jump accepted');
  let minY=startY,takeoff=null,landed=null;
  for(let i=1;i<=150;i++){
    sim(1);
    const body=a().body;minY=Math.min(minY,body.y);
    if(!body.onGround && body.y<startY-1 && takeoff===null)takeoff=i;
    if(takeoff!==null && body.onGround && Math.abs(body.y-startY)<1){landed=i;break;}
  }
  check(takeoff!==null && landed>takeoff && startY-minY>8,'jump produced no measured rise/landing: '+JSON.stringify({takeoff,landed,startY,minY,chat:logs(a()).slice(jumpChat),receipts}));
  for(let i=0;i<36 && !logs(a()).slice(jumpChat).some(row=>/已跳跃并落地/.test(row.content));i++)sim(1);
  const jump={takeoffTick:takeoff,landedTick:landed,risePixels:startY-minY,
    modelCalls:(await calls()).length-startCalls,chat:logs(a()).slice(jumpChat)};
  check(jump.chat.some(row=>/已跳跃并落地/.test(row.content)) && jump.modelCalls===0,'missing jump receipt or unexpected model call');
  return {version:profile,sha256,receipts,zombieCollision:{wallX,withWall:hit,removed:clear},correction,failed,
    rejectedUnrelatedAction:offTopicChat,jump,routines:{la:a().save.learnedRoutines,primary:primary().save.learnedRoutines}};
}

const executable=resolveChromePath();
if(executable)await main(executable);
else console.warn('Optional UI proof skipped. Install Chrome or set SW_CHROME.');
