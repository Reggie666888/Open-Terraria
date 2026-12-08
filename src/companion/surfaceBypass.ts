import type { World } from '../world/World';
import type { Player } from '../entities/Player';
import type { Footing } from './navigation';
import { canHitLinePoint, canHitPoint } from '../physics/LineOfSight';
import { LIQUID_TYPE } from '../world/TileStore';

/** Find an open descent visible beside the actor. In a chasm, aiming at
 * a distant station directly can press the miner against the near bank. */
export function visibleVerticalPassage(w:World,b:Player,goal:Footing,accept?:(p:Footing)=>boolean):Footing|undefined {
  const x=Math.floor(b.cx/16), y=Math.floor((b.y+b.h-.01)/16),st=w.store;
  if(Math.abs(goal.y-y)<8 || y>=w.underworldLine-20)return;
  let best:Footing|undefined,score=Infinity;
  for(const range of [14,8])for(let dx=-12;dx<=12;dx++){
    const depth=Math.sign(goal.y-y)*Math.min(range,Math.abs(goal.y-y));
    const tx=x+dx+.5,ty=y+depth,cx=tx*16+8;
    const left=Math.floor((cx-b.w/2)/16),right=Math.floor((cx+b.w/2-.01)/16);
    if(!st.inBounds(left,ty+2)||!st.inBounds(right,y-2))continue;
    const cost=Math.abs(tx-x)+.35*Math.abs(goal.x-tx)-.35*Math.abs(depth);
    if(cost>=score || accept && !accept({x:tx,y:ty}) || !(canHitPoint(st,b.cx,b.cy,cx,ty*16-8) ||
      canHitLinePoint(st,b.cx,b.y+1,cx,ty*16-8)))continue;
    let clear=true;
    for(let col=left;col<=right && clear;col++)for(let row=Math.min(y,ty)-2;row<=Math.max(y,ty)+(depth>0?2:0);row++){
      const i=st.idx(col,row);
      if(st.isSolid(col,row) || st.liquid[i] && (st.liquidType[i]===LIQUID_TYPE.LAVA ||
        st.liquidType[i]===LIQUID_TYPE.SHIMMER)){clear=false;break;}
    }
    if(clear){best={x:tx,y:ty};score=cost;}
  }
  return best;
}

// The foot of a projecting bank can have a walkable floor in both directions.
// Measure progress toward the destination so pacing under its lip does not
// reset the recovery. Back out first, then gain height in a clear column.
export class SurfaceBypass {
  private track?:{dir:number;edge:number;since:number};
  private route?:{dir:number;edge:number;height:number;phase:'exit'|'rise'|'cross';until:number};

  next(w:World,b:Player,goal:Footing,tick:number):Footing|undefined {
    const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-.01)/16),st=w.store;
    const dir=Math.sign(goal.x-x);
    let route=this.route;
    if(route && (tick>route.until || (goal.x-route.edge)*route.dir<0 ||
      (x-route.edge)*route.dir>=6)) route=this.route=undefined;
    if(!route){
      if(!dir || Math.abs(goal.x-x)<5 || Math.abs(goal.y-y)>28 || y>w.groundLevel+8){
        this.track=undefined;return;
      }
      const track=this.track;
      if(!track || track.dir!==dir || (x-track.edge)*dir>=3){
        this.track={dir,edge:x,since:tick};return;
      }
      if(tick-track.since<420)return;
      this.track=undefined;
      route=this.route={dir,edge:track.edge,height:Math.min(y,goal.y)-8,phase:'exit',until:tick+3600};
    }
    if(route.phase==='exit'){
      let clear=true;
      const left=Math.floor(b.x/16),right=Math.floor((b.x+b.w-.01)/16);
      for(let tx=left;tx<=right && clear;tx++)
        for(let ty=Math.floor(b.y/16)-1;ty>=route.height-2;ty--)
          if(!st.inBounds(tx,ty) || st.isSolid(tx,ty)){clear=false;break;}
      if(!clear)return {x:Math.max(3,Math.min(w.w-4,x-route.dir*6)),y};
      route.phase='rise';
    }
    if(route.phase==='rise'){
      if(y>route.height || !b.onGround)return {x,y:route.height};
      route.phase='cross';
    }
    return {x:route.edge+route.dir*8,y:route.height};
  }
}
