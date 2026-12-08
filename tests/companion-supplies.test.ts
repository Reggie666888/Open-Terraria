// Companion interactions use the actual Inventory.add remainder and ordinary
// station frames/anchors (TileObject.cs:94-110). Native melee damage and item
// properties come from the repo's extracted tables, not copied AI presets.
import { expect, it, vi } from 'vitest';
import { CompanionActor } from '../src/companion/CompanionActor';
import { Game } from './fixtures/companionGame';
import { Player } from '../src/entities/Player';
import { Enemy } from '../src/entities/Enemy';
import { ItemDrop } from '../src/entities/ItemDrop';
import { Inventory } from '../src/items/Inventory';
import { T, TILE_DEFS,TILE_INTERNAL_BY_SHEET } from '../src/data/tiles';
import { World } from '../src/world/World';
import { VI_ID } from '../src/data/itemKeys';
import { LIQUID_TYPE } from '../src/world/TileStore';
import { BuffType } from '../src/stats/Buffs';
import { getGlobalHurtBuckets, registerGlobalHurtBuckets, HurtCooldownBuckets, ImmunityCooldownID } from '../src/player/HurtCooldownBuckets';

function fixture() {
  const g=Object.create(Game.prototype) as Game;
  const world=g.world=new World(100,100,42);
  g.player=new Player(320,320,new Inventory());
  const foot=Math.floor((g.player.y+g.player.h-1)/16);
  for (let x=3;x<97;x++) world.store.setTile(x,foot+1,T.DIRT);
  Object.assign(g,{entities:{enemies:[],drops:[]},cb:{onInventoryChanged:vi.fn()},checkDecorSquareFrame:vi.fn()});
  const actor=new CompanionActor(g); actor.active=true; actor.body.onGround=true;
  return {g,actor,foot};
}

// Recipe.cs:289-325, create=8 from vanilla-recipes.json. Each new chat order
// must add another batch to the recipient, even when the target stack exists.
it('gives separate receipts for identical torch orders using the actual player inventory',()=>{
  const {g,actor}=fixture(), torch=VI_ID(8);
  actor.body.inv.add(VI_ID(9),2);
  actor.body.inv.add(VI_ID(23),2);
  for(const before of [0,3]){
    actor.command('craft',3,'火把');
    for(let i=0;i<90 && actor.outcome==='running';i++)actor.tick();
    expect(actor.outcome).toBe('done');
    expect(g.player.inv.countOf(torch)).toBe(before+3);
    expect(actor.status).toContain(before+' → '+(before+3));
    expect(actor.body.inv.countOf(torch)).toBe(0);
  }
  const receipts=actor.trace.entries.filter(entry=>entry.title==='实际交付');
  expect(receipts.map(entry=>JSON.parse(entry.payload!).转入)).toEqual([3,3]);
  expect(g.player.inv.slots.filter(s=>s?.id===torch)).toHaveLength(1);
});

// Player.cs PickupItem (heart family) and ItemDrop.fixedUpdate require
// an overlapping body and an expired pickup delay.
it('heals the wounded companion once when a real heart touches it',async()=>{
  const {ItemDrop}=await import('../src/entities/ItemDrop');
  const {actor,g}=fixture(),b=actor.body;
  Object.assign(g,{playSfx:vi.fn(),addDamageNumber:vi.fn()});
  const drop=new ItemDrop(b.x,b.y,VI_ID(58));
  drop.pickup='heart';drop.age=60;
  g.entities.drops.push(drop);b.hp=55;
  drop.x=b.x+b.w+2;
  actor['pickup']();
  expect(b.hp).toBe(55);
  drop.x=b.x;
  actor['pickup']();actor['pickup']();
  expect([b.hp,drop.dead,b.inv.countOf(drop.itemId)]).toEqual([75,true,0]);
});

// Player.cs:19301–19384. A still, unequipped body with 400 max HP
// reaches the first tier at frame 300 and converts 120 units into 1 HP.
it('rests using the same natural recovery clock as the player body',()=>{
  const {g,actor}=fixture(),b=actor.body;
  actor.command('wait');b.baseMaxHp=400;b.hp=70;
  for(let i=0;i<418;i++)actor.tick();
  expect(b.hp).toBe(70);
  for(let i=0;i<3;i++)actor.tick();
  expect([b.hp,g.player.hp]).toEqual([71,100]);
});

