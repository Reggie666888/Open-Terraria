// WorldGen.PlaceTile (:59966), TileObject.Place (:94–110), TileStore.isSolidStrict.
// A taught pattern has no world effect until an actor consumes an actual block;
// only a fully verified solid shape may produce a successful skill receipt.
import {expect,it,vi} from 'vitest';
import {Game} from './fixtures/companionGame';
import {CompanionActor} from '../src/companion/CompanionActor';
import {validStructurePattern,structureCells,structureConfidence,type StructureOffset} from '../src/companion/structure';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {ItemDrop} from '../src/entities/ItemDrop';
import {Enemy} from '../src/entities/Enemy';
import {EntityManager} from '../src/entities/Entity';
import {moveAndCollide} from '../src/physics/TileCollision';
import {World} from '../src/world/World';
import {T} from '../src/data/tiles';
import {VI_ID} from '../src/data/itemKeys';
import {ITEM_DEFS} from '../src/data/items';
import {saveGame,loadSave} from '../src/save/SaveFile';
const post=[{dx:0,dy:0},{dx:0,dy:-1},{dx:0,dy:-2}];
const steps=[{dx:0,dy:0},{dx:1,dy:0},{dx:1,dy:-1},{dx:2,dy:0},{dx:2,dy:-1},{dx:2,dy:-2}];
const wood=VI_ID(9),stone=VI_ID(3);
function setup(){
  const g=Object.create(Game.prototype) as Game;
  g.world=new World(120,100,25);
  g.player=new Player(50*16,40*16,new Inventory());
  Object.assign(g,{entities:{enemies:[],drops:[],npcs:[]},cb:{onInventoryChanged:vi.fn()},playSfx:vi.fn(),playSfxFiles:vi.fn(),spawnParticles:vi.fn()});
  const base=Math.floor((g.player.y+g.player.h-1)/16)+1;
  for(let x=15;x<100;x++)for(let y=base;y<base+5;y++)g.world.store.setTile(x,y,T.DIRT);
  const a=g.companion!;a.active=true;
  return {a,g,base};
}
function tick(g:Game,a:CompanionActor){
  a.tick();(g as unknown as {stepRemoteProxy(p:Player):void}).stepRemoteProxy(a.body);
}
function run(g:Game,a:CompanionActor,max=1000){
  for(let i=0;i<max && a.outcome==='running';i++)tick(g,a);
}
function issue(a:CompanionActor,pattern:StructureOffset[]=post,item?:string){
  a.command('buildStructure',pattern.length,item,undefined,pattern);
}

it('checks a connected bounded drawing and accepts both horizontal and vertical attachment',()=>{
  expect(validStructurePattern(post)).toBe(true);
  expect(validStructurePattern(steps)).toBe(true);
  for(const shape of [[],[post[0],post[0]],[post[0],post[2]],[{dx:0,dy:5}],[{dx:0,dy:-0.5}]])
    expect(validStructurePattern(shape)).toBe(false);
});

it('charges the issuing actor, preserves a partly built drawing across a real save and learns only after verification',()=>{
  const {g}=setup(),a=g.addCompanion('测试建造者').actor;
  a.body.inv.add(wood,5);a.syncBag();g.player.inv.add(wood,7);
  issue(a);
  for(let i=0;i<20 && !a.save.command?.structure?.site?.placed.length;i++)tick(g,a);
  expect(a.save.command?.structure?.site?.placed.length).toBe(1);
  expect(a.verifyStructure(post)).toBe(false);
  expect(structureConfidence(a.body,post,wood)).toBe(0);
  const saved=loadSave(saveGame(g.world,g.player,0));
  const reloaded=Object.create(Game.prototype) as Game;
  Object.assign(reloaded,{world:saved.world,player:g.player,entities:g.entities,cb:g.cb,playSfx:vi.fn()});
  const restored=reloaded.companionMembers().find(m=>m.id===a.id)!.actor;
  expect(restored.hasResumedCommand).toBe(true);
  run(reloaded,restored);
  expect(restored.outcome,restored.status).toBe('done');
  expect(restored.verifyStructure(post)).toBe(true);
  expect(restored.body.inv.countOf(wood)).toBe(2);
  expect(g.player.inv.countOf(wood)).toBe(7);
  expect(structureConfidence(restored.body,post,wood)).toBeGreaterThan(0);
  for(const p of structureCells(restored.save.lastStructure!))
    expect(reloaded.world.store.isSolidStrict(p.x,p.y)).toBe(true);
  const nextWorld=loadSave(saveGame(reloaded.world,g.player,0)).world;
  const afterRestart=Object.create(Game.prototype) as Game;
  Object.assign(afterRestart,{world:nextWorld,player:g.player,entities:g.entities});
  expect(afterRestart.companionMembers().find(m=>m.id===a.id)!.actor.verifyStructure(post)).toBe(true);
  expect(afterRestart.companionMembers().find(m=>m.id!==a.id)!.actor.verifyStructure(post)).toBe(false);
  const cell=structureCells(restored.save.lastStructure!)[1];
  reloaded.world.store.setTile(cell.x,cell.y,0);
  expect(restored.verifyStructure(post)).toBe(false);
  restored.body.inv.add(wood,5);restored.body.inv.add(stone,10);
  issue(restored);tick(reloaded,restored);
  expect(restored.save.command?.structure?.material).toBe(ITEM_DEFS[wood].key);
});

