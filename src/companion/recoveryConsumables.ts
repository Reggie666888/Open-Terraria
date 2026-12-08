import type { Game } from '../core/Game';
import { ITEM_DEFS, vanillaItemCreateTile } from '../data/items';
import { TILE_BY_KEY, TILE_DEFS } from '../data/tiles';
import { itemFuncOfVid } from '../data/vanillaItemFunc';
import { invIndexOfVanilla, RECIPE_GROUP_ITEMS, stationSatisfierTiles, VANILLA_RECIPES, type VanillaRecipe } from '../data/vanillaRecipes';
import type { Player } from '../entities/Player';
import { Lang } from '../i18n/Lang';
import { BuffType, buffTypeByVanilla } from '../stats/Buffs';
import { LIQUID_TYPE } from '../world/TileStore';
import { itemName } from './supplies';
import { liquidInSight } from './liquidWork';

export interface RecoveryPotionContext {
  combat:boolean;
  order?:{itemId:number; quantity:number};
  wanted?:readonly (readonly [number,number])[];
}

const byProduct=new Map<number,VanillaRecipe[]>();
const recipePotions=new Set<number>();
let recipeCount=0;
let lastRecipe:VanillaRecipe|undefined;
function refreshRecipes(){
  const last=VANILLA_RECIPES[VANILLA_RECIPES.length-1];
  if(recipeCount!==VANILLA_RECIPES.length || lastRecipe!==last){
    byProduct.clear();recipePotions.clear();recipeCount=VANILLA_RECIPES.length;lastRecipe=last;
    for(const recipe of VANILLA_RECIPES){
      const rows=byProduct.get(recipe.create)??[];
      rows.push(recipe);byProduct.set(recipe.create,rows);
      const profile=itemFuncOfVid(recipe.create);
      if(profile?.consumable && profile.useStyle===9 && (profile.buffType || profile.healLife))recipePotions.add(recipe.create);
    }
  }
}
function recipesFor(vid:number){
  refreshRecipes();return byProduct.get(vid)??[];
}

/** Quantities in the active order and its recipe chain use inventory IDs. The
 * recipe table uses vanilla IDs, including its interchangeable ingredient groups. */
export function recoveryPotionReserve(body:Player,itemId:number,context:RecoveryPotionContext):number {
  const vid=ITEM_DEFS[itemId]?.vid;
  if(vid===undefined)return 0;
  const needs=new Map<number,number>();
  for(const [id,count] of context.wanted??[])needs.set(id,Math.max(count,needs.get(id)??0));
  if(context.order){
    const {itemId:target,quantity}=context.order;
    needs.set(target,Math.max(quantity,needs.get(target)??0));
  }
  let keep=needs.get(itemId)??0;
  for(const [target,quantity] of needs){
    const missing=quantity-body.inv.countOf(target);
    if(missing<=0)continue;
    const targetVid=ITEM_DEFS[target]?.vid;
    if(targetVid===undefined)continue;
    for(const recipe of recipesFor(targetVid)){
      let perBatch=0;
      for(const ingredient of recipe.items){
        const group=ingredient.id>=1000000 ? ingredient.id-1000000 :
          recipe.groups.find(group=>RECIPE_GROUP_ITEMS[group]?.includes(ingredient.id));
        if(ingredient.id===vid || (group!==undefined && RECIPE_GROUP_ITEMS[group]?.includes(vid)))perBatch+=ingredient.stack;
      }
      keep=Math.max(keep,perBatch*Math.ceil(missing/recipe.createStack));
    }
  }
  return keep;
}

function visibleLiquid(game:Game,body:Player,kind:LIQUID_TYPE):boolean {
  const st=game.world.store;
  const cx=Math.floor(body.cx/16),feet=Math.floor((body.y+body.h-1)/16);
  for(let y=feet-4;y<=feet+3;y++)for(let x=cx-5;x<=cx+5;x++){
    if(!st.inBounds(x,y))continue;
    const i=st.idx(x,y);
    if(st.liquid[i]>0 && st.liquidType[i]===kind && liquidInSight(st,body.cx,body.cy,x,y))return true;
  }
  return false;
}