it('learns a need for better equipment after falling to a regular underground enemy',()=>{
  const {g,actor,foot}=fixture(),b=actor.body;
  g.world.rockLevel=foot-5;
  actor.command('obtain',1,'熔火之怒');
  const bat=Enemy.fromVanilla(60,b.cx,b.cy)!;
  bat.x=b.x;bat.y=b.y;g.entities.enemies.push(bat);
  b.hp=1;actor.tick();
  expect([b.hp,g.world.companionSave?.combatLosses]).toEqual([0,1]);
  expect(g.world.companionSave?.command?.item).toBe('vi_120_熔火之怒');
});

// Player.cs:27873–27932: LavaCollision, independent hurt cooldown, grace and OnFire.
it('takes real lava damage on the companion body and preserves its burn and cooldown across saves',()=>{
  const {g,actor,foot}=fixture(),b=actor.body,st=g.world.store;
  Object.assign(g,{spawnParticles:vi.fn()});
  actor.command('obtain',1,'熔火之怒');
  const x=Math.floor(b.cx/16);st.setLiquid(x,foot,255,LIQUID_TYPE.LAVA);
  actor.tick();
  expect([b.inLava,b.hp,g.player.hp]).toEqual([true,20,100]);
  expect(b.buffs.has(BuffType.OnFire)).toBe(true);
  const saved=g.world.companionSave!.lava!;
  expect(saved.cooldown).toBeGreaterThan(0);
  const restored=new CompanionActor(g);
  restored.tick();
  expect([restored.body.hp,restored.body.buffs.has(BuffType.OnFire)]).toEqual([20,true]);
  for(let i=0;i<150 && restored.body.hp>0;i++)restored.tick();
  expect(restored.body.hp).toBe(0);
  expect(g.world.companionSave!.recover).toBeGreaterThan(0);
  expect(g.player.hp).toBe(100);
});

it('uses the native lava immunity of the companion independently of the player',()=>{
  const {g,actor,foot}=fixture(),b=actor.body;
  g.world.store.setLiquid(Math.floor(b.cx/16),foot,255,LIQUID_TYPE.LAVA);
  b.buffs.apply(BuffType.ObsidianSkin,30);
  actor.command('wait');actor.tick();
  expect([b.inLava,b.hp,b.buffs.has(BuffType.OnFire),g.player.buffs.has(BuffType.ObsidianSkin)])
    .toEqual([true,100,false,false]);
});

it('charges and spends only the real worn lava charm grace when entering lava',()=>{
  const {g,actor,foot}=fixture(),b=actor.body;
  Object.assign(g,{spawnParticles:vi.fn()});actor.command('wait');
  b.inv.armor[3]={id:VI_ID(906),stack:1};
  for(let i=0;i<5;i++)actor.tick();
  expect(b.lavaImmuneTicks).toBe(5);
  g.world.store.setLiquid(Math.floor(b.cx/16),foot,255,LIQUID_TYPE.LAVA);
  for(let i=0;i<5;i++)actor.tick();
  expect([b.hp,b.lavaImmuneTicks,b.buffs.has(BuffType.OnFire)]).toEqual([100,0,false]);
  actor.tick();
  expect([b.hp,g.player.hp]).toEqual([20,100]);
});

it('keeps the companion dodge against lava out of the player immunity timers',()=>{
  const {g,actor,foot}=fixture(),b=actor.body,previous=getGlobalHurtBuckets(),playerBuckets=new HurtCooldownBuckets();
  registerGlobalHurtBuckets(playerBuckets);
  try{
    b.buffs.apply(BuffType.ShadowDodge,30);actor.command('wait');
    g.world.store.setLiquid(Math.floor(b.cx/16),foot,255,LIQUID_TYPE.LAVA);
    actor.tick();
    expect(b.hp).toBe(100);
    expect(g.world.companionSave!.lava!.cooldown).toBeGreaterThan(0);
    expect(playerBuckets.remaining(ImmunityCooldownID.Lava)).toBe(0);
  }finally{registerGlobalHurtBuckets(previous);}
});

