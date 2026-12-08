// Player.cs:45719–45888 (bucket inventory exchange); Liquid.cs:905–959
// (24 units of water next to lava create sheet 56); Player.cs:54553–54615 (pick).
import { expect, it, vi } from 'vitest';
import { CompanionActor } from '../src/companion/CompanionActor';
import { CompanionLiquidWork, safeHellstoneBank } from '../src/companion/liquidWork';
import { HellforgeSurvey } from '../src/companion/hellforgeSurvey';
import { Expedition } from '../src/companion/expedition';
import { stepCompanionCraft } from '../src/companion/crafting';
import { bestTool } from '../src/companion/supplies';
import { Game } from './fixtures/companionGame';
import { VI, VI_ID } from '../src/data/itemKeys';
import { T, TILE_BY_KEY, TILE_DEFS } from '../src/data/tiles';
import { EntityManager } from '../src/entities/Entity';
import { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import { LIQUID_TYPE } from '../src/world/TileStore';
import { World } from '../src/world/World';
import { LiquidSim } from '../src/world/liquid/LiquidSim';
import { liquidCollision } from '../src/stats/TouchDamage';

function scene() {
  const game=Object.create(Game.prototype) as Game,world=game.world=new World(100,100,17);
  const st=world.store;
  for(let x=20;x<=40;x++) st.setTileSilent(x,31,T.STONE);
  for(const x of [28,30,32]) st.setTileSilent(x,30,T.STONE);
  st.setLiquid(29,30,255,LIQUID_TYPE.WATER);
  st.setLiquid(31,30,255,LIQUID_TYPE.LAVA);
  const sim=new LiquidSim(world);sim.setRuntimeCycles();
  game.entities=new EntityManager();
  game.player=new Player(3*16,15*16,new Inventory());
  const noop=()=>{};
  Object.assign(game,{sfx:{play:noop,playWavFile:noop,playFiles:()=>true},recLog:noop,spawnParticles:noop,
    chunks:{markDirtyArea:noop},cb:{onInventoryChanged:noop},achievements:{notifyTileDestroyed:noop,handleMining:noop}});
  const actor=new CompanionActor(game),body=actor.body;
  body.x=30*16+8-body.w/2; body.y=30*16-body.h; body.onGround=true;
  return {game,sim,actor,body,st,job:new CompanionLiquidWork()};
}

it('asks for an actual bucket, carries water to lava, and mines the naturally merged block into its own bag',()=>{
  const {game,sim,actor,body,st,job}=scene(),obs=VI_ID(173);
  expect(job.step(game,body,173,0)).toMatchObject({kind:'need',item:205});
  body.inv.add(VI_ID(205),1);
  const use=vi.spyOn(game,'useCompanionBucket');
  expect(job.step(game,body,173,1)).toMatchObject({kind:'work'});
  expect(st.liquid[st.idx(29,30)]).toBe(0);
  expect(body.inv.countOf(VI_ID(206))).toBe(1);
  expect(job.step(game,body,173,11)).toMatchObject({kind:'work'});
  expect(use.mock.calls.map(c=>c.slice(1))).toEqual([[205,29,30],[206,31,29]]);
  for(let i=0;i<120;i++) sim.step();
  expect(st.get(31,30)).toBe(TILE_BY_KEY.obsidian);
  expect(body.inv.countOf(obs)).toBe(0);
  expect(body.inv.countOf(VI_ID(205))).toBe(1);
  expect(game.player.inv.countOf(VI_ID(205))).toBe(0);
  let tool=bestTool(body.inv,'pick')!;
  expect(game.hitCompanionOre(body,31,30,tool.power,0)).toBe(0);
  body.inv.add(VI_ID(103),1);
  tool=bestTool(body.inv,'pick')!;
  let damage=0;
  for(let i=0;i<12 && st.hasTile(31,30);i++) damage=game.hitCompanionOre(body,31,30,tool.power,damage);
  expect(st.hasTile(31,30)).toBe(false);
  expect(game.entities.drops).toHaveLength(1);
  const drop=game.entities.drops[0];
  for(let i=0;i<120 && !drop.dead;i++) {
    drop.fixedUpdate(1/60,game);
    (actor as unknown as {pickup(wanted:number):void}).pickup(obs);
  }
  expect(body.inv.countOf(obs)).toBe(1);
});

it('keeps the liquid on failed exchanges, hidden banks and remote uses',()=>{
  const {game,body,st,job}=scene();
  body.inv.slots.fill(null);
  for(let slot=0;slot<50;slot++) body.inv.slots[slot]={id:VI_ID(3),stack:9999};
  body.inv.slots[1]={id:VI_ID(205),stack:2};
  expect(game.useCompanionBucket(body,205,29,30)).toBe(false);
  expect(body.inv.countOf(VI_ID(205))).toBe(2);
  expect(st.liquid[st.idx(29,30)]).toBe(255);
  body.inv.slots[2]=null;
  body.x=18*16;
  expect(game.useCompanionBucket(body,205,29,30)).toBe(false);
  for(let y=15;y<=30;y++) st.setTileSilent(24,y,T.STONE);
  expect(job.step(game,body,173,0)).toMatchObject({kind:'search',liquid:'water'});
  expect(st.liquid[st.idx(29,30)]).toBe(255);
});

it('starts its water survey in the nearest water-bearing band and protects finished masonry',()=>{
  const {game,body,st,job}=scene(),world=game.world;
  world.groundLevel=18;world.rockLevel=40;world.genWaterLine=68;
  expect(job.surveyDepth(game,88,'water')).toBe(58);
  expect(job.surveyDepth(game,44,'water')).toBe(44);
  const survey=new HellforgeSurvey(),p={x:28,y:29};
  const brick=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===75);
  st.setTileSilent(p.x,p.y,brick);st.wall[st.idx(p.x,p.y)]=13;
  st.paint[st.idx(p.x,p.y)]=2;body.inv.add(VI_ID(103),1);
  const hits=vi.spyOn(game,'hitCompanionOre');
  for(let t=1;t<150;t++)survey.approach(game,body,p,t);
  expect(hits).not.toHaveBeenCalled();
  expect(st.get(p.x,p.y)).toBe(brick);
});

