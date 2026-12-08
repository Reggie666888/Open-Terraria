// Companion trail evidence comes from occupied foot tiles on successive
// physics steps. Player.cs:20384–20396 supplies the native jump, and the
// World/worker round trip must preserve the route learned before reloading.
import {describe,expect,it} from 'vitest';
import {TravelTrails} from '../src/companion/travelTrails';
import {World} from '../src/world/World';
import {loadSave,saveWorldOnly} from '../src/save/SaveFile';
import {packWorld} from '../src/workers/worldPacket';
import {Game} from './fixtures/companionGame';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {T} from '../src/data/tiles';
import {Expedition} from '../src/companion/expedition';
import {StationApproach} from '../src/companion/stationApproach';

const station={x:30,y:60};
const visible=()=>true;
function visit(trails:TravelTrails,x:number){
  for(let y=20;y<=60;y++)trails.observe({x,y},()=>y===20);
  for(let tx=x;tx!==30;tx+=Math.sign(30-x))trails.observe({x:tx,y:60},()=>false);
  trails.observe(station,()=>false);
  trails.reached(station);
}

describe('personally traversed station routes',()=>{
  it('reuses the personally walked descent to a deep worksite after a respawn',()=>{
    const trails=new TravelTrails(100,180);
    expect(trails.intoLayer({x:15,y:20},60,0,visible)).toBeUndefined();
    visit(trails,15);
    trails.interrupt();
    const route=trails.intoLayer({x:15,y:20},60,100,visible);
    expect(route?.x).toBe(15);
    expect(route!.y).toBeGreaterThan(20);
  });
  it('tries an observed off-axis shaft, retraces it if it leads away and accepts a different visible entrance',()=>{
    const survey=new StationApproach(), goal={x:100,y:100}, lip={x:55,y:20}, wrong={x:55,y:34};
    const path=[lip,{x:55,y:27},wrong];
    const oldShaft=(accept:(p:{x:number;y:number})=>boolean)=>accept(wrong)?wrong:undefined;
    const next=(at:{x:number;y:number},tick:number,surface:boolean,look=oldShaft)=>
      survey.next(at,goal,tick,surface,false,look,()=>[...path]);
    expect(next(lip,1,true)).toEqual({kind:'shaft',point:wrong});
    expect(next(wrong,50,false)).toBeUndefined();
    expect(next(wrong,700,false)).toEqual({kind:'survey'});
    expect(next(wrong,1400,false)).toEqual({kind:'ascend'});
    expect(next(wrong,1401,false)).toEqual({kind:'walk',point:path[1]});
    expect(next(lip,1500,true)).toEqual({kind:'surface',direction:1});
    const other={x:94,y:35};
    expect(next({x:90,y:20},1540,true,accept=>accept(other)?other:undefined)).toEqual({kind:'shaft',point:other});
  });

  it('replays a corridor learned from native falling and walking around a solid wall',()=>{
    const game=Object.create(Game.prototype) as Game, w=game.world=new World(96,140,17);
    game.player=new Player(5*16,20*16,new Inventory());
    for(let x=10;x<=24;x++)w.store.setTileSilent(x,31,T.STONE);
    for(let x=10;x<=65;x++)w.store.setTileSilent(x,61,T.STONE);
    for(let y=22;y<=56;y++)w.store.setTileSilent(33,y,T.STONE);
    const start=()=>new Player(20*16,31*16-42,new Inventory());
    const feet=(p:Player)=>({x:Math.floor(p.cx/16),y:Math.floor((p.y+p.h-.01)/16)});
    const body=start(), site={x:42,y:60}, first=new TravelTrails(w.w,w.h);
    for(let t=1;t<1500;t++){
      const at=feet(body);
      first.observe(at,()=>at.y<=31,body.onGround);
      if(at.x===site.x && body.onGround){first.reached(site);break;}
      body.inputX=at.x<27 || at.y>=60?1:0;
      game['stepRemoteProxy'](body);
    }
    expect(first.state.paths).toHaveLength(1);
    const second=new TravelTrails(w.w,w.h,structuredClone(first.state));
    const traveller=start(), expedition=new Expedition();
    let reached=false;
    for(let t=1;t<3500;t++){
      const at=feet(traveller);
      if(Math.abs(at.x-site.x)+Math.abs(at.y-site.y)<=4){reached=true;break;}
      const waypoint=second.next(at,site,t,visible);
      if(!waypoint)break;
      traveller.inputX=0;traveller.inputDown=traveller.inputJump=false;
      expedition.step(game,traveller,waypoint,t);
      game['stepRemoteProxy'](traveller);
    }
    expect(reached).toBe(true);
    expect(w.store.isSolid(33,40)).toBe(true);
  });

  it('resumes searching after surfacing on lower ground away from the rejected entrance',()=>{
    const survey=new StationApproach(), goal={x:100,y:120}, entrance={x:60,y:30};
    const below={x:60,y:48}, differentBank={x:25,y:47};
    survey.next(entrance,goal,1,true,false,()=>below,()=>[]);
    survey.next(below,goal,100,false,false,()=>undefined,()=>[]);
    expect(survey.next(below,goal,1500,false,false,()=>undefined,()=>[])).toEqual({kind:'ascend'});
    expect(survey.next(differentBank,goal,1510,true,false,()=>undefined,()=>[])).toEqual({kind:'surface',direction:1});
  });

  it('persists a real entrance, turns and station stance across a save and worker transfer',()=>{
    const world=new World(100,120,17), trails=new TravelTrails(world.w,world.h);
    visit(trails,10);
    world.companionSave={x:30*16,y:60*16,wood:0,trails:trails.state};
    const loaded=loadSave(saveWorldOnly(world)).world;
    const restored=World.fromPacket(structuredClone(packWorld(loaded).packet));
    const again=new TravelTrails(restored.w,restored.h,restored.companionSave?.trails);
    expect(again.next({x:85,y:20},station,1,visible)).toEqual({x:10,y:20});
    const waypoints=[];
    let pos={x:10,y:20};
    for(let t=2;t<50;t++){
      const next=again.next(pos,station,t,visible);
      if(!next)break;
      waypoints.push(next);pos=next;
    }
    expect(waypoints).toContainEqual({x:10,y:60});
    expect(waypoints[waypoints.length-1]).toEqual(station);
    expect(waypoints.every(p=>p.x===10 || p.y===60)).toBe(true);
  });

  it('can learn the reverse of an exit walked after loading underground without an entrance',()=>{
    const trails=new TravelTrails(100,120);
    trails.observe(station,()=>false);trails.reached(station);
    for(let x=29;x>=15;x--)trails.observe({x,y:60},()=>false);
    const again=new TravelTrails(100,120,structuredClone(trails.state));
    for(let y=59;y>=20;y--)again.observe({x:15,y},()=>y===20);
    expect(again.state.paths[0]?.path[0]).toEqual({x:15,y:20});
    expect(again.next({x:70,y:20},station,1,visible)).toEqual({x:15,y:20});
  });

  it('retains the traversed entrance when another station lies further down the same tunnel',()=>{
    const trails=new TravelTrails(100,120), first={x:22,y:60}, second={x:40,y:60};
    for(let y=20;y<=60;y++)trails.observe({x:10,y},()=>y===20);
    for(let x=11;x<=second.x;x++){
      trails.observe({x,y:60},()=>false);
      if(x===first.x)trails.reached(first);
    }
    trails.reached(second);
    for(const station of [first,second]){
      expect(trails.state.paths.find(r=>r.station.x===station.x)?.path[0]).toEqual({x:10,y:20});
    }
  });

  it('rejects a stalled entrance, tries a second traversed route and falls back after both fail',()=>{
    const trails=new TravelTrails(100,120);
    visit(trails,10);trails.interrupt();visit(trails,50);
    const at={x:3,y:20};
    expect(trails.next(at,station,1,visible)).toEqual({x:10,y:20});
    expect(trails.next(at,station,501,visible)).toEqual({x:50,y:20});
    expect(trails.next(at,station,1001,visible)).toBeUndefined();
    expect(trails.next(at,station,3000,visible)).toEqual({x:10,y:20});
  });

  it('does not connect a respawn, exclusively observed station or malformed old trail',()=>{
    const trails=new TravelTrails(100,120);
    trails.observe({x:10,y:20},()=>true);trails.reached(station);
    trails.observe(station,()=>false);trails.reached(station);
    expect(trails.state.paths).toEqual([]);
    const invalid={recent:[{x:10,y:20,surface:true as const},station],paths:[{station,path:[{x:10,y:20},station]}]};
    expect(new TravelTrails(100,120,invalid).state).toEqual({recent:[],paths:[]});
  });
});
