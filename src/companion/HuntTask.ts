import {memberId} from './memberState';
import { ITEM_DEFS } from '../data/items';
import { ItemDrop } from '../entities/ItemDrop';
import { VANILLA_NPCS } from '../data/vanillaNpcs';
import { skillMemory, type Atom } from './skillMemory';
import type { Game } from '../core/Game';
import type { Player } from '../entities/Player';
import type { Enemy } from '../entities/Enemy';
import type { World } from '../world/World';
import { scanScene, type SceneFlags } from '../world/SceneMetrics';
import { evalCond, npcValueOf, type NpcDropCtx } from '../drops/NpcDrops';
import { RNG } from '../core/rng';
import { canHitLine } from '../physics/LineOfSight';
import { possibleLoot, findDropSources, habitatLabel, lootRuleId, npcLabel, availableDifficulty, type DropSource } from './acquisition';
import type { Footing } from './navigation';

interface Decision { goal?:Footing; enemy?:Enemy; status:string; failed?:boolean; surface?:boolean }
interface Landmark extends Footing { key:string; successes:number; failures:number }
interface Survey {
  marks:Landmark[]; storageKey:string; dirty:boolean; lastWrite:number;
  scene?:SceneFlags; sceneTick:number;
}
interface Hunt {
  item:number; nextCheck:number; decision?:Decision; mark?:Landmark;
  patrol?:Footing; direction:number; rejected:Set<string>;
  watching?:Footing & {since:number}; quiet?:Array<Footing & {until:number}>;

}
const surveys = new WeakMap<World,Map<string,Survey>>();
const hunts = new WeakMap<Player,Hunt>();
const forecastRng = new RNG(1);
const sourceLimit = 96;
function survey(g:Game,p?:Player) {
  const w = g.world;
  const id=memberId(p);
  let byMember=surveys.get(w);
  if(!byMember)surveys.set(w,byMember=new Map());
  let data = byMember.get(id);
  if (data) return data;
  const storageKey = 'companion.field.v2.'+JSON.stringify([w.worldId,w.seed,w.name,w.w,w.h])+(id==='primary'?'':'.'+id);
  let marks:Landmark[] = [];
  try {
    const rows:unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(rows)) marks = rows.filter(r=>r && typeof r.key==='string' &&
      [r.x,r.y,r.successes,r.failures].every(Number.isFinite) && w.store.inBounds(r.x,r.y)).slice(-sourceLimit);
  } catch { /* transient worlds still keep their survey in memory */ }
  data = {marks,storageKey,dirty:false,lastWrite:-Infinity,sceneTick:-Infinity};
  byMember.set(id,data);
  return data;
}
export function knownResourceSite(g:Game,tag:string,x:number,y:number,p?:Player):Footing|undefined {
  let distance=Infinity, nearest:Landmark|undefined;
  for (const m of survey(g,p).marks) {
    if(m.key!==tag) continue;
    const d=Math.abs(m.x-x)+Math.abs(m.y-y);
    if(d<distance) {distance=d;nearest=m;}
  }
  return distance>12 ? nearest : undefined;
}
function flush(data:Survey,tick:number) {
  if (!data.dirty) return;
  try { localStorage.setItem(data.storageKey,JSON.stringify(data.marks)); } catch { /* private browsing */ }
  data.dirty=false; data.lastWrite=tick;
}
function remember(data:Survey,key:string,x:number,y:number,success=false) {
  const old = data.marks.find(m=>m.key===key && Math.abs(x-m.x)<24 && Math.abs(y-m.y)<12);
  if (old) {
    if (success) { old.x=x;old.y=y;old.successes=Math.min(100,old.successes+1);old.failures=0;data.dirty=true; }
    return;
  }
  data.marks.push({key,x,y,successes:success?1:0,failures:0});
  if (data.marks.length>sourceLimit) data.marks.shift();
  data.dirty=true;
}

