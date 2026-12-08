// ItemSorting.cs:1560-1571, Player.cs:38591-38701. Exercise actual mining,
// item entities, finite stacks and the usual command/save/hand-over entry points.
import {expect,it,vi} from 'vitest';
import {CompanionActor} from '../src/companion/CompanionActor';
import {FieldPack} from '../src/companion/fieldPack';
import {Game} from './fixtures/companionGame';
import {ITEM_DEFS} from '../src/data/items';
import {VI_ID} from '../src/data/itemKeys';
import {T,TILE_INTERNAL_BY_SHEET} from '../src/data/tiles';
import {EntityManager} from '../src/entities/Entity';
import {ItemDrop} from '../src/entities/ItemDrop';
import {Player} from '../src/entities/Player';
import {BAG_SIZE,Inventory} from '../src/items/Inventory';
import {loadSave,saveWorldOnly} from '../src/save/SaveFile';
import {World} from '../src/world/World';

function field(){
  const g=Object.create(Game.prototype) as Game;
  g.world=new World(100,90,42);g.player=new Player(320,320,new Inventory());
  const a=g.companion,b=a.body;
  a.active=true;b.onGround=true;
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
  for(let cx=2;cx<98;cx++)g.world.store.setTileSilent(cx,y+1,T.DIRT);
  const noop=vi.fn();Object.assign(g,{entities:new EntityManager(),recLog:noop,cb:{onInventoryChanged:noop},
    chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
    spawnParticles:noop,spawnTileDustAt:noop,achievements:{notifyTileDestroyed:noop,handleMining:noop}});
  return {g,a,b,x,y};
}
function fill(inv:Inventory,free=0){
  for(let i=0;i<BAG_SIZE-free;i++)if(!inv.slots[i])inv.slots[i]={id:VI_ID(24),stack:1,favorited:true};
}
const countFree=(inv:Inventory)=>inv.slots.slice(0,BAG_SIZE).filter(s=>!s).length;

it('uses native coin and ammo slots while conserving total copper and every occupied sword',()=>{
  const {g,b}=field(),p=new FieldPack(),coin=VI_ID(71),silver=VI_ID(72),arrow=VI_ID(40);
  fill(b.inv);
  b.inv.slots[15]={id:coin,stack:80};b.inv.slots[16]={id:coin,stack:75};b.inv.slots[18]={id:arrow,stack:6};
  const swords=b.inv.countOf(VI_ID(24));
  expect(p.makeRoom(g,b,new Set())).toBe(true);
  expect(countFree(b.inv)).toBeGreaterThanOrEqual(2);
  expect([b.inv.countOf(coin),b.inv.countOf(silver),b.inv.countOf(arrow),b.inv.countOf(VI_ID(24))]).toEqual([55,1,6,swords]);
  expect(g.entities.drops).toHaveLength(0);
});

it.each(['order','gift'])('keeps exact coin denominations during an outstanding %s',why=>{
  const {g,b,a}=field(),coin=VI_ID(71);
  if(why==='gift'){
    g.player.inv.add(coin,10,undefined,undefined,true);
    expect(a.give(g.player.inv.slots.findIndex(s=>s?.id===coin),10)).toBe(10);
  }
  fill(b.inv);b.inv.slots[15]={id:coin,stack:80};b.inv.slots[16]={id:coin,stack:75};
  const total=b.inv.countOf(coin);
  new FieldPack().makeRoom(g,b,new Set(why==='order'?[coin]:[]));
  expect(b.inv.countOf(coin)).toBe(total);expect(b.inv.countOf(VI_ID(72))).toBe(0);
});

it('reserves the last two general slots for a real task and still stacks incidental drops',()=>{
  const {a,b,g}=field(),ore=VI_ID(174),wood=VI_ID(9),junk=VI_ID(133);
  fill(b.inv,2);b.inv.slots[12]={id:wood,stack:3};
  const drops=[junk,wood,ore].map(id=>new ItemDrop(b.x,b.y,id,4));
  g.entities.drops.push(...drops);
  a.command('obtain',4,String(ore));a['pickup']();
  expect(b.inv.countOf(ore)).toBe(4);expect(b.inv.countOf(wood)).toBe(7);
  expect([drops[0].dead,drops[0].stack,countFree(b.inv)]).toEqual([false,4,1]);
});

