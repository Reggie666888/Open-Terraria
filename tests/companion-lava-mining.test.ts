// Player.cs:54553–54615 (PickTile), WorldGen.cs:64406–64410 (hellstone release).
// Player.tickLavaExposure is the common player/companion Obsidian Skin contact gate.
import { expect, it, vi } from 'vitest';
import { CompanionActor } from '../src/companion/CompanionActor';
import { LavaMining } from '../src/companion/lavaMining';
import { safeHellstoneBank } from '../src/companion/liquidWork';
import { Game } from './fixtures/companionGame';
import { VI, VI_ID } from '../src/data/itemKeys';
import { T, TILE_BY_KEY } from '../src/data/tiles';
import { EntityManager } from '../src/entities/Entity';
import { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import { BuffType } from '../src/stats/Buffs';
import { LIQUID_TYPE } from '../src/world/TileStore';
import { World } from '../src/world/World';
import { LiquidSim } from '../src/world/liquid/LiquidSim';

const ore={x:31,y:30},home={x:24,y:29};
const potion=VI_ID(288),item=VI_ID(174);
function shore(){
  const game=Object.create(Game.prototype) as Game,world=game.world=new World(100,100,17),st=world.store;
  for(let x=12;x<=40;x++){
    st.setTileSilent(x,31,T.STONE);
    if(x<=25)st.setTileSilent(x,30,T.STONE);
    if(x>=26 && x<=37 && x!==ore.x)st.setLiquid(x,30,255,LIQUID_TYPE.LAVA);
    if(x>=38)for(let y=17;y<=30;y++)st.setTileSilent(x,y,T.STONE);
  }
  st.setTileSilent(ore.x,ore.y,TILE_BY_KEY.ore_hellstone);
  game.entities=new EntityManager();
  game.player=new Player(18*16,30*16-42,new Inventory());
  const noop=()=>{};
  Object.assign(game,{sfx:{play:noop,playWavFile:noop,playFiles:()=>true},recLog:noop,spawnParticles:noop,
    chunks:{markDirtyArea:noop},cb:{onInventoryChanged:noop},achievements:{notifyTileDestroyed:noop,handleMining:noop}});
  const a=new CompanionActor(game),b=a.body;
  b.x=home.x*16+8-b.w/2;b.y=(home.y+1)*16-b.h;b.onGround=true;
  const sim=new LiquidSim(world);sim.setRuntimeCycles();
  const physics=game as unknown as {stepRemoteProxy(body:Player):void;tickCount:number};
  function advance(t:number){
    physics.tickCount=t;a.tick();physics.stepRemoteProxy(b);
    for(const drop of game.entities.drops)if(!drop.dead)drop.fixedUpdate(1/60,game);
    sim.step();
  }
  function drink(){b.inv.add(potion,1);expect(game.consumeCompanionPotion(b,potion,0)).toBe(true);}
  return {game,world,st,a,b,drink,advance};
}

it('uses one carried dose to cross a shallow lava shelf, break the visible face, collect it and retreat to the occupied dry bank',()=>{
  const {game,world,a,b,drink,advance}=shore(),hp=b.hp;
  b.inv.add(VI_ID(103),1);
  expect(safeHellstoneBank(game,b,ore)).toBe(null);
  drink();expect(b.inv.countOf(potion)).toBe(0);
  expect(new LavaMining().tryStart(game,b,ore,0)).toBe(true);
  const hits=vi.spyOn(game,'hitCompanionOre');
  a.command('mine',1,VI(174));
  let contacts=0,observedDrop=false,returned=false,minHp=hp;
  for(let t=1;t<=1200 && !returned;t++){
    advance(t);minHp=Math.min(minHp,b.hp);
    if(b.touchesLava(world))contacts++;
    if(game.entities.drops.some(d=>'itemId' in d && d.itemId===item))observedDrop=true;
    returned=b.inv.countOf(item)===1 && Math.abs(b.cx-(home.x*16+8))<=5 && b.onGround && !b.touchesLava(world);
  }
  expect({observedDrop,minHp,carried:b.inv.countOf(item),returned}).toEqual({
    observedDrop:true,minHp:hp,carried:1,returned:true});
  expect(contacts).toBeGreaterThan(0);expect(hits.mock.calls.filter(c=>c[1]===ore.x&&c[2]===ore.y).length).toBeGreaterThan(1);
  expect(b.buffs.has(BuffType.ObsidianSkin)).toBe(true);
});

it('withdraws before swinging when the remaining duration falls below the return budget during a real crossing',()=>{
  const {game,a,b,st,world,advance,drink}=shore();
  b.inv.add(VI_ID(103),1);drink();a.command('mine',1,VI(174));
  const hits=vi.spyOn(game,'hitCompanionOre');
  let shortened=false,backAt=0;
  for(let t=1;t<=360;t++){
    advance(t);
    if(!shortened && b.cx>27*16+8 && b.touchesLava(world)){
      b.buffs.tick(b.buffs.active.get(BuffType.ObsidianSkin)!-2.5);
      shortened=true;
    }
    if(shortened && Math.abs(b.cx-(home.x*16+8))<=5 && b.onGround && !b.touchesLava(world)){backAt=t;break;}
  }
  expect(shortened).toBe(true);expect(backAt).toBeGreaterThan(0);
  expect(b.buffs.has(BuffType.ObsidianSkin)).toBe(true);
  expect(b.hp).toBe(b.maxHp);expect(st.hasTile(ore.x,ore.y)).toBe(true);expect(hits).not.toHaveBeenCalled();
});

it('resumes native escape and native lava damage if immunity expires while exposed',()=>{
  const {a,b,advance,st,world,drink}=shore();
  b.inv.add(VI_ID(103),1);drink();a.command('mine',1,VI(174));
  for(let t=1;t<90;t++){
    advance(t);
    if(!b.touchesLava(world))continue;
    const hp=b.hp;
    b.buffs.tick(b.buffs.active.get(BuffType.ObsidianSkin)!+1);
    advance(t+1);
    expect(b.hp).toBeLessThan(hp);
    expect(a.status).toContain('脱离岩浆');
    expect(st.hasTile(ore.x,ore.y)).toBe(true);
    return;
  }
  throw new Error('The travelling miner did not enter the liquid');
});

it('leaves the shallow worksite untouched through the same order when the dose is absent or almost exhausted',()=>{
  for(const seconds of [0,.25]){
    const {a,b,advance,st,drink}=shore();
    b.inv.add(VI_ID(103),1);
    if(seconds){drink();b.buffs.tick(b.buffs.active.get(BuffType.ObsidianSkin)!-seconds);}
    a.command('mine',1,VI(174));
    for(let t=1;t<=180;t++)advance(t);
    expect(st.hasTile(ore.x,ore.y)).toBe(true);
    expect(b.inv.countOf(item)).toBe(0);
  }
});

it('requires enough actual skin time for the full return, a real pick, backpack capacity and a supported shallow route',()=>{
  const {game,b,st,drink}=shore(),job=new LavaMining();
  b.inv.add(VI_ID(103),1);
  expect(job.tryStart(game,b,ore,1)).toBe(false);
  drink();
  const seconds=b.buffs.active.get(BuffType.ObsidianSkin)!;
  b.buffs.tick(seconds-1);
  expect(b.buffs.has(BuffType.ObsidianSkin)).toBe(true);
  expect(job.tryStart(game,b,ore,1)).toBe(false);
  b.buffs.tick(2);
  expect(job.tryStart(game,b,ore,1)).toBe(false);
  drink();
  const pick=b.inv.slots.findIndex(s=>s?.id===VI_ID(103));
  b.inv.slots[pick]=null;
  expect(job.tryStart(game,b,ore,1)).toBe(false);
  b.inv.add(VI_ID(103),1);
  st.setTileSilent(27,31,0);
  expect(job.tryStart(game,b,ore,1)).toBe(false);
  st.setTileSilent(27,31,T.STONE);
  st.setTileSilent(ore.x,ore.y-1,T.STONE);
  expect(job.tryStart(game,b,ore,1)).toBe(false);
  st.setTileSilent(ore.x,ore.y-1,0);
  for(let slot=0;slot<50;slot++)if(!b.inv.slots[slot])b.inv.slots[slot]={id:VI_ID(3),stack:9999};
  expect(job.tryStart(game,b,ore,1)).toBe(false);
});
