import {memberSave} from './memberState';
// WorldGen.CheckOrb (WorldGen.cs:54259-54358), UseBossSpawners
// (Player.cs:43107-43121,43194-43208), and the native NPC drop rules.
import type { Game } from '../core/Game';
import { VI_ID } from '../data/itemKeys';
import { ITEM_DEFS } from '../data/items';
import { TILE_INTERNAL_BY_SHEET } from '../data/tiles';
import { itemCombat, projGravSpec, resolveAmmoProjId } from '../data/vanillaItemCombat';
import { itemFuncOfVid } from '../data/vanillaItemFunc';
import { projectileData } from '../data/vanillaProjectiles';
import { VANILLA_RECIPES } from '../data/vanillaRecipes';
import { Arrow } from '../entities/Arrow';
import type { Enemy } from '../entities/Enemy';
import { ItemDrop } from '../entities/ItemDrop';
import type { Player } from '../entities/Player';
import { canHitLinePoint, canHitPoint } from '../physics/LineOfSight';
import { companionRegion, huntingDecision, knownResourceSite, openSurface, rememberGrowingSite } from './HuntTask';
import type { Footing } from './navigation';
import { bestTool,strongestFieldBow } from './supplies';

export type EvilStep =
  | {kind:'prepare'; itemId:number; quantity:number; status:string}
  | {kind:'travel'; goal:Footing; surface?:boolean; surfaceExit?:boolean; status:string}
  | {kind:'combat'; enemy:Enemy; status:string}
  | {kind:'working'; status:string};
interface Survey {
  nextLook:number; orb?:Footing; damage:number; nextHit:number; nextShot:number;
  focus?:Enemy; dodge?:number; dodgeUntil?:number;
  returning?:boolean; fighting?:boolean;
  lastPrey?:number;
  loot?:Map<ItemDrop,Footing>;
  motion?:WeakMap<Enemy,{x:number;y:number;vx:number;vy:number;tick:number}>;
  arena?:{floor:Footing; perch:Footing; started:number; deck?:Footing; buildAfter?:number; ready?:boolean};
  bankSurvey?:{from:Footing;tick:number;bank?:Footing};
  firingLane?:{x:number;y:number;until:number};
  lastX:number; lastY:number; direction:number;
  garden?:Footing; beds?:Footing[]; weed?:Footing; nextGardenLook?:number; gardenDirection?:number;
  gardenWalk?:{goal:Footing;status:string;best:number;progress:number;until:number};
  blockedBank?:Footing & {until:number};
  seekProgress?:{edge:number;dir:number;since:number};
}
const surveys=new WeakMap<Player,Survey>();

interface AltarSurvey {
  passages:Map<string,Footing>; visited:Set<string>; nextLook:number; chosen:number;
  target?:Footing; altar?:Footing; territory?:Footing; direction:number; entered:boolean; last:Footing; checked:number;
}
const altarSurveys=new WeakMap<Player,AltarSurvey>();
const passageKey=(p:Footing)=>`${Math.floor(p.x/8)},${Math.floor(p.y/6)}`;

// CorruptionPass / WorldGen.cs:76210-76240 places altars in the lower
// chasms; 15825-15885 also scatters them in ordinary underground caves.
// Follow locally visible openings. Remember explored branches so returning
// to a biome landmark cannot send the explorer back to the same entrance.
export function surveyEvilAltars(g:Game,p:Player,tick:number):Extract<EvilStep,{kind:'travel'}> {
  const st=g.world.store, x=Math.floor(p.cx/16), y=Math.floor((p.y+p.h-1)/16), here={x,y};
  let s=altarSurveys.get(p);
  if(!s){s={passages:new Map(),visited:new Set(),nextLook:0,chosen:0,direction:1,entered:false,last:here,checked:tick};altarSurveys.set(p,s);}
  const region=companionRegion(g,p);
  if(region.zoneCorrupt || region.zoneCrimson){s.entered=true;s.territory=here;}
  else if(s.territory && !s.altar && Math.abs(x-s.territory.x)>36){
    // A return to spawn or a long tunnel may carry the surveyor outside
    // the evil region. The neighboring ordinary cave is a different search.
    s.target=undefined;s.direction=Math.sign(s.territory.x-x);
    s.last=here;s.checked=tick;
    return {kind:'travel',goal:s.territory,surface:openSurface(g,p),status:'返回亲自勘察过的邪恶地带，继续沿地下裂谷寻找祭坛'};
  }
  if(!s.entered){
    const travel=seekEvil(g,p,stateFor(p),g.world.crimson);
    if(travel.kind==='travel')return travel;
  }
  const key=passageKey(here);
  if(tick>=s.nextLook){
    s.nextLook=tick+45;
    s.visited.add(key);s.passages.delete(key);
    const altar=TILE_INTERNAL_BY_SHEET.get(26);
    for(let ty=y-5;ty<=y+35;ty+=2) for(let tx=x-32;tx<=x+32;tx+=2){
      if(st.inBounds(tx,ty) && st.get(tx,ty)===altar && canHitPoint(st,p.cx,p.cy,tx*16+8,ty*16+8))s.altar={x:tx,y:ty};
      if(!st.inBounds(tx,ty+2) || st.isSolid(tx,ty) || st.isSolid(tx,ty-1) || st.isSolid(tx,ty-2) ||
         st.isSolid(tx+1,ty-1) && st.isSolid(tx-1,ty-1) || st.liquid[st.idx(tx,ty)]>128)continue;
      // A surface terrace is not an entrance. Below the surface, lateral
      // chambers matter as well as deeper branches. An open shaft has no floor in sight.
      if(ty<y+6 && (y<g.world.groundLevel-8 || Math.abs(tx-x)<8 || !st.isSolid(tx,ty+1)))continue;
      const at={x:tx,y:ty},k=passageKey(at);
      if(s.visited.has(k) || !canHitPoint(st,p.cx,p.cy,tx*16+8,ty*16-8))continue;
      const previous=s.passages.get(k);
      if(!previous || ty>previous.y)s.passages.set(k,at);
    }
    if(s.target && (s.visited.has(passageKey(s.target)) || tick-s.chosen>720)){
      s.visited.add(passageKey(s.target));s.passages.delete(passageKey(s.target));s.target=undefined;
    }
    if(!s.target && s.passages.size){
      const cost=(a:Footing)=>Math.abs(a.x-x)+Math.abs(a.y-y)-1.45*Math.min(30,a.y-y);
      s.target=[...s.passages.values()].sort((a,b)=>cost(a)-cost(b))[0];s.chosen=tick;
    }
  }
  if(s.altar && st.get(s.altar.x,s.altar.y)===TILE_INTERNAL_BY_SHEET.get(26))
    return {kind:'travel',goal:s.altar,status:'靠近观察到的天然祭坛'};
  if(s.target)return {kind:'travel',goal:s.target,status:'沿看见的裂谷通道寻找天然祭坛'};
  if(tick-s.checked>=600){
    if(Math.abs(x-s.last.x)<5 || x>g.world.w-70 || x<70)s.direction*=-1;
    s.last=here;s.checked=tick;
  }
  return {kind:'travel',surface:y<g.world.groundLevel-14,
    goal:{x:Math.min(st.w-10,Math.max(10,x+s.direction*40)),y},status:'勘察新的邪恶地表裂口和相邻洞穴'};
}
function stateFor(p:Player):Survey {
  let state=surveys.get(p);
  if (!state) {
    state={nextLook:0,damage:0,nextHit:0,nextShot:0,lastX:-100,lastY:-100,direction:1};
    surveys.set(p,state);
  }
  return state;
}