it('sets down only a proven excavated stack on dry supported ground, then ignores it until requested',()=>{
  const {a,b,g,x,y}=field(),clay=VI_ID(133),sand=VI_ID(169);
  g.player.inv.add(sand,6);expect(a.give(g.player.inv.slots.findIndex(s=>s?.id===sand),6)).toBe(6);
  g.world.store.setTileSilent(x+1,y-1,TILE_INTERNAL_BY_SHEET.get(40)!);
  let hit=0;for(let i=0;i<8&&g.world.store.hasTile(x+1,y-1);i++)hit=g.hitCompanionOre(b,x+1,y-1,35,hit);
  expect(g.world.store.hasTile(x+1,y-1)).toBe(false);
  const mined=g.entities.drops.find(d=>d instanceof ItemDrop && d.itemId===clay) as ItemDrop;
  expect(mined).toBeInstanceOf(ItemDrop);a['pickup']();
  expect(mined.dead).toBe(true);expect(b.inv.countOf(clay)).toBe(1);
  expect(g.world.companionSave?.excavatedSupplies).toContainEqual([ITEM_DEFS[clay].key,1]);
  const restored=new CompanionActor(g),inv=restored.body.inv;restored.body.onGround=true;
  fill(inv);restored.syncBag();
  const swords=inv.countOf(VI_ID(24));
  restored.command('wait');restored['manageFieldPack']();
  const loose=g.entities.drops.find(d=>d instanceof ItemDrop && !d.dead && d.itemId===clay) as ItemDrop;
  expect(loose).toBeInstanceOf(ItemDrop);expect(loose.stack+inv.countOf(clay)).toBe(1);
  expect(inv.countOf(sand)).toBe(6);expect(inv.countOf(VI_ID(24))).toBe(swords);
  expect(inv.countOf(VI_ID(3509))).toBe(1);expect(g.world.companionSave?.excavatedSupplies).toEqual([]);
  for(let i=0;i<10;i++)restored['pickup']();
  expect(loose.dead).toBe(false);expect(restored['fieldPack'].isSetAside(loose)).toBe(true);
  restored.command('obtain',1,String(clay));restored['pickup'](clay);
  expect(loose.dead).toBe(true);expect(inv.countOf(clay)).toBe(1);
});

it('remembers the source of stone only after its own mined drop enters the bag and chooses nearer supplies after reload',()=>{
  const {g,b,a,x,y}=field(),stone=VI_ID(3);
  const mine=(p:Player,tx:number)=>{
    g.world.store.setTileSilent(tx,y-1,T.STONE);
    let damage=0;
    for(let i=0;i<8 && g.world.store.hasTile(tx,y-1);i++)damage=g.hitCompanionOre(p,tx,y-1,35,damage);
    expect(g.world.store.hasTile(tx,y-1)).toBe(false);
  };
  mine(g.player,x+1);a['pickup'](stone);
  expect(b.inv.countOf(stone)).toBe(1);
  expect(g.world.companionSave?.stoneQuarries??[]).toEqual([]);
  const source={x:x+2,y:y-1};
  mine(b,source.x);
  expect(g.world.companionSave?.stoneQuarries??[]).toEqual([]);
  a['pickup'](stone);
  expect(b.inv.countOf(stone)).toBe(2);
  expect(g.world.companionSave?.stoneQuarries).toEqual([source]);
  const header=structuredClone(g.world.companionSave!);
  const fresh=field(),game=fresh.g;game.world.companionSave={...header,
    fieldCache:[{key:ITEM_DEFS[stone].key,stack:1,x:92*16,y:y*16}]};
  const actor=new CompanionActor(game);actor.active=true;
  actor.body.x=52*16;actor.action='obtain';actor['ticks']=1;
  const travel=vi.spyOn(actor as unknown as {goToMaterial(p:{x:number;y:number},x:number,y:number):void},'goToMaterial');
  actor['acquire'](stone);
  expect(travel.mock.calls[travel.mock.calls.length-1]?.[0]).toEqual(source);
  actor.body.x=72*16;actor['ticks']=50;actor['acquire'](stone);
  expect(travel.mock.calls[travel.mock.calls.length-1]?.[0].x).toBe(92);
  const local={x:74,y:y-1};game.world.store.setTileSilent(local.x,local.y,T.STONE);
  actor['ticks']=100;actor['acquire'](stone);
  expect(actor['tree']).toEqual(local);
  expect(game.world.companionSave.stoneQuarries).toEqual([source]);
});

