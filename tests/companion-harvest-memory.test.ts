// Player.cs:54553–54615 (PickTile) and 38591–38701 (GetItem). The memory
// belongs to the companion and must be backed by the actual world item transfer.
import {expect,it,vi} from 'vitest';
import {CompanionActor} from '../src/companion/CompanionActor';
import {HarvestMemory} from '../src/companion/harvestMemory';
import type {RecoveryIncident} from '../src/companion/recovery';
import {Game} from './fixtures/companionGame';
import {VI,VI_ID} from '../src/data/itemKeys';
import {T} from '../src/data/tiles';
import {EntityManager} from '../src/entities/Entity';
import {ItemDrop} from '../src/entities/ItemDrop';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {loadSave,saveWorldOnly} from '../src/save/SaveFile';
import {World} from '../src/world/World';

const copper=VI_ID(12),key=VI(12),origin={x:40,y:160},destination={x:184,y:160};
function scene(x=160,y=160,world=new World(310,340,17)){
  const g=Object.create(Game.prototype) as Game;
  g.world=world;world.groundLevel=40;world.rockLevel=90;
  g.entities=new EntityManager();g.player=new Player(x*16,(y+1)*16-42,new Inventory());
  const noop=()=>{};
  Object.assign(g,{sfx:{play:noop,playWavFile:noop,playFiles:()=>true},recLog:noop,spawnParticles:noop,
    chunks:{markDirtyArea:noop},cb:{onInventoryChanged:noop},achievements:{notifyTileDestroyed:noop,handleMining:noop}});
  const a=new CompanionActor(g);a.body.onGround=true;
  return {g,a};
}
function mine(g:Game,a:Player,x:number,y:number,type:number=T.ORE_COPPER){
  const before=g.entities.drops.length;g.world.store.setTileSilent(x,y,type);
  let damage=0;
  for(let i=0;i<10 && g.world.store.hasTile(x,y);i++)damage=g.hitCompanionOre(a,x,y,35,damage);
  expect(g.world.store.hasTile(x,y)).toBe(false);
  const drop=g.entities.drops[before];
  expect(drop).toBeInstanceOf(ItemDrop);
  return drop as ItemDrop;
}

it('retains only the number of personally mined items actually picked up, across a world save and a real cache withdrawal',()=>{
  const {g,a}=scene(),p={x:161,y:160};
  mine(g,a.body,p.x,p.y);
  expect(g.world.companionSave?.harvestSites??[]).toEqual([]);
  a['pickup'](copper);expect(a.body.inv.countOf(copper)).toBe(1);
  mine(g,a.body,p.x+1,p.y);a['pickup'](copper);
  const expected=[{item:key,...p,quantity:2}];
  expect(g.world.companionSave?.harvestSites).toEqual(expected);
  mine(g,g.player,p.x,p.y);a['pickup'](copper);
  g.spawnDrop(a.body.cx,a.body.cy,key,4,0,0);a['pickup'](copper);
  expect(a.body.inv.countOf(copper)).toBe(7);expect(g.world.companionSave?.harvestSites).toEqual(expected);
  const altered=mine(g,a.body,p.x,p.y);altered.stack+=2;a['pickup'](copper);
  expect(g.world.companionSave?.harvestSites).toEqual(expected);
  const loaded=loadSave(saveWorldOnly(g.world)).world;
  const s=loaded.companionSave!;
  s.fieldCache=[{key:VI(3),stack:3,x:a.body.cx,y:a.body.cy}];
  const restored=scene(20,20,loaded);restored.a['fieldPack'].restoreCache(restored.g);
  restored.a.command('obtain',3,VI(3));restored.a['pickup'](VI_ID(3));
  expect(restored.a.body.inv.countOf(VI_ID(3))).toBe(3);
  expect(loaded.companionSave?.harvestSites).toEqual(expected);
  expect(restored.a['harvestMemory'].recent(key)).toEqual(expected);
});

