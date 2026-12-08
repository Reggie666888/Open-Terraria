import {HitTile} from '../src/core/HitTile';// WorldGen.cs:64041-64054 protects object anchors; Player.cs:GetPickaxeDamage
// and Game.hitCompanionOre supply damage, timing and native block drops.
import {expect,it,vi} from 'vitest';
import {Game} from './fixtures/companionGame';
import {World} from '../src/world/World';
import {LIQUID_TYPE} from '../src/world/TileStore';
import {Player} from '../src/entities/Player';
import {EntityManager} from '../src/entities/Entity';
import {Inventory} from '../src/items/Inventory';
import {T,TILE_BY_KEY} from '../src/data/tiles';
import {VI_ID} from '../src/data/itemKeys';
import {StairExcavation,canStartTread,mineralDepth,surveyDepth} from '../src/companion/excavation';
import {climbPlatformSites,nextFooting} from '../src/companion/navigation';

function scene(height=90) {
  const g=Object.create(Game.prototype) as Game, w=g.world=new World(80,height,17);
  const b=g.player=new Player(640,320,new Inventory());
  b.inv.add(VI_ID(3509),1); b.onGround=true;
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
  b.y=(y+1)*16-b.h;
  for(let tx=0;tx<80;tx++) for(let ty=y+1;ty<80;ty++) w.store.setTileSilent(tx,ty,T.STONE);
  const spawnDrop=vi.fn(()=>null);
  Object.assign(g,{chunks:{markDirtyArea:vi.fn()},sfx:{play:vi.fn(),playWavFile:vi.fn(),playFiles:()=>true},
    entities:new EntityManager(),spawnParticles:vi.fn(),recLog:vi.fn(),spawnDrop,
    achievements:{notifyTileDestroyed:vi.fn(),handleMining:vi.fn()}});
  return {g,b,w,x,y,spawnDrop,task:new StairExcavation()};
}
it('mines and walks down a reversible two-wide tread with real pick cooldown and normal drops',()=>{
  const {g,b,w,x,y,spawnDrop,task}=scene();
  const hits=vi.spyOn(g,'hitCompanionOre');
  let arrived=false;
  for(let t=0;t<400;t++) {
    b.inputX=0;
    const step=task.step(g,b,t,1);
    expect(step.kind,step.message).not.toBe('blocked');
    if (t===1) expect(hits).toHaveBeenCalledTimes(1);
    if(step.kind==='arrived'){arrived=true;break;}
    (g as unknown as {stepRemoteProxy(p:Player):void}).stepRemoteProxy(b);
  }
  expect(arrived).toBe(true);
  expect(spawnDrop).toHaveBeenCalledTimes(2);
  expect(w.store.hasTile(x,y+1)).toBe(true);
  for(const dx of [1,2]) {
    expect(w.store.hasTile(x+dx,y+1)).toBe(false);
    expect(w.store.isSolid(x+dx,y+2)).toBe(true);
  }
});
it('refuses liquid, furniture, housing walls and unsupported ledges before a single hit',()=>{
  for(const hazard of ['lava','bench','wall','ledge']) {
    const {g,b,w,x,y,task}=scene();
    if(hazard==='lava') {const i=w.store.idx(x+3,y+1);w.store.liquid[i]=255;w.store.liquidType[i]=LIQUID_TYPE.LAVA;}
    if(hazard==='bench') w.store.setTile(x+1,y,T.WORKBENCH);
    if(hazard==='wall') w.store.setWall(x+2,y,4);
    if(hazard==='ledge') w.store.setTile(x+1,y+2,T.EMPTY);
    const hits=vi.spyOn(g,'hitCompanionOre');
    expect(task.step(g,b,1,1).kind,hazard).toBe('blocked');
    expect(hits).not.toHaveBeenCalled();
    expect(w.store.hasTile(x+1,y+1)).toBe(true);
  }
  const world=new World(80,600,17);
  world.groundLevel=100; world.rockLevel=180; world.lavaLine=370;
  expect(mineralDepth(11,world)).toBeGreaterThan(100);
  expect(surveyDepth(11,world,3)).toBeGreaterThanOrEqual(world.rockLevel);
  expect(mineralDepth(182,world)).toBeGreaterThan(180);
  expect(mineralDepth(3,world)).toBeGreaterThan(100);
  expect(mineralDepth(174,world)).toBe(460);
  expect(mineralDepth(173,world)).toBe(370);
  expect(mineralDepth(9,world)).toBeUndefined();
});

