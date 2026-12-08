// Mod extension of Terraria NPC.cs:78456-78536 (TargetClosest). Exercise the
// actual world-header codec, actor update, and owner-specific learning state.
import {expect,it,vi} from 'vitest';
import {Game} from '../src/core/Game';
import {World} from '../src/world/World';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {T} from '../src/data/tiles';
import {VI_ID} from '../src/data/itemKeys';
import {companionDriver} from '../mods/ai_companion/scripts/runtime';
import {saveGame,loadSave} from '../src/save/SaveFile';
import {skillMemory} from '../src/companion/skillMemory';
import {knownResourceSite,rememberGrowingSite} from '../src/companion/HuntTask';
import type {CompanionActor} from '../src/companion/CompanionActor';

function fixture(world=new World(220,140,42)){
  const game=Object.create(Game.prototype) as Game;
  game.world=world;
  game.player=new Player(32*16,42*16,new Inventory());
  game.companionDriver=companionDriver;
  Object.assign(game,{entities:{enemies:[],drops:[],npcs:[]},cb:{onInventoryChanged:vi.fn()},remotePlayerProxies:[]});
  return game;
}

it('keeps the original identity, preserves each addressed order, and restores the whole party from a real save',()=>{
  const game=fixture();
  game.world.companionSave={x:180,y:300,wood:7};
  const first=game.companion!;
  expect(first.id).toBe('primary');
  expect(first.wood).toBe(7);
  first.command('follow');
  first.save.chatHistory=[{role:'assistant',content:'跟上了'}];
  const second=game.addCompanion('  云杉  ');
  expect(game.companion).toBe(second.actor);
  expect(second.actor.body.appearance?.name).toBe('云杉');
  second.actor.command('wait');
  second.actor.body.inv.add(VI_ID(9),11);
  second.actor.syncBag();
  second.actor.save.queue={goal:'在这里等',current:{kind:'wait'},completed:[]};
  second.actor.save.chatHistory=[{role:'user',content:'等我回来'}];
  expect(game.selectCompanion('missing')).toBe(false);
  expect(()=>game.addCompanion(' 云杉 ')).toThrow();
  expect(()=>game.addCompanion(' ')).toThrow();
  expect(()=>game.addCompanion('人'.repeat(25))).toThrow();
  expect(game.companionMembers().length).toBe(2);
  expect(game.selectCompanion(first.id)).toBe(true);
  expect(game.companion!.action).toBe('follow');
  expect(first.save.queue).toBeUndefined();
  expect(first.save.chatHistory?.[0].content).toBe('跟上了');
  game.selectCompanion(second.id);
  const loaded=fixture(loadSave(saveGame(game.world,game.player,0)).world);
  expect(loaded.selectedCompanionId).toBe(second.id);
  expect(loaded.companionMembers().map(m=>[m.id,m.name,m.actor.wood,m.actor.action])).toEqual([
    ['primary','星野',7,'follow'],[second.id,'云杉',11,'wait']
  ]);
  expect(loaded.companion!.save.queue?.goal).toBe('在这里等');
  expect(loaded.companion!.save.chatHistory).toEqual(second.actor.save.chatHistory);
});

it('steps every active actor independently and keeps one camera even when the chat recipient changes',()=>{
  const game=fixture(),first=game.companion!, second=game.addCompanion('远山').actor;
  first.active=true;
  first.body.x=120*16;
  second.body.x=210*16;
  const a=vi.spyOn(first,'tick').mockImplementation(()=>{});
  const b=vi.spyOn(second,'tick').mockImplementation(()=>{});
  const host=game as unknown as {tickCompanions():CompanionActor|undefined;stepRemoteProxy(p:Player):void};
  const physics=vi.spyOn(host,'stepRemoteProxy').mockImplementation(()=>{});
  first.watching=true;
  second.watching=true;
  expect(first.watching).toBe(false);
  game.selectCompanion(first.id);
  expect(host.tickCompanions()).toBe(second);
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).toHaveBeenCalledTimes(1);
  expect(physics.mock.calls.map(([p])=>p)).toEqual([first.body,second.body]);
  expect(game.candidatePlayers()).toEqual([game.player,first.body,second.body]);
  expect(game.localLootPlayerAt(second.body.cx,second.body.cy)).toBe(second.body);
  second.active=false;
  expect(host.tickCompanions()).toBeUndefined();
  expect(b).toHaveBeenCalledTimes(1);
  expect(game.candidatePlayers()).toEqual([game.player,first.body]);
});

it('settles both bodies on solid terrain while their separate orders keep running',()=>{
  const game=fixture(),primary=game.companion!,other=game.addCompanion('秋杉').actor;
  primary.active=true;
  primary.command('wait');
  other.command('wait');
  const floor=48;
  for(let x=5;x<85;x++)game.world.store.setTileSilent(x,floor,T.DIRT);
  primary.body.x=20*16;
  other.body.x=70*16;
  const host=game as unknown as {tickCompanions():void;tickCount:number};
  for(let i=0;i<75;i++){host.tickCount=i;host.tickCompanions();}
  for(const actor of [primary,other]){
    expect(actor.action).toBe('wait');
    expect(actor.body.onGround).toBe(true);
    expect(Math.abs(actor.body.y+actor.body.h-floor*16)).toBeLessThan(1);
    expect(actor.save.y).toBeCloseTo(actor.body.y);
  }
  expect(primary.body.x).not.toBe(other.body.x);
});

it('limits learned methods to the member that observed them',()=>{
  const game=fixture();
  const a=game.addCompanion('松果').actor,b=game.addCompanion('月桂').actor;
  const memory=skillMemory(a.body);
  memory.record('collect',[],[{key:'item:12',op:'delta',value:1}],true);
  expect(memory.producers('item:12')).toHaveLength(1);
  expect(skillMemory(b.body).producers('item:12')).toEqual([]);
  expect(game.selectCompanion(a.id)).toBe(true);
  expect(skillMemory(game.companion!.body)).toBe(memory);
  rememberGrowingSite(game,17,{x:65,y:42},a.body);
  expect(knownResourceSite(game,'growing:17',12,42,a.body)).toMatchObject({x:65,y:42});
  expect(knownResourceSite(game,'growing:17',12,42,b.body)).toBeUndefined();
});

it('supports an installed single-actor mod built before the roster API',()=>{
  class OldActor {
    active=false; watching=false; routes={flush:vi.fn()};
    constructor(readonly game:Game){}
  }
  const game=fixture();
  const old={...companionDriver,CompanionActor:OldActor} as unknown as typeof companionDriver;
  const state=game.world.companionSave={x:0,y:0,wood:4};
  game.companionDriver=old;
  expect(game.companionMembers().map(m=>m.id)).toEqual(['primary']);
  const actor=game.companion! as unknown as OldActor;
  expect(actor).toBeInstanceOf(OldActor);
  expect(game.selectCompanion('primary')).toBe(true);
  expect(()=>game.addCompanion('新人')).toThrow(/更新/);
  game.detachCompanion(old);
  expect(actor.routes.flush).toHaveBeenCalledOnce();
  expect(game.world.companionSave).toBe(state);
});
