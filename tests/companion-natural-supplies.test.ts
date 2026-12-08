// Player.cs:33314-33519: 2×2 chest body, range, frame locks and Dead Man's Chest.
// Chest.cs:282-297: ordinary and locked container styles. BuriedChestsPass.ts:588
// generates 3–10 bars in surface chests. Worldgen is the only origin marker writer.
import { describe, expect, it, vi } from 'vitest';
import { Game } from './fixtures/companionGame';
import { ITEM_DEFS } from '../src/data/items';
import { T, TILE_DEFS } from '../src/data/tiles';
import { VI_ID } from '../src/data/itemKeys';
import { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import { loadSave, saveWorldOnly } from '../src/save/SaveFile';
import { packWorld } from '../src/workers/worldPacket';
import { World, type ChestData } from '../src/world/World';

function scene() {
  const game=Object.create(Game.prototype) as Game;
  const world=game.world=new World(128,80,17);
  const actor=new Player(20*16,30*16,new Inventory());
  const bars=VI_ID(22), ore=VI_ID(11);
  const chest=(x:number,y:number,style=0,sheet=21) => {
    const tile=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===sheet);
    for(let dx=0;dx<2;dx++) for(let dy=0;dy<2;dy++)
      world.store.setTileSilent(x+dx,y+dy,tile,style*36+dx*18,dy*18);
    const c:ChestData={x,y,naturalSupply:true,items:[{id:bars,stack:7},{id:ore,stack:10}]};
    world.chests.push(c);return c;
  };
  return {game,world,actor,bars,ore,chest};
}

describe('companion natural chest supplies',()=>{
  it('discovers visible chest tiles locally without inspecting remote, buried or player supplies',()=>{
    const {game,world,actor,chest,bars}=scene();
    const visible=chest(32,30), buried=chest(45,30), distant=chest(95,30), personal=chest(22,28);
    delete personal.naturalSupply;
    for(let y=0;y<world.h;y++) world.store.setTileSilent(40,y,T.STONE);
    const reads=vi.fn(()=>{throw Error('out-of-reach chest inventory was read');});
    for(const c of [visible,buried,distant,personal]) Object.defineProperty(c,'items',{get:reads});
    expect(game.observeCompanionSupplyChests(actor)).toEqual([{x:32,y:30}]);
    expect(game.takeCompanionChestSupplies(actor,32,30,new Map([[bars,5]]))).toEqual({reached:false,taken:[]});
    expect(game.takeCompanionChestSupplies(actor,22,28,new Map([[bars,5]]))).toEqual({reached:false,taken:[]});
    expect(reads).not.toHaveBeenCalled();
  });

  it('takes only the first fulfilled deficit and debits the quantity the inventory actually received',()=>{
    const {game,actor,bars,ore,chest}=scene(), c=chest(23,30);
    const want=new Map([[bars,5],[ore,15]]);
    expect(game.takeCompanionChestSupplies(actor,c.x,c.y,want)).toEqual({reached:true,taken:[{id:bars,quantity:5}]});
    expect(c.items).toEqual([{id:bars,stack:2},{id:ore,stack:10}]);
    expect(actor.inv.countOf(bars)).toBe(5);
    actor.inv.slots.fill({id:VI_ID(3),stack:9999});
    actor.inv.slots[0]={id:bars,stack:ITEM_DEFS[bars].maxStack-1};
    expect(game.takeCompanionChestSupplies(actor,c.x,c.y,want).taken).toEqual([{id:bars,quantity:1}]);
    expect(c.items[0]?.stack).toBe(1);
    expect(game.takeCompanionChestSupplies(actor,c.x,c.y,want).taken).toEqual([]);
    expect(c.items[0]?.stack).toBe(1);
  });

  it('honors style locks without flags, traps, occupancy and multiplayer exclusions',()=>{
    const {game,actor,bars,chest}=scene(), want=new Map([[bars,5]]);
    for(const [style,sheet] of [[2,21],[4,21],[23,21],[13,467],[4,467]]) {
      const c=chest(23,30,style,sheet);
      expect(game.observeCompanionSupplyChests(actor)).toEqual([]);
      expect(game.takeCompanionChestSupplies(actor,23,30,want).taken).toEqual([]);
      expect(c.items[0]?.stack).toBe(7);
      game.world.chests.length=0;
    }
    const c=chest(23,30); c.items.push({id:VI_ID(5346),stack:1});
    expect(game.takeCompanionChestSupplies(actor,23,30,want)).toEqual({reached:true,taken:[]});
    c.items.pop();game.openChestRef=()=>c;
    expect(game.takeCompanionChestSupplies(actor,23,30,want).taken).toEqual([]);
    game.openChestRef=null; Object.assign(game,{net:{active:true}});
    expect(game.observeCompanionSupplyChests(actor)).toEqual([]);
    expect(game.takeCompanionChestSupplies(actor,23,30,want).taken).toEqual([]);
    expect(actor.inv.countOf(bars)).toBe(0);
  });

  it('preserves generated origin and the remaining stack through disk and worker transfer; legacy origins stay unknown',()=>{
    const {game,actor,bars,world,chest}=scene(), c=chest(23,30), old=chest(27,30);
    delete old.naturalSupply;
    game.takeCompanionChestSupplies(actor,c.x,c.y,new Map([[bars,5]]));
    const loaded=loadSave(saveWorldOnly(world)).world;
    const restored=World.fromPacket(structuredClone(packWorld(loaded).packet));
    expect(restored.chests[0]).toMatchObject({naturalSupply:true,items:expect.arrayContaining([{id:bars,stack:2}])});
    expect(restored.chests[1].naturalSupply).toBeUndefined();
  });
});
