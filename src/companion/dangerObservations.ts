import type {Game} from '../core/Game';
import {VI_ID} from '../data/itemKeys';
import type {Enemy} from '../entities/Enemy';
import type {Player} from '../entities/Player';
import {Lang} from '../i18n/Lang';
import {canHitLinePoint} from '../physics/LineOfSight';
import {BUFF_DEFS,BuffState} from '../stats/Buffs';
import {liquidCollision} from '../stats/TouchDamage';
import {LIQUID_TYPE} from '../world/TileStore';
import {npcLabel} from './acquisition';
import {stockOfArrows} from './evilProgression';
import {bestTool,itemName,strongestFieldBow} from './supplies';

type SeenEnemy={name:string;id?:number};
type Cause={kind:'enemy-contact';enemy:SeenEnemy}|{kind:'lava-contact'|'unidentified'};
type Liquid='dry'|'water'|'lava'|'honey'|'shimmer';
export interface DefeatObservation {x:number;y:number;cause:Cause;liquid:Liquid;visible:SeenEnemy[];debuffs:string[];defense:number}

export function visibleHostileDistance(g:Game,p:Player,e:Enemy,range=180){
  if(e.dead || !e.def || e.def.friendly || e.catchFriendly || e.def.damage<=0)return Infinity;
  const d=Math.max(0,Math.abs(e.cx-p.cx)-e.w/2)+Math.max(0,Math.abs(e.cy-p.cy)-e.h/2);
  return d<range && canHitLinePoint(g.world.store,p.cx,p.cy,e.cx,e.cy)?d:Infinity;
}
function enemyName(e:Enemy):SeenEnemy{
  const id=e.vanillaNetId || e.vanillaId;
  return {name:(id?npcLabel(id):String(e.def.name)).slice(0,80),...(id?{id}:{})};
}
export function visibleHostiles(g:Game,p:Player){
  return ((g.entities.enemies??[]) as Enemy[]).map(e=>({e,d:visibleHostileDistance(g,p,e)}))
    .filter(o=>Number.isFinite(o.d)).sort((a,b)=>a.d-b.d).slice(0,3).map(({e})=>enemyName(e));
}
export function observeDefeat(g:Game,p:Player,contact:Enemy|undefined,lavaLethal:boolean):DefeatObservation{
  const cause:Cause=contact?{kind:'enemy-contact',enemy:enemyName(contact)}:{kind:lavaLethal?'lava-contact':'unidentified'};
  const liquids=[['lava',LIQUID_TYPE.LAVA],['water',LIQUID_TYPE.WATER],['honey',LIQUID_TYPE.HONEY],['shimmer',LIQUID_TYPE.SHIMMER]] as const;
  const liquid=liquids.find(([,id])=>liquidCollision(g.world.store,p.x,p.y,p.w,p.h,id))?.[0]??'dry';
  const debuffs=[...p.buffs.active.keys()].filter(t=>BuffState.DEBUFFS.has(t) && BUFF_DEFS[t]).slice(0,4)
    .map(t=>(Lang.buffName(BUFF_DEFS[t].vanillaBuff)??BUFF_DEFS[t].fallbackName).slice(0,80));
  return {x:Math.floor(p.cx/16),y:Math.floor((p.y+p.h-.01)/16),cause,liquid,visible:visibleHostiles(g,p),debuffs,defense:p.defense};
}

function savedEnemy(e:unknown):SeenEnemy|undefined{
  if(!e || typeof e!=='object' || !('name' in e) || typeof e.name!=='string' || !e.name)return;
  const id='id' in e && typeof e.id==='number' && Number.isSafeInteger(e.id)?e.id:undefined;
  return {name:e.name.slice(0,80),...(id!==undefined?{id}:{})};
}
export function restoreDefeats(rows:unknown,g:Game):DefeatObservation[]{
  if(!Array.isArray(rows))return [];
  const restored:DefeatObservation[]=[];
  for(const r of rows.slice(-6)){
    if(!r || !Number.isSafeInteger(r.x) || !Number.isSafeInteger(r.y) || !g.world.store.inBounds(r.x,r.y) ||
       !Number.isFinite(r.defense) || !['dry','water','lava','honey','shimmer'].includes(r.liquid))continue;
    const enemy=r.cause?.kind==='enemy-contact'?savedEnemy(r.cause.enemy):undefined;
    const cause:Cause=enemy?{kind:'enemy-contact',enemy}:{kind:r.cause?.kind==='lava-contact'?'lava-contact':'unidentified'};
    const visible=(Array.isArray(r.visible)?r.visible.slice(0,3):[]).map(savedEnemy).filter((e:SeenEnemy|undefined)=>!!e);
    const debuffs=Array.isArray(r.debuffs)?r.debuffs.slice(0,4).filter((n:unknown)=>typeof n==='string').map((n:string)=>n.slice(0,80)):[];
    restored.push({x:r.x,y:r.y,liquid:r.liquid,cause,visible,debuffs,defense:r.defense});
  }
  return restored;
}

export function combatLoadout(p:Player,preferredWeapon?:number){
  const equipment:string[]=[];
  for(let slot=0;slot<10;slot++){
    if(!p.inv.isItemSlotUnlockedAndUsable(slot))continue;
    const s=p.inv.getEffectiveArmor(slot);
    if(s)equipment.push(itemName(s.id));
  }
  const arrows=stockOfArrows(p),bow=strongestFieldBow(p.inv),held=p.inv.heldItem(),melee=bestTool(p.inv,'weapon',preferredWeapon);
  return {defense:p.defense,equipment,held:held?itemName(held.id):null,meleeWeapon:melee?itemName(melee.id):null,fieldBow:bow?itemName(VI_ID(bow)):null,
    arrows:Number.isFinite(arrows)?arrows:'unlimited'};
}