const evilFoe=(e:Enemy)=>!e.dead && [13,14,15,266,267].includes(e.vanillaId??-1);
const evilOre=new Set([56,880]),evilTissue=new Set([86,1329]);
const evilBars=new Map(VANILLA_RECIPES.filter(r=>r.tile===17 && r.items.length===1 && evilOre.has(r.items[0].id)).map(r=>[r.create,r]));
const tissueRecipes=VANILLA_RECIPES.filter(r=>r.items.some(q=>evilTissue.has(q.id)));

// Only a recipe already selected by the live goal can justify withdrawing.
// Compare the whole batch to the real inventory; bars still to smelt cost
// their ordinary recipe in ore. A loose drop never satisfies this check.
export function carriesEvilRecipe(p:Player,wanted:readonly [number,number][]){
  for(const [id,quantity] of wanted){
    const vid=ITEM_DEFS[id]?.vid;
    for(const r of tissueRecipes){
      if(r.create!==vid)continue;
      const batches=Math.ceil(quantity/r.createStack);
      if(r.items.every(q=>{
        const lack=q.stack*batches-p.inv.countOf(VI_ID(q.id));
        if(lack<=0)return true;
        const bar=evilBars.get(q.id);
        return !!bar && p.inv.countOf(VI_ID(bar.items[0].id))>=Math.ceil(lack/bar.createStack)*bar.items[0].stack;
      }))return true;
    }
  }
  return false;
}
export function stockOfArrows(p:Player){
  let total=0;
  for(const slot of p.inv.slots){
    const a=slot && itemCombat(ITEM_DEFS[slot.id]?.vid??-1);
    if(!slot || a?.ammo!==40 || !a.shoot)continue;
    if(!a.consumable)return Infinity;
    total+=slot.stack;
  }
  return total;
}
// Preparation takes an absolute per-item target, so subtract every usable
// non-wooden arrow from the desired total carried by the archer.
const supplyArrows=(p:Player,status:string)=>prepare(40,100-stockOfArrows(p)+p.inv.countOf(VI_ID(40)),status);

// A clear sky ray at the bottom of a chasm does not afford a shot or a dodge.
// Inspect a body-height lane on both sides, allowing one tile of uneven ground.
function wideFiringLane(g:Game,x:number,y:number){
  const st=g.world.store;
  for(let dx=-7;dx<=7;dx++){
    if(!st.inBounds(x+dx,y) || st.isSolid(x+dx,y-1) || st.isSolid(x+dx,y-2) || st.isSolid(x+dx,y-3))return false;
  }
  for(const dir of [-1,1]){
    let footing=0;
    for(let step=1;step<=4;step++){
      const tx=x+step*dir;
      for(let dy=0;dy<=4;dy++)if(st.isSolid(tx,y+dy) || st.isPlatform(tx,y+dy)){footing++;break;}
    }
    if(footing<2)return false;
  }
  return true;
}

