// Same recipe table, ingredient groups, station inheritance and debit as player crafting.
// Recipe.cs:229-325, CraftingRequests.cs:88-133. Each decision rereads the actor's bag.
import type { Game } from '../core/Game';
import type { Player } from '../entities/Player';
import { ITEM_DEFS, vanillaItemCreateTile } from '../data/items';
import { TILE_BY_KEY, TILE_DEFS } from '../data/tiles';
import rareData from '../data/vanilla-itemrare.json';
import { variantRareOfVid } from '../data/vanillaItemVariants';
import { itemFuncOfVid } from '../data/vanillaItemFunc';
import { armorSlotIndexOfInternal, statOfInternal } from '../data/vanillaItemStats';
import { itemCombat } from '../data/vanillaItemCombat';
import { rollNaturalPrefixForVid } from '../data/vanillaPrefixes';
import { availableItemCountFor, collectOwnedItems, consumeMaterials, craftableCount, envOk, invIndexOfVanilla,
  RECIPE_GROUP_ITEMS, stationSatisfierTiles, VANILLA_RECIPES, type VanillaCraftCtx, type VanillaRecipe } from '../data/vanillaRecipes';
import { BAG_SIZE, Inventory, isPrefixableAccessory } from '../items/Inventory';
import { Lang } from '../i18n/Lang';
import { ITEM_NAME_BY_ID } from '../i18n/idNames.generated';
import { scanScene } from '../world/SceneMetrics';
import { bestTool, fieldBows, fieldBowPower, itemName, strongestFieldBow, woodBowRecipes } from './supplies';
import { skillMemory, type Atom, type Effect, type Fact } from './skillMemory';
import { availableDifficulty, findDropSources, habitatLabel } from './acquisition';
import { observedWeaponSources, openSurface } from './HuntTask';
import { mineralDepth } from './excavation';
import { nearestVisibleSand } from './fieldResources';
import { LIQUID_TYPE } from '../world/TileStore';

export type CraftDecision = ({wanted?:[number,number][];reservedConflict?:boolean}) & (
  | {kind:'done'|'progress'|'blocked'; message:string}
  | {kind:'acquire'; itemId:number; quantity:number; methods?:string[]; message:string}
  | {kind:'searchStation'; tile:number; habitat:string; message:string}
  | {kind:'station'; tile:number; message:string}
  | {kind:'place'; itemId:number; tile:number; message:string});
type Next = CraftDecision | {kind:'make'; recipe:VanillaRecipe};
interface Choice { cost:number; next:Next; recipe?:VanillaRecipe }
const recipeIndex = new Map<number, VanillaRecipe[]>();
const stationItems = new Map<number, number[]>();
const barsFromOre = new Map<number, {ore:number; perBar:number}>();
const armorRecipes:VanillaRecipe[]=[];
const smeltingRecipes=new Map<number,VanillaRecipe[]>();
let indexedRecipes = -1;
let indexedLast: VanillaRecipe | undefined;
function refreshIndex() {
  const last = VANILLA_RECIPES[VANILLA_RECIPES.length-1];
  if (indexedRecipes === VANILLA_RECIPES.length && last === indexedLast) return;
  indexedRecipes = VANILLA_RECIPES.length;
  indexedLast = last;
  recipeIndex.clear();
  stationItems.clear();
  barsFromOre.clear();
  armorRecipes.length=0;smeltingRecipes.clear();
  for (const r of VANILLA_RECIPES) {
    const list = recipeIndex.get(r.create) ?? [];
    list.push(r);
    recipeIndex.set(r.create, list);
    const id=invIndexOfVanilla(r.create);
    if(armorSlotIndexOfInternal(id)>=0 && (statOfInternal(id)?.def??0)>0)armorRecipes.push(r);
    // Tile 239 is the native placeable metal-bar family. Smelting can
    // consume more than one input, for example ore and obsidian.
    if(vanillaItemCreateTile(r.create)===239 && stationSatisfierTiles(17).has(r.tile)){
      const recipes=smeltingRecipes.get(r.create)??[];
      recipes.push(r);smeltingRecipes.set(r.create,recipes);
    }
    if(r.tile===17 && r.items.length===1 && oreTiers.has(r.items[0].id))
      barsFromOre.set(r.create,{ore:r.items[0].id,perBar:r.items[0].stack/r.createStack});
  }
  for (const def of ITEM_DEFS) {
    if (!def?.vid) continue;
    const tile = def.tile ? TILE_DEFS[TILE_BY_KEY[def.tile]]?.vanilla?.sheet : undefined;
    const sheet = tile ?? vanillaItemCreateTile(def.vid);
    if (sheet < 0) continue;
    const list = stationItems.get(sheet) ?? [];
    list.push(def.vid);
    stationItems.set(sheet,list);
  }
}

function actorEnvironment(game:Game, body:Player):VanillaCraftCtx {
  const st = game.world.store;
  const ctx:VanillaCraftCtx = {nearbyInternal:new Set(), torchGod:!!game.world.flags.unlockedBiomeTorches,
    mechdusa:!!(game.world.seedFlags.everything || game.world.seedFlags.remix && game.world.seedFlags.getGoodWorld)};
  // TileReachCheckSettings.Simple / Player.AdjTiles; the player and the companion may be far apart.
  for (let y=Math.floor(body.y/16)-3; y<Math.ceil((body.y+body.h)/16)+2; y++) {
    for (let x=Math.floor(body.x/16)-5; x<Math.ceil((body.x+body.w)/16)+4; x++) {
      if (!st.inBounds(x,y)) continue;
      const i=st.idx(x,y);
      if (st.isActive(x,y)) {
        const type=st.type[i], sheet=TILE_DEFS[type]?.vanilla?.sheet;
        ctx.nearbyInternal.add(type);
        if (sheet===172 || sheet===207) ctx.nearWater=true;
        if (sheet===355 || sheet===699) ctx.alchemyTable=true;
      }
      if (st.liquid[i]>200) {
        if (st.liquidType[i]===LIQUID_TYPE.WATER) ctx.nearWater=true;
        if (st.liquidType[i]===LIQUID_TYPE.LAVA) ctx.nearLava=true;
        if (st.liquidType[i]===LIQUID_TYPE.HONEY) ctx.nearHoney=true;
      }
    }
  }
  return ctx;
}

