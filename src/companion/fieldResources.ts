import {memberSave} from './memberState';
// Frame-dependent harvestables observed in the field. The material IDs mirror
// Game.killTileDropItems (WorldGen.cs:65017-65025, 65515-65535, 65660-65690).
// The game remains responsible for destruction, random rolls and drop quantities.
import { ITEM_BY_KEY } from '../data/items';
import { VI_ID } from '../data/itemKeys';
import { TILE_DEFS } from '../data/tiles';
import type { TileStore } from '../world/TileStore';
import type { Game } from '../core/Game';
import type { Player } from '../entities/Player';
import { knownResourceSite } from './HuntTask';
import { RECIPE_GROUP_ITEMS } from '../data/vanillaRecipes';
import { canHitLinePoint,canHitPoint } from '../physics/LineOfSight';
import { LIQUID_TYPE } from '../world/TileStore';
import type { Footing } from './navigation';

// Deep corruption chasms admit a vertical ray of sky. A narrow passage
// bounded by rock on both sides at multiple heights is still below its banks.
export function inNarrowSurfaceShaft(g:Game,p:Player){
  const st=g.world.store,x=Math.floor(p.cx/16),foot=Math.floor((p.y+p.h-.01)/16);
  let bands=0;
  for(const rise of [2,7,12,17]){
    const y=foot-rise;
    const wall=(dir:number)=>{
      for(let step=1;step<=8;step++)if(st.isSolid(x+step*dir,y))return true;
      return false;
    };
    if(wall(-1) && wall(1) && ++bands>=2)return true;
  }
  return false;
}

/** A dry landing visible from the waterline of an underground lake. The
 * vertical shaft above the middle of the lake has no anchor to climb from. */
export function visibleWaterBank(g:Game,p:Player){
  const st=g.world.store,x=Math.floor(p.cx/16),y=Math.floor((p.y+p.h-.01)/16);
  const water=(tx:number,ty:number)=>st.inBounds(tx,ty) && st.liquid[st.idx(tx,ty)]>0 && st.liquidType[st.idx(tx,ty)]===LIQUID_TYPE.WATER;
  let line:number|undefined;
  for(let ty=y-5;ty<=y+3;ty++)if(water(x,ty) && !water(x,ty-1)){line=ty;break;}
  if(line===undefined)return;
  let best:{x:number;y:number}|undefined,score=Infinity;
  for(let dx=-22;dx<=22;dx++)for(let rise=-1;rise<=4;rise++){
    const tx=x+dx,ty=line-rise,cost=Math.abs(dx)+Math.abs(rise)*1.5;
    if(cost>=score || !st.inBounds(tx,ty+1) || !(st.isSolid(tx,ty+1)||st.isPlatform(tx,ty+1)) ||
      st.isSolid(tx,ty) || st.isSolid(tx,ty-1) || st.isSolid(tx,ty-2) || st.liquid[st.idx(tx,ty)] ||
      !canHitPoint(st,p.cx,p.cy,tx*16+8,ty*16-4))continue;
    best={x:tx,y:ty};score=cost;
  }
  return best;
}

// Remember the position of an actual immersion on a mining approach. Small
// lava releases at the underworld ore face are handled at that face instead.
export function observeDeepPool(g:Game,p:Player,x:number,y:number){
  const w=g.world,save=memberSave(g,p);
  if(!save || p.hp<=0 || y<w.groundLevel || y>=w.underworldLine-12 || !p.touchesLava(w))return;
  const pools=save.deepLavaPools??=[];
  if(pools.some(q=>Math.abs(q.x-x)<15 && Math.abs(q.y-y)<8))return;
  pools.push({x,y});if(pools.length>20)pools.shift();
}

export class PoolApproach {
  private detour?:{pool:Footing;lane:number;at:Footing;tick:number};
  next(at:Footing,depth:number,pools:readonly Footing[],width:number,tick:number,known:readonly {path:Footing[]}[]){
    let d=this.detour;
    if(d && (depth<=d.pool.y+5 || at.y>d.pool.y+9 || at.y<d.pool.y-54))this.detour=d=undefined;
    if(!d){
      const pool=pools.find(p=>depth>p.y+5 && at.y>=p.y-36 && at.y<p.y-3 && Math.abs(p.x-at.x)<23);
      if(!pool)return;
      let lane:number|undefined,best=Infinity;
      for(const trail of known)for(const point of trail.path){
        const dx=Math.abs(point.x-pool.x),dy=Math.abs(point.y-at.y);
        if(dx<29 || dx>75 || dy>10)continue;
        const cost=Math.abs(point.x-at.x)+dy*3;
        if(cost<best){lane=point.x;best=cost;}
      }
      const side=at.x===pool.x?(at.x<width/2?1:-1):Math.sign(at.x-pool.x);
      d=this.detour={pool,lane:lane??pool.x+side*32,at:{...at},tick};
    }
    if(Math.abs(at.x-d.at.x)+Math.abs(at.y-d.at.y)>=5){d.at={...at};d.tick=tick;}
    if(tick-d.tick>900){d.lane=d.pool.x-Math.sign(d.lane-d.pool.x)*36;d.tick=tick;}
    d.lane=Math.max(5,Math.min(width-6,d.lane));
    if(Math.abs(at.x-d.lane)>3)return {x:d.lane,y:Math.min(at.y,d.pool.y-9)};
    return {x:d.lane,y:d.pool.y+10};
  }
}