it('swims around a submerged overhang after the remembered shore stops yielding progress',()=>{
  const {game,body,st}=scene(),survey=new HellforgeSurvey();
  const physics=game as unknown as {stepRemoteProxy(p:Player):void};
  for(let y=32;y<=58;y++)for(let x=30;x<=59;x++)st.setLiquid(x,y,255,LIQUID_TYPE.LAVA);
  for(let x=35;x<=43;x++)st.setTileSilent(x,38,T.STONE);
  for(let y=38;y<=54;y++)st.setTileSilent(35,y,T.STONE);
  body.x=40*16;body.y=42*16-body.h;body.onGround=false;
  let minFeet=42;
  for(let t=1;t<=500 && minFeet>=38;t++){
    body.inputX=0;body.inputJump=false;
    survey.approach(game,body,{x:29,y:40},t);physics.stepRemoteProxy(body);
    minFeet=Math.min(minFeet,Math.floor((body.y+body.h-.01)/16));
  }
  expect(minFeet).toBeLessThan(38);
});

it('jumps off a narrow tip and builds a raised bridge with carried ash above a full lava surface',()=>{
  const {game,sim,body,st}=scene(),survey=new HellforgeSurvey(),travel=new Expedition();
  const physics=game as unknown as {stepRemoteProxy(p:Player):void};
  for(let x=34;x<=55;x++)for(let y=31;y<=37;y++){
    const wall=x===34||x===55||y===37;
    st.setTileSilent(x,y,wall?T.STONE:0);
    if(!wall)st.setLiquid(x,y,255,LIQUID_TYPE.LAVA);
  }
  body.inv.add(VI_ID(172),35);
  body.x=34*16+13-body.w/2;body.y=31*16-body.h;body.onGround=true;
  const goal={x:53,y:34};
  for(let t=1;t<=1200 && body.cx<43*16;t++){
    body.inputX=0;body.inputJump=body.inputDown=false;
    if(!survey.approach(game,body,goal,t))travel.step(game,body,goal,t);
    physics.stepRemoteProxy(body);sim.step();
    expect(liquidCollision(st,body.x,body.y,body.w,body.h,LIQUID_TYPE.LAVA)).toBe(false);
  }
  expect(body.cx).toBeGreaterThanOrEqual(43*16);
  expect(st.isSolid(34,30)).toBe(true);
  expect(body.inv.countOf(VI_ID(172))).toBeLessThan(35);
});

