// TileObject.CanPlace (TileObject.cs:342–357,404–716) and Player.GetPickaxeDamage.
// An owned furnace still needs a clear three-wide footprint on a solid floor.
import {expect,it,vi} from 'vitest';
import {Game} from './fixtures/companionGame';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {World} from '../src/world/World';
import {T,TILE_INTERNAL_BY_SHEET} from '../src/data/tiles';
import {stepCompanionCraft} from '../src/companion/crafting';
import {VI_ID} from '../src/data/itemKeys';
import {WorkshopAlcove,nearbyStationDrop} from '../src/companion/stationSiting';

it('clears a real alcove with a copper pick and consumes one furnace on placement',()=>{
  const g=Object.create(Game.prototype) as Game,w=g.world=new World(80,100,17);
  const b=g.player=new Player(32*16-10,41*16-42,new Inventory());
  b.onGround=true;b.inv.add(VI_ID(3509),1);b.inv.add(VI_ID(33),1);
  const noop=()=>{};
  Object.assign(g,{chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},entities:{drops:[]},
    spawnParticles:noop,recLog:noop,spawnDrop:vi.fn(),achievements:{notifyTileDestroyed:noop,handleMining:noop}});
  for(let x=20;x<44;x++)for(let y=36;y<=44;y++)w.store.setTileSilent(x,y,T.STONE);
  for(const x of [31,32])for(let y=36;y<=40;y++)w.store.setTileSilent(x,y,T.EMPTY);
  expect(g.placeCompanionStation(b,VI_ID(33),17)).toBe(false);
  const wip=new WorkshopAlcove(),hits=vi.spyOn(g,'hitCompanionOre');
  for(let tick=0;tick<1000 && b.inv.countOf(VI_ID(33));tick++){
    if(!g.placeCompanionStation(b,VI_ID(33),17))wip.step(g,b,17,0,tick);
  }
  expect(b.inv.countOf(VI_ID(33))).toBe(0);expect(hits.mock.calls.length).toBeGreaterThan(5);
});

it('tries the opposite footprint when the world refuses to remove a fully struck block',()=>{
  const g=Object.create(Game.prototype) as Game,w=g.world=new World(80,100,17);
  const b=g.player=new Player(32*16-10,41*16-42,new Inventory());
  b.onGround=true;b.inv.add(VI_ID(3509),1);b.inv.add(VI_ID(36),1);
  const noop=()=>{};
  Object.assign(g,{chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
    entities:{drops:[]},spawnParticles:noop,recLog:noop,spawnDrop:vi.fn(),achievements:{notifyTileDestroyed:noop,handleMining:noop}});
  for(let x=22;x<42;x++)for(let y=37;y<=43;y++)w.store.setTileSilent(x,y,T.STONE);
  for(const x of [31,32])for(let y=37;y<=40;y++)w.store.setTileSilent(x,y,T.EMPTY);
  const native=g.hitCompanionOre.bind(g);
  const refused=vi.fn((...args:Parameters<typeof native>)=>args[1]>=33?100:native(...args));
  g.hitCompanionOre=refused;
  const work=new WorkshopAlcove();
  for(let t=0;t<400 && b.inv.countOf(VI_ID(36));t++){
    if(!g.placeCompanionStation(b,VI_ID(36),18))work.step(g,b,18,0,t);
  }
  expect(b.inv.countOf(VI_ID(36))).toBe(0);
  expect(refused.mock.calls.filter(a=>a[1]>=33).length).toBeGreaterThan(0);
  expect(w.store.get(33,40)).toBe(T.STONE);
});

it('leaves the cleared bench floor intact between the builder and crafting ticks',()=>{
  const g=Object.create(Game.prototype) as Game,w=g.world=new World(80,100,17);
  const b=g.player=new Player(32*16-10,41*16-42,new Inventory());
  b.onGround=true;b.inv.add(VI_ID(3509),1);b.inv.add(VI_ID(36),1);b.inv.add(VI_ID(2),15);
  Object.assign(g,{chunks:{markDirtyArea:vi.fn()},entities:{drops:[]},sfx:{play:vi.fn()}});
  for(let x=24;x<=40;x++)w.store.setTile(x,41,T.DIRT);
  const work=new WorkshopAlcove(),pick=vi.spyOn(g,'hitCompanionOre'),fill=vi.spyOn(g,'placeCompanionFooting');
  for(let t=1;t<30;t++)expect(work.step(g,b,18,0,t)).toBe(true);
  expect(pick).not.toHaveBeenCalled();expect(fill).not.toHaveBeenCalled();
  expect(g.placeCompanionStation(b,VI_ID(36),18)).toBe(true);
  expect(b.inv.countOf(VI_ID(36))).toBe(0);
});

it('walks down a two-tile opening to use an anvil four tiles below its shelf',()=>{
  const g=Object.create(Game.prototype) as Game,w=g.world=new World(100,300,20);
  g.player=new Player(46*16,30*16,new Inventory());
  const a=g.companion,b=a.body,st=w.store;
  b.x=49*16-10;b.y=40*16-b.h;b.onGround=true;
  for(let x=40;x<60;x++){
    if(x!==51 && x!==52)st.setTile(x,40,T.STONE);
    st.setTile(x,44,T.STONE);
  }
  const site={x:54,y:43};
  st.setTile(site.x,site.y,TILE_INTERNAL_BY_SHEET.get(16)!);
  b.inv.add(VI_ID(175),15);
  expect(nearbyStationDrop(st,b,site)).toEqual({x:51.5,y:42});
  st.setTile(51,44,T.EMPTY);st.setTile(52,44,T.EMPTY);
  expect(nearbyStationDrop(st,b,site)).toBeUndefined();
  st.setTile(51,44,T.STONE);st.setTile(52,44,T.STONE);
  for(let t=0;t<120;t++){
    if(stepCompanionCraft(g,b,VI_ID(120),1,()=>true,true).kind==='progress')break;
    b.inputX=0;b.inputJump=false;b.inputDown=false;
    a['approachStation'](site,16);g['stepRemoteProxy'](b);
  }
  expect([b.inv.countOf(VI_ID(120)),b.inv.countOf(VI_ID(175))]).toEqual([1,0]);
  expect(st.get(54,40)).toBe(T.STONE);
});
