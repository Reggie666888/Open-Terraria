// Recipe.cs:229-325 / CraftingRequests.cs:88-133. Extracted recipe outputs
// 103, 175 and 120 and Player.cs:54553-54615 (pick power). The only command
// names the finished bow. The actor must find both materials and spend them.
import { expect, it } from 'vitest';
import { localPlan } from '../mods/ai_companion/scripts/main';
import { CompanionActor } from '../src/companion/CompanionActor';
import { Game } from './fixtures/companionGame';
import { TILE_DEFS, T } from '../src/data/tiles';
import { EntityManager } from '../src/entities/Entity';
import { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import { World } from '../src/world/World';

it('plans from a single request and delivers the bow after mining an underworld platform seam', () => {
  const game=Object.create(Game.prototype) as Game;
  const world=game.world=new World(180,400,17);
  world.groundLevel=60; world.rockLevel=120;
  const floor=250;
  game.player=new Player(800,floor*16-42,new Inventory());
  game.entities=new EntityManager();
  const noop=()=>{};
  Object.assign(game,{chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
    spawnParticles:noop,recLog:noop,cb:{onInventoryChanged:noop},achievements:{notifyTileDestroyed:noop,handleMining:noop}});

  const tile=(sheet:number)=>TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===sheet);
  for(let x=0;x<world.w;x++) for(let y=floor+1;y<=floor+3;y++) world.store.setTileSilent(x,y,T.STONE);
  const platform=tile(19), hellstone=tile(58), obsidian=tile(56);
  for(let x=5;x<110;x++) world.store.setTileSilent(x,floor,platform);
  for(let i=0;i<60;i++) world.store.setTileSilent(20+i,floor+1,i%4===3?obsidian:hellstone);
  world.store.setTileSilent(49,floor-1,tile(16));
  world.store.setTileSilent(52,floor-1,tile(77));
  const actor=new CompanionActor(game);
  actor.body.onGround=true;
  actor.body.inv.add(57,20); actor.body.inv.add(86,12);
  const [order]=localPlan('获取熔火之怒')!.steps;
  actor.command(order.kind,order.quantity,order.item);
  const physics=game as unknown as {stepRemoteProxy(body:Player):void; tickCount:number};
  for(let tick=1;tick<=12000 && actor.outcome==='running';tick++) {
    physics.tickCount=tick;
    actor.tick();
    physics.stepRemoteProxy(actor.body);
  }
  expect(actor.outcome,actor.status).toBe('done');
  expect(game.player.inv.countOf(120)).toBe(1);
  expect([57,86,103,173,174,175,120].map(id=>actor.body.inv.countOf(id))).toEqual([8,6,1,0,0,0,0]);
  for(let x=20;x<80;x++) expect(world.store.hasTile(x,floor+1)).toBe(false);
});