function benefit(game:Game,body:Player,itemId:number,context:RecoveryPotionContext,recentDanger=false):string|undefined {
  const profile=itemFuncOfVid(ITEM_DEFS[itemId]?.vid??-1);
  if(!profile?.consumable || profile.useStyle!==9)return;
  const health=body.hp<body.maxHp?'生命为'+body.hp+'/'+body.maxHp:recentDanger?'近期受伤或倒地':undefined;
  if(profile.potion && profile.healLife && health)return health+'，可立即治疗';
  if(typeof profile.buffType!=='number')return;
  const buff=buffTypeByVanilla(profile.buffType);
  if(buff===BuffType.Regen && health)return health+'，可持续恢复生命';
  if(buff===BuffType.ObsidianSkin && (body.inLava || visibleLiquid(game,body,LIQUID_TYPE.LAVA)))return '身边有岩浆，可免受岩浆伤害';
  if(buff===BuffType.FlipperPotion && visibleLiquid(game,body,LIQUID_TYPE.WATER))return '附近有水，可在水中自由移动';
  if(buff===BuffType.Agility && (context.combat || body.inputX || body.inWater))return '正在移动或遇敌，可提高移动速度';
  if(context.combat || recentDanger){
    const danger=context.combat?'遇到敌人':'近期受伤或倒地';
    if(buff===BuffType.Ironskin)return danger+'，可提高防御';
    if(buff===BuffType.Endurance)return danger+'，可减少受到的伤害';
    if(buff===BuffType.Rage)return danger+'，可提高武器伤害';
  }
}

function optionFor(game:Game,body:Player,itemId:number,context:RecoveryPotionContext){
  const use=benefit(game,body,itemId,context);
  if(!use)return;
  const keep=recoveryPotionReserve(body,itemId,context);
  if(!game.canConsumeCompanionPotion(body,itemId,keep))return;
  return {id:'drink:'+ITEM_DEFS[itemId].vid,itemId,
    description:'饮用一瓶'+itemName(itemId)+'。'+use+'。背包有'+body.inv.countOf(itemId)+'瓶，委托需保留'+keep+'瓶。'};
}

export function observeRecoveryConsumables(game:Game,body:Player,context:RecoveryPotionContext){
  const unique=new Set(body.inv.slots.flatMap(slot=>slot && slot.stack>0?[slot.id]:[]));
  return [...unique].flatMap(id=>optionFor(game,body,id,context)??[]);
}

export function canUseRecoveryConsumable(game:Game,body:Player,itemId:number,context:RecoveryPotionContext):boolean {
  return !!optionFor(game,body,itemId,context);
}

export function executeRecoveryConsumable(game:Game,body:Player,itemId:number,context:RecoveryPotionContext):boolean {
  if(!benefit(game,body,itemId,context))return false;
  return game.consumeCompanionPotion(body,itemId,recoveryPotionReserve(body,itemId,context));
}

export interface RecoveryPotionKnowledge {
  recentlyHurt:boolean;
  recentDefeats:number;
  knownStation:(sheet:number)=>boolean;
  knownSource:(itemId:number)=>boolean;
}

/** Only the actor's nearby native station reach, registered stations and
 * observed sources count. A recipe in the book alone provides no ingredients. */