it('crafts arrows at a field bench when the remembered bench stays out of reach overhead',()=>{
  const {g,actor,foot}=fixture(),b=actor.body;
  const x=Math.floor(b.cx/16),site={x,y:foot-14};
  // Reproduce the observed 14-tile height difference without moving the worker.
  for(let dx=0;dx<2;dx++){
    g.world.store.setTile(site.x+dx,site.y+1,T.STONE);
    g.world.store.setTileSilent(site.x+dx,site.y,TILE_INTERNAL_BY_SHEET.get(18)!,18*dx,0);
  }
  b.inv.add(VI_ID(9),21);b.inv.add(VI_ID(3),12);
  actor['stations'].set(18,site);
  expect(actor['useKnownStation'](18)).toBe(true);
  for(let i=0;i<=900;i++){
    actor['ticks']=i;actor['observeStationApproach'](site,18,x,foot);
  }
  expect(actor['useKnownStation'](18)).toBe(false);
  actor.command('craft',25,'木箭');
  for(let i=0;i<300 && actor.outcome==='running';i++)actor.tick();
  expect([actor.outcome,g.player.inv.countOf(VI_ID(40))]).toEqual(['done',25]);
  expect(b.inv.countOf(VI_ID(9))).toBe(10);
});

// WorldGen.cs:32124–32139 places the four frames. Player.cs:29358
// increases base life only once per consumed crystal.
it('consumes the four real crystal cells once and restores the companion health upgrade on reload',()=>{
  const {g,actor}=fixture(),b=actor.body,st=g.world.store;
  Object.assign(g,{sfx:{play:vi.fn()},addDamageNumber:vi.fn()});
  const left=Math.floor(b.cx/16)+2,top=Math.floor(b.cy/16),type=TILE_INTERNAL_BY_SHEET.get(12)!;
  for(let dx=0;dx<2;dx++)for(let dy=0;dy<2;dy++)st.setTileSilent(left+dx,top+dy,type,dx*18,dy*18);
  b.hp=65;g.world.groundLevel=10;
  actor.command('obtain',1,'熔火之怒');
  g.world.companionSave!.combatLosses=2;
  actor['stations'].set(12,{x:left+1,y:top+1});
  expect(actor['gatherNearbyVitality'](left-2,top)).toBe(true);
  expect([b.hp,b.baseMaxHp,g.player.baseMaxHp]).toEqual([85,120,100]);
  expect(g.useCompanionLifeCrystal(b,left,top)).toBe(false);
  expect(new CompanionActor(g).body.baseMaxHp).toBe(120);
});

it('resumes the current provisioning step under the same order after a native reload',()=>{
  const {actor,g}=fixture();
  actor.command('obtain',1,'熔火之怒');
  actor['prepare'](VI_ID(40),125);
  const loaded=new CompanionActor(g);
  expect(loaded['preparation']).toEqual({id:VI_ID(40),quantity:125,optional:false});
  expect(loaded.action).toBe('obtain');
  loaded.command('wait');
  expect(new CompanionActor(g)['preparation']).toBeUndefined();
});

it('quotes and selects the same closest compatible forge and recognizes the forge already beside the actor',async()=>{
  const {actor,g}=fixture(),b=actor.body;
  actor.command('obtain',1,'熔火之怒');b.hp=75;
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
  actor['stations'].set(17,{x:85,y:80});actor['stations'].set(77,{x:x+18,y});actor['stations'].set(16,{x:x-12,y});
  b.inv.add(VI_ID(880),39);b.inv.add(VI_ID(1257),2);b.inv.add(VI_ID(1329),10);
  const {stepCompanionCraft}=await import('../src/companion/crafting');
  const option=()=>actor['availableRecoveries'](VI_ID(120),x,y).find(o=>o.id==='equip-armor:'+VI_ID(792))!;
  expect(option().description).toContain('距当前位置直线约18格');
  const make=()=>stepCompanionCraft(g,b,VI_ID(792),1,t=>actor['stationDistance'](t));
  expect(make()).toMatchObject({kind:'station',tile:77});
  g.world.store.setTileSilent(x+2,y,TILE_INTERNAL_BY_SHEET.get(77)!);
  expect(option().description).not.toContain('距当前位置直线约18格');
  expect(make().kind).toBe('progress');
});

