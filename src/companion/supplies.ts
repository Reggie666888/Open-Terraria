import { ITEM_BY_KEY, ITEM_DEFS } from '../data/items';
import { itemCombat } from '../data/vanillaItemCombat';
import { RECIPE_GROUP_ITEMS,VANILLA_RECIPES } from '../data/vanillaRecipes';
import { itemFuncOfVid } from '../data/vanillaItemFunc';
import { armorSlotIndexOfInternal } from '../data/vanillaItemStats';
import { Lang } from '../i18n/Lang';
import type { Inventory, InvItem } from '../items/Inventory';
import type { Player } from '../entities/Player';

export function itemName(id: number) {
  const def = ITEM_DEFS[id];
  return def ? Lang.itemNameByKey(def.key) : String(id);
}

// Single-arrow wooden and pre-Hardmode ore bows. Their attack uses the
// ordinary bow projectile rules and the equipped item's own use time.
export const woodBowRecipes=VANILLA_RECIPES.filter(r=>{
  if(r.tile!==18 || r.items.length!==1 || !RECIPE_GROUP_ITEMS[25]?.includes(r.items[0].id))return false;
  const stats=itemCombat(r.create);
  return stats?.useAmmo===40 && stats.shoot===1;
});
export const fieldBows=[...new Set([...woodBowRecipes.map(r=>r.create),3504,3498,99,3492,3510,3486,3516,3480])];
export function fieldBowPower(vid:number){
  const stats=itemCombat(vid);
  return (stats?.damage??0)/Math.max(1,stats?.useTime??1);
}
export function strongestFieldBow(inv:Inventory){
  let best:number|undefined;
  for(const s of inv.slots){
    const vid=s && ITEM_DEFS[s.id]?.vid;
    if(vid && fieldBows.includes(vid) && (!best || fieldBowPower(vid)>fieldBowPower(best)))best=vid;
  }
  return best;
}

export function transferSlot(source: Pick<Inventory,'slots'>, slot: number, target: Inventory, count: number): number {
  const stack = source.slots[slot];
  if (!stack || source.slots===target.slots || !Number.isSafeInteger(count) || count < 1) return 0;
  const offered = Math.min(count, stack.stack);
  const before = target.countOf(stack.id);
  const left = target.add(stack.id, offered, stack.prefix, stack.placeStyle, true, false, !!stack.favorited);
  if (left === offered) return 0;
  const moved = Math.max(0, Math.min(offered - left, target.countOf(stack.id) - before));
  stack.stack -= moved;
  if (!stack.stack) source.slots[slot] = null;
  return moved;
}

export function listInventory(inv: Inventory) {
  return inv.slots.flatMap((s,slot) => s && ITEM_DEFS[s.id] ? [{
    slot, id:s.id, key:ITEM_DEFS[s.id].key, name:itemName(s.id), quantity:s.stack,
  }] : []);
}

export function bestTool(inv: Inventory, kind:'pick'|'axe'|'weapon', preferred?:number) {
  let result: {id:number; slot:number; power:number; speed:number; knockback:number} | undefined;
  for (let i=0; i<inv.slots.length; i++) {
    const stack = inv.slots[i];
    if (!stack) continue;
    const vid = ITEM_DEFS[stack.id]?.vid;
    if (!vid) continue;
    const details = itemFuncOfVid(vid), combat = itemCombat(vid);
    const melee = (combat?.melee || details?.melee || details?.axe || details?.pick)
      && (!combat?.noMelee || details?.useStyle === 3);
    const power = kind==='weapon' ? melee ? combat?.damage ?? details?.damage : 0 : details?.[kind];
    if (power && (stack.id===preferred || !result || power>result.power)) {
      result = {id:stack.id, slot:i, power, speed:Math.max(1,combat?.useTime ?? 20), knockback:combat?.knockBack ?? 0};
      if (stack.id===preferred) return result;
    }
  }
  return result;
}

