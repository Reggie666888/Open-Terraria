// Player.cs:5760–5840 (QuickBuff), :5970–6011 (active buff exclusion),
// :52487–52516 (potion delay), :27897–27926 (lava), :28381–28404 (wet drag).
import { expect, it, vi } from 'vitest';
import { CompanionActor } from '../src/companion/CompanionActor';
import { canUseRecoveryConsumable, executeRecoveryConsumable, observeRecoveryConsumables, observeRecoveryPotionRecipes } from '../src/companion/recoveryConsumables';
import { stepCompanionCraft } from '../src/companion/crafting';
import { Game } from './fixtures/companionGame';
import { VI_ID } from '../src/data/itemKeys';
import { T, TILE_DEFS } from '../src/data/tiles';
import { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import { BuffType } from '../src/stats/Buffs';
import { LIQUID_TYPE } from '../src/world/TileStore';
import { World } from '../src/world/World';

function scene(){
  const game=Object.create(Game.prototype) as Game;
  game.world=new World(100,80,17);
  game.player=new Player(5*16,10*16,new Inventory());
  const body=game.companion.body;
  body.x=25*16;body.y=25*16-body.h;body.onGround=true;
  for(let x=0;x<100;x++)game.world.store.setTileSilent(x,25,T.STONE);
  Object.assign(game,{playSfxFile:vi.fn(),addDamageNumber:vi.fn(),sfx:{play:vi.fn()},cb:{onInventoryChanged:vi.fn()}});
  return {game,body,store:game.world.store};
}

it('selects owned buffs from actual hazards and applies one dose to the companion only',()=>{
  const {game,body,store}=scene(),skin=VI_ID(288),iron=VI_ID(292),context={combat:false};
  expect(observeRecoveryConsumables(game,body,context)).toEqual([]);
  body.inv.add(skin,2);body.inv.add(iron,1);
  expect(observeRecoveryConsumables(game,body,context)).toEqual([]);
  store.setLiquid(27,24,255,LIQUID_TYPE.LAVA);
  expect(observeRecoveryConsumables(game,body,context).map(o=>o.id)).toEqual(['drink:288']);
  expect(observeRecoveryConsumables(game,body,{combat:true}).map(o=>o.itemId)).toContain(iron);
  expect(executeRecoveryConsumable(game,body,skin,context)).toBe(true);
  expect(body.buffs.active.get(BuffType.ObsidianSkin)).toBe(360);
  expect(game.player.buffs.obsidianSkin).toBe(false);
  expect(executeRecoveryConsumable(game,body,skin,context)).toBe(false);
  expect(body.inv.countOf(skin)).toBe(1);
  body.inLava=true;
  for(let i=0;i<100;i++)body.tickLavaExposure(game);
  expect(body.hp).toBe(body.maxHp);
});

it('keeps direct orders and the live recipe ingredients, then permits a genuine surplus',()=>{
  const {game,body}=scene(),lesser=VI_ID(28),normal=VI_ID(188),iron=VI_ID(292);
  body.hp=25;
  body.inv.add(lesser,2);body.inv.add(iron,1);
  const context={combat:true,order:{itemId:normal,quantity:1},wanted:[[iron,1]] as const};
  expect(observeRecoveryConsumables(game,body,context)).toEqual([]);
  expect(executeRecoveryConsumable(game,body,lesser,context)).toBe(false);
  body.inv.add(lesser,1);
  expect(observeRecoveryConsumables(game,body,context)).toEqual([
    expect.objectContaining({itemId:lesser,description:expect.stringContaining('保留2瓶')})]);
  expect(executeRecoveryConsumable(game,body,lesser,context)).toBe(true);
  expect(body.hp).toBe(75);expect(body.inv.countOf(lesser)).toBe(2);expect(body.buffs.healBlocked).toBe(true);
  expect(executeRecoveryConsumable(game,body,lesser,{combat:true})).toBe(false);
  expect(game.player.buffs.healBlocked).toBe(false);
  expect(executeRecoveryConsumable(game,body,iron,{combat:true,order:{itemId:iron,quantity:1}})).toBe(false);
});

it('rechecks changed combat, inventory, liquid visibility and native buff gates at execution',()=>{
  const {game,body,store}=scene(),iron=VI_ID(292),skin=VI_ID(288),regen=VI_ID(289);
  body.inv.add(iron,1);body.inv.add(skin,1);body.inv.add(regen,1);
  expect(canUseRecoveryConsumable(game,body,iron,{combat:true})).toBe(true);
  expect(executeRecoveryConsumable(game,body,iron,{combat:false})).toBe(false);
  expect(executeRecoveryConsumable(game,body,regen,{combat:false})).toBe(false);
  for(let y=15;y<=24;y++)store.setTileSilent(26,y,T.STONE);
  store.setLiquid(28,24,255,LIQUID_TYPE.LAVA);
  expect(executeRecoveryConsumable(game,body,skin,{combat:false})).toBe(false);
  body.buffs.apply(BuffType.Cursed,3);
  expect(executeRecoveryConsumable(game,body,iron,{combat:true})).toBe(false);
  body.buffs.remove(BuffType.Cursed);
  expect(body.inv.remove(iron,1)).toBe(true);
  expect(executeRecoveryConsumable(game,body,iron,{combat:true})).toBe(false);
  expect(body.inv.countOf(skin)).toBe(1);
});

it('restores the paid dose and its remaining buff together after the companion reloads',()=>{
  const {game,body}=scene(),regen=VI_ID(289);
  body.hp=50;body.inv.add(regen,2);
  expect(executeRecoveryConsumable(game,body,regen,{combat:false})).toBe(true);
  body.buffs.tick(12);game.companion.syncBag();
  const restored=new CompanionActor(game).body;
  expect(restored.inv.countOf(regen)).toBe(1);
  expect(restored.buffs.active.get(BuffType.Regen)).toBe(468);
  expect(executeRecoveryConsumable(game,restored,regen,{combat:true})).toBe(false);
});

it('changes actual walking speed and swimming drag after drinking a relevant movement potion',()=>{
  const {game,body,store}=scene(),context={combat:true},speed=VI_ID(290),flipper=VI_ID(2327);
  body.inputX=1;
  const plain=new Player(body.x,body.y,new Inventory());plain.inputX=1;plain.onGround=true;
  body.inv.add(speed,1);
  expect(executeRecoveryConsumable(game,body,speed,context)).toBe(true);
  for(let i=0;i<100;i++){game['stepRemoteProxy'](plain);game['stepRemoteProxy'](body);}
  expect(body.vx).toBeGreaterThan(plain.vx);expect(body.x).toBeGreaterThan(plain.x+16);
  body.x=25*16;body.y=25*16-body.h;
  plain.x=body.x;plain.y=body.y;
  for(let x=22;x<34;x++)for(let y=20;y<=24;y++)store.setLiquid(x,y,255,LIQUID_TYPE.WATER);
  body.inv.add(flipper,1);
  expect(executeRecoveryConsumable(game,body,flipper,context)).toBe(true);
  game['stepRemoteProxy'](plain);game['stepRemoteProxy'](body);
  expect(plain.liqFactor).toBe(.5);expect(body.liqFactor).toBe(1);
});

it('offers a known medicine recipe on recent injury, preserves the order and lets native crafting debit a real batch',()=>{
  const {game,body,store}=scene(),context={combat:false};
  const lesser=VI_ID(28),mushroom=VI_ID(5),gel=VI_ID(23),bottle=VI_ID(31);
  const knowledge={recentlyHurt:true,recentDefeats:0,knownStation:()=>false,knownSource:()=>false};
  body.inv.add(mushroom,1);body.inv.add(gel,2);body.inv.add(bottle,2);
  // With just two bottles, placing one to create the missing station would leave too few.
  expect(observeRecoveryPotionRecipes(game,body,context,knowledge).some(o=>o.itemId===lesser)).toBe(false);
  store.setTileSilent(26,24,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===13));
  expect(observeRecoveryPotionRecipes(game,body,context,{...knowledge,recentlyHurt:false})).toEqual([]);
  expect(observeRecoveryPotionRecipes(game,body,{...context,order:{itemId:gel,quantity:2}},knowledge)).toEqual([]);
  const options=observeRecoveryPotionRecipes(game,body,context,knowledge);
  const recipe=options.find(o=>o.itemId===lesser)!;
  expect(recipe).toMatchObject({id:'prepare-potion:28',quantity:1,description:expect.stringContaining('原料已在背包')});
  expect(body.inv.countOf(lesser)).toBe(0);
  expect(stepCompanionCraft(game,body,lesser,recipe.quantity).kind).toBe('progress');
  expect(body.inv.countOf(lesser)).toBe(2);expect(body.inv.countOf(mushroom)).toBe(0);expect(body.inv.countOf(gel)).toBe(0);
  expect(body.inv.countOf(bottle)).toBe(0);
});