// Companion recovery is an extension. The work runs through prepareForRecovery,
// the original order receives a real ItemDrop, and transferSlot updates the player.
it.each(['stalled','bow-delivered'] as const)('does not retain or credit an unfinished armor trial when %s',async ending=>{
  const {actor,g}=fixture(),body=actor.body;
  actor.command('obtain',1,'熔火之怒');body.hp=75;
  actor['stations'].set(16,{x:85,y:80});actor['stations'].set(17,{x:85,y:80});
  body.inv.add(VI_ID(880),39);body.inv.add(VI_ID(1257),2);body.inv.add(VI_ID(1329),10);
  const helmet=VI_ID(792),bow=VI_ID(120),option='equip-armor:'+helmet;
  actor.recovery.consult=async incident=>{
    const work=incident.options.find(o=>o.id===option);
    const distance=Math.round(Math.hypot(85-Math.floor(body.cx/16),80-Math.floor((body.y+body.h-1)/16)));
    expect(work?.description).toContain('距当前位置直线约'+distance+'格');
    return {choice:option,reason:'携带了材料，之前见过工位。'};
  };
  actor.recovery.failure('原委托受阻');
  actor['ticks']=30;actor['observeRecovery']();await new Promise(r=>setTimeout(r,0));
  actor.recovery.perform(31,id=>actor['recoveryOptions'].find(o=>o.id===id)!.step());
  expect(actor['preparation']?.id).toBe(helmet);
  if(ending==='stalled'){
    actor['ticks']=60;actor['observeRecovery']();
    actor['ticks']=4290;actor['observeRecovery']();
    expect(actor.recovery.history).toContainEqual(expect.objectContaining({id:option,ok:false}));
    expect(g.world.companionSave?.command?.supplies).toBeUndefined();
    expect(new CompanionActor(g)['preparation']).toBeUndefined();
  }else{
    const drop=new ItemDrop(body.x,body.y,bow,1);drop.noGrabDelay=0;drop.age=160;
    g.entities.drops.push(drop);actor['pickup']();
    g.player.x=body.x;g.player.y=body.y;
    actor['deliver'](bow,1,{x:Math.floor(body.cx/16),y:Math.floor((body.y+body.h)/16)});
    expect(g.player.inv.countOf(bow)).toBe(1);expect(actor.outcome).toBe('done');
  }
  expect(actor['preparation']).toBeUndefined();
  expect(body.inv.countOf(VI_ID(880))).toBe(39);expect(body.inv.armor[0]?.id).not.toBe(helmet);
  expect(actor.recovery.history.some(row=>row.ok && row.id===option)).toBe(false);
});

// Player.cs:29358 uses one item 29 for +20 base life, up to 400.
it('uses a carried crystal with its real cooldown and preserves the last crystal at the cap',()=>{
  const {g,actor}=fixture(),b=actor.body,id=VI_ID(29);
  Object.assign(g,{sfx:{play:vi.fn()},addDamageNumber:vi.fn()});
  actor.command('obtain',1,'熔火之怒');
  g.world.companionSave!.combatLosses=1;
  b.baseMaxHp=360;b.hp=75;b.inv.add(id,3);
  expect(actor['gatherNearbyVitality'](23,20)).toBe(true);
  expect(actor['gatherNearbyVitality'](23,20)).toBe(false);
  actor.command('wait');
  for(let i=0;i<29;i++)actor.tick();
  expect(b.useTime).toBe(1);
  actor.tick();
  expect(b.useTime).toBe(0);
  actor.command('obtain',1,'熔火之怒');
  expect(actor['gatherNearbyVitality'](23,20)).toBe(true);
  b.useTime=0;
  expect(actor['gatherNearbyVitality'](23,20)).toBe(false);
  expect([b.hp,b.baseMaxHp,b.inv.countOf(id),g.player.baseMaxHp]).toEqual([115,400,1,100]);
  const loaded=new CompanionActor(g);
  expect([loaded.body.baseMaxHp,loaded.body.inv.countOf(id)]).toEqual([400,1]);
});

it('accepts selected stacks and crafts/delivers a prefixed result after placing its own bench',()=>{
  const {g,actor,foot}=fixture();
  g.player.inv.add(VI_ID(9),19);
  const source=g.player.inv.slots.findIndex(s=>s?.id===VI_ID(9));
  expect(actor.give(source,17)).toBe(17); expect(g.player.inv.countOf(VI_ID(9))).toBe(2);
  actor.command('craft',1,'木剑');
  for (let tick=0;tick<240 && actor.outcome==='running';tick++) actor.tick();
  expect(actor.outcome,actor.status).toBe('done');
  expect(g.player.inv.countOf(VI_ID(24))).toBe(1);
  expect(actor.wood).toBe(0); expect(actor.body.inv.countOf(VI_ID(36))).toBe(0);
  expect(Array.from({length:13},(_,i)=>TILE_DEFS[g.world.store.get(i+14,foot)]?.vanilla?.sheet)
    .filter(t=>t===18)).toHaveLength(2);
});