function members(r:VanillaRecipe, id:number) {
  const group = id>=1000000 ? id-1000000 : r.groups.find(g => RECIPE_GROUP_ITEMS[g]?.includes(id));
  return group===undefined ? [id] : RECIPE_GROUP_ITEMS[group] ?? [];
}

const blocked = (message:string):Choice => ({cost:Infinity, next:{kind:'blocked',message}});
const title = (vid:number) => itemName(invIndexOfVanilla(vid));
export const stationName = (sheet:number) => Lang.tileName(sheet) || title(stationItems.get(sheet)?.[0] ?? -1);
const stationOk = (tile:number, ctx:VanillaCraftCtx) => envOk({tile} as VanillaRecipe,ctx);

/** A carried station or a handcraftable bench variant avoids a long
 * return journey. Use the same recipe groups and environment as crafting. */
export function canProvideFieldStation(game:Game,body:Player,sheet:number) {
  refreshIndex();
  const owned=collectOwnedItems(body.inv);
  let ctx:VanillaCraftCtx|undefined;
  return (stationItems.get(sheet)??[]).some(vid=>(owned.get(vid)??0)>0 ||
    sheet===18 && recipeIndex.get(vid)?.some(r=>r.tile<0 &&
      r.items.every(q=>availableItemCountFor(r,q.id,owned)>=q.stack) &&
      envOk(r,ctx??=actorEnvironment(game,body))));
}

const actionIds=new WeakMap<VanillaRecipe,string>();
function recipeAction(r:VanillaRecipe) {
  let id=actionIds.get(r);
  if (!id) {
    // The extracted recipe's contents identify a candidate across mod registration order.
    id='craft:'+r.create+':'+JSON.stringify([r.createStack,r.tile,r.items.map(q=>[q.id,q.stack]),
      r.groups,!!r.water,!!r.lava,!!r.honey,!!r.graveyard,!!r.snow,!!r.torchGod,!!r.mechdusa,!!r.alchemy]);
    actionIds.set(r,id);
  }
  return id;
}
const envFields = [['water','nearWater'],['honey','nearHoney'],['lava','nearLava'],
  ['snow','zoneSnow'],['graveyard','zoneGraveyard'],['mechdusa','mechdusa'],['torchGod','torchGod']] as const;
function recipeEvidence(r:VanillaRecipe, owned:Map<number,number>, ctx:VanillaCraftCtx) {
  const facts:Record<string,Fact>={}, guards:Atom[]=[];
  for (const q of r.items) {
    const group=q.id>=1000000 ? q.id-1000000 : r.groups.find(g=>RECIPE_GROUP_ITEMS[g]?.includes(q.id));
    const key=group===undefined?'item:'+q.id:'group:'+group;
    facts[key]=availableItemCountFor(r,q.id,owned);
    guards.push({key,op:'gte',value:q.stack});
  }
  function flag(key:string, current:boolean) {
    facts[key]=current;
    guards.push({key,op:'eq',value:true});
  }
  if (r.tile>=0) flag('station:'+r.tile,stationOk(r.tile,ctx));
  for (const [requirement,field] of envFields) if (r[requirement]) flag('env:'+field,!!ctx[field]);
  return {action:recipeAction(r),facts,guards};
}

// Reversible conversions (wood ↔ platforms, ore ↔ bricks) cannot provide raw material out of thin air.
const naturalMaterials = new Set([2,3,9,11,12,13,14,23,150,169,173,174,331,223,5,60,2887,4564,699,700,701,702]);
// WorldGen places Hellforges in ruined Underworld houses. The mined object has
// no crafting recipe; its upgraded station equivalents remain valid if already held.
const naturalStations=new Map([[77,'Biomes.TheUnderworld']]);
// WorldGen selects one ore sheet per pre-hardmode tier (World.oreTiersPH).
const oreTiers=new Map<number,[keyof Game['world']['oreTiersPH'],number]>([
  [12,['copper',7]],[699,['copper',166]],[11,['iron',6]],[700,['iron',167]],
  [14,['silver',9]],[701,['silver',168]],[13,['gold',8]],[702,['gold',169]],
]);
const miningRequirements=new Map<number,number>();
for(const tile of TILE_DEFS) {
  if(!tile || tile.framed || typeof tile.drop!=='number' || !(tile.pick>0)) continue;
  miningRequirements.set(tile.drop,Math.min(miningRequirements.get(tile.drop)??Infinity,tile.pick));
}
type StationLookup=(tile:number)=>boolean|number;
/** Boolean lookups retain registration order. A witnessed distance chooses
 * the closest usable substitute for the same recipe station. */
