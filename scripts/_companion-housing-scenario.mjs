// Run through the private Chrome harness in _companion-teaching-probe.mjs with
// SW_HOUSING_TRIAL=1. The provider below is local and uses no personal settings.
export const inputs={
  goal:'在我身边试搭一个带两格高入口的石屋外壳，建完检查能不能入住。',
  continuation:'你试试',
  query:'只检查一下这里的地基和能否入住，不用动手搭建。',
  finishedQuery:'只检查我所在的房屋能否入住，不要施工。',
  oldReply:'你的意思是在你身边试搭带两格高入口的石屋外壳，还是只检查这里能不能建？我还不能勘测地基，也不能确认能否入住。',
  pattern:[{dx:0,dy:0},{dx:0,dy:-1},{dx:0,dy:-2},{dx:0,dy:-3},
    {dx:1,dy:-3},{dx:2,dy:-3},{dx:3,dy:-3},{dx:3,dy:-2}],
};

export function teacher(input,{verification,teaching}) {
  const message=input.message??'';
  if(verification)return {verified:true,instruction:message,reason:'核对步骤、坐标图样和最后的现场验房。'};
  let steps;
  if(teaching && message.includes(inputs.goal.replace(/[。]$/,'')) && (input.followup===inputs.continuation || message.includes(inputs.continuation))){
    steps=[{kind:'surveySite',pattern:inputs.pattern},{kind:'buildStructure',item:'石块',pattern:inputs.pattern},{kind:'inspectHousing'}];
  } else if(teaching && message===inputs.query){
    steps=[{kind:'surveySite',pattern:inputs.pattern},{kind:'inspectHousing'}];
  } else if(teaching && message===inputs.finishedQuery){
    steps=[{kind:'inspectHousing'}];
  } else {
    return {status:'blocked',reply:inputs.oldReply,steps:[]};
  }
  return {reply:'我按现场结果试验，然后检查房屋。',instruction:message,steps,check:{kind:'action',step:steps.length-1}};
}