export function observeRecoveryPotionRecipes(game:Game,body:Player,context:RecoveryPotionContext,knowledge:RecoveryPotionKnowledge){
  if(game.net?.active || body.dead || body.hp<=0)return [];
  refreshRecipes();
  const st=game.world.store,near=new Set<number>(),liquids=new Set<number>();
  for(let y=Math.floor(body.y/16)-3;y<Math.ceil((body.y+body.h)/16)+2;y++){
    for(let x=Math.floor(body.x/16)-5;x<Math.ceil((body.x+body.w)/16)+4;x++){
      if(!st.inBounds(x,y))continue;
      const i=st.idx(x,y),sheet=st.hasTile(x,y)?TILE_DEFS[st.get(x,y)]?.vanilla?.sheet:undefined;
      if(sheet!==undefined)near.add(sheet);
      if(st.liquid[i]>200 && liquidInSight(st,body.cx,body.cy,x,y))liquids.add(st.liquidType[i]);
    }
  }
  const reserves=new Map<number,number>();
  const keep=(id:number)=>{
    if(!reserves.has(id))reserves.set(id,recoveryPotionReserve(body,id,context));
    return reserves.get(id)!;
  };
  function stationFor(tile:number):'placed'|number|undefined {
    if(tile<0)return 'placed';
    const sheets=stationSatisfierTiles(tile);
    if([...sheets].some(sheet=>near.has(sheet)||knowledge.knownStation(sheet)))return 'placed';
    for(const slot of body.inv.slots){
      if(!slot)continue;
      const def=ITEM_DEFS[slot.id],sheet=def?.tile?TILE_DEFS[TILE_BY_KEY[def.tile]]?.vanilla?.sheet:undefined;
      if(sheets.has(sheet??vanillaItemCreateTile(def?.vid??-1)) && body.inv.countOf(slot.id)>keep(slot.id))return slot.id;
    }
  }
  function environment(recipe:VanillaRecipe){
    if(recipe.graveyard || recipe.snow || recipe.torchGod || recipe.mechdusa)return false;
    if(recipe.water && !liquids.has(LIQUID_TYPE.WATER) && !near.has(172) && !near.has(207) ||
       recipe.lava && !liquids.has(LIQUID_TYPE.LAVA) || recipe.honey && !liquids.has(LIQUID_TYPE.HONEY))return false;
    return true;
  }
  interface IngredientEvidence {cost:string[];missing:string[]; spent:Map<number,number>; placed:Set<number>}
  function costs(recipe:VanillaRecipe,batches:number,ancestors:ReadonlySet<number>,
    previous=new Map<number,number>(),stations=new Set<number>()):IngredientEvidence|undefined {
    let spent=new Map(previous),placed=new Set(stations);
    const station=placed.has(recipe.tile)?'placed':stationFor(recipe.tile);
    if(station===undefined || !environment(recipe))return;
    const cost:string[]=station==='placed'?[]:['放置'+itemName(station)+' × 1'],missing:string[]=[];
    const available=(id:number)=>Math.max(0,body.inv.countOf(id)-keep(id)-(spent.get(id)??0));
    if(typeof station==='number'){
      if(available(station)<1)return;
      spent.set(station,(spent.get(station)??0)+1);placed.add(recipe.tile);
    }
    for(const ingredient of recipe.items){
      const n=ingredient.stack*batches;
      const group=ingredient.id>=1000000?ingredient.id-1000000:recipe.groups.find(g=>RECIPE_GROUP_ITEMS[g]?.includes(ingredient.id));
      const ids=(group===undefined?[ingredient.id]:RECIPE_GROUP_ITEMS[group]??[]).map(invIndexOfVanilla).filter(id=>id>=0);
      const label=ids.map(itemName).join('或');
      if(!label)return;
      cost.push(label+' × '+n);
      let short=n;
      for(const id of ids){
        const take=Math.min(available(id),short);
        if(take){spent.set(id,(spent.get(id)??0)+take);short-=take;}
        if(!short)break;
      }
      if(!short)continue;
      // The ordinary prepare job could consume reserved stock before seeking
      // further supplies. Offer a different recipe or wait for actual surplus.
      if(ids.some(id=>keep(id)>0))return;
      if(ids.some(id=>knowledge.knownSource(id))){missing.push(label+' × '+short+'（已观察到来源）');continue;}
      let precursor:IngredientEvidence|undefined;
      if(ancestors.size<4)for(const id of ids){
        const vid=ITEM_DEFS[id]?.vid;
        if(vid===undefined || ancestors.has(vid))continue;
        const path=new Set(ancestors).add(vid);
        for(const sub of recipesFor(vid)){
          const runs=Math.ceil(short/sub.createStack);
          precursor=costs(sub,runs,path,spent,placed);
          if(precursor){
            spent=precursor.spent;placed=precursor.placed;
            spent.set(id,(spent.get(id)??0)-(runs*sub.createStack-short));
            break;
          }
        }
        if(precursor)break;
      }
      if(!precursor)return;
      missing.push(label+' × '+short+'（可制作，需'+precursor.cost.join('、')+
        (precursor.missing.length?'，仍缺'+precursor.missing.join('、'):'')+'）');
    }
    return {cost,missing,spent,placed};
  }
  const options=[];
  for(const vid of recipePotions){
    const id=invIndexOfVanilla(vid),profile=itemFuncOfVid(vid);
    if(id<0 || !profile)continue;
    const use=benefit(game,body,id,context,knowledge.recentlyHurt||knowledge.recentDefeats>0);
    if(!use || body.inv.countOf(id)>keep(id))continue;
    const buff=typeof profile.buffType==='number'?buffTypeByVanilla(profile.buffType):undefined;
    if(buff!==undefined && body.buffs.has(buff))continue;
    const quantity=keep(id)+1;
    for(const recipe of recipesFor(vid)){
      const batches=Math.ceil((quantity-body.inv.countOf(id))/recipe.createStack);
      const evidence=costs(recipe,batches,new Set([vid]));
      if(!evidence)continue;
      const station=recipe.tile>=0?(Lang.tileName(recipe.tile)||'工位 '+recipe.tile):'徒手';
      options.push({id:'prepare-potion:'+vid,itemId:id,quantity,effect:profile.buffType??'healing',
        missing:evidence.missing.length,cost:recipe.items.reduce((n,q)=>n+q.stack*batches,0),
        description:'准备'+itemName(id)+'。'+use+'。'+station+'，一次委托备药需'+evidence.cost.join('、')+
          (evidence.missing.length?'，还缺'+evidence.missing.join('、'):'，所需原料已在背包')+'。'});
    }
  }
  const seen=new Set<number|string>();
  return options.sort((a,b)=>a.missing-b.missing || a.cost-b.cost).flatMap(({effect,cost:total,missing,...option})=>{
    if(seen.has(effect) || seen.size>=3)return [];
    seen.add(effect);return [option];
  });
}