export function nearestRecipeStation(tile:number,lookup:StationLookup){
  let best:{tile:number;distance:number}|undefined;
  for(const candidate of stationSatisfierTiles(tile)){
    const value=lookup(candidate);
    if(value!==true && !(typeof value==='number' && Number.isFinite(value) && value>=0))continue;
    const distance=value===true?Infinity:value;
    if(!best || distance<best.distance)best={tile:candidate,distance};
  }
  return best;
}
function planner(game:Game, body:Player, knownStation:StationLookup) {
  refreshIndex();
  const owned=collectOwnedItems(body.inv), ctx=actorEnvironment(game,body);
  let scanned=false;
  const seenStations=new Map<number,number|undefined>();
  let visibleSand:number|null|undefined;
  function knows(tile:number) {
    if (!seenStations.has(tile)) seenStations.set(tile,nearestRecipeStation(tile,knownStation)?.tile);
    return seenStations.get(tile);
  }
  function environment(r:VanillaRecipe) {
    if ((r.snow || r.graveyard) && !scanned) {
      const scene=scanScene(game.world,body.cx,body.cy,0);
      ctx.zoneSnow=scene.zoneSnow; ctx.zoneGraveyard=scene.zoneGraveyard; scanned=true;
    }
    return envOk({...r,tile:-1},ctx);
  }
  const own = (vid:number) => owned.get(vid) ?? 0;
  function foreignOre(vid:number) {
    const tier=oreTiers.get(vid), world=game.world;
    if(!tier || world.seedFlags.drunkWorld) return false;
    const generated=world.oreTiersPH?.[tier[0]]??-1;
    return generated>=0 && generated!==tier[1];
  }
  let outdoors:boolean|undefined;
  function preferFieldWork(current:Next, alternative:Next) {
    if(current.kind!=='acquire' || alternative.kind!=='acquire' || !game.world.clock?.isDay ||
        mineralDepth(ITEM_DEFS[current.itemId]?.vid??-1,game.world)===undefined) return false;
    if(!(outdoors??=openSurface(game,body))) return false;
    return findDropSources(alternative.itemId).some(s=>s.habitats.includes('Biomes.Surface') &&
      s.habitats.includes('Times.DayTime') && !s.conditions.length);
  }
  const learnedSources=new Map<number,string[]>();
  function methodsFor(vid:number) {
    if (!learnedSources.has(vid)) {
      // A pickup is executable only while a drop is present. The actor checks live
      // drops before planning; an earlier pickup cannot supply a missing ingredient.
      const methods=skillMemory(body).producers('item:'+vid).filter(row=>!row.action.startsWith('craft:') &&
        !row.guards.some(g=>g.key==='visibleDrop') && row.score>0);
      learnedSources.set(vid,[...new Set(methods.map(row=>row.action))]);
    }
    return learnedSources.get(vid)!;
  }
  function source(vid:number, count:number):Choice {
    const itemId=invIndexOfVanilla(vid);
    if (itemId<0) return blocked('配方材料尚未注册');
    const drop=findDropSources(itemId).find(s=>availableDifficulty(s,game.world.isMaster?2:game.world.isExpert?1:0));
    const methods=methodsFor(vid);
    const cost=naturalMaterials.has(vid) ? 10+(foreignOre(vid)?100:0) : drop ? 20+count/Math.max(0.001,drop.yieldPerKill) : 10000;
    return {cost:Math.min(cost,methods.length ? 20 : Infinity)+count,
      next:{kind:'acquire',itemId,quantity:count,...(methods.length ? {methods} : {}),message:'寻找'+title(vid)+' × '+count}};
  }
  function decide(vid:number, needed:number, path:Set<number>, depth:number, requireRecipe:boolean):Choice {
    const choice=plan(vid,needed,path,depth,requireRecipe);
    if(choice.next.kind==='acquire' || choice.next.kind==='searchStation'){
      choice.next={...choice.next,wanted:[[invIndexOfVanilla(vid),needed],...(choice.next.wanted??[])]};
    }
    return choice;
  }
  function plan(vid:number, needed:number, path:Set<number>, depth:number, requireRecipe:boolean):Choice {
    if (path.has(vid)) return blocked('配方依赖形成循环');
    const required=miningRequirements.get(vid)??0;
    if(!requireRecipe && required>0 && naturalMaterials.has(vid) && (bestTool(body.inv,'pick')?.power??0)<required) {
      // Prefer an already funded tool, otherwise the lowest craftable tier in this world.
      // Nightmare/Deathbringer use different world evils; stock of the other one still counts.
      const picks=[...recipeIndex.keys()].filter(id=>!path.has(id) && (itemFuncOfVid(id)?.pick??0)>=required)
        .map(id=>{
          const recipes=recipeIndex.get(id)!;
          const gap=Math.min(...recipes.map(r=>r.items.reduce((n,q)=>n+Math.max(0,q.stack-availableItemCountFor(r,q.id,owned)),0)));
          const importedBars=recipes.every(r=>r.items.some(q=>{
            const bar=barsFromOre.get(q.id);
            return bar && foreignOre(bar.ore) && own(q.id)+Math.floor(own(bar.ore)/bar.perBar)<q.stack;
          }));
          const foreign=importedBars || (id===103 && game.world.crimson || id===798 && !game.world.crimson);
          const fieldSupplied=recipes.some(r=>r.items.every(q=>availableItemCountFor(r,q.id,owned)>=q.stack ||
            members(r,q.id).some(vid=>naturalMaterials.has(vid) || barsFromOre.has(vid))));
          return {id,score:gap===0?0:(itemFuncOfVid(id)?.pick??0)+(foreign?100:0)+(fieldSupplied?0:12),gap};
        }).sort((a,b)=>a.score-b.score || a.gap-b.gap);
      if(picks.length && depth<7) {
        const tool=picks[0].id, picked=decide(tool,1,new Set(path).add(vid),depth+1,true);
        if(Number.isFinite(picked.cost)) {
          if(picked.next.kind!=='make') picked.next={...picked.next,message:'采集'+title(vid)+'需要 '+required+'% 镐力，先准备'+title(tool)+'。'+picked.next.message};
          return picked;
        }
      }
    }
    const recipes=recipeIndex.get(vid);
    if (!recipes?.length) return requireRecipe ? blocked('没有可用的制作配方') : source(vid,needed);
    if (depth>7) return requireRecipe ? blocked('配方依赖层数过深') : source(vid,needed);
    const visiting=new Set(path).add(vid);
    let best = !requireRecipe && (naturalMaterials.has(vid) || methodsFor(vid).length || findDropSources(invIndexOfVanilla(vid)).length)
      ? source(vid,needed) : blocked('当前环境不满足配方要求');
    // Score all recipes by their immediately missing ingredients/station first. Expand only
    // the best candidates to keep conversion-heavy materials from dominating a simulation tick.
    const score=(r:VanillaRecipe) => r.items.reduce((n,q) => n+Math.max(0,q.stack-availableItemCountFor(r,q.id,owned)),0)
      + (r.tile>=0 && !stationOk(r.tile,ctx) ? knows(r.tile)!==undefined ? 1 : 8 : 0);
    // Owned inputs are not free when an ancestor needs to grow that same
    // supply. Otherwise a single wood becomes two platforms and back every
    // time the planner is called, without supplying another arrow batch.
    const candidates=recipes.filter(r=>environment(r) &&
      !r.items.some(q=>members(r,q.id).some(member=>visiting.has(member)))).map(r=>{
      const gap=score(r);
      let rank=0;
      if (gap===0 && recipes.length>1) {
        const evidence=recipeEvidence(r,owned,ctx);
        const out=invIndexOfVanilla(r.create), capKey='fits:'+r.create+'x'+r.createStack;
        // A spare general slot guarantees space. A full bag might still free a slot
        // on debit. Leave capacity unknown until the transaction actually tries it.
        if (body.inv.slots.slice(0,50).some(s=>!s || s.id===out && s.stack+r.createStack<=ITEM_DEFS[out].maxStack)) {
          evidence.facts[capKey]=true;
        }
        const memory=skillMemory(body);
        const known=memory.producers('item:'+r.create,evidence.facts).find(row=>row.action===evidence.action);
        const past=memory.rank(evidence.action,evidence.facts);
        rank=known ? (known.score+past)/2 : past;
      }
      return {r,score:gap,rank};
    }).sort((a,b)=>a.score-b.score || b.rank-a.rank);
    // With an empty stash, collect a natural material directly rather than recursively building its converters.
    if (!requireRecipe && naturalMaterials.has(vid) && candidates[0]?.score!==0) return best;
    for (const {r} of candidates.slice(0,8)) {
      const batches=Math.ceil(needed/r.createStack);
      let cost=1, next:Next|undefined;
      const needsStation=r.tile>=0 && !stationOk(r.tile,ctx);
      if (needsStation) {
        const message='前往'+stationName(r.tile);
        const remembered=knows(r.tile);
        if (remembered!==undefined) { cost+=2; next={kind:'station',tile:remembered,message}; }
        else {
          const placers=[...stationSatisfierTiles(r.tile)].flatMap(t=>stationItems.get(t) ?? []);
          const held=placers.find(v=>own(v)>0);
          if (held!==undefined) {
            cost+=3; next={kind:'place',itemId:invIndexOfVanilla(held),tile:vanillaItemCreateTile(held),message:'放置'+title(held)};
          } else {
            // Account for workbench variants using the materials actually on hand.
            const buildable=placers.filter(v=>!visiting.has(v) && recipeIndex.has(v)).sort((a,b)=>
              Math.min(...recipeIndex.get(a)!.map(score))-Math.min(...recipeIndex.get(b)!.map(score)));
            const habitat=r.tile===26 ? (game.world.crimson?'Biomes.TheCrimson':'Biomes.TheCorruption') : naturalStations.get(r.tile);
            let station:Choice=habitat ? {cost:35,next:{kind:'searchStation',tile:r.tile,habitat,message:'前往'+habitatLabel(habitat)+'寻找'+stationName(r.tile)}} :
              blocked('附近没有'+stationName(r.tile));
            for (const candidate of buildable.slice(0,2)) {
              const pick=decide(candidate,1,visiting,depth+1,true);
              if (pick.cost<station.cost) station=pick;
            }
            if (!Number.isFinite(station.cost)) {
              if (!Number.isFinite(best.cost)) best=blocked('附近没有发现可用的'+stationName(r.tile));
              continue;
            }
            cost+=station.cost+3; next=station.next;
          }
        }
      }
      const canCraftNow=!needsStation && r.items.every(q=>availableItemCountFor(r,q.id,owned)>=q.stack);
      let allHere=true;
      for (const req of r.items) {
        const have=availableItemCountFor(r,req.id,owned);
        // Keep the shopping list stable across a station's reach boundary.
        // Spend a ready batch immediately when the actor can actually craft.
        if (canCraftNow || have>=req.stack*batches) continue;
        allHere=false;
        let choice=blocked('材料组没有已注册物品');
        if(r.groups.includes(27) && RECIPE_GROUP_ITEMS[27]?.includes(req.id)) {
          if(visibleSand===undefined) visibleSand=nearestVisibleSand(game,body)??null;
          if(visibleSand!==null) choice={...source(visibleSand,req.stack*batches-have),cost:4+req.stack*batches-have};
        }
        for (const member of members(r,req.id)) {
          const missing=req.stack*batches-have;
          const pick=decide(member,missing,visiting,depth+1,false);
          if (pick.cost<choice.cost) choice=pick;
        }
        // Fetch the ingredients before walking to a remembered station. Otherwise the
        // actor repeatedly leaves the resource as soon as it walks out of station range.
        if (!next || next.kind==='station' || next.kind==='searchStation' || preferFieldWork(next,choice.next)) next=choice.next;
        cost+=choice.cost;
      }
      if (!allHere && !Number.isFinite(cost)) continue;
      if (cost<best.cost) best={cost,recipe:r,next:next ?? {kind:'make',recipe:r}};
      if (best.cost===1) break;
    }
    return best;
  }
  return {ctx,owned, decide:(vid:number,needed:number,requireRecipe=true)=>decide(vid,needed,new Set(),0,requireRecipe)};
}

