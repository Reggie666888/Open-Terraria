// Local companion extension. Tree damage uses Game.tileHitDamage (Player.cs:46095-46108);
// walking and dropping use the same stepRemoteProxy/Inventory.add as the active game.
import { expect, it, vi } from 'vitest';
import { World } from '../src/world/World';
import { T } from '../src/data/tiles';
import { VI_ID } from '../src/data/itemKeys';
import { TileStore, LIQUID_TYPE } from '../src/world/TileStore';
import { RouteMemory, nextFooting } from '../src/companion/navigation';
import { CompanionActor } from '../src/companion/CompanionActor';
import { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import type { Game } from '../src/core/Game';
import { saveGame, loadSave } from '../src/save/SaveFile';
import { packWorld } from '../src/workers/worldPacket';
import { ItemDrop } from '../src/entities/ItemDrop';

it('rejects a chasm and learns only a successfully completed foothold', () => {
  const t = new TileStore(40,40);
  t.setTile(10,21,T.DIRT); t.setTile(11,21,T.DIRT);
  const start = {x:10,y:20}, goal = {x:11,y:20};
  const storage = {setItem:vi.fn(),getItem:()=>null};
  vi.stubGlobal('localStorage',storage);
  try {
    const memory = new RouteMemory();
    expect(memory.lookup(t,start,goal)).toEqual(goal);
    memory.flush();
    expect(storage.setItem).not.toHaveBeenCalled();
    memory.observe(11,20,true); memory.flush();
    expect(storage.setItem).toHaveBeenCalledOnce();
    expect(memory.lookup(t,start,goal)).toEqual(goal);
    expect(memory.source).toBe('memory');
    // Translate the same two footholds; change unrelated local columns.
    t.setTile(23,18,T.DIRT); t.setTile(24,18,T.DIRT);
    t.setTile(26,14,T.STONE); t.setTile(21,18,T.STONE);
    expect(memory.lookup(t,{x:23,y:17},{x:24,y:17})).toEqual({x:24,y:17});
    expect(memory.source).toBe('memory');
    // Future head clearance and liquid on the landing are both operational.
    t.setTile(24,15,T.STONE);
    expect(memory.lookup(t,{x:23,y:17},{x:24,y:17})).not.toEqual({x:24,y:17});
    expect(memory.source).toBe('search');
    t.setTile(24,15,0); t.setLiquid(24,17,180,LIQUID_TYPE.LAVA);
    expect(memory.lookup(t,{x:23,y:17},{x:24,y:17})).not.toEqual({x:24,y:17});
    expect(memory.source).toBe('search');
    t.setTile(11,21,0);
    t.setLiquid(11,21,255,LIQUID_TYPE.LAVA);
    expect(memory.lookup(t,start,goal)).toBeNull();
    expect(memory.source).toBe('search');
    expect(nextFooting(t,start,{x:20,y:20})).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});

it('collects real drops, transfers once and restores the world-specific bag', () => {
  const world = new World(80,120,11);
  const player = new Player(160,320,new Inventory());
  const item = new ItemDrop(164,334,VI_ID(9),5);
  const game = {world,player,entities:{drops:[item]},cb:{onInventoryChanged:vi.fn()}} as unknown as Game;
  const c = new CompanionActor(game);
  c.active = true;
  c.command('gather',3);
  for (let tick=0;tick<6;tick++) c.tick();
  expect(c.wood).toBe(5);
  expect(item.dead).toBe(true);
  expect(c.outcome).toBe('done');
  const fromDisk = loadSave(saveGame(world,player,0)).world;
  game.world = World.fromPacket(packWorld(fromDisk).packet);
  const restored = new CompanionActor(game);
  expect(restored.wood).toBe(5);
  restored.command('deliver'); restored.tick(); restored.tick();
  expect(restored.wood).toBe(0);
  expect(player.inv.countOf(VI_ID(9))).toBe(5);
  expect(new CompanionActor(game).wood).toBe(0);
});