it('persists exact gear, equipped defense, health, medicinal cooldown and unfinished goal',()=>{
  const {g,actor}=fixture();
  const helm=VI_ID(89), potion=VI_ID(28);
  g.player.inv.add(helm,1,0,3);
  const idx=g.player.inv.slots.findIndex(s=>s?.id===helm);
  expect(actor.give(idx,1)).toBe(1);
  actor.command('equip',1,String(helm)); actor.tick();
  expect(actor.outcome,actor.status).toBe('done');
  expect(actor.body.inv.armor[0]).toMatchObject({id:helm,placeStyle:3});
  expect(actor.stats().defense).toBeGreaterThan(0);
  g.player.inv.add(potion,2);
  expect(actor.give(g.player.inv.slots.findIndex(s=>s?.id===potion),2)).toBe(2);
  actor.body.hp=10; actor.command('heal'); actor.tick(); actor.tick();
  expect(actor.body.hp).toBe(60); expect(actor.body.inv.countOf(potion)).toBe(1);
  actor.command('hunt',2,'凝胶');
  const restored=new CompanionActor(g);
  expect(restored.hasResumedCommand).toBe(true); expect(restored.action).toBe('hunt');
  expect(restored.body.hp).toBe(60); expect(restored.body.inv.armor[0]?.placeStyle).toBe(3);
  restored.command('heal'); restored.tick();
  expect(restored.body.hp).toBe(60); expect(restored.body.inv.countOf(potion)).toBe(1);
});

it('refuses distant gifts and preserves item prefixes through partial delivery',()=>{
  const {g,actor}=fixture();
  const item=VI_ID(24);
  g.player.inv.add(item,1,5);
  const i=g.player.inv.slots.findIndex(s=>s?.id===item);
  actor.body.x+=300; expect(actor.give(i,1)).toBe(0);
  actor.body.x=g.player.x; expect(actor.give(i,1)).toBe(1);
  actor.command('deliver',1,String(item)); actor.tick();
  expect(g.player.inv.slots.find(s=>s?.id===item)?.prefix).toBe(5);
  expect(actor.body.inv.countOf(item)).toBe(0);
});

it('uses its own weapon and health, interrupts exploration, then resumes the same goal',()=>{
  const {g,actor}=fixture();
  const b=actor.body;
  const enemy={cx:b.cx+6,cy:b.cy,x:b.x+6,y:b.y,w:20,h:30,hp:100,dead:false,
    def:{name:'史莱姆',damage:9},hurt:vi.fn()};
  g.entities.enemies.push(enemy as never);
  actor.command('explore');
  const playerHp=g.player.hp;
  actor.tick();
  expect(b.hp).toBeLessThan(b.maxHp); expect(g.player.hp).toBe(playerHp);
  expect(enemy.hurt).toHaveBeenCalledOnce();
  b.hp=5; actor.tick();
  expect(actor.stats().risk).toBe('撤退');
  expect(actor.body.inputX).toBeLessThanOrEqual(0);
  enemy.dead=true; actor.tick();
  expect(actor.action).toBe('explore');
  expect(actor.status).toBe('正在探索附近地形');
});

it('obtains exactly the requested number and records a witnessed loose drop without claiming a kill',async()=>{
  const {ItemDrop}=await import('../src/entities/ItemDrop');
  const {g,actor}=fixture(), gel=VI_ID(23);
  const e=new ItemDrop(actor.body.cx,actor.body.cy,gel,5);
  g.entities.drops.push(e);
  actor.command('obtain',3,'凝胶');
  for(let i=0;i<15 && actor.outcome==='running';i++) actor.tick();
  expect(actor.outcome,actor.status).toBe('done');
  expect(g.player.inv.countOf(gel)).toBe(3);
  expect(actor.body.inv.countOf(gel)).toBe(2);
  expect(actor.describeExperience('凝胶')).toContain('拾取');
  expect(actor.describeExperience('凝胶')).not.toContain('狩猎');
  actor.command('obtain',1,'不在游戏物品表的目标');
  actor.tick();
  expect(actor.outcome).toBe('failed');
  expect(g.player.inv.countOf(gel)).toBe(3);
});