function findFiringBank(g:Game,p:Player,s:Survey,x:number,y:number,tick:number):EvilStep {
  let seen=s.bankSurvey;
  if(!seen || tick-seen.tick>=90 || Math.abs(x-seen.from.x)+Math.abs(y-seen.from.y)>6){
    const st=g.world.store;
    seen=s.bankSurvey={from:{x,y},tick};
    let distance=Infinity;
    for(let rise=-2;rise<=26;rise++)for(let dx=-32;dx<=32;dx++){
      const tx=x+dx,ty=y-rise,cost=Math.abs(dx)+Math.abs(rise);
      if(cost<3 || cost>=distance || !st.inBounds(tx,ty+1) || ty>g.world.groundLevel+2 ||
        !(st.isSolid(tx,ty+1)||st.isPlatform(tx,ty+1)) || st.isSolid(tx,ty) || !wideFiringLane(g,tx,ty))continue;
      let exposed=true;
      for(let h=3;h<24;h++)if(st.isSolid(tx,ty-h)){exposed=false;break;}
      if(!exposed || !canHitPoint(st,p.cx,p.cy,tx*16+8,ty*16-10))continue;
      seen.bank={x:tx,y:ty};distance=cost;
    }
  }
  const previous=memberSave(g,p)?.evilBank;
  const goal=seen.bank??(previous && Math.abs(previous.x-x)+Math.abs(previous.y-y)>5?previous:undefined);
  if(goal)return {kind:'travel',goal,status:'返回见过的开阔岸边，在能躲闪和射击的地面迎战'};
  return {kind:'travel',goal:{x,y:y-12},surfaceExit:true,status:'当前裂缝两侧岩壁太近，沿井口上岸寻找开阔地面'};
}

export function rememberEvilApproach(g:Game,p:Player){
  const save=memberSave(g,p);
  if(!save || !p.onGround || g.net?.active)return;
  const at={x:Math.floor(p.cx/16),y:Math.floor((p.y+p.h-1)/16)},r=companionRegion(g,p);
  if((r.zoneCorrupt||r.zoneCrimson) && openSurface(g,p)){
    if(wideFiringLane(g,at.x,at.y))save.evilBank=at;
    const state=surveys.get(p);if(state)state.returning=false;
    save.evilApproach=[at];return;
  }
  if(surveys.get(p)?.returning)return;
  const trail=save.evilApproach;
  if(!trail?.length)return;
  const distance=(b:Footing)=>Math.abs(b.x-at.x)+Math.abs(b.y-at.y);
  if(distance(trail[trail.length-1])>60){save.evilApproach=[trail[0]];return;}
  if(distance(trail[trail.length-1])<5)return;
  const back=trail.findIndex(b=>distance(b)<4);
  if(back>=0)trail.splice(back+1);else if(trail.length<250)trail.push(at);
}

/** The worm's head can pass through the ground and approach from below. Use
 * its measured velocity to leave its path, while concentrating the next
 * shot on a wounded, exposed segment. All movement uses ordinary inputs. */
function moveForShot(g:Game,p:Player,s:Survey,foes:Enemy[],tick:number){
  if(!p.onGround)return false;
  const st=g.world.store,x=Math.floor(p.cx/16),foot=Math.floor((p.y+p.h+.5)/16);
  if(!st.isSolid(x,foot) && !st.isPlatform(x,foot))return false;
  let lane=s.firingLane;
  if(!lane || lane.until<=tick || lane.y!==foot || Math.abs(lane.x-x)>7) {
    lane=undefined;
    let best=-Infinity;
    for(const dir of [1,-1])for(let step=1;step<=6;step++){
      const tx=x+dir*step;
      if(!st.inBounds(tx,foot+1) || !(st.isSolid(tx,foot)||st.isPlatform(tx,foot)) ||
        st.isSolid(tx,foot-1) || st.isSolid(tx,foot-2) || st.isSolid(tx,foot-3))break;
      if(step<2)continue;
      const cx=tx*16+8,cy=p.cy;
      let visible=0;
      for(const e of foes){
        if(e.dontTakeDamage || Math.abs(e.cx-cx)>34*16 || Math.abs(e.cy-cy)>34*16)continue;
        if(canHitLinePoint(st,cx,cy,e.cx,e.cy))visible++;
        if(visible>=4)break;
      }
      // A gap under an ordinary platform admits downward shots. If the
      // worm is still underground, change observation sides after a short wait.
      let below=0;
      for(;below<8;below++)if(st.isSolid(tx,foot+below))break;
      const score=visible*20+below+(step>=3?2:0)-step*.1;
      if(score>best){best=score;lane={x:tx,y:foot,until:tick+55};}
    }
    s.firingLane=lane;
  }
  if(!lane)return false;
  const dx=lane.x*16+8-p.cx;
  p.inputX=Math.abs(dx)>3?Math.sign(dx):0;
  return true;
}