export function rememberGrowingSite(g:Game,plant:number,site:Footing,p?:Player){
  const data=survey(g,p);
  remember(data,'growing:'+plant,site.x,site.y);
  flush(data,g.simulationTick);
}

export function companionRegion(g:Game,p:Player) {
  const data=survey(g,p),x=Math.floor(p.cx/16),y=Math.floor(p.cy/16), previous=data.scene;
  if (!previous || Math.abs(x-previous.tileX)+Math.abs(y-previous.tileY)>12 ||
      g.simulationTick-data.sceneTick>=300) {
    data.scene=scanScene(g.world,p.cx,p.cy,0); data.sceneTick=g.simulationTick;
  }
  return data.scene!;
}
function regionTags(s:SceneFlags):string[] {
  const layer = s.zoneSkyHeight?'Sky':s.zoneUnderworldHeight?'TheUnderworld':s.zoneRockLayerHeight?'Caverns':s.belowSurface?'Underground':'Surface';
  const tags=[layer];
  if(s.zoneJungle) tags.push(s.belowSurface?'UndergroundJungle':'Jungle');
  if(s.zoneSnow) tags.push(s.belowSurface?'UndergroundSnow':'Snow');
  if(s.zoneCorrupt) tags.push(s.belowSurface?'UndergroundCorruption':'TheCorruption');
  if(s.zoneCrimson) tags.push(s.belowSurface?'UndergroundCrimson':'TheCrimson');
  if(s.zoneHallow) tags.push(s.belowSurface?'UndergroundHallow':'TheHallow');
  if(s.zoneDesert) tags.push(s.zoneUndergroundDesert?'UndergroundDesert':'Desert');
  if(s.zoneGlowshroom) tags.push(s.belowSurface?'UndergroundMushroom':'SurfaceMushroom');
  if(s.zoneDungeon) tags.push('TheDungeon');
  if(s.zoneTemple) tags.push('TheTemple');
  if(s.zoneBeach) tags.push('Ocean');
  if(s.zoneGraveyard) tags.push('Graveyard');
  if(s.zoneMeteor) tags.push('Meteor');
  return tags.map(t=>'Biomes.'+t);
}
// The global surface layer extends below local hills. A mining tunnel under
// that line is a poor vantage point for observing outdoor daytime prey.
export function openSurface(g:Game,p:Player) {
  const w=g.world, st=w.store, x=Math.floor(p.cx/16), y=Math.floor(p.y/16);
  if (!(y<=w.groundLevel) || w.seedFlags.remix) return false;
  for (let ty=y;ty>=Math.max(0,y-24);ty--) if(st.isSolid(x,ty)) return false;
  return true;
}
function huntingTags(g:Game,p:Player) {
  const tags=regionTags(companionRegion(g,p));
  return tags.includes('Biomes.Surface') && !g.world.seedFlags.remix && !openSurface(g,p)
    ? tags.filter(tag=>tag!=='Biomes.Surface') : tags;
}
function visible(g:Game,p:Player,e:Enemy) {
  return e.vanillaId && !e.dead && !e.dontTakeDamage && !e.def.friendly &&
    !e.vanilla?.critter && Math.abs(e.cx-p.cx)<=64*16 && Math.abs(e.cy-p.cy)<=40*16 &&
    canHitLine(g.world.store,p.cx,p.cy,1,1,e.cx,e.cy,1,1);
}
// Uses live, attackable entities and the same conditional evaluator as the kill resolver.
export function observedWeaponSources(g:Game,p:Player,matches:(id:number)=>boolean) {
  const results:{id:number;method:'ground'|'hunt';effort:number;source:string}[]=[];
  for(const d of g.entities.drops) {
    if (!(d instanceof ItemDrop) || d.dead || d.pickup || !matches(d.itemId)) continue;
    const distance=Math.abs(d.cx-p.cx)+Math.abs(d.cy-p.cy);
    if(distance<400 && canHitLine(g.world.store,p.cx,p.cy,1,1,d.cx,d.cy,1,1))
      results.push({id:d.itemId,method:'ground',effort:distance/400,source:'附近可见的地面掉落'});
  }
  for(const entity of g.entities.enemies) {
    const e=entity as Enemy;
    if(!visible(g,p,e)) continue;
    const npc=lootRuleId(e.vanillaNetId,e.vanillaId!);
    for(const key of [npc,0]) for(const {itemId,source} of possibleLoot(key)) {
      if(!matches(itemId) || !availableDifficulty(source,g.world.isMaster?2:g.world.isExpert?1:0) || !conditionsFit(source,g,e)) continue;
      results.push({id:itemId,method:'hunt',effort:(1+e.hp/40)/source.yieldPerKill,
        source:'附近可见的'+npcLabel(npc)+'有机会掉落这件武器'});
    }
  }
  return results;
}
export function observeHuntWorld(g:Game,p:Player) {
  const data=survey(g,p),x=Math.floor(p.cx/16),y=Math.floor((p.y+p.h-1)/16);
  if (p.onGround) for(const tag of huntingTags(g,p)) remember(data,tag,x,y);
  for(const entity of g.entities.enemies) {
    const e=entity as Enemy;
    if (visible(g,p,e)) remember(data,'npc:'+lootRuleId(e.vanillaNetId,e.vanillaId!),x,y);
  }
  if (g.simulationTick-data.lastWrite>=900) flush(data,g.simulationTick);
}
export function resetHuntSearch(p:Player) { hunts.delete(p); }
export function invalidateHuntGoal(g:Game,p:Player) {
  const h=hunts.get(p);
  if (!h) return;
  if(h.mark) {
    h.mark.failures=Math.min(12,h.mark.failures+1);
    h.rejected.add(markKey(h.mark));
    survey(g,p).dirty=true;
  }
  h.mark=undefined; h.direction*=-1;h.patrol=undefined;h.nextCheck=0;
}
const origins=new WeakMap<ItemDrop,{action:string;guards:Atom[];stack:number;hunter?:Player}>();
function huntGuards(source:DropSource,npc:number):Atom[] {
  return [{key:'npc:'+npc,op:'eq',value:true},
    ...source.conditions.map(c=>({key:conditionKey(c),op:'eq' as const,value:!c.inverted}))];
}
// Only drops actually emitted by this kill can teach a combat method. An
// unrelated stack on the ground is still a useful place observation.
export function noteHuntKill(g:Game,enemy:Enemy,firstDrop:number,wanted?:number,p?:Player) {
  if(!enemy.dead || !enemy.vanillaId) return;
  const npc=lootRuleId(enemy.vanillaNetId,enemy.vanillaId);
  let emittedWanted=false;
  const eligible=(s:DropSource)=>(s.npc===npc || !s.npc) &&
    availableDifficulty(s,g.world.isMaster?2:g.world.isExpert?1:0) && conditionsFit(s,g,enemy);
  for(let i=firstDrop;i<g.entities.drops.length;i++) {
    const drop=g.entities.drops[i];
    if(!(drop instanceof ItemDrop)) continue;
    const vid=ITEM_DEFS[drop.itemId]?.vid;
    if(!vid) continue;
    if(drop.itemId===wanted) emittedWanted=true;
    const source=findDropSources(drop.itemId).find(eligible);
    if(!source) continue;
    origins.set(drop,{action:'hunt:'+vid+':'+npc,guards:huntGuards(source,npc),stack:drop.stack,hunter:p});
  }
  // A failed roll for an eligible target is evidence about this particular
  // producer. A kill of an unrelated enemy supplies no negative evidence.
  if(wanted!==undefined && !emittedWanted) {
    const source=findDropSources(wanted).find(eligible), vid=ITEM_DEFS[wanted]?.vid;
    if(source && vid) skillMemory(p).record('hunt:'+vid+':'+npc,huntGuards(source,npc),
      [{key:'item:'+vid,op:'delta',value:0}],false);
  }
}
export function hasHuntOrigin(drop:ItemDrop){return origins.has(drop);}
function conditionKey(c:{name:string;args?:unknown[]}) {return 'loot:'+c.name+(c.args?.length?JSON.stringify(c.args):'');}
export function reportHuntPickup(g:Game,p:Player,item:number,quantity:number,drop?:ItemDrop) {
  if(quantity<=0) return;
  const origin=drop && origins.get(drop),vid=ITEM_DEFS[item]?.vid;
  if(origin && drop && vid && origin.stack===drop.stack+quantity) {
    origin.stack=drop.stack;
    skillMemory(origin.hunter??p).record(origin.action,origin.guards,[{key:'item:'+vid,op:'delta',value:quantity}],true);
  }
  if(drop && origin && (drop.dead || origin.stack!==drop.stack)) origins.delete(drop);
  const data=survey(g,p);
  remember(data,'item:'+item,Math.floor(p.cx/16),Math.floor((p.y+p.h-1)/16),true);
  flush(data,g.simulationTick);
}
function markKey(m:Landmark) {return m.key+','+m.x+','+m.y;}
function timeFits(s:DropSource,g:Game) {
  const day=s.habitats.includes('Times.DayTime'), night=s.habitats.includes('Times.NightTime');
  return day===night || (g.world.clock.isDay?day:night);
}
function conditionsFit(s:DropSource,g:Game,e:Enemy) {
  if (!s.conditions.length) return true;
  const w=g.world,p=g.localLootPlayerAt?.(e.cx,e.cy) ?? g.player;
  const ctx:NpcDropCtx={rng:forecastRng,type:e.vanillaId!,netId:e.vanillaNetId||e.vanillaId!,
    isExpert:w.isExpert,isMaster:w.isMaster,hardMode:!!w.flags.hardMode,crimson:w.crimson,flags:w.flags,
    x:e.cx,y:e.y,worldSurfaceTile:w.groundLevel,rockLayerTile:w.rockLevel,underworldTileY:w.underworldLine,
    maxTilesX:w.w,maxTilesY:w.h,lifeMax:e.maxHp,friendly:!!e.def.friendly,boss:!!e.def.boss,
    damage:e.def.damage,value:e.def.value??npcValueOf(e.vanillaId!),statueSpawned:e.spawnedFromStatue,
    hp:p.hp,hpMax:p.maxHp,mana:p.mana,manaMax:p.maxMana,hasPlayerTarget:!p.dead,
    ai1:e.ai1,ai3:e.ai3,extraGelWorld:!!(w.seedFlags.tenthAnniversary && w.seedFlags.drunkWorld && !w.seedFlags.remix && !w.seedFlags.notTheBees),
    remixWorld:w.seedFlags.remix,tenthAnniversaryWorld:w.seedFlags.tenthAnniversary,dontStarveWorld:w.seedFlags.theConstant,
    moonEvent:g.moonEventCtx?.()??undefined,extras:g.dropContext?.(null,e.cx,e.cy)};
  return s.conditions.every(c=>{
    // Chance gates can fire whenever the matching event/wave is active. Only
    // the real loot resolver may roll that chance or teach a positive outcome.
    const gate=/^(Pumpkin|Frost)MoonDrop(GatingChance|GateForTrophies)$/.exec(c.name);
    if (gate) {
      const event=ctx.moonEvent;
      const eligible=event?.kind===(gate[1]==='Frost'?1:2) && (gate[2]!=='GateForTrophies' || event.wave>=15);
      return c.inverted ? true : eligible;
    }
    return evalCond(c.name,c.args??[],ctx)!==!!c.inverted;
  });
}
function choose(g:Game,p:Player,item:number,h:Hunt):Decision {
  const x=Math.floor(p.cx/16),y=Math.floor((p.y+p.h-1)/16);
  const allowed=findDropSources(item).filter(s=>availableDifficulty(s,g.world.isMaster?2:g.world.isExpert?1:0));
  if (!allowed.length) return {status:'当前难度查不到这种材料的敌怪掉落来源',failed:true};
  const sources=allowed.filter(s=>s.conditions.every(c=>{
    const hard=['IsHardmode','SoulOfLight','SoulOfNight','LivingFlames'].includes(c.name)||c.name.endsWith('KeyCondition');
    return !hard || !!g.world.flags.hardMode!==!!c.inverted;
  }));
  if (!sources.length) return {status:'这种掉落需要世界进入困难模式',failed:true};
  const onSite=huntingTags(g,p);
  let enemy:Enemy|undefined,bestEnemy=0;
  for(const entity of g.entities.enemies) {
    const e=entity as Enemy;
    if(!visible(g,p,e)) continue;
    const type=lootRuleId(e.vanillaNetId,e.vanillaId!);
    for(const source of sources) {
      if ((source.npc && source.npc!==type) || !conditionsFit(source,g,e)) continue;
      const distance=Math.hypot(e.cx-p.cx,e.cy-p.cy)/16;
      const facts:Record<string,boolean>={['npc:'+type]:true};
      for(const c of source.conditions) facts[conditionKey(c)]=!c.inverted;
      const rank=skillMemory(p).rank('hunt:'+ITEM_DEFS[item]?.vid+':'+type,facts);
      const score=(1+rank)*source.yieldPerKill/(1+distance)/(1+e.hp/40)/(1+e.def.damage/Math.max(1,p.hp));
      if(score>bestEnemy) {bestEnemy=score;enemy=e;}
    }
  }
  if(enemy) {
    h.watching=undefined;
    return {enemy,goal:{x:Math.floor(enemy.cx/16),y:Math.floor((enemy.y+enemy.h-1)/16)},
    status:'寻找材料，正在接近'+npcLabel(enemy.vanillaNetId||enemy.vanillaId!)};
  }
  const ready=sources.filter(s=>timeFits(s,g));
  if(!ready.length) return {status:'等待'+(g.world.clock.isDay?'夜晚':'白天')+'，届时寻找'+npcLabel(sources[0].npc)};
  const available = ready.filter(s=>s.npc===0 || !s.habitats.length ||
    !s.habitats.some(t=>t.startsWith('Invasions.')||t.startsWith('Events.')));
  const candidates=available.length?available:ready;
  const data=survey(g,p);
  const now=g.simulationTick;
  if(h.quiet?.some(m=>m.until<=now))h.quiet=h.quiet.filter(m=>m.until>now);
  const exhausted=(m:Footing)=>h.quiet?.some(q=>Math.hypot(q.x-m.x,q.y-m.y)<50);
  if(candidates.some(s=>s.habitats.some(tag=>onSite.includes(tag)))){
    if(!h.watching || Math.hypot(x-h.watching.x,y-h.watching.y)>55)h.watching={x,y,since:now};
    if(now-h.watching.since>3600 && !exhausted({x,y})){
      (h.quiet??=[]).push({x,y,until:now+18000});
      h.watching=undefined;h.mark=undefined;h.patrol=undefined;
    }
  } else h.watching=undefined;
  let best=0,chosen:Landmark|undefined;
  let target=candidates[0], targetScore=-Infinity;
  for (const s of candidates) {
    const local=s.habitats.some(t=>onSite.includes(t));
    // A known daytime surface slime is a better early target than a late boss with plentiful gel.
    const strength=VANILLA_NPCS[s.npc]?.damage ?? 6;
    const vid=ITEM_DEFS[item]?.vid;
    const learned=skillMemory(p).rank('hunt:'+vid+':'+s.npc,{['npc:'+s.npc]:true});
    const score=s.yieldPerKill*(local?4:1)*(1+learned)/(1+strength/15);
    if(score>targetScore) {target=s;targetScore=score;}
    for(const m of data.marks) {
      const rank=m.key==='item:'+item?8:m.key==='npc:'+s.npc?5:s.habitats.includes(m.key)?2:0;
      if(!rank || h.rejected.has(markKey(m)) || exhausted(m)) continue;
      const d=Math.hypot(x-m.x,y-m.y);
      const value=score*rank*(1+Math.min(4,m.successes))/(1+m.failures)/(1+d/80);
      if(value>best) {best=value;chosen=m;}
    }
  }
  if(exhausted({x,y})){
    const patch=h.quiet!.find(q=>Math.hypot(q.x-x,q.y-y)<50)!;
    const goal=chosen??{x:Math.max(6,Math.min(g.world.w-7,patch.x+h.direction*85)),y};
    h.mark=chosen;h.patrol=undefined;
    return {goal,surface:openSurface(g,p),status:'这里很久没见到目标，转往另一处猎场'};
  }
  // Enemies keep spawning throughout their habitat. On arrival, patrol a
  // nearby observed patch instead of crossing a cliff for an old kill site.
  if(chosen && Math.hypot(x-chosen.x,y-chosen.y)>40 &&
      target.habitats.some(tag=>onSite.includes(tag))){
    chosen=data.marks.filter(m=>target.habitats.includes(m.key) && onSite.includes(m.key) &&
      !h.rejected.has(markKey(m)) && !exhausted(m) && Math.hypot(x-m.x,y-m.y)<=36)
      .sort((a,b)=>Math.hypot(x-a.x,y-a.y)-Math.hypot(x-b.x,y-b.y))[0];
  }
  const arriving=h.mark!==chosen || !h.patrol;
  const far=chosen && Math.hypot(x-chosen.x,y-chosen.y)>(arriving?10:40);
  h.mark=chosen;
  const where=target.habitats.map(habitatLabel).join('、');
  if(chosen && far) { h.patrol=undefined;return {goal:chosen,surface:chosen.y<g.world.groundLevel && openSurface(g,p),
    status:'前往曾经'+(chosen.key.startsWith('item:')?'拾到材料':'观察到猎物或对应地形')+'的位置'}; }
  if(!h.patrol || Math.abs(h.patrol.x-x)<3) {
    // In a known hunting area patrol either side; in unfamiliar terrain extend the frontier.
    const home=chosen?.x ?? x;
    if(chosen) h.direction=h.patrol && h.patrol.x>home ? -1 : 1;
    if(!chosen && target.habitats.includes('Biomes.Ocean')) h.direction=x<g.world.w/2?-1:1;
    if(home+h.direction*24<5 || home+h.direction*24>g.world.w-6) h.direction*=-1;
    let ty=y;
    if(!chosen && target.habitats.some(t=>/Underground|Caverns|TheUnderworld/.test(t))) ty+=8;
    h.patrol={x:Math.max(5,Math.min(g.world.w-6,home+h.direction*24)),y:Math.min(g.world.h-5,ty)};
  }
  return {goal:h.patrol,surface:h.patrol.y<=y && openSurface(g,p),status:'寻找'+npcLabel(target.npc)+(where?'，出没于'+where:'，正在观察附近')};
}
export function huntingDecision(g:Game,p:Player,item:number):Decision {
  let h=hunts.get(p);
  if(!h || h.item!==item) {
    h={item,nextCheck:-Infinity,direction:p.facing||1,rejected:new Set()};hunts.set(p,h);
  }
  if (!h.decision || g.simulationTick>=h.nextCheck || h.decision.enemy?.dead) {
    h.decision=choose(g,p,item,h); h.nextCheck=g.simulationTick+20;
  } else if(h.decision.enemy) {
    const e=h.decision.enemy;
    h.decision.goal={x:Math.floor(e.cx/16),y:Math.floor((e.y+e.h-1)/16)};
  }
  return h.decision;
}