it('dives to a visible mineable floor on the way down through a flooded cavern',()=>{
  const {game,sim,body,st}=scene(),survey=new HellforgeSurvey(),travel=new Expedition();
  const physics=game as unknown as {stepRemoteProxy(p:Player):void};
  for(let x=42;x<=59;x++)for(let y=30;y<=42;y++){
    if(x===42||x===59||y>=37)st.setTileSilent(x,y,T.STONE);
    else st.setLiquid(x,y,255,LIQUID_TYPE.WATER);
  }
  body.x=50*16;body.y=35*16-body.h;body.onGround=false;body.inv.add(VI_ID(103),1);
  let deepest=35,sawFloor=false;
  for(let t=1;t<=900 && deepest<41;t++){
    body.inputX=0;body.inputJump=body.inputDown=false;
    const shaft=survey.dryDescent(game,body,t,true);
    if(shaft)sawFloor=true;
    const goal=shaft??{x:77,y:47};
    travel.step(game,body,goal,t);physics.stepRemoteProxy(body);sim.step();
    deepest=Math.max(deepest,Math.floor((body.y+body.h-.01)/16));
  }
  expect(sawFloor).toBe(true);
  expect(deepest).toBeGreaterThanOrEqual(41);
  expect([49,50,51,52].some(x=>!st.isSolid(x,37))).toBe(true);
});

it('opens the underside of a ruin floor next to an observed upper forge and preserves its support',()=>{
  const {game,body,st}=scene(),survey=new HellforgeSurvey();
  const brick=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===75);
  const forge=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===77);
  for(let x=55;x<=65;x++){
    st.setTileSilent(x,50,T.STONE);st.setTileSilent(x,46,brick);
    st.wall[st.idx(x,45)]=13;
  }
  st.setTileSilent(61,45,forge);body.inv.add(VI_ID(103),1);
  body.x=59*16;body.y=50*16-body.h;body.onGround=true;
  for(let t=1;t<=120;t++)survey.approach(game,body,{x:61,y:45},t,'station');
  expect(st.hasTile(59,46)).toBe(false);
  expect(st.get(61,46)).toBe(brick);
  expect(st.get(61,45)).toBe(forge);
});