export function harvestItem(sheet:number|undefined, frameX:number):number|undefined {
  switch (sheet) {
    case 61: return frameX===144 ? 331 : frameX===162 ? 223 : undefined;
    case 703: {
      const segment=Math.floor(frameX/18);
      return segment===8 ? 331 : segment===9 ? 223 : segment===6 || segment===7 ? 208 : 195;
    }
    case 3: case 110: return frameX===144 ? 5 : undefined;
    case 24: return frameX===144 ? 60 : undefined;
    case 201: return frameX===270 ? 2887 : undefined;
    case 51: return 150;
    case 571: return 4564;
    case 227: return 1107+Math.floor(frameX/34);
    default: return undefined;
  }
}

const habitats:Record<number,string> = {
  331:'Biomes.UndergroundJungle',223:'Biomes.UndergroundJungle',5:'Biomes.Surface',
  60:'Biomes.TheCorruption',2887:'Biomes.TheCrimson',4564:'Biomes.Jungle',
};
export const resourceHabitat=(vid:number):string|undefined=>habitats[vid];

const sandHeadings=new WeakMap<Player,number>();
/** On an ordinary world both coasts have sand. Prefer a desert or beach
 *  already seen, otherwise travel to the nearer coast on the surface. */
export function sandSurveyGoal(g:Game,p:Player) {
  const x=Math.floor(p.cx/16),y=Math.floor((p.y+p.h-1)/16);
  const dir=sandHeadings.get(p)??(x<g.world.w/2?-1:1);
  sandHeadings.set(p,dir);
  const known=[knownResourceSite(g,'Biomes.Desert',x,y,p),knownResourceSite(g,'Biomes.Ocean',x,y,p)]
    .filter((site):site is NonNullable<typeof site>=>!!site && site.y<g.world.groundLevel+6 && (site.x-x)*dir>32)
    .sort((a,b)=>Math.abs(a.x-x)-Math.abs(b.x-x))[0];
  if(known) return known;
  const shore=Math.min(65,Math.floor(g.world.w/6));
  return {x:dir<0 ? shore : g.world.w-shore-1,y:Math.min(y,g.world.spawnY || g.world.groundLevel)};
}

/** Glass accepts the extracted AnySand group, including hardened sand. Keep
 *  explicit requests for plain sand exact; the recipe planner opts into this group. */
export function nearestVisibleSand(g:Game,p:Player):number|undefined {
  const st=g.world.store,x=Math.floor(p.cx/16),y=Math.floor(p.cy/16);
  let best=Infinity, vid:number|undefined;
  for(let ty=Math.max(2,y-10);ty<=Math.min(st.h-3,y+12);ty++) for(let tx=Math.max(2,x-32);tx<=Math.min(st.w-3,x+32);tx++) {
    const found=TILE_DEFS[st.get(tx,ty)]?.drop, d=Math.abs(tx-x)+Math.abs(ty-y);
    if(d>=best || typeof found!=='number' || !RECIPE_GROUP_ITEMS[27]?.includes(found) || !st.hasTile(tx,ty)) continue;
    if(![[-1,0],[1,0],[0,-1],[0,1]].some(([dx,dy])=>!st.isSolid(tx+dx,ty+dy)
      && canHitLinePoint(st,p.cx,p.cy,(tx+dx)*16+8,(ty+dy)*16+8))) continue;
    best=d;vid=found;
  }
  return vid;
}

export function materialAt(store:TileStore,x:number,y:number):number|undefined {
  if (!store.hasTile(x,y)) return;
  const def=TILE_DEFS[store.get(x,y)];
  if (!def) return;
  const vid=harvestItem(def.vanilla?.sheet,store.frameX[store.idx(x,y)]);
  if (vid!==undefined) return VI_ID(vid);
  if (def.framed || def.drop==null) return;
  return typeof def.drop==='number' ? VI_ID(def.drop) : ITEM_BY_KEY[def.drop];
}