export function stepCompanionCraft(game:Game, body:Player, itemId:number, targetCount:number,
  knownStation:StationLookup=()=>false, requireRecipe=true, reserve?:(itemId:number)=>number):CraftDecision {
  const vid=ITEM_DEFS[itemId]?.vid;
  if (vid===undefined || !Number.isSafeInteger(targetCount) || targetCount<=0) return {kind:'blocked',message:'制作目标无效'};
  const need=targetCount-body.inv.countOf(itemId);
  if (need<=0) return {kind:'done',message:'已备好'+itemName(itemId)};
  const p=planner(game,body,knownStation);
  const {next}=p.decide(vid,need,requireRecipe);
  if (next.kind!=='make') return next;
  return makeRecipe(body,next.recipe,1,p.ctx,p.owned,reserve);
}

function inventoryAfterDebit(body:Player,r:VanillaRecipe,batches:number,alchemyTable=false){
  const staged=new Inventory();
  staged.slots=body.inv.slots.map(s=>s && {...s});
  return consumeMaterials(staged,r,batches,alchemyTable)===batches ? staged : undefined;
}

function makeRecipe(body:Player,r:VanillaRecipe,batches:number,ctx:VanillaCraftCtx,owned:Map<number,number>,
  reserve?:(itemId:number)=>number):CraftDecision {
  const out=invIndexOfVanilla(r.create);
  // Stage both debit and output on a private slot snapshot. Full bags and failed debits
  // leave the live inventory intact. No await or game callback splits the commit.
  const evidence=recipeEvidence(r,owned,ctx);
  const capacity=(value:boolean):Atom=>({key:'fits:'+r.create+'x'+r.createStack,op:'eq',value});
  const staged=envOk(r,ctx) && inventoryAfterDebit(body,r,batches,ctx.alchemyTable);
  if (!staged) {
    return {kind:'blocked',message:'材料或制作环境已变化'};
  }
  const effects:Effect[]=[{key:'item:'+r.create,op:'delta',value:r.createStack*batches}];
  for (const vid of new Set(r.items.flatMap(q=>members(r,q.id)))) {
    const id=invIndexOfVanilla(vid);
    const used=body.inv.countOf(id)-staged.countOf(id);
    if(used>0 && reserve && staged.countOf(id)<reserve(id))
      return {kind:'blocked',reservedConflict:true,message:'所需材料须为原委托保留'};
    if (used>0) effects.push({key:'item:'+vid,op:'delta',value:-used});
  }
  for(let i=0;i<batches;i++){
    const prefix=r.createStack===1 ? rollNaturalPrefixForVid(r.create,isPrefixableAccessory(out),Math.random) || undefined : undefined;
    if (staged.add(out,r.createStack,prefix,undefined,true)) {
      if(batches===1)skillMemory(body).record(evidence.action,[...evidence.guards,capacity(false)],[{key:'outcome',op:'set',value:'bag-full'}],false);
      return {kind:'blocked',message:'背包装不下成品'};
    }
  }
  body.inv.slots.splice(0,body.inv.slots.length,...staged.slots);
  if(batches===1)skillMemory(body).record(evidence.action,[...evidence.guards,capacity(true)],effects,true);
  return {kind:'progress',message:'已制作'+title(r.create)+' × '+r.createStack*batches};
}