it('remembers an unproductive ash band after reload and physically prospects below the old depth limit',()=>{
  const {game,body}=scene(),world=game.world=new World(200,300,31),st=world.store;
  for(let y=196;y<=234;y++)for(let x=80;x<=114;x++)st.setTileSilent(x,y,TILE_BY_KEY.ash);
  body.x=95*16;body.y=196*16-body.h;body.onGround=true;body.inv.add(VI_ID(103),1);
  world.companionSave={x:body.x,y:body.y,wood:0};
  const original=new CompanionLiquidWork();
  const physics=game as unknown as {stepRemoteProxy(p:Player):void};
  for(let tick=1;tick<16000;tick++){
    const tx=tick>=450 && tick<900 || tick>=1350 && tick<1800?103:90;
    body.inputX=Math.abs(tx*16+8-body.cx)>10?Math.sign(tx*16+8-body.cx):0;
    physics.stepRemoteProxy(body);original.recordOreSearch(game,body,tick);
    if(tick===5000)expect(original.workedOreBand(game,{x:90,y:195})).toBe(false);
  }
  const job=new CompanionLiquidWork(),travel=new Expedition(),p={x:95,y:195};
  expect(job.workedOreBand(game,p)).toBe(true);
  expect(job.nextOreBranch(game,p,1).y).toBeGreaterThan(195);
  for(let tick=16001;tick<18500 && (body.y+body.h)/16<208;tick++){
    body.inputX=0;body.inputJump=body.inputDown=false;
    const target=job.prospectAsh(game,body,tick);
    if(target)travel.step(game,body,target,tick);
    physics.stepRemoteProxy(body);
  }
  expect((body.y+body.h)/16).toBeGreaterThanOrEqual(208);
  expect(body.inv.countOf(VI_ID(174))).toBe(0);
});

it('moves off the supporting hellstone and collects its real drop from a dry bank after lava release',()=>{
  const {game,sim,actor,body,st}=scene(),ore={x:30,y:30};
  const physics=game as unknown as {stepRemoteProxy(p:Player):void};
  st.setTileSilent(ore.x,ore.y,TILE_BY_KEY.ore_hellstone);
  // Extend one bank alongside the ore so that the miner can step off first.
  st.setLiquid(29,30,0,0); st.setTileSilent(29,30,T.STONE);
  const bank=safeHellstoneBank(game,body,ore)!;
  expect(bank).toEqual({x:29,y:29});
  for(let i=0;i<100 && Math.floor(body.cx/16)!==bank.x;i++){
    body.inputX=-1;physics.stepRemoteProxy(body);
  }
  body.inputX=0;
  for(let i=0;i<20;i++)physics.stepRemoteProxy(body);
  expect(safeHellstoneBank(game,body,ore)).toBeUndefined();
  body.inv.add(VI_ID(103),1);
  const pick=bestTool(body.inv,'pick')!;
  let damage=0;
  for(let i=0;i<12 && st.hasTile(ore.x,ore.y);i++)
    damage=game.hitCompanionOre(body,ore.x,ore.y,pick.power,damage);
  const tile=st.idx(ore.x,ore.y);
  expect([st.liquidType[tile],st.liquid[tile]]).toEqual([LIQUID_TYPE.LAVA,128]);
  const drop=game.entities.drops[0];
  for(let i=0;i<160 && !drop.dead;i++) {
    sim.step();drop.fixedUpdate(1/60,game);physics.stepRemoteProxy(body);
    expect(liquidCollision(st,body.x,body.y,body.w,body.h,LIQUID_TYPE.LAVA)).toBe(false);
    (actor as unknown as {pickup(id:number):void}).pickup(VI_ID(174));
  }
  expect(body.inv.countOf(VI_ID(174))).toBe(1);
});

it('accepts a lateral mining stance only when a solid bank contains the released lava',()=>{
  const {game,sim,body,st}=scene(),ore={x:30,y:30};
  st.setTileSilent(30,30,TILE_BY_KEY.ore_hellstone);
  st.setLiquid(29,30,0,0);st.setTileSilent(28,30,0);
  body.x=28*16+8-body.w/2;body.y=31*16-body.h;
  expect(safeHellstoneBank(game,body,ore)).not.toBeUndefined();
  st.setTileSilent(29,30,T.STONE);
  expect(safeHellstoneBank(game,body,ore)).toBeUndefined();
  body.inv.add(VI_ID(103),1);const pick=bestTool(body.inv,'pick')!;
  let damage=0;
  for(let i=0;i<12 && st.hasTile(ore.x,ore.y);i++)damage=game.hitCompanionOre(body,ore.x,ore.y,pick.power,damage);
  expect(st.hasTile(ore.x,ore.y)).toBe(false);
  for(let i=0;i<120;i++) {
    sim.step();
    expect(liquidCollision(st,body.x,body.y,body.w,body.h,LIQUID_TYPE.LAVA)).toBe(false);
  }
});

