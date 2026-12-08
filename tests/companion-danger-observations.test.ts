// Player.cs:27873–27932 (lava contact), 13018–13110 (functional equipment).
// Only a health transition in the actual damage path identifies the fatal source.
import {expect,it} from 'vitest';
import {CompanionActor} from '../src/companion/CompanionActor';
import {combatLoadout,restoreDefeats} from '../src/companion/dangerObservations';
import type {RecoveryIncident} from '../src/companion/recovery';
import {equipFromBag,itemName} from '../src/companion/supplies';
import {Game} from './fixtures/companionGame';
import {VI,VI_ID} from '../src/data/itemKeys';
import {T} from '../src/data/tiles';
import {Enemy} from '../src/entities/Enemy';
import {EntityManager} from '../src/entities/Entity';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {loadSave,saveWorldOnly} from '../src/save/SaveFile';
import {BuffType} from '../src/stats/Buffs';
import {LIQUID_TYPE} from '../src/world/TileStore';
import {World} from '../src/world/World';

function field(world=new World(120,170,121)){
  const g=Object.create(Game.prototype) as Game;
  g.world=world;g.entities=new EntityManager();
  g.player=new Player(40*16,48*16,new Inventory());
  const noop=()=>{};
  Object.assign(g,{cb:{onInventoryChanged:noop},spawnParticles:noop,sfx:{play:noop}});
  const a=new CompanionActor(g),b=a.body;
  a.active=true;b.onGround=true;
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
  for(let col=5;col<115;col++)world.store.setTileSilent(col,y+1,T.STONE);
  return {g,a,b,x,y};
}
function enemy(g:Game,p:Player,id:number,offset:number){
  const foe=Enemy.fromVanilla(id,p.cx,p.cy)!;
  foe.x=p.cx-foe.w/2+offset;foe.y=p.cy-foe.h/2;g.entities.enemies.push(foe);
  return foe;
}

it('reports the actual fatal contact and visible witnesses, retains them across a world load and shows the current loadout on a clear later call',async()=>{
  const {g,a,b,x,y}=field();
  const helmet=VI_ID(90),bow=VI_ID(3510);
  b.inv.add(helmet,1);expect(equipFromBag(b,helmet)).toBe(true);
  b.inv.add(bow,1);b.inv.add(VI_ID(40),19);b.inv.add(VI_ID(41),3);a.syncBag();
  a.command('wait');
  enemy(g,b,25,0);enemy(g,b,40,52);enemy(g,b,62,-90);
  for(let row=y-7;row<=y;row++)g.world.store.setTileSilent(x-3,row,T.STONE);
  b.hp=1;a.tick();
  const record=g.world.companionSave!.defeats![0];
  expect(b.hp).toBe(0);
  expect(record).toMatchObject({x,y,liquid:'dry',defense:b.defense,cause:{kind:'enemy-contact',enemy:{id:25}}});
  expect(record.visible.map(e=>e.id)).toEqual([25,40]);
  for(let i=0;i<20;i++)a.tick();
  expect(g.world.companionSave!.defeats).toHaveLength(1);
  const restored=field(loadSave(saveWorldOnly(g.world)).world),fresh=restored.a;
  for(let i=0;i<610 && fresh.body.hp<=0;i++)fresh.tick();
  fresh.command('obtain',1,VI(120));
  let incident:RecoveryIncident|undefined;
  fresh.recovery.consult=async input=>{incident=input;return {choice:input.options[0].id,reason:'test'};};
  fresh.recovery.failure('原委托仍需材料');fresh['observeRecovery']();await new Promise<void>(r=>setTimeout(r,0));
  expect(incident?.observation).toMatchObject({hazard:'clear',losses:1,visibleHostiles:[],recentDefeats:[record],
    loadout:{equipment:[itemName(helmet)],defense:fresh.body.defense,fieldBow:itemName(bow),arrows:22}});
  expect(fresh.body.defense).toBeGreaterThan(0);
});

it('records native lethal lava contact even if a hostile is in contact in the same frame',()=>{
  const {g,a,b,x,y}=field();a.command('wait');
  enemy(g,b,25,0);g.world.store.setLiquid(x,y,255,LIQUID_TYPE.LAVA);
  b.hp=1;a.tick();
  expect(b.hp).toBe(0);
  expect(g.world.companionSave!.defeats).toMatchObject([{x,y,liquid:'lava',cause:{kind:'lava-contact'},visible:[{id:25}]}]);
});

it('keeps the source unidentified when lingering damage kills on dry ground near a visible foe',()=>{
  const {g,a,b}=field();a.command('wait');
  enemy(g,b,40,126);b.hp=1;b.buffs.apply(BuffType.OnFire,3);
  for(let i=0;i<50 && b.hp>0;i++)a.tick();
  expect(b.hp).toBe(0);
  expect(g.world.companionSave!.defeats).toMatchObject([{liquid:'dry',cause:{kind:'unidentified'},visible:[{id:40}]}]);
  expect(g.world.companionSave!.defeats![0].debuffs).toHaveLength(1);
});

it('keeps a bounded world-local history and represents a carried endless quiver without a non-finite JSON number',()=>{
  const {g,b,x,y}=field();
  const row={x,y,liquid:'dry',defense:2,visible:[],cause:{kind:'unidentified'}};
  expect(restoreDefeats([{...row,x:-1}],g)).toEqual([]);
  expect(restoreDefeats(Array.from({length:12},(_,i)=>({...row,x:x+i})),g).map(r=>r.x)).toEqual([6,7,8,9,10,11].map(n=>x+n));
  b.inv.add(VI_ID(3103),1);
  expect(JSON.parse(JSON.stringify(combatLoadout(b))).arrows).toBe('unlimited');
});
