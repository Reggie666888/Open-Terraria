// Real Player physics (Player.cs:20384–20396) and paid tile placement:
// check that a broad roof cannot send a traveller endlessly back under it.
import {expect,it} from 'vitest';
import {SurfaceBypass,visibleVerticalPassage} from '../src/companion/surfaceBypass';
import {Expedition} from '../src/companion/expedition';
import {Game} from './fixtures/companionGame';
import {T,TILE_INTERNAL_BY_SHEET} from '../src/data/tiles';
import {VI_ID} from '../src/data/itemKeys';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {World} from '../src/world/World';
import {LIQUID_TYPE} from '../src/world/TileStore';
import {huntingDecision,observeHuntWorld,reportHuntPickup} from '../src/companion/HuntTask';

function scene(){
  const game=Object.create(Game.prototype) as Game;
  const world=game.world=new World(100,400,1);
  world.groundLevel=70;
  const b=new Player(43*16,61*16-42,new Inventory());
  b.onGround=true;game.player=new Player(3*16,3*16,new Inventory());
  return {game,world,b};
}

it('retreats out of a low overhang and uses its own blocks to cross the top',()=>{
  const {game,world,b}=scene(),st=world.store,trip=new Expedition(),bypass=new SurfaceBypass();
  const goal={x:66,y:58},stone=VI_ID(3);
  b.inv.add(stone,60);
  for(let x=3;x<=95;x++)st.setTileSilent(x,61,T.STONE);
  for(let x=34;x<=46;x++)st.setTileSilent(x,55,T.STONE);
  for(let x=47;x<=54;x++)for(let y=55;y<=60;y++)st.setTileSilent(x,y,T.STONE);
  let exited=false;
  for(let tick=1;tick<9000 && b.cx<58*16;tick++){
    b.inputX=0;b.inputJump=b.inputDown=false;
    trip.step(game,b,bypass.next(world,b,goal,tick)??goal,tick);
    game['stepRemoteProxy'](b);
    if(b.cx<34*16)exited=true;
  }
  expect(exited).toBe(true);
  expect(b.cx/16).toBeGreaterThanOrEqual(58);
  expect(b.inv.countOf(stone)).toBeLessThan(60);
});

it('finds the visible open shaft beside a blocked bank leading to a lower station',()=>{
  const {world,b}=scene();
  for(let x=43;x<60;x++)for(let y=61;y<87;y++)world.store.setTileSilent(x,y,T.STONE);
  const shaft=visibleVerticalPassage(world,b,{x:76,y:88});
  expect(shaft).toBeDefined();
  expect(shaft!.x).toBeLessThan(43);
  expect(shaft!.y).toBeGreaterThan(66);
});

it.each([46,57])('continues over a gap beneath floating stone at height %i when the walking body fits',roof=>{
  const {game,world}=scene(), actor=game.companion,b=actor.body, st=world.store;
  b.x=43*16;b.y=61*16-b.h;b.onGround=true;
  b.inv.add(VI_ID(3),15);
  for(let x=32;x<=43;x++)st.setTileSilent(x,x<37?60:61,T.STONE);
  for(let x=44;x<=49;x++)st.setLiquid(x,63,255,LIQUID_TYPE.LAVA);
  for(let x=50;x<=70;x++)st.setTileSilent(x,61,T.STONE);
  for(let x=38;x<=48;x++)st.setTileSilent(x,roof,TILE_INTERNAL_BY_SHEET.get(25)!);
  for(let t=1;t<650 && b.cx<52*16;t++){
    actor['ticks']=t;b.inputX=0;b.inputJump=b.inputDown=false;
    actor['travelSurface'](Math.floor(b.cx/16),Math.floor((b.y+b.h-.01)/16),1);
    game['stepRemoteProxy'](b);
    expect(b.cx).toBeGreaterThan(42*16);
  }
  expect(b.cx).toBeGreaterThanOrEqual(52*16);
  expect(b.inv.countOf(VI_ID(3))).toBe(9);
});

it('patrols the current corruption for rotten chunks after learning a distant successful spot',()=>{
  const {game,b}=scene();
  const w=game.world=new World(640,500,19);w.groundLevel=110;
  Object.assign(game,{tickCount:1000,entities:{enemies:[],drops:[]}});
  const chunks=VI_ID(68),tile=TILE_INTERNAL_BY_SHEET.get(25)!;
  b.x=455*16;
  for(let n=0;n<4;n++)reportHuntPickup(game,b,chunks,1);
  for(let x=90;x<175;x++)for(let y=61;y<85;y++)w.store.setTileSilent(x,y,tile);
  b.x=130*16;observeHuntWorld(game,b);
  const decision=huntingDecision(game,b,chunks);
  expect(decision.goal).toBeDefined();
  expect(Math.abs(decision.goal!.x-130)).toBeLessThan(40);
});