it('reobserves common supplies after a respawn separates the miner from the previous selected face',()=>{
  const {g,b,w,x,y}=scene(),actor=g.companion, stone=VI_ID(3);
  actor.body.x=b.x;actor.body.y=b.y;actor.body.onGround=true;
  actor.action='obtain';actor['searchItem']=stone;actor['ticks']=1;
  const distant={x:x+36,y};
  w.store.setTileSilent(distant.x,y,T.STONE);
  actor['tree']=distant;
  const hit=vi.spyOn(g,'hitCompanionOre');
  actor['acquire'](stone);
  expect(hit).toHaveBeenCalled();
  expect(Math.abs(hit.mock.calls[0][1]-x)).toBeLessThanOrEqual(3);
  expect(w.store.get(distant.x,y)).toBe(T.STONE);
});

it('chooses a visible trunk beyond a blocked tree and retries a blocked approach from a new footing',()=>{
  // The axe requires a real exposed trunk (Game.hitCompanionTree).
  const {g,x,y,b,w}=scene(),actor=g.companion,wood=VI_ID(9);
  actor.body.x=b.x;actor.body.y=b.y;actor.body.onGround=true;
  const close={x:x+8,y},other={x:x-13,y};
  for(const p of [close,other])for(let h=0;h<=5;h++)w.store.setTileSilent(p.x,y-h,T.TREE);
  for(let h=0;h<=9;h++)w.store.setTileSilent(x+4,y-h,T.STONE);
  expect(actor['nearestTree'](x,y)).toEqual(other);
  for(let h=0;h<=9;h++)w.store.setTileSilent(x+4,y-h,T.EMPTY);
  actor.action='obtain';actor['searchItem']=wood;actor['tree']=close;
  for(const tick of [1,800,801]){actor['ticks']=tick;actor['acquire'](wood);}
  expect(actor['tree']).toEqual(other);
  actor.body.x=(close.x+9)*16;
  expect(actor['nearestTree'](close.x+9,y)).toEqual(close);
});

it('invalidates a proposed scouting destination when a ceiling fills the actor headroom before the answer arrives',()=>{
  const {g,w,x,y,b}=scene(),actor=g.companion;
  actor.body.x=b.x;actor.body.y=b.y;actor.body.onGround=true;
  actor.action='pickup';
  const move=actor['availableRecoveries'](VI_ID(181),x,y).find(o=>o.id==='survey-right')!;
  expect(move.valid()).toBe(true);
  w.store.setTileSilent(x+20,y-1,T.STONE);
  expect(move.valid()).toBe(false);
});

it('offers a witnessed ascent for the ongoing work despite local sidesteps or combat and expires it with that work',()=>{
  const {g,w,x,y,b}=scene(300),actor=g.companion,p=actor.body,wood=VI_ID(9);
  w.spawnY=6;w.groundLevel=10;
  p.x=b.x;p.y=b.y;p.onGround=true;
  actor.command('obtain',1,'木剑');
  const task={kind:'acquire' as const,itemId:wood,quantity:4,message:'寻找木材'};
  actor['craftStep']=task;actor['ticks']=60;
  actor['ascentProgress']={high:y,since:55,dir:1,side:{x:x+17,y},until:250};
  actor['returnToSurface'](x,y);
  const upward=actor['recoveryDestination'](wood,x,y);
  expect(upward).toEqual({x,y:w.spawnY});
  expect(actor['availableRecoveries'](wood,x,y).map(o=>o.id)).toContain('ascend-opening');
  actor['risk']='撤退';actor['ticks']=61;
  actor['expeditionTravel']({x:x-15,y:y+15});
  expect(actor['recoveryDestination'](wood,x,y)).toEqual(upward);
  actor['risk']='平静';
  actor['craftStep']={kind:'blocked',message:'材料条件改变'};
  expect(actor['recoveryDestination'](wood,x,y)).toBeUndefined();
  actor['craftStep']=task;
  expect(actor['recoveryDestination'](VI_ID(8),x,y)).toBeUndefined();
  actor['ticks']=900;expect(actor['recoveryDestination'](wood,x,y)).toBeUndefined();
  actor['expeditionTravel']({x:x-12,y:y+15});
  expect(actor['recoveryDestination'](wood,x,y)).toEqual({x:x-12,y:y+15});
  actor.command('obtain',1,'木剑');actor['craftStep']=task;
  expect(actor['recoveryDestination'](wood,x,y)).toBeUndefined();
});

