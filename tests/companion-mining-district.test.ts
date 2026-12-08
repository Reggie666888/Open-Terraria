// Custom companion route. Native work uses Player.PickTile, PlaceThing_Tiles
// and Collision.TileCollision through Expedition and Game.stepRemoteProxy.
import { expect,it,vi } from 'vitest';
import { harvestedInDestination,miningDistrictOptions,MiningDistrictTravel, type MiningDistrictPlan } from '../src/companion/miningDistrict';
import { Game } from './fixtures/companionGame';
import { VI_ID } from '../src/data/itemKeys';
import { ITEM_DEFS } from '../src/data/items';
import { CompanionActor } from '../src/companion/CompanionActor';
import { T } from '../src/data/tiles';
import { EntityManager } from '../src/entities/Entity';
import { ItemDrop } from '../src/entities/ItemDrop';
import { noteExcavation } from '../src/companion/fieldPack';
import { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import { LIQUID_TYPE } from '../src/world/TileStore';
import { World } from '../src/world/World';
import { LiquidSim } from '../src/world/liquid/LiquidSim';
import type { Footing } from '../src/companion/navigation';

function scene(){
  const game=Object.create(Game.prototype) as Game;
  game.world=new World(450,240,41);game.world.groundLevel=59;game.world.rockLevel=85;
  game.player=new Player(170*16,60*16-42,new Inventory());game.entities=new EntityManager();
  const noop=()=>{};
  Object.assign(game,{sfx:{play:noop,playWavFile:noop,playFiles:()=>true},recLog:noop,spawnParticles:noop,
    cb:{onInventoryChanged:noop},chunks:{markDirtyArea:noop},achievements:{handleMining:noop,notifyTileDestroyed:noop}});
  const actor=game.companion,body=actor.body;
  body.inv.add(VI_ID(103),1);body.inv.add(VI_ID(172),75);
  return {game,body,actor,st:game.world.store};
}

it('does not inspect unseen tile contents when proposing a deeper column',()=>{
  const {game,body,st}=scene(),itemId=VI_ID(181),history=[{itemId,x:170,y:130}];
  const original=miningDistrictOptions(game,body,itemId,130,history,true);
  const deep=original.find(p=>p.id==='explore-deeper-mineral-band')!;
  st.setTileSilent(deep.destination.x,deep.destination.y,T.STONE);
  const cells=vi.spyOn(st,'idx');
  expect(miningDistrictOptions(game,body,itemId,130,history,true)).toEqual(original);
  expect(cells).not.toHaveBeenCalled();
});

it('keeps the saved alternate shaft through an old-layer pickup and accepts the mined receipt in the new band',()=>{
  const {game,actor}=scene(),itemId=VI_ID(181),oldY=130;
  const plan=miningDistrictOptions(game,actor.body,itemId,oldY,[{itemId,x:170,y:oldY}],true)
    .find(p=>p.id==='explore-deeper-mineral-band')!;
  const shaftX=plan.destination.x+10;
  actor.command('obtain',1,'熔火之怒');
  const save=game.world.companionSave!;
  save.command!.miningTrip={item:ITEM_DEFS[itemId].key,origin:plan.origin,destination:plan.destination,deeper:true,
    progress:{stage:'descend',crossingY:oldY-48,shaftX,attemptedShafts:[plan.destination.x]}};
  const loaded=new CompanionActor(game),b=loaded.body,move=vi.fn();
  function pick(y:number){
    b.x=(shaftX+.5)*16-b.w/2;b.y=(y+1)*16-b.h;
    const d=new ItemDrop(b.x,b.y,itemId,1);d.noGrabDelay=0;
    const drops=game.entities.drops;drops.push(d);noteExcavation(b,drops,drops.length-1,shaftX,y);
    loaded['pickup']();
  }
  pick(oldY);
  expect(b.inv.countOf(itemId)).toBe(1);
  expect(save.command?.district).toBeUndefined();
  expect(loaded['districtTrip']!.step(game,b,1,{travel:move})).toMatchObject({stage:'descend'});
  expect(move).toHaveBeenCalledWith({x:shaftX,y:plan.destination.y});
  pick(plan.destination.y);
  expect(b.inv.countOf(itemId)).toBe(2);
  expect(save.command?.district?.site).toEqual({x:shaftX,y:plan.destination.y});
  expect(save.command?.miningTrip).toBeUndefined();
});

it('uses only the requested material and actually visited target stratum when choosing a different column',()=>{
  const {game,body}=scene(),itemId=VI_ID(12);
  body.x=170*16;body.y=40*16;
  const evidence=[{itemId,x:155,y:130},{itemId,x:176,y:128},{itemId:VI_ID(20),x:330,y:130},{itemId,x:412,y:40}];
  const choices=miningDistrictOptions(game,body,itemId,130,evidence);
  expect(choices).toHaveLength(2);
  for(const p of choices){
    expect(p.origin).toEqual({x:176,y:128});expect(p.destination.y).toBe(130);
    expect(Math.abs(p.destination.x-p.origin.x)).toBeGreaterThanOrEqual(96);
  }
  expect(miningDistrictOptions(game,body,VI_ID(19),130,evidence)).toEqual([]);
});

it('retains the selected district when the companion comes back at the surface during a saved descent',()=>{
  const {game,body}=scene(),itemId=VI_ID(20);
  const plan=miningDistrictOptions(game,body,itemId,130,[{itemId,x:170,y:127}])[1];
  const route=new MiningDistrictTravel(plan,{stage:'descend',shaftX:plan.destination.x,crossingY:80,attemptedShafts:[]});
  body.x=170*16;body.y=58*16-body.h;
  const travel=vi.fn(),surface=vi.fn();
  expect(route.step(game,body,600,{travel,surface})).toMatchObject({stage:'cross'});
  expect(surface).toHaveBeenCalledWith(1);expect(travel).not.toHaveBeenCalled();
  expect(route.plan.destination).toEqual(plan.destination);
});

it('crosses toward the saved spare shaft after a surface return and measures arrival from the district center',()=>{
  const {game,body}=scene(),itemId=VI_ID(20);
  const plan=miningDistrictOptions(game,body,itemId,130,[{itemId,x:170,y:127}])[1],center=plan.destination.x;
  const shaftX=center+22,route=new MiningDistrictTravel(plan,{stage:'descend',shaftX,crossingY:80,attemptedShafts:[center]});
  const travel=vi.fn(),surface=vi.fn();
  function step(x:number,y:number,tick:number){
    body.x=(x+.5)*16-body.w/2;body.y=(y+1)*16-body.h;
    return route.step(game,body,tick,{travel,surface});
  }
  expect(step(170,59,1)).toMatchObject({stage:'cross',remaining:shaftX-170});
  expect(step(center+2,59,2)).toMatchObject({stage:'cross',remaining:20});
  expect(surface).toHaveBeenLastCalledWith(1);
  expect(step(shaftX,59,3)).toMatchObject({stage:'descend'});
  expect(travel).toHaveBeenLastCalledWith({x:shaftX,y:plan.destination.y});
  const reloaded=new MiningDistrictTravel(plan,JSON.parse(JSON.stringify(route.state)));
  body.x=(center+26+.5)*16-body.w/2;body.y=(plan.destination.y+1)*16-body.h;
  expect(reloaded.step(game,body,4,{travel,surface})).toMatchObject({stage:'descend'});
  expect(travel).toHaveBeenLastCalledWith({x:shaftX,y:plan.destination.y});
  body.x=(center+24+.5)*16-body.w/2;
  expect(reloaded.step(game,body,5,{travel,surface})).toMatchObject({kind:'complete',site:{x:center+24,y:plan.destination.y}});
  body.x=(center-23+.5)*16-body.w/2;
  expect(reloaded.step(game,body,6,{travel,surface})).toMatchObject({kind:'complete',site:{x:center-23,y:plan.destination.y}});
  expect(reloaded.state).toMatchObject({shaftX,attemptedShafts:[center]});
});

// WorldGen.cs:5863–5892 / 13697–13918. An unknown column and the next
// generation band are survey goals. Their contents have not been observed.
it.each([12,181,174])('can choose a less explored depth of mineral %i and remember it across a reload',vid=>{
  const {game,body,actor}=scene(),itemId=VI_ID(vid),origin={x:170,y:130};
  const sites=[{...origin,itemId},{x:172,y:135,itemId}];
  const choices=miningDistrictOptions(game,body,itemId,130,sites,true);
  const deep=choices.find(p=>p.id==='explore-deeper-mineral-band')!;
  expect(harvestedInDestination(deep,itemId,{x:deep.destination.x,y:135})).toBe(false);
  expect(harvestedInDestination(deep,itemId,deep.destination)).toBe(true);
  expect(deep.destination.y).toBeGreaterThanOrEqual(151);
  expect(deep.destination.y).toBeLessThanOrEqual(game.world.h-12);
  expect(choices.filter(p=>p!==deep).map(p=>p.destination.y)).toEqual([130,130]);
  actor.command('obtain',1,'熔火之怒');
  game.world.companionSave!.command!.miningTrip={item:ITEM_DEFS[itemId].key,origin:deep.origin,destination:deep.destination,deeper:true};
  const loaded=new CompanionActor(game);
  expect(loaded['districtTrip']?.plan).toMatchObject({id:deep.id,destination:deep.destination});
  // The body is in the new column but still at the old depth after a reload.
  loaded.body.x=(deep.destination.x+.5)*16-loaded.body.w/2;
  loaded.body.y=136*16-loaded.body.h;
  const move=vi.fn();
  expect(loaded['districtTrip']!.step(game,loaded.body,1,{travel:move})).toMatchObject({stage:'descend'});
  expect(move).toHaveBeenCalledWith(deep.destination);
  expect(miningDistrictOptions(game,body,itemId,game.world.h-12,[{x:170,y:game.world.h-12,itemId}],true)
    .some(p=>p.id===deep.id)).toBe(false);
});

it('uses a surface return to approach a model-selected column before taking the old shaft, and releases a blocked return',()=>{
  const {game,body,actor}=scene(),item=VI_ID(12);
  const plan=miningDistrictOptions(game,body,item,135,[{x:170,y:134,itemId:item}],true).find(p=>p.id==='explore-deeper-mineral-band')!;
  actor.command('obtain',1,'熔火之怒');
  actor['districtTrip']=new MiningDistrictTravel(plan);
  game.world.companionSave!.command!.miningTrip={item:ITEM_DEFS[item].key,origin:plan.origin,destination:plan.destination};
  const surface=vi.spyOn(actor as unknown as {travelSurface(x:number,y:number,dir:number):void},'travelSurface').mockImplementation(()=>{});
  const x=Math.floor(body.cx/16),y=Math.floor((body.y+body.h-1)/16);
  expect(actor['resumeProductiveDistrict'](VI_ID(181),x,y)).toBe(false);
  expect(actor['resumeProductiveDistrict'](item,x,y)).toBe(true);
  expect(surface).toHaveBeenCalledWith(x,y,Math.sign(plan.destination.x-x));
  for(let t=1;t<=1800;t++){actor['ticks']=t;actor['resumeProductiveDistrict'](item,x,y);}
  expect(actor.recovery.history).toEqual([]);
  expect(game.world.companionSave?.command?.miningTrip).toBeUndefined();
  expect(actor['resumeProductiveDistrict'](item,x,y)).toBe(false);
});

function simulate(layout:'surface'|'deep',savedSpare=false){
  const {game,body,actor,st}=scene(),itemId=layout==='deep'?VI_ID(12):VI_ID(14);
  for(let x=0;x<st.w;x++)for(let y=60;y<=176;y++)st.setTileSilent(x,y,T.STONE);
  if(layout==='surface'){
    // The old entrance sits below a short native platform crossing.
    for(let x=173;x<=176;x++){
      for(let y=60;y<=146;y++)st.setTileSilent(x,y,T.EMPTY);
      st.setTileSilent(x,60,T.PLATFORM);
    }
  }else{
    for(let x=155;x<=172;x++)for(let y=128;y<=134;y++)st.setTileSilent(x,y,T.EMPTY);
    for(let x=173;x<=253;x++)for(let y=126;y<=143;y++){
      st.setTileSilent(x,y,T.EMPTY);st.setLiquid(x,y,255,LIQUID_TYPE.LAVA);
    }
  }
  const sim=new LiquidSim(game.world);sim.setRuntimeCycles();
  body.x=170*16+8-body.w/2;body.y=(layout==='deep'?135:60)*16-body.h;body.onGround=true;
  const plan=miningDistrictOptions(game,body,itemId,135,[{x:170,y:134,itemId}])[1] as MiningDistrictPlan;
  const center=plan.destination.x,shaftX=center+4;
  let route=new MiningDistrictTravel(plan,savedSpare?{stage:'descend',crossingY:80,shaftX,attemptedShafts:[center]}:undefined);
  const phases=new Set<string>();
  const controls=actor as unknown as {ticks:number;expeditionTravel(p:Footing):void;travelSurface(x:number,y:number,dir:number):void};
  let lava=0,earlyDown=0,picks=0,beforeStock=body.inv.countOf(VI_ID(172));
  const deepCutColumns=new Set<number>();
  const hit=game.hitCompanionOre.bind(game);
  vi.spyOn(game,'hitCompanionOre').mockImplementation((b,x,y,power,damage)=>{
    const old=st.isSolid(x,y),n=hit(b,x,y,power,damage);
    if(old&&!st.isSolid(x,y)){picks++;if(y>90)deepCutColumns.add(x);}
    return n;
  });
  for(let tick=1;tick<=36000;tick++){
    controls.ticks=tick;body.inputX=0;body.inputJump=body.inputDown=false;if(body.useTime>0)body.useTime--;
    const x=Math.floor(body.cx/16),y=Math.floor((body.y+body.h-.01)/16);
    const r=route.step(game,body,tick,{travel:p=>controls.expeditionTravel(p),
      surface:dir=>controls.travelSurface(x,y,dir)});
    if('kind' in r){
      expect(Math.abs(r.site.x-plan.destination.x)).toBeLessThanOrEqual(24);
      expect(Math.abs(r.site.y-135)).toBeLessThanOrEqual(4);
      const spent=beforeStock-body.inv.countOf(VI_ID(172));
      if(process.env.SW_COMPANION_DISTRICT_PROBE)console.info('Mining district arrival',{layout,tick,site:r.site,picks,spent,lava,earlyDown,shaftX:route.state.shaftX,deepCutColumns:[...deepCutColumns]});
      return {phases,lava,earlyDown,picks,spent,deepCutColumns,center,shaftX};
    }
    phases.add(r.stage);
    if(layout==='surface' && y>70 && Math.abs(x-plan.destination.x)>24)earlyDown++;
    if(tick===450)route=new MiningDistrictTravel(plan,JSON.parse(JSON.stringify(route.state)));
    game['stepRemoteProxy'](body);sim.step();if(body.touchesLava(game.world))lava++;
  }
  throw Error(JSON.stringify({layout,state:route.state,at:[body.cx/16,(body.y+body.h)/16],phases:[...phases],picks,lava}));
}

it('crosses the old surface entrance before physically digging to a different ore district',()=>{
  const result=simulate('surface');
  expect(result.phases).toEqual(new Set(['cross','descend']));
  expect(result.picks).toBeGreaterThan(35);expect(result.earlyDown).toBe(0);
});

it('physically digs in the saved spare shaft four tiles beyond the rejected center after a surface return',()=>{
  const result=simulate('surface',true);
  expect(result.picks).toBeGreaterThan(35);
  // Native descent starts within two tiles of the waypoint and drills a body-width shaft.
  expect(Math.min(...result.deepCutColumns)).toBeGreaterThan(result.center);
  expect([...result.deepCutColumns].some(x=>Math.abs(result.shaftX-x)<=2)).toBe(true);
});

it('ascends over a continuous lava barrier, crosses to the fixed district and physically mines down again',()=>{
  const result=simulate('deep');
  expect(result.phases).toEqual(new Set(['ascend','cross','descend']));
  expect(result.lava).toBe(0);expect(result.picks).toBeGreaterThan(80);expect(result.spent).toBeGreaterThan(0);
});