export function fightEvilBoss(g:Game,p:Player,tick:number,withdraw?:()=>boolean):string|undefined {
  if(g.net?.active)return;
  const foes=((g.entities.enemies??[]) as Enemy[]).filter(e=>evilFoe(e) && Math.hypot(e.cx-p.cx,e.cy-p.cy)<75*16);
  if(!foes.length)return;
  if(!(strongestFieldBow(p.inv) && stockOfArrows(p)) && !((p.inv.countOf(VI_ID(96)) || p.inv.countOf(VI_ID(800))) && p.inv.countOf(VI_ID(97))))
    return withdraw?.()?'带着已经收齐的材料撤离':undefined;
  const s=stateFor(p);
  s.fighting=true;
  const motion=s.motion??=new WeakMap();
  const exposed:{e:Enemy;score:number;dx:number;dy:number}[]=[];
  let target:Enemy|undefined,score=Infinity,threat:Enemy|undefined,danger=Infinity;
  for(const e of foes){
    const dx=e.cx-p.cx,dy=e.cy-p.cy,d=Math.hypot(dx,dy);
    if(!canHitLinePoint(g.world.store,p.cx,p.cy,e.cx,e.cy))continue;
    const old=motion.get(e),elapsed=old?tick-old.tick:0;
    const moved=old && elapsed>0 && elapsed<=4 && Math.hypot(e.cx-old.x,e.cy-old.y)<24*elapsed;
    const observed={x:e.cx,y:e.cy,vx:moved?(e.cx-old.x)/elapsed:e.vx,vy:moved?(e.cy-old.y)/elapsed:e.vy,tick};
    motion.set(e,observed);
    const vx=observed.vx-p.vx,vy=observed.vy-p.vy;
    const t=Math.min(18,Math.max(0,-(dx*vx+dy*vy)/(vx*vx+vy*vy||1)));
    const miss=Math.hypot(dx+vx*t,dy+vy*t);
    const risk=miss+t*2+(e.vanillaId===13||e.vanillaId===266?0:26);
    if(risk<danger){danger=risk;threat=e;}
    if(e.dontTakeDamage || d>34*16)continue;
    const cost=d/24+e.hp*.45-(s.focus===e?35:0);
    const lead=Math.min(16,d/13);
    exposed.push({e,score:cost,dx:dx+lead*observed.vx,dy:dy+lead*observed.vy});
    if(cost<score){score=cost;target=e;}
  }
  if(tick>=s.nextShot && p.inv.countOf(VI_ID(51)) && exposed.length>1){
    // A shot along the length of the worm can hit several separate hurtboxes.
    score=Infinity;
    for(const first of exposed){
      const len=Math.hypot(first.dx,first.dy)||1;
      let hits=0;
      for(const other of exposed){
        if(first.dx*other.dx+first.dy*other.dy>0 &&
           Math.abs(first.dx*other.dy-first.dy*other.dx)/len<other.e.w*.5+4)hits++;
      }
      const cost=first.score-Math.min(14,hits)*9;
      if(cost<score){score=cost;target=first.e;}
    }
  }
  if(target){s.focus=target;s.firingLane=undefined;shootCompanionRanged(g,p,target,tick);}
  const x=Math.floor(p.cx/16), y=Math.floor((p.y+p.h-1)/16), st=g.world.store;
  const loot=s.loot??=new Map();
  let dropped:ItemDrop|undefined,lootDistance=Infinity,heart:ItemDrop|undefined,heartDistance=Infinity;
  for(const item of g.entities.drops){
    if(!(item instanceof ItemDrop) || item.dead)continue;
    const healing=item.pickup==='heart' && p.hp<p.maxHp-10;
    if(!healing && ![56,86,880,1329].includes(ITEM_DEFS[item.itemId]?.vid??-1))continue;
    const d=Math.hypot(item.cx-p.cx,item.cy-p.cy);
    if(d>38*16 || !canHitPoint(st,p.cx,p.cy,item.cx,item.cy))continue;
    if(healing){if(d<heartDistance){heart=item;heartDistance=d;}continue;}
    loot.set(item,{x:Math.floor(item.cx/16),y:Math.floor(item.cy/16)});
    if(d<lootDistance){dropped=item;lootDistance=d;}
  }
  const urgent=heart && heartDistance<12*16 ? heart : p.hp<p.maxHp*.4 && lootDistance<14*16 ? dropped : undefined;
  if(!(urgent && urgent===heart) && withdraw?.()){
    if(threat && danger<140 && p.onGround)p.inputJump=true;
    return '材料已实际收齐，边还击边返回';
  }
  if(urgent){
    p.inputX=Math.sign(urgent.cx-p.cx);
    p.inputDown=urgent.cy>p.cy+24 && st.isPlatform(x,y+1);
    p.inputJump=!p.inputDown && (urgent.cy<p.cy-16 || st.isSolid(x+p.inputX,y));
    return urgent===heart?'趁战斗空档去接触实际掉落的红心':'趁节段死亡接近并收取战利品';
  }
  if(threat && danger<140){
    if(!s.dodge || tick>=(s.dodgeUntil??0)){
      const away=p.cx>=threat.cx?1:-1;
      // Against a mostly horizontal charge, crossing over the approaching
      // head clears its trailing body. Side-step a rising head instead.
      s.dodge=Math.abs(threat.vx)>Math.abs(threat.vy)*1.5 && Math.abs(p.cy-threat.cy)<64 ? -away : away;
      s.dodgeUntil=tick+22;
    }
    const tx=x+s.dodge*2;
    p.inputX=s.dodge;
    const deck=s.arena?.ready && s.arena.deck;
    if(deck && y<=deck.y+1 && !st.isSolid(tx,deck.y) && !st.isPlatform(tx,deck.y))p.inputX=Math.sign(deck.x*16+8-p.cx);
    p.inputJump=threat.cy>p.cy-24 || st.isSolid(tx,y) || st.isSolid(tx,y-1);
    return '侧移避开邪恶首领来路并反击';
  }
  if(dropped && lootDistance<18*16 && (!s.arena?.deck || foes.length<3 || loot.size>=8 || dropped.cy/16<s.arena.deck.y)){
    p.inputX=Math.sign(dropped.cx-p.cx);p.inputJump=dropped.cy<p.cy-16;return '趁首领转向收取节段掉落';
  }
  if(!target && moveForShot(g,p,s,foes,tick))return '沿可落脚的台面变换射角，观察首领露出的节段';
  return target?'瞄准受伤的首领节段连续射击':'等候邪恶首领进入射程';
}