it('holds a partially delivered order across save restoration and hands over exactly the remaining items',()=>{
  const {g,b,a}=field(),wood=VI_ID(9),max=ITEM_DEFS[wood].maxStack;
  fill(g.player.inv);g.player.inv.slots[17]={id:wood,stack:max-2};
  b.inv.add(wood,6);a.command('deliver',6,String(wood));a.tick();
  expect([g.player.inv.countOf(wood),b.inv.countOf(wood),a.outcome]).toEqual([max,4,'running']);
  expect(g.world.companionSave?.command?.delivery).toBe(2);
  const resumed=new CompanionActor(g);resumed.active=true;g.player.inv.slots[19]=null;resumed.tick();
  expect([g.player.inv.countOf(wood),resumed.body.inv.countOf(wood),resumed.outcome]).toEqual([max+4,0,'done']);
});

it('keeps the original quantity for a deliver-all request when earlier transfers fill the bag',()=>{
  const {g,b,a}=field(),wood=VI_ID(9),max=ITEM_DEFS[wood].maxStack;
  fill(g.player.inv);g.player.inv.slots[17]={id:wood,stack:max-4};
  b.inv.add(wood,6);a.command('deliver');a.tick();
  expect([g.player.inv.countOf(wood),b.inv.countOf(wood),a.outcome]).toEqual([max,2,'running']);
  a.tick();
  expect(a.outcome).toBe('running');
  g.player.inv.slots[19]=null;
  a.tick();
  expect([g.player.inv.countOf(wood),b.inv.countOf(wood),a.outcome]).toEqual([max+2,0,'done']);
  expect(a.status).toContain('已交付 6');
});

it('channels and consumes one owned recall potion after a stalled ascent, uses a safe world spawn and saves the result',()=>{
  // Player.cs:43448-43458: recall at itemTime 20 after the 30-tick use,
  // previous immunity preserved. Spawn_GetPositionAtWorldSpawn selects the landing.
  const {g,a,b,x,y}=field(),w=g.world,recall=VI_ID(2350);
  w.spawnX0=x;w.spawnY0=y+1;w.spawnX=x+14;w.spawnY=y+1;
  const original=[g.player.x,g.player.y];const camera=vi.spyOn(g,'startCameraTransitionForPlayerTeleport' as never);
  Object.assign(g,{spawnDust:vi.fn()});
  b.x=69*16;b.y=76*16;b.iframes=17;
  b.inv.slots[18]={id:recall,stack:1};
  const selected=b.inv.selected,oldHeld={...b.inv.slots[selected]!};
  a['ticks']=3000;a['strandedAscent']={high:75,since:100,last:2999};
  a['returnToSurface'](69,78);
  expect(b.inv.heldItem()?.id).toBe(recall);expect(b.useTime).toBe(30);
  const during=structuredClone(w.companionSave!);
  const loading=field();loading.g.world.companionSave=during;
  const interrupted=new CompanionActor(loading.g);
  expect(interrupted.body.inv.countOf(recall)).toBe(1);
  expect(loading.g.advanceCompanionRecall(interrupted.body)).toBeUndefined();
  for(let t=0;t<9;t++)a.tick();
  expect([b.x,b.y,b.inv.countOf(recall)]).toEqual([69*16,76*16,1]);
  a.tick();
  expect(b.inv.countOf(recall)).toBe(0);expect(b.iframes).toBe(17-10);
  expect(b.x).toBe(w.spawnX0*16+8);expect(Math.abs(b.y/16-y)).toBeLessThan(4);
  expect(w.store.isSolid(Math.floor(b.cx/16),Math.floor(b.cy/16))).toBe(false);
  expect(b.inv.selected).toBe(selected);expect(b.inv.slots[selected]).toEqual(oldHeld);
  expect([g.player.x,g.player.y]).toEqual(original);expect(camera).not.toHaveBeenCalled();
  const resumed=new CompanionActor(g);
  expect([resumed.body.x,resumed.body.y,resumed.body.inv.countOf(recall)]).toEqual([b.x,b.y,0]);
  expect(g.beginCompanionRecall(resumed.body)).toBe(false);
});