it('autonomously supplies torches, arms itself, and yields immediately to a saved order',()=>{
  const torch=VI_ID(8), sword=VI_ID(24);
  const a=fixture();
  a.actor.body.inv.add(VI_ID(9),2); a.actor.body.inv.add(VI_ID(23),2);
  for (let i=0;i<120 && !a.g.player.inv.countOf(torch);i++) a.actor.tick();
  expect(a.g.player.inv.countOf(torch),a.actor.status).toBe(6);
  const b=fixture();
  b.g.player.inv.add(torch,6); b.g.player.inv.add(VI_ID(9),24);
  b.actor.body.inv.add(VI_ID(9),17);
  b.actor.tick();
  expect(b.actor.action).toBe('craft');
  expect(b.g.world.companionSave!.command?.kind).toBe('auto');
  for(let i=0;i<180;i++) b.actor.tick();
  expect(b.actor.body.inv.heldItem()?.id,b.actor.status).toBe(sword);
  expect(b.g.player.inv.countOf(sword)).toBe(0);
  expect(b.actor.action).toBe('auto');
  const c=fixture();
  c.actor.body.inv.add(VI_ID(9),17); c.g.player.inv.add(torch,6);
  c.actor.tick(); expect(c.actor.action).toBe('craft');
  c.actor.command('wait');
  const loaded=new CompanionActor(c.g);
  for(let i=0;i<120;i++) loaded.tick();
  expect(loaded.action).toBe('wait');
  expect(c.g.world.companionSave!.command?.kind).toBe('wait');
  expect(loaded.body.inv.countOf(sword)).toBe(0);
});

it('backs off blocked autonomous delivery and can still use a healing potion',()=>{
  const {g,actor}=fixture(), torch=VI_ID(8), potion=VI_ID(28);
  for(let i=0;i<g.player.inv.slots.length;i++) g.player.inv.slots[i]={id:VI_ID(9),stack:9999};
  actor.body.inv.add(torch,6); actor.body.inv.add(potion,1);
  actor.tick();
  expect(actor.status).toContain('装不下');
  actor.body.hp=10;
  for (let i=0;i<100;i++) actor.tick();
  expect(actor.body.hp).toBe(60);
  expect(actor.body.inv.countOf(torch)).toBe(6);
  expect(actor.outcome).toBe('running');
  const free=0;
  g.player.inv.slots[free]=null;
  for(let i=0;i<100;i++) actor.tick();
  expect(g.player.inv.countOf(torch)).toBe(0);
  for(let i=0;i<240;i++) actor.tick();
  expect(g.player.inv.countOf(torch)).toBe(6);
});

it('walks beyond placing reach, cuts grass at a distant lawful site, and uses the bench',()=>{
  const {g,actor,foot}=fixture();
  const floor=g.world.store,far=35;
  Object.assign(g,{sfx:{play:vi.fn(),playWavFile:vi.fn(),playFiles:()=>true},chunks:{markDirtyArea:vi.fn()},
    recLog:vi.fn(),spawnParticles:vi.fn(),spawnDrop:vi.fn(),achievements:{notifyTileDestroyed:vi.fn(),handleMining:vi.fn()}});
  Object.assign(g.entities,{critters:[],npcs:[],projectiles:[]});
  // Existing torches aren't disposable grass. Only the distant two-cell patch
  // can fit a workbench; both cells are occupied by native cuttable plants.
  for(let x=3;x<97;x++) floor.setTileSilent(x,foot,x===far||x===far+1?T.TALLGRASS:T.TORCH);
  actor.body.inv.add(VI_ID(9),17);
  actor.command('craft',1,'木剑');
  const physics=g as unknown as {stepRemoteProxy(p:Player):void};
  const origin=actor.body.x; let travelled=0;
  for(let i=0;i<1200 && actor.outcome==='running';i++) {
    actor.tick();physics.stepRemoteProxy(actor.body);
    travelled=Math.max(travelled,actor.body.x-origin);
  }
  expect(actor.outcome,actor.status).toBe('done');
  expect(travelled).toBeGreaterThan(8*16);
  for(const x of [far,far+1]) expect(TILE_DEFS[floor.get(x,foot)]?.vanilla?.sheet).toBe(18);
  expect(floor.get(far-1,foot)).toBe(T.TORCH);
  expect(actor.body.inv.countOf(VI_ID(36))).toBe(0);
  expect(g.player.inv.countOf(VI_ID(24))).toBe(1);
});