// Use the same projectile and ammo metadata as the basic player guns and wooden bow.
// Only these single-projectile weapons are supported here; burst and magic weapons
// have different use rules. Arrow performs its normal tile, hit, immunity and kill checks.
export function shootCompanionRanged(g:Game,p:Player,target:Enemy,tick:number):boolean {
  const dx=target.cx-p.cx,dy=target.cy-p.cy, distance=Math.hypot(dx,dy);
  if (g.net?.active || target.dead || target.dontTakeDamage || target.def.friendly || distance>34*16 ||
      !distance || !canHitLinePoint(g.world.store,p.cx,p.cy,target.cx,target.cy)) return false;
  const boss=[13,14,15,266,267].includes(target.vanillaId??-1);
  const piercing=boss || !!(target.wormNext || target.wormFollow);
  let arrow=(piercing?[51,47,41,40]:[40,41,47,51]).find(vid=>p.inv.countOf(VI_ID(vid)));
  if(arrow===undefined)for(const s of p.inv.slots){
    const vid=s && ITEM_DEFS[s.id]?.vid,a=vid && itemCombat(vid);
    if(vid && a && a.ammo===40 && a.shoot){arrow=vid;break;}
  }
  const gun=[96,800].find(vid=>p.inv.countOf(VI_ID(vid)) && p.inv.countOf(VI_ID(97)));
  const bow=arrow && strongestFieldBow(p.inv);
  const weapon=piercing && bow && (arrow===51 || arrow===47)?bow:gun??bow;
  if (!weapon) return false;
  const state=stateFor(p);
  if (state.nextShot>tick) return true;
  const w=itemCombat(weapon)!, bullet=weapon===bow?arrow!:97, a=itemCombat(bullet)!;
  const pid=resolveAmmoProjId(weapon,bullet,w.useAmmo!,w.shoot,a.shoot), gravity=projGravSpec(pid);
  const speed=(w.shootSpeed??0)+(a.shootSpeed??0), perTick=speed*(1+(projectileData(pid)?.extraUpdates??0));
  const flight=Math.min(distance/perTick,17);
  const observed=state.motion?.get(target);
  const ax=dx+(observed?.vx??target.vx)*flight, ay=dy+(observed?.vy??target.vy)*flight;
  const norm=Math.hypot(ax,ay)||1;
  const dmg=Math.max(1,Math.floor(((w.damage??0)+(a.damage??0))*p.damageMult('ranged')));
  if (a.consumable && !p.inv.remove(VI_ID(bullet),1)) return false;
  p.facing=dx<0?-1:1;
  const duration=w.useTime!;
  p.swingNet={t:duration,dur:duration,item:VI_ID(weapon),useStyle:5};
  const shot=new Arrow(p.cx,p.cy,ax*speed/norm,ay*speed/norm,dmg,(w.knockBack??0)+(a.knockBack??0),pid,
    {grav:gravity.grav,gravDelay:gravity.delay});
  shot.ownerPlayer=p;
  g.entities.add(shot,'projectiles');
  g.persistCompanionSupplies(p);
  g.playSfxWav?.(weapon===bow?'Item_5':'Item_11',1,p.cx,p.cy);
  state.nextShot=tick+duration;
  return true;
}

function visibleOrb(g:Game,p:Player,crimson:boolean):Footing|undefined {
  const st=g.world.store, sheet=TILE_INTERNAL_BY_SHEET.get(31);
  const x=Math.floor(p.cx/16), y=Math.floor(p.cy/16);
  let best:Footing|undefined, cost=Infinity;
  for(let ty=Math.max(2,y-34);ty<=Math.min(st.h-3,y+34);ty++) {
    for(let tx=Math.max(2,x-47);tx<=Math.min(st.w-3,x+47);tx++) {
      if(st.get(tx,ty)!==sheet) continue;
      const i=st.idx(tx,ty), distance=Math.abs(tx-x)+Math.abs(ty-y);
      if ((st.frameX[i]>=36)!==crimson || distance>=cost ||
          !canHitLinePoint(st,p.cx,p.cy,tx*16+8,ty*16+8)) continue;
      cost=distance;best={x:tx,y:ty};
    }
  }
  return best;
}
const prepare=(vid:number,quantity:number,status:string):EvilStep=>({kind:'prepare',itemId:VI_ID(vid),quantity,status});

function seekEvil(g:Game,p:Player,state:Survey,crimson:boolean,garden=false):EvilStep {
  const x=Math.floor(p.cx/16), y=Math.floor((p.y+p.h-1)/16);
  const plant=VI_ID(crimson?2887:60);
  const crop=garden && (knownResourceSite(g,'growing:'+plant,x,y,p) ||
    knownResourceSite(g,'item:'+plant,x,y,p) || memberSave(g,p)?.evilBank);
  const known=crop || knownResourceSite(g,crimson?'Biomes.TheCrimson':'Biomes.TheCorruption',x,y,p)
    || knownResourceSite(g,crimson?'Biomes.UndergroundCrimson':'Biomes.UndergroundCorruption',x,y,p);
  if(known && Math.abs(known.x-x)>32) {
    state.direction=Math.sign(known.x-x);
    return {kind:'travel',goal:known,surface:garden || known.y<g.world.groundLevel,status:'返回观察过的邪恶群系'};
  }
  if(x>=g.world.w-60) state.direction=-1;
  if(x<=60) state.direction=1;
  const last=state.seekProgress, now=g.simulationTick;
  if(!last || last.dir!==state.direction || (x-last.edge)*state.direction>=5){
    state.seekProgress={edge:x,dir:state.direction,since:now};
  }else if(now-last.since>720){
    state.direction*=-1;
    state.seekProgress={edge:x,dir:state.direction,since:now};
  }
  const surface=y>g.world.groundLevel+16 && knownResourceSite(g,'Biomes.Surface',x,y,p);
  return {kind:'travel',surface:true,goal:surface||{x:Math.min(g.world.w-40,Math.max(40,x+48*state.direction)),
    y:Math.min(y,g.world.groundLevel-5)},status:'前往邪恶群系寻找珠心和召唤材料'};
}