it('mines beside a clear drain below the boots and rejects the same lateral stance when the drain is blocked',()=>{
  const {game,sim,body,st}=scene(),ore={x:60,y:33};
  st.setTileSilent(60,33,TILE_BY_KEY.ore_hellstone);
  st.setTileSilent(58,35,T.PLATFORM);
  for(let x=54;x<=67;x++)st.setTileSilent(x,39,T.STONE);
  body.x=58*16+8-body.w/2;body.y=35*16-body.h;body.onGround=true;
  expect(safeHellstoneBank(game,body,ore,true)).toBeUndefined();
  st.setTileSilent(60,35,T.STONE);
  expect(safeHellstoneBank(game,body,ore,true)).not.toBeUndefined();
  st.setTileSilent(60,35,0);body.inv.add(VI_ID(103),1);
  const pick=bestTool(body.inv,'pick')!;let damage=0;
  for(let hit=0;hit<12&&st.hasTile(60,33);hit++)damage=game.hitCompanionOre(body,60,33,pick.power,damage);
  expect(st.liquid[st.idx(60,33)]).toBe(128);
  for(let t=0;t<240;t++){
    sim.step();
    expect(liquidCollision(st,body.x,body.y,body.w,body.h,LIQUID_TYPE.LAVA)).toBe(false);
  }
  expect(st.liquid[st.idx(60,33)]).toBe(0);
});

it('crafts buckets, transports batches across 200 tiles and physically gathers fifteen obsidian',()=>{
  const {game,actor,body,job}=scene();
  const world=game.world=new World(340,300,29),st=world.store;
  const waterStart=32,lavaStart=260,width=28,floor=46;
  // Separate shallow reservoirs and an open service walkway. No obsidian is present.
  for(let x=15;x<=310;x++) {
    st.setTileSilent(x,floor+1,T.STONE);
    const wet= x>=waterStart && x<waterStart+width || x>=lavaStart && x<lavaStart+width;
    st.setTileSilent(x,floor-1,T.PLATFORM);
    if(wet) {
      st.setLiquid(x,floor,255,x<lavaStart?LIQUID_TYPE.WATER:LIQUID_TYPE.LAVA);
    } else st.setTileSilent(x,floor,T.STONE);
  }
  // Place the work station on the approach, within the native crafting radius.
  st.setTileSilent(waterStart+1,floor-2,T.ANVIL);
  body.x=(lavaStart+1)*16; body.y=(floor-1)*16-body.h; body.onGround=true;
  body.inv.add(VI_ID(22),10); body.inv.add(VI_ID(103),1);
  const exchanges=vi.spyOn(game,'useCompanionBucket');
  const sim=new LiquidSim(world);sim.setRuntimeCycles();
  const physics=game as unknown as {stepRemoteProxy(p:Player):void};
  const internal=actor as unknown as {pickup(wanted:number):void; findMaterial(id:number,x:number,y:number):{x:number;y:number}|null};
  const obs=VI_ID(173),pick=bestTool(body.inv,'pick')!;
  let tick=0,nextHit=0,damage=0,phaseChanges=0,lastDirection=0;
  let previousOre='',bucketCount=0;
  const walk=(x:number)=>{body.inputX=Math.sign(x*16+8-body.cx) as -1|0|1;};
  // Survey the route on foot before starting the work order.
  while(body.cx>(waterStart+2)*16 && tick<2500) {
    body.inputX=-1; physics.stepRemoteProxy(body); job.observe(game,body,tick++);
  }
  expect(body.cx/16).toBeLessThan(waterStart+3);
  for(;tick<48000 && body.inv.countOf(obs)<15;tick++) {
    sim.step(); body.inputX=0;
    for(const drop of game.entities.drops) if(!drop.dead) drop.fixedUpdate(1/60,game);
    internal.pickup(obs);
    if(body.inv.countOf(obs)>=15) break;
    const x=Math.floor(body.cx/16),y=Math.floor((body.y+body.h-1)/16);
    const ore=internal.findMaterial(obs,x,y);
    if(ore) {
      const key=ore.x+','+ore.y;
      if(key!==previousOre){damage=0;previousOre=key;}
      if(Math.abs(ore.x*16+8-body.cx)>30) walk(ore.x);
      else if(tick>=nextHit) {damage=game.hitCompanionOre(body,ore.x,ore.y,pick.power,damage);nextHit=tick+pick.speed;}
    } else {
      const result=job.step(game,body,173,tick,15-body.inv.countOf(obs))!;
      if(result.kind==='need') {
        const make=stepCompanionCraft(game,body,VI_ID(result.item),result.quantity);
        expect(make.kind,make.message).toBe('progress'); bucketCount++;
      }
      if(result.kind==='move') walk(result.goal.x);
      if(result.kind==='search') throw Error(result.message+' at '+x+','+y+' after '+body.inv.countOf(obs));
    }
    physics.stepRemoteProxy(body);
    // Count crossings of the midpoint of the route, excluding the initial survey.
    const side=Math.sign(x-(waterStart+lavaStart)/2);
    if(side && lastDirection && side!==lastDirection) phaseChanges++;
    if(side) lastDirection=side;
  }
  expect(body.inv.countOf(obs)).toBe(15);
  expect(bucketCount).toBe(5);
  expect(exchanges.mock.calls.some((args,i)=>args[1]===207 && exchanges.mock.results[i].value===true)).toBe(true);
  expect(phaseChanges).toBeLessThanOrEqual(5);
  expect([205,206,207].reduce((n,id)=>n+body.inv.countOf(VI_ID(id)),0)).toBe(5);
  expect(body.inv.countOf(VI_ID(22))).toBe(0);
},30000);

