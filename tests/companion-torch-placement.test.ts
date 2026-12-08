// WorldGen.cs:60289–60345 (torch anchors), :87440–87459 (frames). A placement
// receipt is a new world tile plus a debit from the companion's own inventory.
import {expect,it,vi} from 'vitest';
import {CompanionActor} from '../src/companion/CompanionActor';
import {Game} from './fixtures/companionGame';
import {VI_ID} from '../src/data/itemKeys';
import {T} from '../src/data/tiles';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {saveGame,loadSave} from '../src/save/SaveFile';
import {LIQUID_TYPE} from '../src/world/TileStore';
import {World} from '../src/world/World';

const torch=VI_ID(8),wood=VI_ID(9),gel=VI_ID(23);
function scene(){
  const g=Object.create(Game.prototype) as Game;
  g.world=new World(90,100,25);
  g.player=new Player(500,400,new Inventory());
  Object.assign(g,{entities:{enemies:[],drops:[]},cb:{onInventoryChanged:vi.fn()},playSfx:vi.fn()});
  const a=new CompanionActor(g);a.active=true;
  const x=Math.floor(g.player.cx/16),y=Math.floor((g.player.y+g.player.h-1)/16);
  const floor=()=>{for(let col=x-12;col<=x+12;col++)g.world.store.setTile(col,y+1,T.DIRT);};
  const lights=()=>Array.from(g.world.store.type).filter(id=>id===T.TORCH).length;
  return {a,g,x,y,floor,lights};
}

it('crafts three torches and places exactly three near the player across a mid-command world save',()=>{
  const {a,g,x,y,floor,lights}=scene();floor();
  g.world.store.setTile(x-2,y,T.TORCH);
  g.player.inv.add(torch,7);
  a.body.inv.add(wood,1);a.body.inv.add(gel,1);
  expect(a.acceptsPlacement('火把')).toBe(true);
  expect(a.acceptsPlacement('木剑')).toBe(false);
  a.command('place',3,'火把');
  for(let t=0;t<120 && lights()===1;t++)a.tick();
  expect(lights()).toBe(2);
  expect(g.world.companionSave?.command).toMatchObject({kind:'place',placed:1});
  g.world=loadSave(saveGame(g.world,g.player,0)).world;
  const restored=new CompanionActor(g);
  expect(restored.hasResumedCommand).toBe(true);
  for(let t=0;t<100 && restored.outcome==='running';t++)restored.tick();
  expect(restored.outcome).toBe('done');
  expect(lights()).toBe(4);
  expect(g.world.store.get(x-2,y)).toBe(T.TORCH);
  expect([torch,wood,gel].map(id=>restored.body.inv.countOf(id))).toEqual([0,0,0]);
  expect(g.player.inv.countOf(torch)).toBe(7);
  expect(g.world.companionSave?.command).toBeUndefined();
});

it('waits for a real anchor, rescans and follows the moving player before placing',()=>{
  const {a,g,x,y,lights}=scene();
  a.body.inv.add(torch,2);a.command('place',2,'火把');
  for(let t=0;t<35;t++)a.tick();
  expect([a.outcome,lights(),a.body.inv.countOf(torch)]).toEqual(['running',0,2]);
  g.player.x+=16*12;
  for(let col=x-3;col<=x+18;col++)g.world.store.setTile(col,y+1,T.STONE);
  const physics=g as unknown as {stepRemoteProxy(p:Player):void};
  for(let t=0;t<10;t++){a.tick();physics.stepRemoteProxy(a.body);}
  expect([lights(),a.body.inv.countOf(torch)]).toEqual([0,2]);
  for(let t=0;t<300 && a.outcome==='running';t++){a.tick();physics.stepRemoteProxy(a.body);}
  expect(Math.abs(a.body.cx-g.player.cx)).toBeLessThan(40);
  expect([a.outcome,lights(),g.player.inv.countOf(torch)]).toEqual(['done',2,0]);
  expect(g.world.store.get(x+10,y)).toBe(T.TORCH);
  expect(g.world.store.get(x+14,y)).toBe(T.TORCH);
});

it('respects occupied cells, reach, liquid, torch style and side attachment',()=>{
  const {a,g,x,y}=scene(),b=a.body,st=g.world.store,waterTorch=VI_ID(4384);
  b.inv.add(torch,2);b.inv.add(waterTorch,1);
  st.setTile(x-1,y,T.STONE);
  st.setLiquid(x,y,200,LIQUID_TYPE.WATER);
  expect(g.placeCompanionTorch(b,torch,x,y)).toBe(false);
  expect(g.placeCompanionTorch(b,wood,x,y)).toBe(false);
  st.setTile(x+7,y+1,T.STONE);
  expect(g.placeCompanionTorch(b,torch,x+7,y)).toBe(false);
  expect(g.placeCompanionTorch(b,waterTorch,x,y)).toBe(true);
  expect(g.placeCompanionTorch(b,torch,x,y)).toBe(false);
  expect([st.frameX[st.idx(x,y)],st.frameY[st.idx(x,y)],b.inv.countOf(waterTorch),b.inv.countOf(torch)])
    .toEqual([22,17*22,0,2]);
});