export interface FieldArmorOption {
  itemId:number;
  gain:number;
  stations:number[];
  distantStations:number[];
  materials:{itemId:number;quantity:number}[];
  crafts:number;
}

/** Price a complete upgrade using only the actual bag, worn item and seen
 * stations. No recipe is run and no stock is changed while proposing it. */
export function fieldArmorOptions(game:Game,body:Player,order:number,reserved:ReadonlySet<number>,
  knownStation:(tile:number)=>boolean,allowSmelting=true):FieldArmorOption[] {
  refreshIndex();
  const ctx=actorEnvironment(game,body),owned=collectOwnedItems(body.inv);
  const protects=(vid:number)=>{const id=invIndexOfVanilla(vid);return id===order || reserved.has(id);};
  const usable=(r:VanillaRecipe)=>envOk({...r,tile:-1},ctx) &&
    (r.tile<0 || stationOk(r.tile,ctx) || [...stationSatisfierTiles(r.tile)].some(knownStation));
  // Follow the same group membership and member order as consumeMaterials.
  const take=(stock:Map<number,number>,recipe:VanillaRecipe,id:number,needed:number)=>{
    for(const vid of members(recipe,id)){
      const amount=Math.min(needed,stock.get(vid)??0);
      if(!amount)continue;
      if(protects(vid))return Infinity;
      stock.set(vid,(stock.get(vid)??0)-amount);needed-=amount;
      if(!needed)break;
    }
    return needed;
  };
  const options=new Map<number,FieldArmorOption>();
  let route:ReturnType<typeof planner>|undefined;
  for(const r of armorRecipes){
    const itemId=invIndexOfVanilla(r.create);
    const worn=body.inv.armor[armorSlotIndexOfInternal(itemId)];
    const gain=(statOfInternal(itemId)?.def??0)-(worn?(statOfInternal(worn.id)?.def??0):0);
    if(gain<=0 || itemId===order || (owned.get(r.create)??0)>0 || !usable(r))continue;
    let stock=new Map(owned),crafts=1,ready=true;
    const stations=new Set<number>();
    for(const q of r.items){
      const missing=take(stock,r,q.id,q.stack);
      if(!missing)continue;
      if(!Number.isFinite(missing) || !allowSmelting || protects(q.id)){ready=false;break;}
      const smelts=smeltingRecipes.get(q.id);
      let supplied=false;
      for(const smelt of smelts??[]){
        if(!usable(smelt))continue;
        const trial=new Map(stock),batches=Math.ceil(missing/smelt.createStack);
        if(smelt.items.some(m=>take(trial,smelt,m.id,m.stack*batches)>0))continue;
        stock=trial;crafts+=batches;stations.add(smelt.tile);supplied=true;break;
      }
      if(!supplied){ready=false;break;}
    }
    if(!ready)continue;
    // The ordinary executor selects one native recipe for the result. An
    // alternative using a protected material cannot be silently substituted.
    if((recipeIndex.get(r.create)?.length??0)>1 &&
      (route??=planner(game,body,knownStation)).decide(r.create,1).recipe!==r)continue;
    if(r.tile>=0)stations.add(r.tile);
    const materials=Array.from(owned,([vid,count])=>({itemId:invIndexOfVanilla(vid),quantity:count-(stock.get(vid)??0)}))
      .filter(m=>m.quantity>0);
    const old=options.get(itemId);
    if(!old || crafts<old.crafts)options.set(itemId,{itemId,gain,stations:[...stations],
      distantStations:[...stations].filter(sheet=>!stationOk(sheet,ctx)),materials,crafts});
  }
  return [...options.values()].sort((a,b)=>b.gain-a.gain || a.crafts-b.crafts || a.itemId-b.itemId);
}

// Choose upgrades that the traveller can finish from stock at the stations
// within reach. Keep the order's materials and a reserve for portable tools.
export function affordableFieldArmor(game:Game,body:Player,order:number,allowSmelting=false,reserved:ReadonlySet<number>=new Set(),knownWorkshop=false) {
  refreshIndex();
  const ctx=actorEnvironment(game,body),owned=collectOwnedItems(body.inv);
  const renewable=new Set([...(RECIPE_GROUP_ITEMS[25]??[9]),276]);
  let chosen:number|undefined,best=0;
  for(const r of VANILLA_RECIPES){
    if(r.items.length!==1 || (r.tile!==18 && !(allowSmelting && r.tile===16)))continue;
    const ingredient=r.items[0].id,bar=barsFromOre.get(ingredient);
    if(r.tile===18?!renewable.has(ingredient):!bar)continue;
    if(reserved.has(invIndexOfVanilla(ingredient)) || bar && reserved.has(invIndexOfVanilla(bar.ore)))continue;
    const id=invIndexOfVanilla(r.create),slot=armorSlotIndexOfInternal(id);
    if(slot<0 || id===order || !(envOk(r,ctx) || knownWorkshop && r.tile===16))continue;
    const worn=body.inv.armor[slot];
    const gain=(statOfInternal(id)?.def??0)-(worn?(statOfInternal(worn.id)?.def??0):0);
    const cost=r.items[0].stack;
    if(gain<=0 || gain/cost<=best)continue;
    let stock=availableItemCountFor(r,ingredient,owned);
    if(bar && recipeIndex.get(ingredient)?.some(recipe=>recipe.tile===17 && (knownWorkshop || envOk(recipe,ctx)))){
      stock+=Math.floor((owned.get(bar.ore)??0)/bar.perBar);
    }
    const reserve=bar ? ([22,704].includes(ingredient)?10:0) : 8;
    if(stock<cost+reserve)continue;
    best=gain/cost;chosen=id;
  }
  return chosen;
}