it('cancels a recall when the held potion is changed before the trigger',()=>{
  const {g,b}=field(),recall=VI_ID(2350);
  Object.assign(g,{spawnDust:vi.fn()});const origin=[b.x,b.y];
  b.inv.slots[6]={id:recall,stack:2};expect(g.beginCompanionRecall(b)).toBe(true);
  b.inv.selected=0;b.useTime=20;
  expect(g.advanceCompanionRecall(b)).toBeUndefined();
  b.inv.selected=6;expect(g.advanceCompanionRecall(b)).toBeUndefined();
  expect([b.x,b.y,b.inv.countOf(recall)]).toEqual([...origin,2]);
});

it('crafts and delivers from a full legacy bag, saving and reclaiming the exact remainder of its physical cache',()=>{
  const {g,a,b}=field(),soil=VI_ID(2),stone=VI_ID(3),sand=VI_ID(169),torch=VI_ID(8);
  g.player.inv.add(sand,125);
  expect(a.give(g.player.inv.slots.findIndex(s=>s?.id===sand),125)).toBe(125);
  for(const [id,n] of [[soil,7420],[stone,7031],[VI_ID(9),20],[VI_ID(23),20]])b.inv.add(id,n);
  fill(b.inv);a.syncBag();expect(a['fieldPack'].saved()).toEqual([]);
  a.command('craft',1,String(torch));
  for(let t=0;t<120 && a.outcome==='running';t++)a.tick();
  expect(a.outcome,a.status).toBe('done');expect(g.player.inv.countOf(torch)).toBe(1);
  const d=g.entities.drops.find(e=>e instanceof ItemDrop && e.itemId===stone) as ItemDrop;
  expect(d).toBeInstanceOf(ItemDrop);expect([d.stack,b.inv.countOf(stone),b.inv.countOf(soil),b.inv.countOf(sand)]).toEqual([7031,0,7420,125]);
  expect(a['fieldPack'].cacheSite(g,b,stone)).toEqual({x:Math.floor(d.cx/16),y:Math.floor(d.cy/16)});
  // One slot can take only seventeen more blocks. The physical remainder must
  // survive a world reload, including when a second actor attaches to that world.
  fill(b.inv);b.inv.slots[10]={id:stone,stack:ITEM_DEFS[stone].maxStack-17};
  a['pickup'](stone);
  expect(d.stack).toBe(7014);
  const header=structuredClone(g.world.companionSave!);
  expect(header.fieldCache?.find(c=>c.key===ITEM_DEFS[stone].key)?.stack).toBe(7014);
  const fresh=field();
  fresh.g.world.companionSave=header;
  const other=new CompanionActor(fresh.g);
  other['fieldPack'].restoreCache(fresh.g);other['fieldPack'].restoreCache(fresh.g);
  const restored=fresh.g.entities.drops.filter(e=>e instanceof ItemDrop && e.itemId===stone) as ItemDrop[];
  expect(restored.map(e=>e.stack)).toEqual([7014]);
  other.body.inv.slots[10]=null;other['pickup'](stone);
  expect(restored[0].dead).toBe(true);expect(structuredClone(header).fieldCache?.some(c=>c.key===ITEM_DEFS[stone].key)).toBe(false);
});