export function equipFromBag(body: Player, item: number): boolean {
  const inv = body.inv;
  const slot = inv.slots.findIndex(s=>s?.id===item);
  if (slot<0) return false;
  const part = armorSlotIndexOfInternal(item);
  let dest = part;
  if (part<0) {
    dest = inv.armor.findIndex((v,i)=>i>=3 && i<8 && !v && inv.armorAccepts(i,item));
    if (dest<0) {
      if (!itemCombat(ITEM_DEFS[item]?.vid ?? -1)?.damage) return false;
      const hotbar = slot<10 ? slot : inv.selected;
      [inv.slots[hotbar],inv.slots[slot]] = [inv.slots[slot],inv.slots[hotbar]];
      inv.selected = hotbar;
      return true;
    }
  }
  if (!inv.armorAccepts(dest,item) || inv.slots[slot]?.stack!==1) return false;
  [inv.armor[dest],inv.slots[slot]] = [inv.slots[slot],inv.armor[dest]];
  return true;
}

export function consumeHeal(body: Player, requested?: number, reserve?:(id:number)=>number): {gain:number;vid:number} | null {
  if (body.hp>=body.maxHp) return null;
  let best = 0, slot = -1;
  for (let i=0; i<body.inv.slots.length; i++) {
    const s = body.inv.slots[i];
    if (!s || (requested!==undefined && s.id!==requested)) continue;
    const value = itemFuncOfVid(ITEM_DEFS[s.id]?.vid ?? -1)?.healLife ?? 0;
    if (value>best && (!reserve || body.inv.countOf(s.id)>reserve(s.id))) {best=value; slot=i;}
  }
  if (slot<0) return null;
  const stack = body.inv.slots[slot]!;
  if (--stack.stack===0) body.inv.slots[slot]=null;
  const gain = Math.min(body.maxHp-body.hp,best);
  body.hp += gain;
  return {gain,vid:ITEM_DEFS[stack.id].vid ?? -1};
}

export type StoredSlot = Omit<InvItem,'id'> & {slot:number; key:string};
export function packSlots(slots: Array<InvItem|null>, unknown: StoredSlot[] = []) {
  return [...unknown,...slots.flatMap((s,slot) => {
    if (!s || !ITEM_DEFS[s.id]) return [];
    const {id,...meta}=s;
    return [{slot,key:ITEM_DEFS[id].key,...meta}];
  })];
}

export function restoreSlots(items:StoredSlot[],slots:Array<InvItem|null>):StoredSlot[] {
  const pending:StoredSlot[] = [];
  for (const row of items) {
    if (!row || !Number.isInteger(row.slot) || row.slot<0 || row.slot>=slots.length ||
        !Number.isSafeInteger(row.stack) || row.stack<=0 || typeof row.key!=='string') continue;
    const id = ITEM_BY_KEY[row.key];
    if (!ITEM_DEFS[id]) { pending.push(row); continue; }
    const {slot,key:_,...meta}=row;
    if (!slots[slot]) slots[slot]={id,...meta};
    else {
      const empty = slots.indexOf(null);
      if (empty>=0) slots[empty]={id,...meta}; else pending.push(row);
    }
  }
  return pending;
}

const aliases:Record<string,number> = {木头:9,石头:3,铁矿石:11,铜矿石:12,铁锭:22,铜锭:20,血药:28,果冻:23};
import { ITEM_NAME_EN_BY_ID, ITEM_NAME_ZH_BY_ID } from '../i18n/idNames.generated';
import { VI_ID } from '../data/itemKeys';
let names: Map<string,number> | undefined;
export function resolveCompanionItem(label:string): number | undefined {
  const text = label.trim().toLowerCase().replace(/黏/g,'粘');
  if (Object.prototype.hasOwnProperty.call(aliases,text)) return VI_ID(aliases[text]);
  if (/^\d+$/.test(text)) return ITEM_DEFS[Number(text)] ? Number(text) : undefined;
  if (ITEM_BY_KEY[text]!==undefined) return ITEM_BY_KEY[text];
  if (!names) {
    names = new Map();
    for (const def of ITEM_DEFS) {
      if (!def) continue;
      const id = ITEM_BY_KEY[def.key], vid = def.vid ?? -1;
      for (const name of [def.name,ITEM_NAME_ZH_BY_ID[vid],ITEM_NAME_EN_BY_ID[vid],def.key]) {
        if (name && name!=='none') names.set(name.toLowerCase().replace(/黏/g,'粘'),id);
      }
    }
  }
  return names.get(text);
}