// WorldGen.cs:18298–18347 places Hellforges in unsafe-walled Underworld
// rooms. Test a sealed facade with no line of sight from the starting point.
it('opens a natural ruin and walks into native Hellforge crafting range',()=>{
  const {game}=scene(),w=game.world=new World(120,400,22),st=w.store;
  const floor=253,brick=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===75);
  const forge=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===77);
  for(let x=6;x<=108;x++)st.setTileSilent(x,floor,T.STONE);
  for(let x=40;x<=66;x++)for(let y=floor-9;y<floor;y++){
    st.wall[st.idx(x,y)]=13;
    if(x===40 || x===66 || y===floor-9)st.setTileSilent(x,y,brick);
  }
  st.setTileSilent(53,floor-1,forge);
  game.player=new Player(25*16,floor*16-42,new Inventory());
  const actor=new CompanionActor(game),b=actor.body;
  b.inv.add(VI_ID(103),1); b.inv.add(VI_ID(174),3); b.inv.add(VI_ID(173),1);
  actor.command('craft',1,VI(175));b.onGround=true;
  const physics=game as unknown as {stepRemoteProxy(p:Player):void;tickCount:number};
  for(let i=1;i<=15000 && actor.outcome==='running';i++){
    physics.tickCount=i;actor.tick();physics.stepRemoteProxy(b);
    for(const drop of game.entities.drops)if(!drop.dead)drop.fixedUpdate(1/60,game);
  }
  expect(actor.outcome,actor.status).toBe('done');
  expect(game.player.inv.countOf(VI_ID(175))).toBe(1);
  expect([174,173,175].map(vid=>b.inv.countOf(VI_ID(vid)))).toEqual([0,0,0]);
  expect(Array.from({length:8},(_,dy)=>st.get(40,floor-1-dy)).some(tile=>tile!==brick)).toBe(true);
});