it('uses the last scaffold stack for a blocked mandatory output, then takes just forty back when there is space',()=>{
  const {a,b,g}=field(),p=a['fieldPack'],stone=VI_ID(3);
  fill(b.inv);b.inv.slots[12]={id:stone,stack:3932};a.syncBag();
  p.makeRoom(g,b,new Set());
  p.makeRoom(g,b,new Set([stone]),true);
  expect(g.entities.drops).toHaveLength(0);
  expect(p.makeRoom(g,b,new Set(),true)).toBe(true);
  const d=g.entities.drops[0] as ItemDrop;
  expect(d).toBeInstanceOf(ItemDrop);expect(countFree(b.inv)).toBe(1);
  a['pickup']();expect([d.stack,b.inv.countOf(stone)]).toEqual([3932,0]);
  b.inv.slots[16]=null;b.inv.slots[17]=null;
  a['pickup']();a['pickup']();
  expect([d.stack,b.inv.countOf(stone)]).toEqual([3892,40]);
  expect(structuredClone(g.world.companionSave!).fieldCache?.[0].stack).toBe(3892);
  expect(p.cacheSite(g,b,stone)).toBeDefined();
  a['pickup'](stone);
  expect([d.dead,b.inv.countOf(stone),p.cacheSite(g,b,stone)]).toEqual([true,3932,undefined]);
});

it('continues the original obtain order when a spare bow cannot fit by the workshop',()=>{
  const {a,b,g,x,y}=field(),better=VI_ID(3480),ore=VI_ID(702),silver=VI_ID(3510);
  for(const [sheet,dx] of [[17,-3],[16,3]])g.world.store.setTileSilent(x+dx,y,TILE_INTERNAL_BY_SHEET.get(sheet)!);
  b.inv.add(ore,32);b.inv.add(silver,1);b.inv.add(VI_ID(3),3932);fill(b.inv);a.syncBag();
  a.command('obtain',1,String(VI_ID(120)));a['prepare'](better,1,'optional');
  for(let n=0;n<100 && a['preparation'];n++)a.tick();
  expect(a['preparation'],a.status).toBeUndefined();
  expect([a.outcome,g.world.companionSave?.command?.kind,b.inv.countOf(silver),b.inv.countOf(VI_ID(3))]).toEqual(['running','obtain',1,3932]);
  expect(a['nextGearAttempt']).toBeGreaterThan(a['ticks']);
});

it.each(['required','optional'] as const)('remembers why the same supply was requested after a native reload (%s)',priority=>{
  const {g,a,x,y}=field(),arrows=VI_ID(40);
  a.command('obtain',1,String(VI_ID(120)));a['prepare'](arrows,125,priority);
  const loaded=new CompanionActor(g);
  const offered=loaded['availableRecoveries'](arrows,x,y).find(move=>move.id==='resume-primary-order');
  expect(!!offered).toBe(priority==='optional');
  if(offered){
    expect(offered.step()).toBe('done');expect(g.world.companionSave?.command?.supplies).toBeUndefined();
  }else expect(g.world.companionSave?.command?.supplies?.quantity).toBe(125);
  expect(g.world.companionSave?.command?.kind).toBe('obtain');
});
it('can reconsider an unclassified old supply once and honours a required replacement from the new planner',()=>{
  const {g,a}=field(),item=VI_ID(40);
  a.command('obtain',1,String(VI_ID(120)));a['prepare'](item,125);
  delete g.world.companionSave!.command!.supplies!.optional;
  const loaded=new CompanionActor(g);
  expect(loaded['canDeferPreparation']()).toBe(true);
  loaded['deferPreparation']();loaded['prepare'](item,125,'required');
  expect(new CompanionActor(g)['canDeferPreparation']()).toBe(false);
});

it('frees room when the native pickup of a requested world drop actually fails',()=>{
  const {a,b,g}=field(),stone=VI_ID(3),wood=VI_ID(9);
  fill(b.inv);b.inv.slots[12]={id:stone,stack:3144};
  const drop=new ItemDrop(b.x,b.y,wood,5);
  g.entities.drops.push(drop);a.command('obtain',5,String(wood));
  a['pickup']();
  expect(drop.dead).toBe(true);expect(b.inv.countOf(wood)).toBe(5);
  const cache=structuredClone(g.world.companionSave!).fieldCache;
  expect(cache?.filter(s=>s.key===ITEM_DEFS[stone].key).map(s=>s.stack)).toEqual([3144]);
  a.tick();
  expect(g.player.inv.countOf(wood)).toBe(5);expect(a.outcome).toBe('done');
});