it('executes a different learned shape and acquires an actual loose stack before building',()=>{
  const {g,a}=setup();
  const d=new ItemDrop(a.body.cx+10,a.body.cy,wood,steps.length);
  d.noGrabDelay=0;g.entities.drops.push(d);
  issue(a,steps,'Wood');
  run(g,a);
  expect(a.outcome,a.status).toBe('done');
  expect(d.dead).toBe(true);
  expect(a.verifyStructure(steps)).toBe(true);
  expect(a.verifyStructure(post)).toBe(false);
  expect(a.body.inv.countOf(wood)).toBe(0);
});

it('places the drawing between the approaching enemy and the player and stops ground movement at its face',()=>{
  const {g,a,base}=setup();
  const zombie=Enemy.fromVanilla(3,g.player.x-105,g.player.y)!;
  zombie.y=base*16-zombie.h;
  g.entities.enemies.push(zombie);
  g.player.facing=1;
  a.body.inv.add(wood,3);issue(a);
  run(g,a);
  expect(a.outcome,a.status).toBe('done');
  const wallX=a.save.lastStructure!.site!.x*16;
  expect(zombie.x+zombie.w).toBeLessThan(wallX);
  expect(wallX).toBeLessThan(g.player.x);
  for(let i=0;i<80;i++)moveAndCollide(zombie,g.world,2,0.4);
  expect(zombie.x+zombie.w).toBeCloseTo(wallX);
  for(const p of structureCells(a.save.lastStructure!))g.world.store.setTile(p.x,p.y,T.EMPTY);
  for(let i=0;i<40;i++)moveAndCollide(zombie,g.world,2,0.4);
  expect(zombie.x).toBeGreaterThan(wallX);
});

it('places a horizontal drawing and invalidates its receipt when given a new incomplete drawing',()=>{
  const {g,a}=setup(),row=Array.from({length:6},(_,dx)=>({dx,dy:0}));
  a.body.inv.add(stone,row.length);issue(a,row);
  run(g,a);
  expect(a.verifyStructure(row.slice().reverse())).toBe(true);
  expect(a.verifyStructure(post)).toBe(false);
  issue(a,[],undefined);tick(g,a);
  expect(a.outcome).toBe('failed');
  expect(a.verifyStructure(row)).toBe(false);
  expect(a.body.inv.countOf(stone)).toBe(0);
});

it('mines exposed soil with its pick and spends the drops when it has no building materials',()=>{
  const {g,a,base}=setup();
  g.entities=new EntityManager();
  const noop=()=>{};
  Object.assign(g,{chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
    spawnTileDustAt:noop,recLog:noop,achievements:{notifyTileDestroyed:noop,handleMining:noop}});
  const mine=vi.spyOn(g,'hitCompanionOre'),drops=vi.spyOn(g,'spawnDrop'),dirt=VI_ID(2),playerX=Math.floor(g.player.cx/16);
  expect(a.body.inv.countOf(dirt)).toBe(0);
  issue(a);run(g,a,1500);
  expect(a.outcome,a.status).toBe('done');
  expect(mine.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(g.world.store.isSolidStrict(playerX,base)).toBe(true);
  expect(a.verifyStructure(post)).toBe(true);
  expect(a.save.lastStructure!.material).toBe(ITEM_DEFS[dirt].key);
  const mined=drops.mock.calls.filter(call=>call[2]===ITEM_DEFS[dirt].key).reduce((n,call)=>n+(call[3]??1),0);
  const loose=g.entities.drops.reduce((n,e)=>n+(e instanceof ItemDrop && !e.dead && e.itemId===dirt?e.stack:0),0);
  expect(mined).toBe(3+a.body.inv.countOf(dirt)+loose);
});

it('does not count a lost cell, occupied tile or an earlier build as successful evidence',()=>{
  const {g,a,base}=setup();
  a.body.inv.add(wood,6);a.syncBag();issue(a);
  for(let i=0;i<20 && !a.save.command?.structure?.site?.placed.length;i++)tick(g,a);
  const work=a.save.command!.structure!,cell=structureCells(work)[work.site!.placed[0]];
  g.world.store.setTile(cell.x,cell.y,0);run(g,a);
  expect(a.outcome).toBe('failed');expect(a.verifyStructure(post)).toBe(false);
  expect(a.body.inv.countOf(wood)).toBe(5);
  expect(g.placeCompanionBlock(a.body,Math.floor(a.body.cx/16),base-1,wood)).toBe(false);
  expect(g.placeCompanionBlock(a.body,Math.floor(a.body.cx/16)+12,base-1,wood)).toBe(false);
  expect(g.placeCompanionBlock(a.body,Math.floor(a.body.cx/16)+2,base,wood)).toBe(false);
  expect(a.body.inv.countOf(wood)).toBe(5);
});