it('offers a two-stage change of approach from the inferred ore layer and physically travels both legs',()=>{
  const {g,w,x,y,b}=scene(),actor=g.companion,p=actor.body;
  w.rockLevel=y+35;actor.action='mine';p.x=b.x;p.y=b.y;p.onGround=true;
  const gem=VI_ID(181);
  const option=actor['availableRecoveries'](gem,x,y).find(o=>o.id==='via-right-down')!;
  expect(option.description).toContain(String(w.rockLevel+8));
  let completed=false,farX=x;
  for(let tick=1;tick<6000;tick++){
    p.inputX=0;p.inputJump=false;p.inputDown=false;actor['ticks']=tick;
    const state=option.step();if(state==='done'){completed=true;break;}
    expect(state).toEqual(expect.objectContaining({remaining:expect.any(Number)}));
    g['stepRemoteProxy'](p);farX=Math.max(farX,Math.floor(p.cx/16));
  }
  expect(completed,JSON.stringify({start:[x,y],end:[p.cx/16,(p.y+p.h)/16],farX,action:actor.status,physics:actor['expedition'].debug})).toBe(true);expect(farX).toBeGreaterThanOrEqual(x+17);
  expect((p.y+p.h)/16).toBeGreaterThan(y+14);
});

it('stops pursuing a remote ordinary supply that remains unreachable, and can observe it again later',()=>{
  const {g,b,x,y}=scene(),w=g.world=new World(80,90,17),actor=g.companion,stone=VI_ID(3);
  actor.body.x=b.x;actor.body.y=b.y;actor.body.onGround=true;
  actor.action='obtain';actor['searchItem']=stone;
  const old={x:x+36,y},key=w.store.idx(old.x,old.y);
  w.store.setTileSilent(old.x,old.y,T.STONE);
  actor['faces'].set(stone,new Map([[key,old]]));actor['tree']=old;
  for(const tick of [1,100,900]){
    actor['ticks']=tick;actor['acquire'](stone);
  }
  expect(actor['tree']).toBeNull();
  expect(actor['faces'].get(stone)?.has(key)).toBe(false);
  actor.body.x=(old.x-2)*16;
  actor['ticks']=1000;actor['acquire'](stone);
  expect(actor['tree']).toEqual(old);
});