// Real, exposed evil grass can grow another plant when the occupied cell above
// it is cleared. Gather any ripe mushrooms first; clip ordinary growth on the
// way through the patch, then survey the next stretch while it grows back.
function tendEvilGrass(g:Game,p:Player,tick:number,state:Survey,crimson:boolean):EvilStep|undefined {
  const st=g.world.store, scene=companionRegion(g,p);
  const x=Math.floor(p.cx/16), y=Math.floor((p.y+p.h-1)/16);
  const patrol=()=>{
    state.gardenDirection??=state.direction;
    if(x<=15)state.gardenDirection=1;
    if(x>=g.world.w-16)state.gardenDirection=-1;
    return {x:Math.max(12,Math.min(g.world.w-13,x+state.gardenDirection*40)),y:Math.min(y,state.garden?.y??y)};
  };
  const distance=(at:Footing)=>Math.abs(at.x-x)+Math.abs(at.y-y);
  const allowed=(at:Footing)=>!state.blockedBank || tick>=state.blockedBank.until ||
    Math.abs(at.x-state.blockedBank.x)+Math.abs(at.y-state.blockedBank.y)>8;
  const bank=()=>{
    if(state.garden && Math.abs(state.garden.x-x)>8 && allowed(state.garden))return state.garden;
    return state.beds?.filter(b=>Math.abs(b.x-x)>8 && b.y<y+6 && allowed(b))
      .sort((a,b)=>Math.abs(a.x-x)-Math.abs(b.x-x))[0]??patrol();
  };
  const travel=(choose:()=>Footing,status:string):EvilStep=>{
    let walk=state.gardenWalk;
    if(walk){
      const d=distance(walk.goal);
      if(d<walk.best-2){walk.best=d;walk.progress=tick;}
      const arrived=Math.abs(walk.goal.x-x)<=3 && Math.abs(walk.goal.y-y)<=5;
      if(arrived || tick-walk.progress>660 || tick>=walk.until){
        if(!arrived){
          state.blockedBank={...walk.goal,until:tick+1800};
          state.gardenDirection=-(state.gardenDirection??state.direction);
        }
        walk=state.gardenWalk=undefined;
      }
    }
    if(!walk){
      const goal=choose();
      walk=state.gardenWalk={goal,status,best:distance(goal),progress:tick,until:tick+3000};
    }
    return {kind:'travel',surface:true,goal:walk.goal,status:walk.status};
  };
  if (!(crimson?scene.zoneCrimson:scene.zoneCorrupt)) {
    if(!state.garden)return seekEvil(g,p,state,crimson,true);
    return travel(()=>{
      const goal=bank();
      // Continue into the biome after reclaiming its edge. Reusing the
      // outgoing heading sends each succeeding patrol straight back out.
      if(goal.x!==x)state.gardenDirection=Math.sign(goal.x-x);
      return goal;
    },'回到观察过的邪恶草地采蘑菇');
  }
  const plant=TILE_INTERNAL_BY_SHEET.get(crimson?201:24), grass=TILE_INTERNAL_BY_SHEET.get(crimson?199:23);
  const thorn=TILE_INTERNAL_BY_SHEET.get(crimson?352:32), mushroom=crimson?270:144;
  if (tick>=(state.nextGardenLook??0)) {
    state.nextGardenLook=tick+35;state.weed=undefined;
    let best=Infinity, bedDistance=Infinity, bed:Footing|undefined;
    for(let ty=Math.max(2,y-11);ty<Math.min(st.h-3,y+12);ty++) for(let tx=Math.max(2,x-29);tx<Math.min(st.w-3,x+30);tx++) {
      if(st.get(tx,ty+1)!==grass || !(canHitLinePoint(st,p.cx,p.cy,tx*16+8,ty*16+8) ||
          (!st.isSolid(tx,ty-1) && canHitLinePoint(st,p.cx,p.y+4,tx*16+8,ty*16-4)))) continue;
      const d=Math.abs(tx-x)+Math.abs(ty-y), type=st.get(tx,ty);
      if(d<bedDistance && Math.abs(tx-x)<12 && st.inBounds(tx,ty-16)) {
        let sky=true;
        for(let h=1;h<=16;h++)if(st.isSolid(tx,ty-h)){sky=false;break;}
        if(sky){bed={x:tx,y:ty};bedDistance=d;}
      }
      if(type!==plant && type!==thorn) continue;
      const ripe=st.frameX[st.idx(tx,ty)]===mushroom && type===plant;
      if(!ripe && (Math.abs(tx*16+8-p.cx)>42 || Math.abs(ty*16+8-p.cy)>50)) continue;
      const cost=d+(ripe?0:100);
      if(cost<best) {best=cost;state.weed={x:tx,y:ty};}
    }
    if(bed && openSurface(g,p) && (!state.garden || bed.y<state.garden.y+10)) {
      state.garden=bed;
      const beds=state.beds??=[];
      if(!beds.some(b=>Math.abs(b.x-bed!.x)<12 && Math.abs(b.y-bed!.y)<8)){
        beds.push(bed);if(beds.length>32)beds.shift();
        rememberGrowingSite(g,VI_ID(crimson?2887:60),bed,p);
      }
    }
  }
  const at=state.weed, pick=bestTool(p.inv,'pick');
  if(at && pick && st.hasTile(at.x,at.y)) {
    if (Math.abs(p.cx-at.x*16-8)>62 || Math.abs(p.cy-at.y*16-8)>62)
      return {kind:'travel',goal:at,surface:true,status:'前往可采的邪恶植物'};
    if(tick>=state.nextHit) {
      g.hitCompanionOre(p,at.x,at.y,pick.power,0);
      p.swingNet={t:pick.speed,dur:pick.speed,item:pick.id,useStyle:1};
      state.nextHit=tick+pick.speed;state.nextGardenLook=state.nextHit;
    }
    return {kind:'working',status:'采集邪恶草上的植物，留出蘑菇生长的位置'};
  }
  if(!state.garden) return seekEvil(g,p,state,crimson,true);
  if(y-state.garden.y>10 || !openSurface(g,p)) {
    return travel(bank,'沿上次经过的岸边回到露天草地');
  }
  return travel(patrol,'沿邪恶草地巡查新长出的蘑菇');
}