it('can hold both ingredients at once by caching ordinary harvested terrain, and preserves a gift of the same class',()=>{
  const {a,b,g}=field(),stone=VI_ID(3),wood=VI_ID(9),web=VI_ID(150),cloud=VI_ID(751);
  g.player.inv.add(cloud,90);expect(a.give(g.player.inv.slots.findIndex(s=>s?.id===cloud),90)).toBe(90);
  fill(b.inv);b.inv.slots[15]={id:wood,stack:24};b.inv.slots[16]={id:web,stack:307};a.syncBag();
  a.command('obtain',5,String(stone));
  const drop=new ItemDrop(b.x,b.y,stone,5);g.entities.drops.push(drop);a['pickup']();
  expect(drop.dead).toBe(true);
  expect([b.inv.countOf(wood),b.inv.countOf(cloud),b.inv.countOf(stone)]).toEqual([24,90,5]);
  const header=structuredClone(g.world.companionSave!);
  expect(header.fieldCache?.map(s=>[s.key,s.stack])).toEqual([[ITEM_DEFS[web].key,307]]);
  const fresh=field();fresh.g.world.companionSave=header;
  const other=new CompanionActor(fresh.g);other['fieldPack'].restoreCache(fresh.g);
  other.body.inv.slots[3]=null;other['pickup'](web);
  expect(other.body.inv.countOf(web)).toBe(307);
});

it('crafts and places a real chest at its bench, and keeps stored blocks out of the 400 world item slots',()=>{
  const {a,b,g,x,y}=field(),pack=a['fieldPack'],brick=VI_ID(150),wood=VI_ID(9),iron=VI_ID(22);
  const station=TILE_INTERNAL_BY_SHEET.get(18)!;
  for(let dx=0;dx<2;dx++)g.world.store.setTileSilent(x-4+dx,y,station,dx*18,0);
  b.inv.add(wood,8);b.inv.add(iron,2);b.inv.add(brick,307);fill(b.inv);a.syncBag();
  expect(pack.makeRoom(g,b,new Set(),true)).toBe(true);
  expect([b.inv.countOf(wood),b.inv.countOf(iron),b.inv.countOf(VI_ID(48)),g.world.chests.length]).toEqual([0,0,0,1]);
  const chest=g.world.chests[0];
  expect(chest.items).toHaveLength(40);
  expect(chest.naturalSupply).toBeUndefined();
  expect(g.world.store.get(chest.x,chest.y)).toBe(TILE_INTERNAL_BY_SHEET.get(21));
  fill(b.inv);pack.makeRoom(g,b,new Set(),true);
  expect(chest.items.find(s=>s?.id===brick)?.stack).toBe(307);
  expect(g.entities.drops).toHaveLength(0);
  for(let i=0;i<440;i++)g.spawnDrop(g.player.x,g.player.y,ITEM_DEFS[VI_ID(24)].key,1,0,0);
  expect(g.entities.drops.filter(d=>!d.dead)).toHaveLength(400);
  expect(pack.cacheSite(g,b,brick)).toEqual({x:chest.x,y:chest.y});
  fill(b.inv);b.inv.slots[19]={id:VI_ID(3),stack:490};a.syncBag();
  a.command('obtain',6,String(brick));a['acquire'](brick);
  expect([b.inv.countOf(brick),chest.items.find(s=>s?.id===brick)?.stack]).toEqual([6,301]);
  expect(chest.items.find(s=>s?.id===VI_ID(3))?.stack).toBe(490);
  g.openChestRef=()=>chest;
  expect(pack.retrieve(g,b,brick,12)).toBe(0);
  const saved=loadSave(saveWorldOnly(g.world)).world;
  expect(saved.chests[0].companionStorage).toBe(true);
  expect(saved.chests[0].items.find(s=>s?.id===brick)?.stack).toBe(301);
  expect(saved.companionSave?.fieldChestStacks?.[0].stack).toBe(301);
});
