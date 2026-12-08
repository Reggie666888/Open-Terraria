// ItemSorting.cs:1560-1571 (SortInventory), Player.cs:38591-38701 (GetItem).
import type {Game} from '../core/Game';
import {ITEM_BY_KEY,ITEM_DEFS,vanillaItemCreateTile} from '../data/items';
import {VI_ID} from '../data/itemKeys';
import {isOreTile,TILE_DEFS,TILE_INTERNAL_BY_SHEET} from '../data/tiles';
import values from '../data/vanilla-itemvalue.json';
import {availableItemCountFor,collectOwnedItems,RECIPE_GROUP_ITEMS,VANILLA_RECIPES} from '../data/vanillaRecipes';
import {ItemDrop} from '../entities/ItemDrop';
import type {Player} from '../entities/Player';
import {BAG_SIZE,canFillEmptyAmmoSlot,coinIndexOf,Inventory,type InvItem} from '../items/Inventory';
import {sortPlayerInventory} from '../stats/ItemSorting';
import type {CompanionSave} from './CompanionActor';
import type {World} from '../world/World';
import type {ChestData} from '../world/World';
import {stepCompanionCraft} from './crafting';
import {reachableFieldChest} from './naturalSupplies';
import {findStationSite} from './stationSiting';
import {transferSlot} from './supplies';

// Common excavated building blocks. Ore, wood, equipment, potions and
// furniture are deliberately outside the set of expendable field supplies.
const bulk=new Set([2,3,169,172,133,176,424,664]);
const scaffold=new Set([2,3,172]);
const terrainItems=new Map<number,boolean>();
// Use the native placeable terrain and coin value data for emergency storage.
// A zero-value single terrain cell is a candidate; furniture, timber, ores
// and blocks that need a stronger pick do not qualify.
function plainTerrain(id:number):boolean{
  const known=terrainItems.get(id);
  if(known!==undefined)return known;
  const def=ITEM_DEFS[id],vid=def?.vid;
  if(vid===undefined)return false;
  const type=TILE_INTERNAL_BY_SHEET.get(vanillaItemCreateTile(vid))??-1,t=TILE_DEFS[type];
  const plain=bulk.has(vid) || !!t && (t.vanilla?.frame==='auto' || t.vanilla?.frame==='blend') &&
    !t.framed && !t.decor && !t.platform && t.axe<0 && t.pick===0 && !isOreTile(type) &&
    !(values as Record<string,number>)[vid] && !def.rare && !RECIPE_GROUP_ITEMS[25]?.includes(vid);
  terrainItems.set(id,plain);return plain;
}
function scaffoldCount(inv:Inventory){
  let count=0;
  for(const s of inv.slots)if(s && scaffold.has(ITEM_DEFS[s.id]?.vid??-1))count+=s.stack;
  return count;
}
const minedBy=new WeakMap<ItemDrop,{actor:Player;x:number;y:number;itemId:number;remaining:number}>();
const setAside=new WeakSet<ItemDrop>();
export interface FieldCacheStack {key:string;stack:number;x:number;y:number}
export interface FieldChestStack extends FieldCacheStack {slot:number}
const chestRecipe=VANILLA_RECIPES.find(r=>r.create===48);
const caches=new WeakMap<World,WeakMap<CompanionSave,Set<ItemDrop>>>();

// The world normally forgets loose items on reload. Save these deliberately
// deposited building supplies from their actual live entities at snapshot time.
// An item taken by either player, including a partial pickup, therefore cannot
// reappear on reload. Multiple actors attached to one world share the binding.
function fieldCache(g:Game,save:CompanionSave|undefined):Set<ItemDrop> {
  const w=g.world;
  const existing=save && caches.get(w)?.get(save);
  if(existing)return existing;
  const live=new Set<ItemDrop>();
  const entities=g.entities;
  if(!save || !entities || g.net?.active)return live;
  let deposits=caches.get(w);
  if(!deposits)caches.set(w,deposits=new WeakMap());
  deposits.set(save,live);
  for(const s of save.fieldCache??[]){
    const id=ITEM_BY_KEY[s.key],def=ITEM_DEFS[id];
    if(!def || !plainTerrain(id) || !Number.isSafeInteger(s.stack) || s.stack<=0 ||
      s.stack>def.maxStack || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !w.store.inBounds(Math.floor(s.x/16),Math.floor(s.y/16)))continue;
    const drop=g.spawnDrop(s.x,s.y,s.key,s.stack,0,0);
    if(drop){live.add(drop);setAside.add(drop);}
  }
  Object.defineProperty(save,'fieldCache',{enumerable:true,configurable:true,get():FieldCacheStack[]{
    const stacks:FieldCacheStack[]=[];
    for(const d of live){
      if(d.dead || d.stack<=0 || !entities.drops.includes(d)){live.delete(d);continue;}
      stacks.push({key:ITEM_DEFS[d.itemId].key,stack:d.stack,x:d.cx,y:d.cy});
    }
    return stacks;
  }});
  return live;
}
function space(inv:Inventory){let free=0;for(let i=0;i<BAG_SIZE;i++)if(!inv.slots[i])free++;return free;}
const copy=(s:InvItem|null)=>s?{...s}:null;