it.each(['v_25_ebonstone_block','v_203_crimstone_block'])('leaves an exhausted %s quarry and actually mines visible ordinary stone on the route',evilKey=>{
  // CorruptionPass.ts:421 (WorldGen's 1 → 25 / 203 conversion). Actor and
  // Game.stepRemoteProxy follow the same surface and pick path as an obtain order.
  const {g}=scene(),w=g.world=new World(340,180,17),actor=g.companion,b=actor.body;
  const x=224,y=54,stone=VI_ID(3),evil=TILE_BY_KEY[evilKey];
  w.groundLevel=65;w.rockLevel=85;w.spawnX=110;w.spawnY=y;
  for(let tx=1;tx<w.w-1;tx++)w.store.setTileSilent(tx,y+1,T.DIRT);
  for(let tx=x-18;tx<=x+18;tx++)for(let ty=y+2;ty<=y+18;ty++)w.store.setTileSilent(tx,ty,evil);
  w.store.setTileSilent(x-40,y,T.STONE);
  b.x=x*16;b.y=(y+1)*16-b.h;b.onGround=true;
  actor.action='obtain';actor['searchItem']=stone;
  actor['quarry']={id:stone,depth:y,end:x+80,dir:1,lanes:3,last:{x,y},checked:0};
  const hit=vi.spyOn(g,'hitCompanionOre');
  for(let t=1;t<=800 && w.store.isSolid(x-40,y);t++){
    b.inputX=0;b.inputJump=false;actor['ticks']=t;actor['acquire'](stone);
    if(t===1){expect(actor.status).toContain('离开邪恶地层');expect(b.inputX).toBeLessThan(0);}
    (g as unknown as {stepRemoteProxy(p:Player):void}).stepRemoteProxy(b);
  }
  expect(w.store.hasTile(x-40,y)).toBe(false);
  expect(hit.mock.calls.some(([,tx,ty])=>tx===x-40 && ty===y)).toBe(true);
  expect(w.store.get(x,y+2)).toBe(evil);
});

it('opens a horizontal ore survey passage at the target layer while leaving its floor intact',()=>{
  const {g,b,w,x,y,task,spawnDrop}=scene();
  for(const dx of [1,2]) for(let h=y-2;h<=y;h++) w.store.setTileSilent(x+dx,h,T.STONE);
  // Seed 600448024: sheet 64 capped the west end of the surveyed gallery at (2051,349).
  w.store.setTileSilent(x+1,y,TILE_BY_KEY.gem_ruby);
  let arrived=false;
  for(let tick=1;tick<450;tick++) {
    b.inputX=0;
    const step=task.step(g,b,tick,1,0);
    expect(step.kind,step.message).not.toBe('blocked');
    if(step.kind==='arrived'){arrived=true;break;}
    (g as unknown as {stepRemoteProxy(p:Player):void}).stepRemoteProxy(b);
  }
  expect(arrived).toBe(true);
  expect(spawnDrop).toHaveBeenCalledTimes(6);
  for(const dx of [1,2]) expect(w.store.isSolid(x+dx,y+1)).toBe(true);
});

it('requires real inventory and native support for a return platform, then jumps onto it',()=>{
  // Player.cs:41567-41586 platform attachment. The ascent uses Game.stepRemoteProxy.
  const {g,b,w,x,y}=scene();
  const dest={x,y:y-2};
  const platform=climbPlatformSites(w.store,{x,y},dest).find(p=>p.x===x && p.y===y-1)!;
  expect(g.placeCompanionPlatform(b,platform.x,platform.y)).toBe(false);
  b.inv.add(94,2);
  expect(g.placeCompanionPlatform(b,x,y-3)).toBe(false);
  w.store.setWall(x,y-1,2);
  expect(g.placeCompanionPlatform(b,x,y-1)).toBe(true);
  expect(g.placeCompanionPlatform(b,x,y-1)).toBe(false);
  expect(b.inv.countOf(94)).toBe(1);
  expect(nextFooting(w.store,{x,y},dest)).toEqual(dest);
  let landed=false;
  for(let t=0;t<100;t++) {
    b.inputJump=t<12;
    (g as unknown as {stepRemoteProxy(p:Player):void}).stepRemoteProxy(b);
    if(b.onGround && Math.floor((b.y+b.h-1)/16)===dest.y) {landed=true;break;}
  }
  expect(landed).toBe(true);
});

it('opens a cave entrance with a shallow landing and leaves the return platform in place',()=>{
  const {g,b,w,x,y,task}=scene(),st=w.store;
  st.setTileSilent(x,y-4,T.PLATFORM);
  for(const dx of [1,2]) for(let dy=1;dy<=3;dy++) st.setTileSilent(x+dx,y+dy,T.EMPTY);
  st.setTileSilent(x+1,y,T.STONE);
  expect(canStartTread(st,{x,y},1,0)).toBe(false);
  for(const dx of [1,2]) st.setTileSilent(x+dx,y+2,T.STONE);
  expect(canStartTread(st,{x,y},1,0)).toBe(true);
  let arrived=false;
  for(let t=0;t<400;t++) {
    b.inputX=0;
    const step=task.step(g,b,t,1,0);
    expect(step.kind,step.message).not.toBe('blocked');
    if(step.kind==='arrived'){arrived=true;break;}
    (g as unknown as {stepRemoteProxy(p:Player):void}).stepRemoteProxy(b);
  }
  expect(arrived).toBe(true);
  expect(st.get(x,y-4)).toBe(T.PLATFORM);
});