export function affordableWoodBow(game:Game,body:Player,reserved:ReadonlySet<number>,spareWood:number) {
  const previous=strongestFieldBow(body.inv);
  if(!previous)return;
  const stock=collectOwnedItems(body.inv);
  const wood=(RECIPE_GROUP_ITEMS[25]??[]).reduce((sum,id)=>sum+(stock.get(id)??0),0);
  let best=previous,ctx:VanillaCraftCtx|undefined;
  for(const r of woodBowRecipes){
    const item=r.items[0];
    if(fieldBowPower(r.create)<=fieldBowPower(best) || wood-item.stack<spareWood ||
      reserved.has(invIndexOfVanilla(item.id)) || reserved.has(invIndexOfVanilla(r.create)) ||
      availableItemCountFor(r,item.id,stock)<item.stack || !envOk(r,ctx??=actorEnvironment(game,body)))continue;
    best=r.create;
  }
  if(best!==previous)return invIndexOfVanilla(best);
}

export function affordableOreBow(body:Player,order:number) {
  refreshIndex();
  const previous=strongestFieldBow(body.inv);
  if(!previous)return;
  const stock=collectOwnedItems(body.inv);
  let best=previous;
  for(const vid of fieldBows){
    if(invIndexOfVanilla(vid)===order || fieldBowPower(vid)<=fieldBowPower(best))continue;
    const recipe=recipeIndex.get(vid)?.find(r=>r.tile===16 && r.items.length===1);
    const material=recipe?.items[0],bar=material && barsFromOre.get(material.id);
    if(!material || !bar)continue;
    const amount=(stock.get(material.id)??0)+Math.floor((stock.get(bar.ore)??0)/bar.perBar);
    if(amount>=material.stack+([22,704].includes(material.id)?10:0))best=vid;
  }
  if(best!==previous)return invIndexOfVanilla(best);
}

export function describeCompanionRecipe(game:Game,body:Player,itemId:number,quantity=1):string {
  const vid=ITEM_DEFS[itemId]?.vid;
  if (vid===undefined || !Number.isSafeInteger(quantity) || quantity<=0) return '制作目标无效';
  const p=planner(game,body,()=>false), pick=p.decide(vid,quantity);
  const r=pick.recipe ?? recipeIndex.get(vid)?.[0];
  if (!r) return itemName(itemId)+'没有已登记的制作配方';
  const batches=Math.ceil(quantity/r.createStack);
  const needs=r.items.map(q=>{
    const have=availableItemCountFor(r,q.id,p.owned);
    const group=members(r,q.id);
    const missing=Math.max(0,q.stack*batches-have);
    return title(group[0])+(group.length>1?'（同组可替代）':'')+' × '+q.stack*batches+(missing?'，还缺 '+missing:'，已齐');
  });
  const conditions=[r.water&&'水源',r.honey&&'蜂蜜',r.lava&&'岩浆',r.snow&&'雪地',r.graveyard&&'墓地',r.mechdusa&&'特殊世界',r.torchGod&&'火把神恩宠'].filter(Boolean);
  return itemName(itemId)+'每次制作 '+r.createStack+' 个。'+(r.tile<0?'徒手':stationName(r.tile))+
    (conditions.length?'，需要'+conditions.join('、'):'')+'。材料为'+needs.join('；')+'。';
}

// Read-only projection for the task window. Quantities come from the same
// recipe groups, live inventory and nearby station rules the planner uses.
export function pendingCraftWork(game:Game,body:Player,id:number,quantity:number,known:(tile:number)=>boolean):string[] {
  const vid=ITEM_DEFS[id]?.vid;
  if(vid===undefined) return [];
  const missing=Math.max(0,quantity-body.inv.countOf(id));
  if(!missing) return [];
  const p=planner(game,body,known), selected=p.decide(vid,missing);
  const r=selected.recipe ?? recipeIndex.get(vid)?.[0];
  if(!r) return ['取得'+itemName(id)+' × '+missing];
  const runs=Math.ceil(missing/r.createStack), rows:string[]=[];
  for(const ingredient of r.items) {
    const choices=members(r,ingredient.id), need=ingredient.stack*runs;
    const have=availableItemCountFor(r,ingredient.id,p.owned), deficit=need-have;
    if(deficit<=0) continue;
    const name=title(choices[0])+(choices.length>1?'（可用同组材料）':'');
    let text='备齐'+name+'　'+have+' / '+need;
    if(choices.length===1 && !naturalMaterials.has(choices[0])) {
      const sub=p.decide(choices[0],deficit).recipe;
      if(sub && sub.items.length) {
        const batches=Math.ceil(deficit/sub.createStack);
        const work=sub.items.map(q=>{
          const remaining=q.stack*batches-availableItemCountFor(sub,q.id,p.owned);
          return remaining>0?title(members(sub,q.id)[0])+' × '+remaining:'';
        }).filter(Boolean);
        if(work.length) text+='（'+(sub.tile<0?'徒手':stationName(sub.tile))+'制作，还缺'+work.join('、')+'）';
      }
    }
    rows.push(text);
  }
  if(r.tile>=0 && !stationOk(r.tile,p.ctx)) rows.push('到'+stationName(r.tile)+'旁制作');
  rows.push('制作'+itemName(id)+' × '+(runs*r.createStack));
  return rows;
}