it('offers an earlier harvested source to the model alongside six later failed surveys after reload',async()=>{
  const {g,a}=scene(),x=161,y=160;
  mine(g,a.body,x,y);a['pickup'](copper);
  const fresh=scene(100,150,loadSave(saveWorldOnly(g.world)).world),loaded=fresh.a;
  loaded.body.x=100*16;loaded.command('mine',12,key);
  loaded.recovery.restore(Array.from({length:6},(_,i)=>({id:'survey-left',context:'mining',description:'survey',
    obstacle:'stalled',evidence:'no pickup',ok:false,site:{itemId:copper,x:10+i*11,y}})));
  let observed:RecoveryIncident|undefined;
  loaded.recovery.consult=async incident=>{observed=incident;return {choice:'revisit-source',reason:'已实际采到'};};
  loaded.recovery.failure('连续无收获');loaded['observeRecovery']();await new Promise<void>(r=>setTimeout(r,0));
  expect(observed?.observation.workSites).toContainEqual({x,y,source:'mining-pickup',quantity:1,progress:true});
  expect((observed?.observation.workSites as {progress:boolean}[]).filter(s=>!s.progress)).toHaveLength(5);
  expect(observed?.options.find(o=>o.id==='revisit-source')?.description).toContain('161，160');
});

it('finishes a saved district trip only on a matching pickup at the new depth and resumes it after a later surface return',()=>{
  for(const [x,y,type,accepted] of [[46,160,T.ORE_COPPER,false],[181,90,T.ORE_COPPER,false],
    [181,160,T.STONE,false],[181,160,T.ORE_COPPER,true]] as const){
    const {g,a}=scene(x,y);
    a.command('obtain',14,key);
    const expired={id:'change-mining-district-right',context:'stalled',description:'勘察新采区',
      obstacle:'stalled',evidence:'验证期内未收到目标矿物',ok:false,site:{itemId:copper,...origin}};
    g.world.companionSave!.recoveryLessons=[expired];
    g.world.companionSave!.command!.miningTrip={item:key,origin,destination};
    const h=scene(x,y,loadSave(saveWorldOnly(g.world)).world);
    const cmd=h.g.world.companionSave!.command!;
    mine(h.g,h.a.body,x+1,y,type);
    expect(cmd.miningTrip).toBeDefined();expect(cmd.district).toBeUndefined();
    h.a['pickup']();
    expect(!!cmd.district).toBe(accepted);expect(!!cmd.miningTrip).toBe(!accepted);
    expect(h.a.recovery.history).toEqual([expired]);
    if(accepted){
      expect(cmd.district).toEqual({item:key,site:{x:x+1,y}});
      const returned=scene(25,24,loadSave(saveWorldOnly(h.g.world)).world);
      returned.a.body.x=25*16;returned.a.body.y=24*16-returned.a.body.h;
      const walk=vi.spyOn(returned.a as unknown as {travelSurface(x:number,y:number,dir:number):void},'travelSurface').mockImplementation(()=>{});
      returned.a['acquire'](copper);
      expect(returned.a['returnToDistrict']?.plan.destination).toEqual({x:x+1,y});
      expect(walk).toHaveBeenCalledWith(expect.any(Number),expect.any(Number),1);
    }
  }
});

it('bounds location and item history and discards invalid imported coordinates and quantities',()=>{
  const memory=new HarvestMemory([{item:key,x:1000,y:1,quantity:5},{item:key,x:1,y:1,quantity:-4}],1000,800);
  expect(memory.sites).toEqual([]);
  for(let i=0;i<30;i++)memory.record(key,{x:1+i*12,y:10},1);
  expect(memory.recent(key)).toHaveLength(8);
  for(let i=0;i<160;i++)memory.record('item-'+i,{x:20,y:10},1);
  expect(memory.sites).toHaveLength(96);
});