export function evilProgression(g:Game,p:Player,desiredInternalId:number,tick:number):EvilStep|undefined {
  const vid=ITEM_DEFS[desiredInternalId]?.vid, crimson=g.world.crimson;
  if (g.net?.active) return;
  if (vid===(crimson?2887:60) || vid===(crimson?1330:68)) {
    if(strongestFieldBow(p.inv) && stockOfArrows(p)<15 &&
        !((p.inv.countOf(VI_ID(96)) || p.inv.countOf(VI_ID(800))) && p.inv.countOf(VI_ID(97))))
      return supplyArrows(p,'补充在邪恶群系自卫所需的箭');
  }
  if(vid===(crimson?1330:68) && !g.world.seedFlags.remix){
    const state=stateFor(p), prey=huntingDecision(g,p,desiredInternalId).enemy;
    if(prey){state.lastPrey=tick;return {kind:'combat',enemy:prey,status:'迎击观察到的召唤材料猎物'};}
    state.lastPrey??=tick;
    if(tick-state.lastPrey>900 && !openSurface(g,p)){
      return {kind:'travel',goal:{x:Math.floor(p.cx/16),y:Math.floor(p.y/16)-10},surfaceExit:true,
        status:'洞中长时间没有猎物，换到露天邪恶猎场'};
    }
    if(openSurface(g,p)){
      const region=companionRegion(g,p);
      if(!(crimson?region.zoneCrimson:region.zoneCorrupt))return seekEvil(g,p,state,crimson);
      state.lastPrey=tick;
    }
  }
  if(vid===(crimson?2887:60)) return tendEvilGrass(g,p,tick,stateFor(p),crimson);
  if (vid!==(crimson?1329:86) && vid!==(crimson?880:56)) return;
  const state=stateFor(p);
  const x=Math.floor(p.cx/16), y=Math.floor((p.y+p.h-1)/16);
  const summon=crimson?1331:70;
  if(state.loot){
    let nearest:Footing|undefined,rank=Infinity;
    for(const [drop,seen] of state.loot){
      if(drop.dead || !g.entities.drops.includes(drop)){state.loot.delete(drop);continue;}
      if(drop.itemId!==desiredInternalId)continue;
      const d=Math.abs(seen.x-x)+Math.abs(seen.y-y);
      if(d<rank){nearest=seen;rank=d;}
    }
    if(nearest && rank>2)return {kind:'travel',goal:nearest,status:'返回亲眼见过的首领掉落处取材料'};
  }
  let closest:Enemy|undefined, distance=Infinity, active=false;
  for(const e of g.entities.enemies as Enemy[]) {
    if (e.dead || !(crimson ? e.vanillaId===266 || e.vanillaId===267 : [13,14,15].includes(e.vanillaId??-1))) continue;
    active=true;
    const d=Math.abs(e.cx-p.cx)+Math.abs(e.cy-p.cy);
    if (e.dontTakeDamage || d>=distance || d>70*16 || !canHitLinePoint(g.world.store,p.cx,p.cy,e.cx,e.cy)) continue;
    closest=e;distance=d;
  }
  if (closest) {
    if (shootCompanionRanged(g,p,closest,tick)) return {kind:'working',status:'瞄准邪恶首领的可受伤部位射击'};
    return {kind:'combat',enemy:closest,status:'迎击邪恶首领，收集它的掉落物'};
  }
  if (active) return {kind:'working',status:'在邪恶群系等候首领再次进入射程'};
  if(state.fighting){state.fighting=false;state.arena=undefined;state.focus=undefined;}
  if (tick>=state.nextLook || Math.abs(state.lastX-x)+Math.abs(state.lastY-y)>12) {
    const orb=visibleOrb(g,p,crimson);
    if (state.orb?.x!==orb?.x || state.orb?.y!==orb?.y) state.damage=0;
    state.orb=orb;state.nextLook=tick+90;state.lastX=x;state.lastY=y;
  }
  const orb=state.orb;
  if (orb && g.world.store.get(orb.x,orb.y)===TILE_INTERNAL_BY_SHEET.get(31)) {
    const hammer=p.inv.slots.find(s=>s && itemFuncOfVid(ITEM_DEFS[s.id]?.vid??-1)?.hammer);
    if (!hammer) return prepare(196,1,'已看见邪恶珠心，制作能打碎它的锤');
    if (Math.abs(p.cx-orb.x*16-8)>64 || Math.abs(p.cy-orb.y*16-8)>64)
      return {kind:'travel',goal:orb,status:'靠近看见的邪恶珠心'};
    if (tick>=state.nextHit) {
      const hit=g.hitCompanionOrb(p,orb.x,orb.y,hammer.id,state.damage);
      const duration=itemCombat(ITEM_DEFS[hammer.id].vid!)?.useTime??25;
      p.swingNet={t:duration,dur:duration,item:hammer.id,useStyle:1};
      state.damage=hit;state.nextHit=tick+duration;
      if(hit>=100 || !hit) {state.orb=undefined;state.nextLook=tick+duration;}
    }
    return {kind:'working',status:'用锤打碎邪恶珠心'};
  }
  // The expedition itself crosses hostile territory. Arm before going there;
  // an equipped gun with bullets already covers this capability.
  const armedGun=(p.inv.countOf(VI_ID(96)) || p.inv.countOf(VI_ID(800))) && p.inv.countOf(VI_ID(97));
  if(!armedGun && !strongestFieldBow(p.inv)) return prepare(39,1,'制作弓以防卫前往邪恶群系的路途');
  if(!armedGun && stockOfArrows(p)<15) return supplyArrows(p,'备好防身用的箭');
  const scene=companionRegion(g,p);
  if(p.inv.countOf(VI_ID(summon)) && !crimson && !g.world.seedFlags.remix && !state.arena && !openSurface(g,p)){
    state.returning=true;
    const trail=memberSave(g,p)?.evilApproach;
    while(trail?.length && Math.abs(trail[trail.length-1].x-x)+Math.abs(trail[trail.length-1].y-y)<=5)trail.pop();
    const site=trail?.[trail.length-1];
    if(site)return {kind:'travel',goal:site,status:'携带召唤物沿经过的地道返回露天作战地点'};
    return {kind:'travel',goal:{x,y:y-12},surfaceExit:true,status:'观察当前洞顶和井口，携带召唤物返回露天'};
  }
  if (crimson?scene.zoneCrimson:scene.zoneCorrupt) {
    if (!p.inv.countOf(VI_ID(summon))) return prepare(summon,1,'筹备能引出邪恶首领的召唤物');
    // Prefer a sustainable distance weapon before initiating combat in the open.
    if (!armedGun) {
      if(stockOfArrows(p)<100)return supplyArrows(p,'制作与弓配套的箭');
      const piercing=p.inv.countOf(VI_ID(51)), stars=p.inv.countOf(VI_ID(75)), arrows=p.inv.countOf(VI_ID(40));
      const affordable=Math.min(100-piercing,stars*10,Math.floor(arrows/10)*10);
      if(affordable>=10)return prepare(51,piercing+affordable,'用已有的坠落之星和木箭制作能穿透节段的小丑之箭');
    }
    // A worm accelerates within earth. A short elevated firing position
    // leaves a clear line on the exposed charge and room to jump over it.
    // The ordinary expedition navigator actually builds and charges the steps.
    if(!crimson && !g.world.seedFlags.remix && !state.arena && !wideFiringLane(g,x,y))
      return findFiringBank(g,p,state,x,y,tick);
    if(!crimson && !state.arena && openSurface(g,p) &&
        [2,3,172].reduce((n,v)=>n+p.inv.countOf(VI_ID(v)),0)>=19){
      if(p.inv.countOf(VI_ID(94))<6 && p.inv.countOf(VI_ID(9))>=3)
        return prepare(94,6,'用现有木材制作能向下射击的平台');
      state.arena={floor:{x,y},perch:{x,y:y-13},started:tick};
    }
    const arena=state.arena;
    if(arena && !arena.ready && tick-arena.started<1800){
      if(!arena.deck){
        if(y>arena.perch.y+1 || !p.onGround)return {kind:'travel',goal:arena.perch,status:'用携带的方块搭高迎战的射击位置'};
        const st=g.world.store;
        const footing=[x,x-1,x+1].find(tx=>st.isSolid(tx,y+1));
        if(footing!==undefined)arena.deck={x:footing,y:y+1};
      }
      if(arena.deck){
        const deck=arena.deck,st=g.world.store;
        const next=[1,-1,2,-2,3,-3].map(dx=>deck.x+dx).find(tx=>!st.isSolid(tx,deck.y) && !st.isPlatform(tx,deck.y));
        if(next!==undefined){
          if(tick>=(arena.buildAfter??0)){
            if(!g.placeCompanionPlatform(p,next,deck.y))g.placeCompanionFooting(p,next,deck.y);
            arena.buildAfter=tick+12;
          }
          return {kind:'working',status:'从支柱顶部逐格搭出射击平台'};
        }
        if(!p.onGround || Math.abs(p.cx/16-deck.x-1.5)>1.2)
          return {kind:'travel',goal:{x:deck.x+1,y:deck.y-1},status:'在搭好的射击平台上站稳'};
        arena.ready=true;
      }
    }
    if(!crimson && !g.world.seedFlags.remix && !wideFiringLane(g,x,y)){
      state.arena=undefined;
      return findFiringBank(g,p,state,x,y,tick);
    }
    if (tick>=state.nextHit) {
      state.nextHit=tick+45;
      g.consumeCompanionIronskin(p);
      if(g.summonBoss(crimson?'brain_of_cthulhu':'eater_of_worlds_head',{onPlayer:true,target:p})){
        p.inv.remove(VI_ID(summon),1);g.persistCompanionSupplies(p);
      }
    }
    return {kind:'working',status:'在邪恶群系使用召唤物'};
  }
  return seekEvil(g,p,state,crimson);
}
