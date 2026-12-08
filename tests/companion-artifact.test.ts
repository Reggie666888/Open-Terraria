// Evidence: vanilla-recipes.json recipe create=4956, station 134, ten actual sword components.
// Category policy is the companion's choice; outputs and debit are the ordinary recipe system.
import {expect,it} from 'vitest';
import {localPlan} from '../mods/ai_companion/scripts/main';
import {artifactStats,chooseCompanionArtifact,stationName,stepCompanionCraft} from '../src/companion/crafting';
import {CompanionActor} from '../src/companion/CompanionActor';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {TileStore} from '../src/world/TileStore';
import {TILE_DEFS} from '../src/data/tiles';
import {ITEM_DEFS} from '../src/data/items';
import {VANILLA_RECIPES} from '../src/data/vanillaRecipes';
import type {Game} from '../src/core/Game';
function setup() {
  const store=new TileStore(80,80), player=new Player(160,160,new Inventory());
  const game={world:{store,flags:{},seedFlags:{},clock:{isDay:true}},player,entities:{drops:[],enemies:[]},cb:{onInventoryChanged(){}}} as unknown as Game;
  const actor=new CompanionActor(game);
  return {store,game,actor,body:actor.body,player};
}
it('binds variant requests to a weapon predicate, rather than a specific item ID',()=>{
  for(const message of ['我要一把神器','我需要一件强力武器','给我做一把神兵'])
    expect(localPlan(message)?.steps[0].item).toBe('@artifact');
  expect(artifactStats(24)).toBeUndefined();
  expect(artifactStats(1232)).toBeUndefined(); // a high-damage chlorophyte tool still fails the weapon predicate
});

// Recipe.cs:289-325 (material count and station), CraftingRequests.cs:88-133
// (actual debit). The time constraint comes from the player's chat message.
const immediateOrder='做一个当前能做的神器';
it.each([
  ['做一把现在能做的最强武器',1], ['用手头的材料做两把强力武器',2],
  ['帮我用现有材料做个神器',1], ['我想要2件目前能够合成的神器',2],
])('recognizes the current-stock constraint in %s',(message,quantity)=>{
  expect(localPlan(String(message))?.steps).toEqual([{kind:'craft',item:'@readyWeapon',quantity}]);
});
it('keeps an immediate crafting constraint from chat through delivery',()=>{
  const {game,actor,body,store,player}=setup();
  const step=localPlan(immediateOrder)!.steps[0];
  expect(step).toMatchObject({kind:'craft',item:'@readyWeapon',quantity:1});
  expect(actor.acceptsItem(step.item!)).toBe(true);
  const woodSword=VANILLA_RECIPES.find(r=>r.create===24)!;
  store.setTile(12,11,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===woodSword.tile));
  body.inv.add(9,woodSword.items[0].stack);
  // A powerful finished weapon cannot satisfy a request to make a new weapon.
  body.inv.add(4956,1);
  actor.command(step.kind,step.quantity,step.item);
  expect(game.world.companionSave?.command).toMatchObject({kind:'deliver',quantity:1});
  expect(body.inv.countOf(9)).toBe(0);
  expect(body.inv.countOf(24)).toBe(1);
  const restored=new CompanionActor(game);
  for(let n=0;n<60 && restored.outcome==='running';n++)restored.tick();
  expect(player.inv.countOf(24)).toBe(1);
  expect(player.inv.countOf(4956)).toBe(0);
  expect(restored.body.inv.countOf(4956)).toBe(1);
});

it('reports a missing nearby station and never starts a hunt or a future recipe',()=>{
  const {actor,body,game}=setup();
  body.inv.add(9,7);
  const before=actor.bag();
  actor.command('craft',1,'@readyWeapon');
  expect(actor.status).toContain(stationName(18));
  expect(actor.outcome).toBe('failed');
  expect(game.world.companionSave?.command).toBeUndefined();
  expect(actor.bag()).toEqual(before);
});

it('requires all requested weapons to fit the current stock, even if the player holds more',()=>{
  const {actor,body,store,player}=setup();
  store.setTile(12,11,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===18));
  body.inv.add(9,7); player.inv.add(9,99);
  actor.command('craft',2,'@readyWeapon');
  expect(actor.outcome).toBe('failed');
  expect(body.inv.countOf(9)).toBe(7);
  expect(player.inv.countOf(9)).toBe(99);
});

