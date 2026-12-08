// Use the same CanPlace occupancy/anchor rules as ordinary furniture
// (TileObject.cs:342–357,404–716); independent of the player's camera.
import type {Player} from '../entities/Player';
import type {TileStore} from '../world/TileStore';
import {anchorSpecOf,validateAnchors} from '../world/TileAnchorValidator';
import {canHitLinePoint} from '../physics/LineOfSight';
import type {Footing} from './navigation';
import {LIQUID_TYPE} from '../world/TileStore';

// A station just below a shelf can be reached from either side. The tile
// underneath the station itself is its anchor and cannot be the descent.
export function nearbyStationDrop(st:TileStore,b:Player,goal:Footing):Footing|undefined {
  const foot=Math.floor((b.y+b.h-.01)/16),dy=goal.y-foot;
  if(dy<3 || dy>8 || Math.abs(b.cx/16-goal.x)>15)return;
  let best:Footing|undefined,cost=Infinity;
  for(let col=goal.x-4;col<=goal.x+4;col++){
    const cx=(col+1)*16,landing=goal.y-1;
    const left=Math.floor((cx-b.w/2)/16),right=Math.floor((cx+b.w/2-.01)/16);
    if(!st.inBounds(left,foot-2) || !st.inBounds(right,landing))continue;
    const score=Math.abs(cx-b.cx)+Math.abs(col-goal.x)*2;
    if(score>=cost || !canHitLinePoint(st,b.cx,b.cy,cx,(foot-1)*16+8))continue;
    let clear=true;
    for(let x=left;x<=right && clear;x++)for(let y=foot-2;y<=landing;y++){
      const i=st.idx(x,y);
      if(st.isSolid(x,y) || st.liquid[i] && st.liquidType[i]!==LIQUID_TYPE.WATER){clear=false;break;}
    }
    if(!clear)continue;
    let supported=false;
    for(let y=landing+1;y<=goal.y+2 && st.inBounds(right,y);y++){
      if([left,right].some(x=>st.liquid[st.idx(x,y)] && st.liquidType[st.idx(x,y)]!==LIQUID_TYPE.WATER))break;
      if([left,right].some(x=>st.isSolid(x,y) || st.isPlatform(x,y))){supported=true;break;}
    }
    if(supported){cost=score;best={x:col+.5,y:landing};}
  }
  return best;
}

export function findStationSite(st:TileStore,b:Player,sheet:number,style:number,radius:number,ignored?:Set<number>) {
  const spec=anchorSpecOf(sheet,style);
  if (!spec) return;
  const cx=Math.floor(b.cx/16),foot=Math.floor((b.y+b.h-1)/16);
  const rangeY=radius<=6?4:Math.min(18,Math.ceil(radius/2));
  let best:{origin:Footing;stand:Footing;inReach:boolean}|undefined, bestScore=Infinity;
  for(let distance=0;distance<=radius;distance++) {
    if (distance>bestScore+5) break;
    for(const side of (distance?[1,-1]:[1])) {
      const x=cx+distance*side;
      for(let rise=-rangeY;rise<=rangeY;rise++) {
        const y=foot+rise-spec.h+1, floor=y+spec.h;
        if (!st.inBounds(x,y) || !st.inBounds(x+spec.w-1,floor) || ignored?.has(st.idx(x,y))) continue;
        if (spec.anchorBottom && !st.hasTile(x,floor)) continue;
        const px=(x+spec.w/2)*16,py=(floor-.5)*16;
        // The target rectangle must not cover the builder while it is being installed.
        const overlap=b.x<(x+spec.w)*16 && b.x+b.w>x*16 && b.y<floor*16 && b.y+b.h>y*16;
        const near=!overlap && Math.abs(px-b.cx)<=72 && Math.abs(py-b.cy)<=64 &&
          canHitLinePoint(st,b.cx,b.cy,px,py);
        if (radius<=6 && !near) continue;
        const base=distance+Math.abs(rise)*2;
        if (base>=bestScore || !validateAnchors(st,x,y,spec,style)) continue;
        if (near) {bestScore=base;best={origin:{x,y},stand:{x:cx,y:foot},inReach:true};continue;}
        for (const sx of [x-2,x+spec.w+1]) for(let dy=-1;dy<=1;dy++) {
          const sy=floor-1+dy;
          if (!st.inBounds(sx,sy-2) || !st.inBounds(sx,sy+1) ||
              !(st.isSolid(sx,sy+1)||st.isPlatform(sx,sy+1)) ||
              [0,1,2].some(h=>st.isSolid(sx,sy-h)||st.liquid[st.idx(sx,sy-h)]) ||
              !canHitLinePoint(st,sx*16+8,sy*16-10,px,py)) continue;
          const score=base+Math.abs(sx-cx)/4+Math.abs(sy-foot)/4;
          if(score<bestScore){bestScore=score;best={origin:{x,y},stand:{x:sx,y:sy},inReach:false};}
        }
      }
    }
  }
  return best;
}