it('opens a prospecting tread past natural surface grass and piles',()=>{
  // Seed 600448024 at (2104,285) has sheets 3 and 185 above solid soil.
  // These are native cuttable/place-breakable decorations (Main.tileCut, TileID.cs:383).
  const {g,b,w,x,y,task}=scene();
  w.store.setTile(x+1,y,TILE_BY_KEY.v_3_forest_short_plants);
  w.store.setTile(x+3,y,TILE_BY_KEY.v_185_small_decos);
  const hits=vi.spyOn(g,'hitCompanionOre');
  expect(task.step(g,b,1,1).kind).toBe('working');
  expect(hits).toHaveBeenCalledTimes(1);
  expect(w.store.hasTile(x+3,y)).toBe(true);
});

it('budgets a finite path to the target layer without refilling it on every planning tick',()=>{
  const {g,b,task,spawnDrop}=scene();
  // Leave enough undisturbed stone on both sides for the actor to keep walking.
  b.x=8*16;
  const physics=g as unknown as {stepRemoteProxy(p:Player):void};
  let message='';
  for(let tick=1;tick<12000;tick++) {
    task.planDepth(10);
    b.inputX=0;
    const step=task.step(g,b,tick,1);
    if(step.kind==='blocked') {message=step.message;break;}
    physics.stepRemoteProxy(b);
  }
  expect(message).toContain('预算');
  expect(spawnDrop).toHaveBeenCalledTimes(80);
});

it('drives underground prospecting from a normal mine command and spends no tiles on a follow order',async()=>{
  const {CompanionActor}=await import('../src/companion/CompanionActor');
  const {g,spawnDrop,y}=scene();
  g.world.rockLevel=y+24;g.world.groundLevel=y+12;
  const a=new CompanionActor(g);a.active=true; a.body.onGround=true;
  const physics=(g as unknown as {stepRemoteProxy(p:Player):void});
  a.command('mine',1,'钻石');
  let deepest=y;
  for(let t=0;t<680;t++) {
    a.tick();physics.stepRemoteProxy(a.body);
    deepest=Math.max(deepest,Math.floor((a.body.y+a.body.h-1)/16));
    if(deepest>=y+2) break;
  }
  expect(deepest,a.status).toBeGreaterThanOrEqual(y+2);
  expect(spawnDrop.mock.calls.length).toBeGreaterThanOrEqual(4);
  const calls=spawnDrop.mock.calls.length;
  a.command('follow');
  for(let t=0;t<160;t++) {a.tick();physics.stepRemoteProxy(a.body);}
  expect(spawnDrop).toHaveBeenCalledTimes(calls);
  expect(Math.floor((a.body.y+a.body.h-1)/16),a.status).toBeLessThanOrEqual(y);
});

it('honors the missing pick and converts grass to its base on the native fail hit',()=>{
  const {g,b,w,x,y,task,spawnDrop}=scene();
  b.inv.slots.fill(null);
  expect(task.step(g,b,1,1)).toMatchObject({kind:'blocked',message:'缺少开路所需的镐'});
  w.store.setTile(x+1,y+1,T.GRASS);
  expect(g.hitCompanionOre(b,x+1,y+1,250,0)).toBe(0);
  expect(w.store.get(x+1,y+1)).toBe(T.DIRT);
  expect(spawnDrop).not.toHaveBeenCalled();
  expect(g.hitCompanionOre(b,x+1,y+1,250,0)).toBeGreaterThanOrEqual(100);
  expect(w.store.hasTile(x+1,y+1)).toBe(false);
  expect(spawnDrop).toHaveBeenCalledTimes(1);
});