it('selects a ready high-damage recipe using the physical station and ingredients, regardless of world unlocks',()=>{
  const {actor,body,store,player}=setup();
  const recipe=VANILLA_RECIPES.find(r=>r.create===4956)!;
  store.setTile(12,11,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===recipe.tile));
  for(const q of recipe.items)body.inv.add(q.id,q.stack);
  actor.command('craft',1,'@readyWeapon');
  for(let i=0;i<60 && actor.outcome==='running';i++)actor.tick();
  expect(player.inv.countOf(4956)).toBe(1);
  for(const q of recipe.items)expect(body.inv.countOf(q.id)).toBe(0);
});

it('checks which recipe actually frees space for its finished weapon in a full bag',()=>{
  const {actor,body,store,player}=setup();
  store.setTile(12,11,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===18));
  const ebonwood=VANILLA_RECIPES.find(r=>r.create===653)!.items[0].id;
  for(let i=0;i<50;i++)body.inv.slots[i]={id:2,stack:1};
  body.inv.slots[0]={id:9,stack:7};
  body.inv.slots[1]={id:ebonwood,stack:99};
  actor.command('craft',1,'@readyWeapon');
  for(let i=0;i<60 && actor.outcome==='running';i++)actor.tick();
  expect(player.inv.countOf(24)).toBe(1);
  expect(body.inv.countOf(ebonwood)).toBe(99);
});
it('keeps the final weapon pinned while actually starting a reachable workstation milestone in a fresh world',()=>{
  const {game,actor,body}=setup(), goal=chooseCompanionArtifact(game,body);
  expect(artifactStats(ITEM_DEFS[goal.itemId].vid!)).toBeDefined();
  expect(goal.description).toContain('还缺'); expect(goal.waitFor).toContain('困难模式');
  expect(goal.milestone).toBeDefined();
  const next=stepCompanionCraft(game,body,goal.milestone!.itemId,1);
  expect(next).toMatchObject({kind:'acquire',itemId:9});
  actor.command('obtain',1,'@artifact');
  expect(game.world.companionSave?.command).toMatchObject({category:'artifact',item:ITEM_DEFS[goal.itemId].key});
  const restored=new CompanionActor(game);
  expect(restored.hasResumedCommand).toBe(true);
  expect(game.world.companionSave?.command?.item).toBe(ITEM_DEFS[goal.itemId].key);
});
it('crafts the highest ready weapon from all ten real sword components and delivers the result only',()=>{
  const {game,actor,body,store,player}=setup();
  const recipe=VANILLA_RECIPES.find(r=>r.create===4956)!;
  expect(recipe.items).toHaveLength(10);
  for(const q of recipe.items) body.inv.add(q.id,q.stack);
  store.setTile(12,11,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===recipe.tile));
  game.world.flags.hardMode=true; game.world.flags.downed_398=true;
  expect(chooseCompanionArtifact(game,body).itemId).toBe(4956);
  actor.command('obtain',1,'@artifact');
  expect(actor.artifactExplanation).toContain('材料已齐');
  // Same action loop used by the fixed-update hook, including actual inventory transfer.
  for(let i=0;i<60 && actor.outcome==='running';i++) actor.tick();
  expect(actor.outcome).toBe('done');
  expect(player.inv.countOf(4956)).toBe(1);
  for (const q of recipe.items) {
    expect(body.inv.countOf(q.id)).toBe(0);
    expect(player.inv.countOf(q.id)).toBe(0);
  }
});

it('chooses another qualifying weapon with a different stock of actual late-game materials',()=>{
  const {game,body,store}=setup();
  game.world.flags.hardMode=true;
  store.setTile(12,11,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===134));
  body.inv.add(1225,12);
  const target=chooseCompanionArtifact(game,body);
  expect(target.itemId).not.toBe(4956);
  expect(target.waitFor).toBeUndefined();
  expect(artifactStats(target.itemId)).toBeDefined();
  expect(stepCompanionCraft(game,body,target.itemId,1)).toMatchObject({kind:'progress'});
  expect(body.inv.countOf(target.itemId)).toBe(1);
  expect(body.inv.countOf(1225)).toBe(0);
});