// Prepare a small bench alcove only when the actual placement search has no
// valid local result. Work uses the same tool hits and paid blocks as travel.
import type {Game} from '../core/Game';
import {bestTool} from './supplies';
import {TILE_DEFS} from '../data/tiles';
import {WALL_HOUSE} from '../world/Housing';
const soil=new Set([0,1,2,3,6,7,8,9,23,24,30,40,57,59,60,61,70,73,74,147,161,166,167,168,169,185,186,187,199,201]);
export class WorkshopAlcove {
  private key=-1;
  private damage=0;
  private after=0;
  private refused=new Map<number,number>();
  private footprint=-1;
  private unavailable=new Map<number,number>();
  step(g:Game,b:Player,sheet:number,style:number,tick:number){
    const st=g.world.store,spec=anchorSpecOf(sheet,style);
    if(!spec || !b.onGround)return false;
    const foot=Math.floor((b.y+b.h-.01)/16);
    const origins=[Math.ceil((b.x+b.w)/16),Math.floor(b.x/16)-spec.w];
    const pick=bestTool(b.inv,'pick');
    const sites=origins.flatMap(x=>[foot+1,foot,foot-1].map(floor=>({x,floor,key:st.idx(x,floor)})));
    sites.sort((a,z)=>Number(z.key===this.footprint)-Number(a.key===this.footprint));
    for(const {x,floor,key:site} of sites){
      if((this.unavailable.get(site)??0)>tick)continue;
      const ops:{x:number;y:number;place:boolean}[]=[];
      let valid=true;
      for(let dx=0;dx<spec.w && valid;dx++)for(let dy=spec.h;dy>=0;dy--){
        const tx=x+dx,ty=floor-dy, i=st.idx(tx,ty);
        if(!st.inBounds(tx,ty) || Math.abs(tx*16+8-b.cx)>64 || Math.abs(ty*16+8-b.cy)>64 ||
          st.wire[i] || st.liquid[i] || st.paint[i] || st.coat[i] || WALL_HOUSE.has(st.wall[i])){valid=false;break;}
        const tile=TILE_DEFS[st.get(tx,ty)];
        if(dy===0 && st.isSolidStrict(tx,ty) && !st.half[i] && !st.slope[i])continue;
        if(st.hasTile(tx,ty)){
          const above=TILE_DEFS[st.get(tx,ty-1)];
          if(!pick || !soil.has(tile?.vanilla?.sheet??-1) || above?.framed && !soil.has(above.vanilla?.sheet??-1) ||
            !g.canKillTile(tx,ty)){valid=false;break;}
          ops.push({x:tx,y:ty,place:false});
        }else if(dy===0) ops.push({x:tx,y:ty,place:true});
      }
      if(!valid || ops.some(op=>(this.refused.get(st.idx(op.x,op.y))??0)>tick))continue;
      if(!ops.length){
        if(validateAnchors(st,x,floor-spec.h,spec,style) &&
          canHitLinePoint(st,b.cx,b.cy,(x+spec.w/2)*16,(floor-.5)*16)){
          // Hold the finished footprint until the next ordinary placement attempt.
          this.footprint=site;return true;
        }
        this.unavailable.set(site,tick+900);continue;
      }
      // Open the approach before attempting attachment on the far wall.
      ops.sort((a,z)=>Number(a.place)-Number(z.place) || Math.abs(a.x*16+8-b.cx)-Math.abs(z.x*16+8-b.cx));
      if(tick<this.after)return true;
      for(const op of ops){
        const key=st.idx(op.x,op.y);
        if(op.place){
          if(!g.placeCompanionFooting(b,op.x,op.y))continue;
          this.footprint=site;this.after=tick+12;return true;
        }
        if(key!==this.key){this.damage=0;this.key=key;}
        const original=st.get(op.x,op.y);
        this.damage=g.hitCompanionOre(b,op.x,op.y,pick!.power,this.damage);
        if(original===st.get(op.x,op.y) && (!this.damage || this.damage>=100)){
          // KillTile can preserve a grounded object even after a full pick hit.
          // Other possible footprints must get a turn, including the opposite side.
          this.refused.set(key,tick+900);this.key=-1;this.damage=0;break;
        }
        if(original!==st.get(op.x,op.y)){this.damage=0;this.key=-1;}
        this.footprint=site;
        b.swingNet={t:pick!.speed,dur:pick!.speed,item:pick!.id,useStyle:1};
        this.after=tick+pick!.speed;return true;
      }
    }
    return false;
  }
}
