// Vanilla NPC.cs:78456–78536 (TargetClosest), :78689–78816 (CheckActive), :932–967
// (spawn area) and :79634 (nearest player for loot). The second solo focus is a mod extension.
import { expect, it, vi } from 'vitest';
import { Game } from './fixtures/companionGame';
import { Player } from '../src/entities/Player';
import { Enemy } from '../src/entities/Enemy';
import type { GameHooks } from '../src/entities/types';
import { Inventory } from '../src/items/Inventory';
import { World } from '../src/world/World';
import { scanScene } from '../src/world/SceneMetrics';

function fixture() {
  const game = Object.create(Game.prototype) as Game;
  game.world = new World(1400, 140, 136, 'companion-world-focus');
  game.world.groundLevel = 90;
  game.player = new Player(700 * 16, 55 * 16, new Inventory());
  const ally = game.companion;
  ally.body.x = 100 * 16;
  ally.body.y = game.player.y;
  ally.active = true;
  Object.assign(game, {remotePlayerProxies: [], scene: scanScene(game.world, game.player.cx, game.player.cy, 0)});
  return { game, ally, focus: () => (game as unknown as {naturalSpawnFocus():Player}).naturalSpawnFocus() };
}

it('shares one focus across distant live solo actors and falls back to the player in shared range', () => {
  const {game, ally, focus} = fixture();
  Object.assign(game, {tickCount:2});
  const first = focus();
  Object.assign(game, {tickCount:3});
  const second = focus();
  expect(new Set([first,second])).toEqual(new Set([game.player,ally.body]));
  ally.body.x=game.player.x+16;
  expect(focus()).toBe(game.player);
  ally.body.x=100*16;
  ally.body.hp=0;
  expect(focus()).toBe(game.player);
  expect(game.candidatePlayers()).toEqual([game.player]);
  ally.body.hp=50;
  ally.active=false;
  expect(focus()).toBe(game.player);
  const remote=new Player(0,0,new Inventory());
  Object.assign(game,{net:{active:true},remotePlayerProxies:[remote]});
  ally.active=true;
  expect(focus()).toBe(game.player);
  expect(game.candidatePlayers()).toEqual([game.player,remote]);
});

it('runs actual NPC targeting and despawn with the same candidate roster', () => {
  const {game, ally}=fixture();
  const enemy=Enemy.fromVanilla(1,ally.body.x+64,ally.body.y)!;
  const hooks={world:game.world,player:game.player,candidatePlayers:()=>game.candidatePlayers(),
    entities:{enemies:[enemy],npcs:[],critters:[],projectiles:[]},enemies:()=>[enemy],
    spawnParticles:vi.fn(),playSfxFiles:vi.fn(),spawnDrop:vi.fn(),damagePlayer:vi.fn(),
    screenWorldSize:()=>({w:1280,h:720}),
  } as unknown as GameHooks;
  enemy.fixedUpdate(1/60,hooks);
  expect(enemy.targetPlayer).toBe(ally.body);
  expect(enemy.dead).toBe(false);
  ally.active=false;
  enemy.fixedUpdate(1/60,hooks);
  expect(enemy.targetPlayer).toBe(game.player);
  expect(enemy.dead).toBe(true);
});

it('resolves beach-dependent loot at the closest actor, preserving the player on ties', () => {
  const {game, ally}=fixture();
  const p=game.player;
  expect(game.dropContext(undefined,p.cx,p.cy).zoneBeach).toBe(false);
  expect(game.dropContext(undefined,ally.body.cx,ally.body.cy).zoneBeach).toBe(true);
  expect(game.localLootPlayerAt((p.cx+ally.body.cx)/2,p.cy)).toBe(p);
  ally.active=false;
  expect(game.dropContext(undefined,ally.body.cx,ally.body.cy).zoneBeach).toBe(false);
});