export function chooseCompanionSword(game:Game,body:Player):number {
  const p=planner(game,body,()=>false);
  const swords=[...recipeIndex.keys()].filter(vid=>{
    const name=ITEM_NAME_BY_ID[vid] ?? '';
    return /(?:sword$|^BladeofGrass$|^LightsBane$|NightsEdge$|Excalibur$|^TerraBlade$|^BloodButcherer$|^Zenith$)/i.test(name) && !!itemCombat(vid)?.melee;
  });
  // Rank by steps that the actor can actually finish. In particular, ore in a bag at a
  // furnace can supply metal bars. Comparing only the direct ingredients overlooks it.
  const intermediateReady=(vid:number) => {
    let count=0;
    for (const r of recipeIndex.get(vid) ?? []) {
      if (!envOk(r,p.ctx) || !r.items.length) continue;
      const runs=Math.min(...r.items.map(q=>Math.floor(availableItemCountFor(r,q.id,p.owned)/q.stack)));
      count=Math.max(count,runs*r.createStack);
    }
    return count;
  };
  const rank=(vid:number) => Math.min(...recipeIndex.get(vid)!.map(r=>{
    if (!envOk({...r,tile:-1},p.ctx)) return Infinity;
    let cost=stationOk(r.tile,p.ctx)?0:r.tile===18?10:60;
    for (const q of r.items) {
      const missing=q.stack-availableItemCountFor(r,q.id,p.owned);
      if (missing<=0) continue;
      const alternatives=members(r,q.id);
      if (alternatives.some(v=>intermediateReady(v)>=missing)) cost+=0.5;
      else cost+=missing*(alternatives.some(v=>naturalMaterials.has(v))?1:30);
    }
    return cost;
  }));
  const ordered=swords.map(vid=>({vid,rank:rank(vid),damage:itemCombat(vid)?.damage ?? 0}))
    .sort((a,b)=>a.rank-b.rank || b.damage-a.damage);
  return invIndexOfVanilla(ordered[0]?.vid ?? 24);
}

// "神器" is a player-facing category, not a vanilla ItemID. The thresholds are
// companion policy; damage, rarity, ingredients, yields and stations are game data.
export function isArtifactGoal(text:string) {
  return text==='@artifact' || /^(?:神器|神兵|强力武器|高阶武器|顶级武器|终极武器|传说级武器)$/.test(text.trim());
}
const rarityOf=(vid:number)=>variantRareOfVid(vid) ?? (rareData as Record<string,number>)[vid] ?? ITEM_DEFS[vid]?.rare ?? 0;
export function artifactStats(vid:number) {
  const stats=weaponStats(vid);
  return stats && stats.rare>=5 && stats.damage>=50 ? stats : undefined;
}
function weaponStats(vid:number) {
  const def=ITEM_DEFS[vid], combat=itemCombat(vid), f=itemFuncOfVid(vid);
  if (!def || !combat || (combat.damage ?? 0)<=0 ||
      !(combat.melee || combat.ranged || combat.magic || combat.summon) || combat.consumable ||
      def.tool && ['axe','pick','hammer'].includes(def.tool.type) || def.axePower || /(?:Hamaxe|Pickaxe)$|^LunarHamaxe/.test(ITEM_NAME_BY_ID[vid]??'') ||
      f?.consumable || f?.axe || f?.pick || f?.hammer || f?.fishingPole || combat.ammo || def.ammoId) return;
  return {rare:rarityOf(vid),damage:combat.damage!};
}

/** A request to make something now uses only the companion's bag and current
 * crafting reach (Recipe.cs:289-325). It must select the very recipe debited. */
export function readyWeaponOffer(game:Game,body:Player,quantity:number) {
  const owned=collectOwnedItems(body.inv), ctx=actorEnvironment(game,body);
  const freeSlots=body.inv.slots.slice(0,BAG_SIZE).filter(slot=>!slot).length;
  let best:VanillaRecipe|undefined, power=0, rarity=-Infinity;
  let missingStation:VanillaRecipe|undefined, stationPower=0, scanned=false, bagFull=false;
  for(const r of VANILLA_RECIPES){
    if(craftableCount(r,owned)*r.createStack<quantity)continue;
    const stats=weaponStats(r.create);
    if(!stats)continue;
    if(!scanned && (r.snow || r.graveyard)){
      const scene=scanScene(game.world,body.cx,body.cy,0);
      ctx.zoneSnow=scene.zoneSnow;ctx.zoneGraveyard=scene.zoneGraveyard;scanned=true;
    }
    if(!envOk(r,ctx)){
      if(r.tile>=0 && stats.damage>stationPower && envOk({...r,tile:-1},ctx)){
        missingStation=r;stationPower=stats.damage;
      }
      continue;
    }
    if(stats.damage>power || stats.damage===power && stats.rare>rarity){
      const batches=Math.ceil(quantity/r.createStack);
      const produced=batches*r.createStack;
      if(freeSlots<produced){
        const staged=inventoryAfterDebit(body,r,batches);
        if(!staged || staged.add(invIndexOfVanilla(r.create),produced,undefined,undefined,true)){
          bagFull=true;continue;
        }
      }
      best=r;power=stats.damage;rarity=stats.rare;
    }
  }
  let message:string;
  if(best)message='我现在能做的武器里，'+title(best.create)+'的基础伤害最高（'+power+'）。';
  else if(bagFull)message='材料和制作站都齐了，但我的背包装不下这批武器。先帮我腾点位置吧。';
  else if(missingStation)message='我有做'+title(missingStation.create)+'的材料，还需要站在'+stationName(missingStation.tile)+'旁边。';
  else {
    // Give a concrete starting point from the live wooden sword recipe.
    const starter=VANILLA_RECIPES.find(r=>r.create===24);
    const needs=starter?.items.flatMap(q=>{
      const gap=q.stack*Math.ceil(quantity/starter.createStack)-availableItemCountFor(starter,q.id,owned);
      return gap>0 ? [title(members(starter,q.id)[0])+' × '+gap] : [];
    })??[];
    if(starter && !stationOk(starter.tile,ctx))needs.push(stationName(starter.tile));
    message='用我手里的材料和附近的制作站，目前做不出'+quantity+'把武器。'+
      (starter && needs.length?'比如做'+title(starter.create)+'，还缺'+needs.join('、')+'。':'');
  }
  return {recipe:best,message,ctx,owned};
}