export function noteExcavation(actor:Player,drops:readonly unknown[],first:number,x:number,y:number){
  for(let i=first;i<drops.length;i++){
    const d=drops[i];
    if(d instanceof ItemDrop && !d.pickup && d.stack>0)minedBy.set(d,{actor,x,y,itemId:d.itemId,remaining:d.stack});
  }
}

/** Verify the staged native sort before publishing it. Some older imported
 * stacks carry distinct placement styles; even their metadata is conserved. */
function contents(slots:(InvItem|null)[],coins:boolean){
  const values=new Map<string,number>();
  for(const s of slots){
    if(!s)continue;
    const tier=coinIndexOf(s.id),money=coins && tier>=0;
    const key=money?'money':`${s.id},${s.prefix??0},${s.placeStyle??''},${!!s.favorited}`;
    values.set(key,(values.get(key)??0)+s.stack*(money?100**tier:1));
  }
  return values;
}

export class FieldPack {
  private collected=new Map<number,number>();
  constructor(saved?:[string,number][],private readonly owner?:CompanionSave){
    for(const [key,n] of saved??[]){const id=ITEM_BY_KEY[key];if(plainTerrain(id) && Number.isSafeInteger(n) && n>0)this.collected.set(id,n);}
  }
  private save(g:Game){return this.owner??g.world.companionSave;}
  saved():[string,number][]{return [...this.collected].map(([id,n])=>[ITEM_DEFS[id].key,n]);}
  isSetAside(d:ItemDrop){return setAside.has(d);}
  protectGift(g:Game,id:number){
    const def=ITEM_DEFS[id],save=this.save(g);
    if(!def || !save || !plainTerrain(id) && id!==VI_ID(48))return;
    if(!(save.giftedBuildingSupplies??=[]).includes(def.key))save.giftedBuildingSupplies.push(def.key);
  }
  restoreCache(g:Game){fieldCache(g,this.save(g));}
  cacheSite(g:Game,p:Player,id:number){
    let rank=Infinity,goal:ItemDrop|undefined;
    for(const d of fieldCache(g,this.save(g))){
      if(d.dead || !d.stack || d.itemId!==id)continue;
      const distance=Math.abs(d.cx-p.cx)+Math.abs(d.cy-p.cy);
      if(distance<rank){rank=distance;goal=d;}
    }
    let site=goal?{x:Math.floor(goal.cx/16),y:Math.floor(goal.cy/16)}:undefined;
    for(const c of this.save(g)?.fieldChestStacks??[]){
      if(c.key!==ITEM_DEFS[id]?.key || !c.stack)continue;
      const distance=Math.abs((c.x+.5)*16-p.cx)+Math.abs((c.y+.5)*16-p.cy);
      if(distance<rank){rank=distance;site={x:c.x,y:c.y};}
    }
    return site;
  }
  retrieve(g:Game,p:Player,id:number,quantity:number,makeRoom?:()=>boolean){
    const records=this.save(g)?.fieldChestStacks;
    if(g.net?.active || !records || quantity<1)return 0;
    let taken=0;
    for(let i=records.length-1;i>=0 && taken<quantity;i--){
      const c=records[i];
      if(c.key!==ITEM_DEFS[id]?.key || Math.abs(p.cx/16-c.x)>7 || Math.abs(p.cy/16-c.y)>6)continue;
      const chest=reachableFieldChest(g.world,p,c.x,c.y,g.openChestRef?.());
      if(!chest){
        if(!g.world.chests.some(ch=>ch.x===c.x && ch.y===c.y && (ch.naturalSupply || ch.companionStorage)))records.splice(i,1);
        continue;
      }
      const actual=chest.items[c.slot];
      if(actual?.id!==id){records.splice(i,1);continue;}
      c.stack=Math.min(c.stack,actual.stack);
      const count=Math.min(quantity-taken,c.stack);
      let n=transferSlot({slots:chest.items},c.slot,p.inv,count);
      if(!n && makeRoom?.())n=transferSlot({slots:chest.items},c.slot,p.inv,count);
      taken+=n;c.stack-=n;
      if(!c.stack)records.splice(i,1);
    }
    return taken;
  }
  private openStorage(g:Game,p:Player):ChestData|undefined{
    const x=Math.floor(p.cx/16),y=Math.floor(p.cy/16),open=g.openChestRef?.();
    for(const c of g.world.chests){
      if(Math.abs(c.x-x)>7 || Math.abs(c.y-y)>6 || !c.items.some(s=>!s))continue;
      if(reachableFieldChest(g.world,p,c.x,c.y,open))return c;
    }
  }
  private provideChest(g:Game,p:Player,required:ReadonlySet<number>){
    const id=VI_ID(48);
    if(required.has(id) || this.save(g)?.giftedBuildingSupplies?.includes(ITEM_DEFS[id].key))return false;
    const held=p.inv.slots.find(s=>s?.id===id);
    if(held?.favorited || held?.prefix || held?.placeStyle!==undefined)return false;
    if(!held){
      if(!chestRecipe)return false;
      const owned=collectOwnedItems(p.inv);
      if(!chestRecipe.items.every(s=>availableItemCountFor(chestRecipe,s.id,owned)>=s.stack))return false;
    }
    if(!findStationSite(g.world.store,p,21,0,6)?.inReach)return false;
    if(!held){
      const work=stepCompanionCraft(g,p,id,1,undefined,true,k=>required.has(k)?p.inv.countOf(k):0);
      if(work.kind!=='progress')return false;
    }
    return g.placeCompanionStation(p,id,21) || !held;
  }
  observePickup(actor:Player,drop:ItemDrop,n:number){
    const source=minedBy.get(drop);
    if(n<=0 || source?.actor!==actor || setAside.has(drop))return;
    if(source.itemId!==drop.itemId || source.remaining!==drop.stack+n){minedBy.delete(drop);return;}
    source.remaining=drop.stack;
    if(!source.remaining)minedBy.delete(drop);
    if(plainTerrain(drop.itemId))this.collected.set(drop.itemId,(this.collected.get(drop.itemId)??0)+n);
    return {x:source.x,y:source.y};
  }
  reconcile(previous:ReadonlyMap<number,number>,current:ReadonlyMap<number,number>){
    for(const [id,n] of this.collected){
      const now=current.get(id)??0,spent=Math.max(0,(previous.get(id)??0)-now-(this.unloaded.get(id)??0)),left=Math.min(now,n-spent);
      if(left>0)this.collected.set(id,left);else this.collected.delete(id);
    }
    this.unloaded.clear();
  }
  accept(inv:Inventory,d:ItemDrop,priority:boolean,exact:boolean):number {
    const free=space(inv);
    if(setAside.has(d) && !priority){
      if(free<=2 || !scaffold.has(ITEM_DEFS[d.itemId]?.vid??-1))return d.stack;
      const take=Math.min(d.stack,Math.max(0,40-scaffoldCount(inv)));
      return take?d.stack-take+inv.add(d.itemId,take,d.prefix,d.placeStyle,exact):d.stack;
    }
    if(priority || free>=2+Math.ceil(d.stack/(ITEM_DEFS[d.itemId]?.maxStack??1)))return inv.add(d.itemId,d.stack,d.prefix,d.placeStyle,exact);
    // With only the reserved slots left, incidental pickups may fill existing
    // stacks and dedicated coin/ammo slots without taking a work slot.
    if(free<=2 && coinIndexOf(d.itemId)<0 && !canFillEmptyAmmoSlot(d.itemId) && !inv.countOf(d.itemId))return d.stack;
    const staged=new Inventory();staged.slots=inv.slots.map(copy);
    const left=staged.add(d.itemId,d.stack,d.prefix,d.placeStyle,exact);
    if(left===d.stack || space(staged)<Math.min(2,free))return d.stack;
    inv.slots.splice(0,inv.slots.length,...staged.slots);return left;
  }
  makeRoom(g:Game,p:Player,required:ReadonlySet<number>,blockedOutput=false):boolean {
    const inv=p.inv;
    if(g.net?.active || space(inv)>=2)return false;
    const original=inv.slots,staged=original.map(copy);
    const keepCoins=!!this.save(g)?.keepGiftCoins || [...required].some(id=>coinIndexOf(id)>=0) ||
      original.some(s=>s && (s.favorited || s.prefix || s.placeStyle!==undefined) && coinIndexOf(s.id)>=0);
    const before=contents(original,!keepCoins);
    sortPlayerInventory(staged,undefined,undefined,keepCoins);
    const after=contents(staged,!keepCoins);
    let changed=false;
    if(before.size===after.size && [...before].every(([k,n])=>after.get(k)===n) && JSON.stringify(original)!==JSON.stringify(staged)){
      original.splice(0,original.length,...staged);changed=true;
    }
    if(space(inv)>=2 || !p.onGround)return changed;
    const st=g.world.store,x=Math.floor(p.cx/16),y=Math.floor((p.y+p.h-1)/16);
    if(!st.inBounds(x,y+1) || !(st.isSolid(x,y+1) || st.isPlatform(x,y+1)) ||
      st.liquid[st.idx(x,y)] || st.liquid[st.idx(x,y+1)])return changed;
    let building=scaffoldCount(inv);
    const lastScaffold=(s:InvItem)=>scaffold.has(ITEM_DEFS[s.id]?.vid??-1) && building-s.stack<40;
    const gifts=new Set(this.save(g)?.giftedBuildingSupplies??[]);
    const candidates=original.slice(0,BAG_SIZE).flatMap((s,slot)=>{
      if(!s || s.favorited || s.prefix || s.placeStyle!==undefined || required.has(s.id))return [];
      const def=ITEM_DEFS[s.id],known=(this.collected.get(s.id)??0)>=s.stack;
      // Pre-provenance saves may carry thousands of ordinary blocks. Large
      // unmarked stacks can be reversibly cached, never consumed or deleted.
      if(!def || !Number.isSafeInteger(s.stack) || s.stack<=0 || s.stack>def.maxStack ||
        !(bulk.has(def.vid??-1) || blockedOutput && plainTerrain(s.id)) || gifts.has(def.key) || (!known && s.stack<80))return [];
      return [{s,slot,known}];
    });
    candidates.sort((a,b)=>Number(lastScaffold(a.s))-Number(lastScaffold(b.s))||Number(b.known)-Number(a.known)||a.s.stack-b.s.stack);
    const cabinet=candidates.length?this.openStorage(g,p):undefined;
    if(candidates.length && !cabinet && this.provideChest(g,p,required))return true;
    for(const {s,slot} of candidates){
      if(space(inv)>=2)break;
      if(s.stack<80 && (this.collected.get(s.id)??0)<s.stack)continue;
      if(lastScaffold(s) && (!blockedOutput || space(inv)>0))continue;
      const pos=cabinet?.items.findIndex(v=>!v)??-1,save=this.save(g);
      if(cabinet && pos>=0 && save && (save.fieldChestStacks?.length??0)<400){
        cabinet.items[pos]={...s};
        (save.fieldChestStacks??=[]).push({x:cabinet.x,y:cabinet.y,slot:pos,key:ITEM_DEFS[s.id].key,stack:s.stack});
      }else{
        const drop=g.spawnDrop(p.cx,p.cy,ITEM_DEFS[s.id].key,s.stack,0,-1,s.placeStyle,s.prefix);
        if(!drop)continue;
        setAside.add(drop);fieldCache(g,this.save(g)).add(drop);
      }
      original[slot]=null;changed=true;
      if(scaffold.has(ITEM_DEFS[s.id].vid??-1))building-=s.stack;
      // syncBag settles the actual inventory delta. Reduce credit now so a
      // second stack of this type cannot spend the same provenance twice.
      const left=Math.max(0,(this.collected.get(s.id)??0)-s.stack);
      if(left)this.collected.set(s.id,left);else this.collected.delete(s.id);
      // Reconciliation also sees this intentional removal; offset that once.
      this.unloaded.set(s.id,(this.unloaded.get(s.id)??0)+s.stack);
    }
    return changed;
  }
  private unloaded=new Map<number,number>();
}