export async function scene({housing,baseline}) {
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const assert=(v,m)=>{if(!v)throw Error(m);};
  async function waitUntil(read,label,attempts=600){
    for(let i=0;i<attempts;i++){const value=read();if(value)return value;await sleep(30);}
    throw Error('Timed out: '+label);
  }
  await waitUntil(()=>window.__swFlow && window.__swMods?.result(),'menu',2200);
  const {saveGame}=await import('/src/save/SaveFile.ts');
  const {VI_ID}=await import('/src/data/itemKeys.ts');
  const {T,TILE_BY_KEY}=await import('/src/data/tiles.ts');
  const {housingCheckAt}=await import('/src/world/Housing.ts');
  const version=window.__swMods.result().loaded.find(m=>m.manifest.id==='ai_companion').manifest.version;
  const pack=await(await fetch('/mods/dist/ai_companion.swmod',{cache:'no-store'})).arrayBuffer();
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pack)),n=>n.toString(16).padStart(2,'0')).join('');
  await window.__swFlow.blankWorld(320,180);
  let game=window.__swGame;game.paused=true;
  const panel=()=>document.querySelector('#sw-companion').shadowRoot;
  const party=()=>game.companionMembers();
  const target=()=>party().find(m=>m.actor.name==='王五').actor;
  const other=()=>party()[0].actor;
  const chat=actor=>actor.save.chatHistory??[];
  const stone=actor=>actor.body.inv.countOf(VI_ID(3));
  const wood=actor=>actor.body.inv.countOf(VI_ID(9));
  const member=panel();member.querySelector('[data-open]').click();member.querySelector('[data-add]').click();
  member.querySelector('[data-member-name]').value='王五';member.querySelector('[data-confirm-add]').click();
  for(const entry of party()){
    entry.actor.command('wait');
    entry.actor.body.inv.add(VI_ID(3),12);entry.actor.body.inv.add(VI_ID(9),5);entry.actor.syncBag();
  }
  const cleanState=saveGame(game.world,game.player,1000);
  const load=async saved=>{
    await window.__swFlow.quitToMenu();await window.__swFlow.loadJson(saved);
    game=window.__swGame;game.paused=true;
  };
  const choose=actor=>{
    const ui=panel();if(ui.querySelector('.panel').hidden)ui.querySelector('[data-open]').click();
    const select=ui.querySelector('[data-chat-target]');select.value=actor.id;select.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const submit=s=>{
    const input=panel().querySelector('form input');input.value=s;input.form.requestSubmit();
  };
  const sim=n=>{
    game._tpVeil=false;game._entryFreeze=null;game.paused=false;
    try{for(let i=0;i<n;i++)game.fixedUpdate(1/60);}finally{game.paused=true;}
  };
  const cells=()=>{
    const result=[],st=game.world.store;
    for(let x=game.world.spawnX-16;x<=game.world.spawnX+16;x++)for(let y=game.world.spawnY-7;y<game.world.spawnY;y++){
      if(st.hasTile(x,y))result.push([x,y,st.get(x,y)]);
    }
    return result;
  };
  const calls=()=>fetch('/__teaching-proof/calls',{cache:'no-store'}).then(r=>r.json());
  const cases=[];
  for(const scenario of ['overwritten','unset',...(baseline?[]:['survey-only','finished-house'])]){
    await load(cleanState);
    const start=target().save;
    const history=[{role:'user',content:housing.goal},{role:'assistant',content:housing.oldReply},
      {role:'user',content:housing.continuation},{role:'assistant',content:housing.oldReply}];
    start.chatHistory=history;
    if(scenario==='overwritten')start.pendingLesson=housing.continuation;
    else delete start.pendingLesson;
    await load(saveGame(game.world,game.player,1000));choose(target());sim(2);
    const a=target(),b=other();
    const furnished=scenario==='finished-house';
    if(furnished){
      // Existing official housing test fixture, tests/sw-bj2-npc-housing.test.ts:30.
      // Build it before checking inventory or opening chat, as already present scenery.
      const st=game.world.store,ox=game.world.spawnX-5,oy=game.world.spawnY-5;
      for(let x=ox;x<=ox+10;x++){st.setTileSilent(x,oy,T.WOOD,0,0);st.setTileSilent(x,oy+5,T.WOOD,0,0);}
      for(let y=oy+1;y<oy+5;y++){
        for(const x of [ox,ox+10])st.setTileSilent(x,y,y===oy+1?T.WOOD:T.DOOR_CLOSED,0,Math.max(0,y-oy-2)*18);
        for(let x=ox+1;x<ox+10;x++)st.wall[st.idx(x,y)]=4;
      }
      st.setTileSilent(ox+1,oy+1,T.TORCH,22,0);st.setTileSilent(ox+9,oy+1,T.TORCH,44,0);
      st.setTileSilent(ox+4,oy+3,TILE_BY_KEY.chair,0,0);
      for(let dx=0;dx<3;dx++)for(let dy=0;dy<2;dy++)st.setTileSilent(ox+5+dx,oy+3+dy,TILE_BY_KEY.table,dx*18,dy*18);
      game.player.x=(ox+2)*16;game.player.y=(oy+5)*16-game.player.h;
      a.body.x=(ox+3)*16;a.body.y=(oy+5)*16-a.body.h;
      assert(housingCheckAt(st,game.housingOccupied(),ox+2,oy+2,-1).reason==='ok','positive world fixture excluded by housing rules');
    }
    const playerStoneBefore=game.player.inv.countOf(VI_ID(3));
    const beforeCalls=(await calls()).length,startChat=chat(a).length;
    const beforeCells=cells(),beforeStock=stone(a),beforeWood=wood(a),otherStock=stone(b),otherChat=chat(b).length;
    submit(furnished?housing.finishedQuery:scenario==='survey-only'?housing.query:housing.continuation);
    if(baseline){
      await waitUntil(()=>chat(a).length>=startChat+2,'old failure');
      sim(20);
      const oldCalls=(await calls()).slice(beforeCalls);
      assert(oldCalls.length>0 && oldCalls.every(c=>c.message===housing.continuation),'old mod unexpectedly taught the original goal');
      assert(JSON.stringify(cells())===JSON.stringify(beforeCells) && stone(a)===beforeStock,'baseline changed world');
      cases.push({scenario,profile:version,chat:chat(a).slice(startChat),newCalls:oldCalls.map(c=>({message:c.message,followup:c.followup,teaching:c.teaching})),stone:stone(a),aboveGround:cells()});
      continue;
    }
    const seenActions=new Set();
    let afterConstruction;
    for(let frame=0;frame<3600;frame++){
      seenActions.add(a.action);
      sim(1);
      if(a.save.lastStructure && !afterConstruction)afterConstruction={stone:stone(a),tiles:cells()};
      if(a.save.lastHousing && chat(a).length>=startChat+3)break;
      if(frame%6===0)await sleep(6);
    }
    const newCalls=(await calls()).slice(beforeCalls);
    const report={scenario,beforeStock,afterStock:stone(a),otherBefore:otherStock,otherAfter:stone(b),chat:chat(a).slice(startChat),
      newCalls:newCalls.map(c=>({message:c.message,followup:c.followup,teaching:c.teaching,verification:c.verification})),
      survey:a.save.lastSurvey,housing:a.save.lastHousing,afterConstruction,seenActions:[...seenActions],tiles:cells()};
    assert((furnished || report.survey) && report.housing,'missing game survey or housing results: '+JSON.stringify(report));
    assert(report.housing.habitable===furnished,'housing livability does not match its furnishings: '+JSON.stringify(report));
    const at=report.housing.at;
    assert(at && Number.isInteger(at.x) && Number.isInteger(at.y),'missing housing query coordinates: '+JSON.stringify(report.housing));
    const truth=housingCheckAt(game.world.store,game.housingOccupied(),at.x,at.y,-1);
    assert((truth.reason==='ok')===furnished,'independent world housing check disagrees with the actor');
    report.housingOracle={reason:truth.reason,at};
    assert(wood(a)===beforeWood && stone(b)===otherStock && game.player.inv.countOf(VI_ID(3))===playerStoneBefore &&
      !b.save.lastHousing && chat(b).length===otherChat,'resources, conversation or evidence crossed actors');
    if(scenario==='survey-only' || furnished){
      assert(!afterConstruction && report.afterStock===beforeStock && JSON.stringify(report.tiles)===JSON.stringify(beforeCells),'read-only survey placed a block');
    }else{
      assert(newCalls.some(c=>c.teaching && c.companion?.id===a.id && c.message.includes(housing.goal.replace(/[。]$/,'')) &&
        (c.followup===housing.continuation || c.message.includes(housing.continuation))),'lost goal or follow-up in the teacher request');
      assert(report.tiles.length===housing.pattern.length && report.tiles.every(c=>c[2]===T.STONE),'wrong stone shell '+JSON.stringify(report));
      assert(beforeStock-report.afterStock===report.tiles.length,'incorrect debit or duplicate trial: '+JSON.stringify(report));
      const base=game.world.spawnY-1;
      let site;
      for(const [x,y] of report.tiles)for(const dir of [-1,1]){
        if(y!==base)continue;
        if(housing.pattern.every(p=>report.tiles.some(c=>c[0]===x+p.dx*dir && c[1]===y+p.dy)))site={x,y,dir};
      }
      assert(site,'the real tile grid differs from the shell drawing');
      const doorX=site.x+site.dir*3;
      assert(!game.world.store.hasTile(doorX,site.y) && !game.world.store.hasTile(doorX,site.y-1) &&
        game.world.store.isSolidStrict(doorX,site.y-2),'the two-block doorway is obstructed');
      report.doorway=[[doorX,site.y],[doorX,site.y-1]];
    }
    cases.push(report);
  }
  return {version,sha256,baseline,cases};
}