it('grounds missing potion ingredients in observations, including a real bottled-water recipe',()=>{
  const {game,body,store}=scene(),context={combat:false},regen=VI_ID(289),herb=VI_ID(313);
  const knowledge={recentlyHurt:false,recentDefeats:2,knownStation:(tile:number)=>tile===13,knownSource:(id:number)=>id===herb};
  body.inv.add(VI_ID(5),1);body.inv.add(VI_ID(31),2);
  expect(observeRecoveryPotionRecipes(game,body,context,knowledge).some(o=>o.itemId===regen)).toBe(false);
  store.setLiquid(27,24,255,LIQUID_TYPE.WATER);
  expect(observeRecoveryPotionRecipes(game,body,context,{...knowledge,knownSource:()=>false}).some(o=>o.itemId===regen)).toBe(false);
  const before=body.inv.slots.map(s=>s?{...s}:null);
  const options=observeRecoveryPotionRecipes(game,body,context,knowledge);
  const candidate=options.find(o=>o.itemId===regen);
  expect(candidate?.description).toContain('已观察到来源');
  expect(candidate?.description).toContain('可制作');
  expect(options.length).toBeLessThanOrEqual(3);
  expect(body.inv.slots).toEqual(before);
  expect(observeRecoveryPotionRecipes(game,body,{combat:false,wanted:[[herb,1]]},knowledge).some(o=>o.itemId===regen)).toBe(false);
});

it('cannot spend the same bottle on a portable brewing station and its water precursor',()=>{
  const {game,body,store}=scene(),bottle=VI_ID(31),regen=VI_ID(289),knowledge={
    recentlyHurt:true,recentDefeats:0,knownStation:()=>false,knownSource:()=>false};
  store.setLiquid(27,24,255,LIQUID_TYPE.WATER);
  body.inv.add(VI_ID(5),1);body.inv.add(VI_ID(313),1);body.inv.add(bottle,1);
  const candidates=()=>observeRecoveryPotionRecipes(game,body,{combat:false},knowledge);
  expect(candidates().some(o=>o.itemId===regen)).toBe(false);
  body.inv.add(bottle,1);
  expect(candidates().find(o=>o.itemId===regen)?.description).toContain('放置');
  expect(body.inv.countOf(bottle)).toBe(2);
});
