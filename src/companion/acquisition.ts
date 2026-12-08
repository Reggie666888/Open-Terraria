// Read-only reverse index of the same rule trees used by resolveDrops.
// Each path keeps its own conditions. Looking up an item never rolls world RNG.
import drops from '../data/vanilla-npcdrops.json';
import spawn from '../data/vanilla-bestiary-spawn.json';
import { VI_ID } from '../data/itemKeys';
import { Lang } from '../i18n/Lang';
import { VANILLA_NPCS } from '../data/vanillaNpcs';

type Gate = {name:string; args?:unknown[]; inverted?:boolean};
type Rule = {
  k:string; item?:number; denom?:number; num?:number; min?:number; max?:number;
  rerolls?:number; count?:number; ids?:number[]; cond?:Gate; chain?:{on:string;rule:Rule}[];
  rules?:Rule[]; normal?:Rule; expert?:Rule; master?:Rule; def?:Rule;
};
export interface DropSource {
  npc:number; // zero denotes a global kill rule
  conditions:readonly Gate[];
  habitats:readonly string[];
  yieldPerKill:number; // ranking estimate before luck
}
const spawnTags = spawn.byNpc as Record<string,string[]>;
const conditions = spawn.conditions as Record<string,{key?:string}>;
const globalHabitats:Record<string,string[]> = {
  JungleKeyCondition:['Biomes.Jungle'],CorruptKeyCondition:['Biomes.TheCorruption'],
  CrimsonKeyCondition:['Biomes.TheCrimson'],HallowKeyCondition:['Biomes.TheHallow'],
  FrozenKeyCondition:['Biomes.Snow'],DesertKeyCondition:['Biomes.Desert'],
  SoulOfLight:['Biomes.UndergroundHallow'],SoulOfNight:['Biomes.UndergroundCorruption','Biomes.UndergroundCrimson'],
  LivingFlames:['Biomes.TheUnderworld'], PirateMap:['Biomes.Ocean'],YoyoCascade:['Biomes.TheUnderworld'],
  YoyosAmarok:['Biomes.Snow'],YoyosYelets:['Biomes.Jungle'],YoyosHelFire:['Biomes.Caverns'],
};
const byItem = new Map<number,DropSource[]>();
const byNpc = new Map<number,{itemId:number;source:DropSource}[]>();
const npcRuleIds = new Set<number>();
let indexed = false;

function indexRule(npc:number, r:Rule|undefined, gates:readonly Gate[], weight:number) {
  if (!r || weight <= 0) return;
  const path = r.cond ? [...gates,r.cond] : gates;
  const prob = Math.min(1,(r.num ?? 1) / (r.denom ?? 1));
  function save(vid:number,score:number,conditions=path) {
    const id = VI_ID(vid);
    if (!id || score <= 0) return;
    const rows = byItem.get(id) ?? [];
    rows.push({npc,conditions,habitats:spawnTags[npc] ?? conditions.flatMap(c=>globalHabitats[c.name] ?? []),
      yieldPerKill:weight*score});
    byItem.set(id,rows);
    const products=byNpc.get(npc) ?? [];
    products.push({itemId:id,source:rows[rows.length-1]});
    byNpc.set(npc,products);
  }
  const gate = (name:string,inverted=false): Gate[] => [...path,{name,inverted}];
  const amount = ((r.min ?? 1)+(r.max ?? 1))/2;
  switch (r.k) {
    case 'expert':
      indexRule(npc,r.normal,gate('IsExpert',true),weight);
      indexRule(npc,r.expert,gate('IsExpert'),weight); break;
    case 'master':
      indexRule(npc,r.def,gate('IsMasterMode',true),weight);
      indexRule(npc,r.master,gate('IsMasterMode'),weight); break;
    case 'masterExpert':
      indexRule(npc,r.def,gate('IsExpert',true),weight);
      indexRule(npc,r.expert,[...gate('IsExpert'),{name:'IsMasterMode',inverted:true}],weight);
      indexRule(npc,r.master,gate('IsMasterMode'),weight); break;
    case 'oneOfRules':
      for (const child of r.rules ?? []) indexRule(npc,child,path,weight*prob/r.rules!.length);
      break;
    case 'oneOf': case 'noRepeat':
      for (const vid of r.ids ?? []) save(vid,Math.min(1,(r.count ?? prob)/r.ids!.length));
      break;
    case 'masterAll': case 'masterCommon': if (r.item) save(r.item,prob,gate('IsMasterMode')); break;
    case 'bossBag': if (r.item) save(r.item,1,gate('IsExpert')); break;
    case 'rerolls': if (r.item) save(r.item,(1-(1-prob)**((r.rerolls??0)+1))*amount); break;
    case 'common': case 'cond': case 'perPlayer': case 'local': case 'dropOneByOne':
      if (r.item) save(r.item,prob*amount);
  }
  for (const chain of r.chain ?? []) {
    if (chain.on === 'failedConditions') {
      if (r.cond) indexRule(npc,chain.rule,[...gates,{...r.cond,inverted:true}],weight);
    } else indexRule(npc,chain.rule,path,weight*(chain.on === 'failedRoll' ? 1-prob : prob));
  }
}

function index() {
  if (indexed) return;
  for (const entry of drops.entries as {global?:boolean;npcs?:number[];rule:Rule}[]) {
    for (const npc of entry.global ? [0] : entry.npcs ?? []) {
      npcRuleIds.add(npc);
      indexRule(npc,entry.rule,[],1);
    }
  }
  for (const rows of byItem.values()) rows.sort((a,b)=>b.yieldPerKill-a.yieldPerKill);
  indexed = true;
}
export function findDropSources(itemId:number):readonly DropSource[] { index(); return byItem.get(itemId) ?? []; }
export function possibleLoot(npc:number):readonly {itemId:number;source:DropSource}[] { index(); return byNpc.get(npc) ?? []; }
export function canHuntItem(itemId:number) { return findDropSources(itemId).length > 0; }
export function lootRuleId(netId:number, type:number) { index(); return npcRuleIds.has(netId) ? netId : type; }
export function habitatLabel(tag:string) {
  const key = conditions[tag]?.key;
  return key && Lang.has(key) ? Lang.text(key) : tag.split('.').pop() ?? tag;
}
export function npcLabel(id:number) { return id ? Lang.npcName(id) ?? VANILLA_NPCS[id]?.name ?? ('NPC '+id) : '符合掉落条件的敌怪'; }
export function availableDifficulty(source:DropSource,difficulty:number) {
  return source.conditions.every(c=>{
    const active = c.name==='IsExpert' ? difficulty>=1 : c.name==='IsMasterMode' ? difficulty>=2 :
      c.name==='NotExpert' ? difficulty===0 : undefined;
    return active === undefined || active !== !!c.inverted;
  });
}
export function describeDropSources(itemId:number,difficulty=0) {
  const entries = findDropSources(itemId).filter(s=>availableDifficulty(s,difficulty));
  const labels = new Set<string>();
  for (const source of entries) {
    const place = source.habitats.map(habitatLabel).join('、');
    labels.add(npcLabel(source.npc) + (place ? '（'+place+'）' : ''));
    if (labels.size >= 4) break;
  }
  return [...labels].join('、');
}