export function craftReadyWeapon(game:Game,body:Player,quantity:number) {
  const {recipe,message,ctx,owned}=readyWeaponOffer(game,body,quantity);
  if(!recipe)return {message};
  const result=makeRecipe(body,recipe,Math.ceil(quantity/recipe.createStack),ctx,owned);
  if(result.kind!=='progress')return {message:result.message};
  return {itemId:invIndexOfVanilla(recipe.create),message:message+result.message+'，这就给你送来。'};
}
export interface ArtifactGoal {
  itemId:number; description:string; recipe?:boolean; waitFor?:string;
  source?:'ground'|'hunt'; milestone?:{itemId:number; tile:number};
}
export function chooseCompanionArtifact(game:Game,body:Player,fixed?:number,knownStation:(tile:number)=>boolean=()=>false):ArtifactGoal {
  refreshIndex();
  const ctx=actorEnvironment(game,body), owned=collectOwnedItems(body.inv);
  const nearby=(tile:number)=>stationOk(tile,ctx) || [...stationSatisfierTiles(tile)].some(knownStation);
  const flags=game.world.flags;
  const availablePlacers=new Map<number,boolean>();
  function canProvideStation(tile:number) {
    if (!availablePlacers.has(tile)) {
      const placers=[...stationSatisfierTiles(tile)].flatMap(t=>stationItems.get(t)??[]);
      availablePlacers.set(tile,placers.some(vid=>(owned.get(vid)??0)>0 || (recipeIndex.get(vid)??[]).some(
        r=>envOk(r,ctx) && r.items.every(q=>availableItemCountFor(r,q.id,owned)>=q.stack))));
    }
    return availablePlacers.get(tile)!;
  }
  type Candidate={vid:number; recipe?:VanillaRecipe; group:number; effort:number; power:number; rare:number; waitFor?:string; source?:'ground'|'hunt'; observation?:string};
  const candidates:Candidate[]=[];
  for (const [vid,list] of recipeIndex) {
    if (fixed!==undefined && vid!==fixed) continue;
    const stats=artifactStats(vid);
    if (!stats) continue;
    for (const r of list) {
      const missing=r.items.filter(q=>availableItemCountFor(r,q.id,owned)<q.stack);
      const atStation=nearby(r.tile);
      const ready=missing.length===0 && atStation && envOk({...r,tile:-1},ctx);
      // A world flag informs acquisition. Imported materials and real workstations
      // can satisfy any recipe even before that world's own progress flag is set.
      const gates:string[]=[];
      if (!ready && !(missing.length===0 && canProvideStation(r.tile)) && !flags.hardMode && (r.tile===134 || r.tile===412))
        gates.push('进入困难模式以取得后期材料与工位');
      if (!ready && !atStation && r.tile===412 && !canProvideStation(r.tile) && !flags.downed_439)
        gates.push('从拜月教邪教徒处取得远古操纵机');
      if (!ready && missing.some(q=>q.id===1225) && !flags.downedMechBossAny &&
        !flags.downed_125 && !flags.downed_126 && !flags.downed_127 && !flags.downed_134)
        gates.push('击败机械 Boss 以取得神圣锭');
      const waitFor=gates.length?gates.join('、'):undefined;
      const effort=missing.reduce((sum,q)=>{
        const deficit=q.stack-availableItemCountFor(r,q.id,owned);
        const rarity=Math.max(0,rarityOf(q.id));
        return sum+(1+rarity*rarity)*deficit/q.stack;
      },atStation?0:2);
      candidates.push({vid,recipe:r,group:ready?0:missing.length===0?1:waitFor?4:3,effort,
        power:stats.damage,rare:stats.rare,waitFor});
    }
  }
  for (const slot of body.inv.slots) {
    if (!slot || fixed!==undefined && slot.id!==fixed) continue;
    const vid=ITEM_DEFS[slot.id]?.vid;
    const stats=vid===undefined?undefined:artifactStats(vid);
    if (stats && vid!==undefined) candidates.push({vid,group:2,effort:0,power:stats.damage,rare:stats.rare});
  }
  for(const sight of observedWeaponSources(game,body,id=>(fixed===undefined || id===fixed) && !!artifactStats(ITEM_DEFS[id]?.vid??0))) {
    const vid=ITEM_DEFS[sight.id].vid!, stats=artifactStats(vid)!;
    candidates.push({vid,group:sight.method==='ground'?0.5:2.5,effort:sight.effort,power:stats.damage,rare:stats.rare,
      source:sight.method,observation:sight.source});
  }
  candidates.sort((a,b)=>a.group-b.group || a.effort-b.effort || b.rare-a.rare || b.power-a.power || a.vid-b.vid);
  const best=candidates[0];
  if (!best) {
    // A previously selected dropped weapon may no longer be held after loading.
    if (fixed!==undefined && artifactStats(fixed)) return {itemId:fixed,description:'继续寻找'+itemName(fixed)+'的实际掉落来源。'};
    if (fixed!==undefined) return chooseCompanionArtifact(game,body,undefined,knownStation);
    return {itemId:0,description:'当前数据中没有满足稀有度与伤害要求的武器。'};
  }
  const itemId=invIndexOfVanilla(best.vid), r=best.recipe;
  const name=itemName(itemId)+'（基础伤害 '+best.power+'，稀有度 '+best.rare+'）';
  if (best.source) return {itemId,source:best.source,description:'我选了'+name+'。'+best.observation+'。'};
  if (!r) return {itemId,description:'我选了'+name+'，队友背包里已有成品。'};
  const materials=r.items.flatMap(q=>{
    const gap=Math.max(0,q.stack-availableItemCountFor(r,q.id,owned));
    return gap?[title(members(r,q.id)[0])+' × '+gap]:[];
  });
  const where=r.tile<0?'徒手':stationName(r.tile);
  const answer:ArtifactGoal={itemId,recipe:true,description:'我选了'+name+'。制作条件是'+where+
    (r.tile<0?'':nearby(r.tile)?'（已找到）':'（需就位）')+'，'+(materials.length?'还缺'+materials.join('、'):'材料已齐')+'。'};
  if (!best.waitFor) return answer;
  // Scout a prerequisite workstation from the selected station's actual placer
  // recipe. A pre-hardmode companion can build this prerequisite before waiting.
  answer.waitFor=best.waitFor;
  answer.description+='当前进度需要'+best.waitFor+'。';
  for (const placer of stationItems.get(r.tile)??[]) {
    const placementRecipes=recipeIndex.get(placer)??[];
    const early=placementRecipes.find(p=>p.tile>=0 && (p.tile===16 || p.tile===18 || p.tile===17));
    if (!early || nearby(early.tile)) continue;
    const eligible=(stationItems.get(early.tile)??[]).filter(v=>recipeIndex.has(v));
    const effort=(v:number)=>Math.min(...recipeIndex.get(v)!.map(p=>p.items.reduce((sum,q)=>sum+Math.max(0,q.stack-availableItemCountFor(p,q.id,owned)),0)));
    eligible.sort((a,b)=>Number(owned.has(b))-Number(owned.has(a)) || effort(a)-effort(b));
    if (eligible.length) {
      const id=invIndexOfVanilla(eligible[0]);
      answer.milestone={itemId:id,tile:early.tile};
      answer.description+='我先准备制作'+where+'要用的'+itemName(id)+'。';
      break;
    }
  }
  return answer;
}
