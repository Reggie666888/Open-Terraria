// Player.PickTile, Player.PlaceThing_Tiles, Collision.TileCollision. Travel
// uses the actor's actual hitbox, tool cadence, inventory and game physics.
import type {Game} from '../core/Game';
import type {Player} from '../entities/Player';
import {VI_ID} from '../data/itemKeys';
import {TILE_DEFS,TILE_MOSS_SHEETS} from '../data/tiles';
import {TOUCH_DESTROY} from '../stats/TouchDamage';
import {WALL_HOUSE} from '../world/Housing';
import {LIQUID_TYPE} from '../world/TileStore';
import {hasIndependentTileFrame} from '../world/TileAnchorValidator';
import {canHitPoint} from '../physics/LineOfSight';
import type {Footing} from './navigation';
import {bestTool} from './supplies';

// Mining Hellstone (58) releases lava. Only the material-gathering action
// checks for a safe bank before doing that job.
const natural=new Set([0,1,2,6,7,8,9,22,23,25,30,37,40,41,51,53,56,57,59,60,63,64,65,66,67,68,70,112,116,117,123,147,161,162,163,164,166,167,168,169,199,200,203,204,211,221,222,223,224,225,234,396,397,398,399,400,401,403]);
const between=(a:number,z:number)=>Array.from({length:Math.max(0,z-a+1)},(_,i)=>a+i);
export class Expedition {
  private hit?:{key:number;damage:number};
  private swingAfter=0;
  private buildAfter=0;
  private ledge?:Footing & {airborne:boolean};
  private failedClimb?:Footing & {until:number};
  private detour?:{dir:number;x:number;y:number;until:number;axis:'x'|'y'};
  private refused=new Map<number,number>();
  private attempts=0;
  private swimDirection=0;
  private swimLedge?:Footing & {until:number};
  private lavaEscape?:{bank?:Footing;nextLook:number;lastWet:number;vent?:{cx:number;top:number;until:number}};
  debug='';
  reset(){this.ledge=this.hit=this.detour=this.failedClimb=this.swimLedge=this.lavaEscape=undefined;this.refused.clear();this.attempts=this.swimDirection=0;}
  step(g:Game,b:Player,goal:Footing,tick:number):boolean {
    const st=g.world.store;
    const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-0.01)/16);
    const left=Math.floor(b.x/16),right=Math.floor((b.x+b.w-.01)/16),top=Math.floor((b.y+.05)/16);
    const dx=goal.x*16+8-b.cx,dy=goal.y-y;
    const hazardous=(tx:number,ty:number)=>!st.inBounds(tx,ty) || !!(st.liquid[st.idx(tx,ty)] &&
      [LIQUID_TYPE.LAVA,LIQUID_TYPE.SHIMMER].includes(st.liquidType[st.idx(tx,ty)] as 2|4));
    const foot=between(left,right);
    const waterAt=(tx:number,ty:number)=>{
      if(!st.inBounds(tx,ty))return false;
      const i=st.idx(tx,ty);
      return st.liquid[i]>100 && st.liquidType[i]===LIQUID_TYPE.WATER;
    };
    const atWaterSurface=!b.onGround && !waterAt(x,top-1) && (() => {
      for(let ty=y;ty<=y+3;ty++){
        if(st.isSolid(x,ty) || st.isPlatform(x,ty))return false;
        if(waterAt(x,ty))return true;
      }
      return false;
    })();
    if(!atWaterSurface)this.swimDirection=0;
    const unsafeDrop=()=>foot.some(tx=>{
      for(let ty=y+1;ty<=y+12;ty++){
        if(hazardous(tx,ty))return true;
        if(st.isSolid(tx,ty))break;
      }
      return false;
    });
    const cut=(cells:Footing[]):'clear'|'work'|'blocked'=>{
      for(const {x:tx,y:ty} of cells) {
        if(hazardous(tx,ty)) return 'blocked';
        const key=st.idx(tx,ty),def=TILE_DEFS[st.get(tx,ty)],sheet=def?.vanilla?.sheet;
        const solid=st.isSolid(tx,ty);
        if(!solid && !(st.hasTile(tx,ty) && sheet===51)) continue;
        // Liquid.Update flows down and sideways through a newly opened cell.
        // Keep the final block holding lava or shimmer out of the passage.
        if(solid && (hazardous(tx,ty-1)||hazardous(tx-1,ty)||hazardous(tx+1,ty))) return 'blocked';
        if(sheet===undefined || !(natural.has(sheet) || TILE_MOSS_SHEETS.has(sheet)) || st.wire[key] || st.paint[key] || st.coat[key] ||
          st.paintWall[key] || WALL_HOUSE.has(st.wall[key]) || (this.refused.get(key)??0)>tick) return 'blocked';
        // Do not undermine an occupied multi-tile object or cut a tree's base.
        const aboveType=st.get(tx,ty-1),above=TILE_DEFS[aboveType];
        const aboveSheet=above?.vanilla?.sheet??-1,up=st.idx(tx,ty-1);
        const safeAbove=aboveSheet>=0 && (hasIndependentTileFrame(aboveType) || TOUCH_DESTROY.has(aboveType)) &&
          !st.wire[up] && !st.paint[up] && !st.coat[up] && !st.paintWall[up] && !WALL_HOUSE.has(st.wall[up]);
        if(st.hasTile(tx,ty-1) && above?.framed && !safeAbove && ![3,24,51,61,73,74,82,83,84,185,186,187,201].includes(aboveSheet)) return 'blocked';
        if(tick<this.swingAfter)return 'work';
        const pick=bestTool(b.inv,'pick');
        if(!pick)return 'blocked';
        const old=st.get(tx,ty),damage=g.hitCompanionOre(b,tx,ty,pick.power,this.hit?.key===key?this.hit.damage:0);
        this.swingAfter=tick+pick.speed;
        b.swingNet={t:pick.speed,dur:pick.speed,item:pick.id,useStyle:1};
        const sameTile=st.hasTile(tx,ty) && st.get(tx,ty)===old;
        this.hit=sameTile && damage>0 && damage<100?{key,damage}:undefined;
        // KillTile can decline the final hit (WorldGen.cs:64041–64252).
        // Observe the tile slot after the swing before continuing this route.
        if(sameTile && (!damage || damage>=100)){this.refused.set(key,tick+900);return 'blocked';}
        return 'work';
      }
      return 'clear';
    };
    const support=(tx:number,ty:number)=>{
      if(tick<this.buildAfter || !st.inBounds(tx,ty) || st.hasTile(tx,ty)) return false;
      if(g.placeCompanionFooting?.(b,tx,ty) || (b.inv.countOf(VI_ID(94)) && g.placeCompanionPlatform?.(b,tx,ty))){
        this.buildAfter=tick+12;return true;
      }
      return false;
    };
    const burning=b.touchesLava(g.world);
    if(burning || this.lavaEscape){
      const escape=this.lavaEscape??={nextLook:0,lastWet:tick};
      if(burning)escape.lastWet=tick;
      if(!burning && (b.onGround || tick-escape.lastWet>90)){this.lavaEscape=undefined;}
      else{
        this.debug='离开岩浆';b.inputJump=true;
        if(tick>=escape.nextLook){
          escape.nextLook=tick+15;
          let best=Infinity;escape.bank=undefined;
          for(let ty=Math.max(4,y-16);ty<=y+1;ty++)for(let tx=Math.max(3,x-18);tx<=Math.min(st.w-4,x+18);tx++){
            const cost=Math.abs(tx-x)+Math.abs(ty-y);
            if(cost>=best || !(st.isSolid(tx,ty+1)||st.isPlatform(tx,ty+1)))continue;
            const clear=(col:number)=>[0,1,2].every(h=>!st.isSolid(col,ty-h) && !hazardous(col,ty-h));
            if(!clear(tx) || !clear(tx-1) || !clear(tx+1) ||
              !canHitPoint(st,b.cx,b.cy,tx*16+8,ty*16-6))continue;
            best=cost;escape.bank={x:tx,y:ty};
          }
        }
        const bank=escape.bank;
        if(bank)b.inputX=Math.abs((bank.x+.5)*16-b.cx)>5?Math.sign((bank.x+.5)*16-b.cx):0;
        // A hard overhang can leave the only exit beside the actor. Scout
        // visible air at the liquid line without striking its sealing blocks.
        if(escape.vent && (tick>=escape.vent.until || Math.abs(escape.vent.cx-b.cx)<5))escape.vent=undefined;
        if(!escape.vent && foot.some(tx=>between(top-3,top-1).some(ty=>st.isSolid(tx,ty)))){
          // The surface can be behind a low lip. Swim along a visible,
          // body-wide passage underneath it before trying to rise again.
          let best=0;
          for(let submerge=0;submerge<=64;submerge+=8){
            const high=Math.floor((b.y+submerge)/16),low=Math.floor((b.y+submerge+b.h-.01)/16);
            if(foot.some(col=>between(top,low).some(row=>st.isSolid(col,row))))break;
            for(const dir of [-1,1])for(let d=1;d<=14;d++){
              const cx=b.cx+dir*d*16;
              const cols=between(Math.floor((cx-b.w/2)/16),Math.floor((cx+b.w/2-.01)/16));
              if(cols.some(col=>!st.inBounds(col,low) || between(high,low).some(row=>st.isSolid(col,row))))break;
              if(d<2 || cols.some(col=>between(high-3,high-1).some(row=>st.isSolid(col,row))))continue;
              if(!canHitPoint(st,b.cx,b.cy,cx,b.y+submerge+b.h/2))continue;
              const score=40-d-submerge/4;
              if(score>best){best=score;escape.vent={cx,top:b.y+submerge,until:tick+180};}
              break;
            }
          }
        }
        if(escape.vent){
          const through=escape.vent;
          b.inputX=Math.sign(through.cx-b.cx);b.inputJump=b.y>through.top+3;
        }
        // On a sheer wall the swimmer can jump clear of the surface and
        // extend an attached, dry foothold. Placement checks real support,
        // reach, body intersection and the remaining stock.
        if((!bank || escape.vent) && !burning){
          const row=Math.ceil((b.y+b.h)/16);
          for(const tx of [x,...foot,x-1,x+1]){
            if(!hazardous(tx,row) && support(tx,row)){escape.bank={x:tx,y:row-1};break;}
          }
        }
        return true;
      }
    }
    const swimToLedge=()=>{
      const ledge=this.swimLedge;
      if(!ledge)return false;
      if(tick>ledge.until || dy>=0 || !st.isSolid(ledge.x,ledge.y) ||
        (b.onGround && y<ledge.y)){
        this.swimLedge=undefined;
        return false;
      }
      const gap=(ledge.x+.5)*16-b.cx;
      b.inputX=Math.abs(gap)>4?Math.sign(gap):0;
      b.inputJump=true;
      this.debug='游向落脚点';
      return true;
    };
    if(swimToLedge())return true;
    if(this.ledge) {
      const ledge=this.ledge;
      if(Math.abs(x-ledge.x)>2 || y>ledge.y+2 || goal.y>=ledge.y) this.ledge=undefined;
      else if(ledge.airborne && b.onGround) {
        if(y>=ledge.y) this.failedClimb={x,y,until:tick+240};
        this.ledge=undefined;
      }
      else {
        if(!b.onGround) ledge.airborne=true;
        b.inputJump=true;
        if(b.y+b.h<=ledge.y*16+.001 && [ledge.x,...foot.filter(tx=>tx!==ledge.x)].some(tx=>support(tx,ledge.y))) this.ledge=undefined;
      }
    }
    const climb=()=>{
      if(atWaterSurface){
        if(!this.swimDirection)this.swimDirection=dx<0?-1:1;
        b.inputJump=true;
        // A sheer bank offers no natural landing. Extend it at the actual
        // waterline using the same block, reach and attachment as a player.
        const surface=between(top-1,y+3).find(ty=>waterAt(x,ty) && !waterAt(x,ty-1));
        if(dy<-3 && surface!==undefined){
          for(let d=1;d<=5;d++)for(const dir of [this.swimDirection,-this.swimDirection]){
            const wall=x+d*dir, lip=wall-dir;
            if(!st.isSolid(wall,surface-1) || !st.isSolid(wall,surface-3) ||
              [1,2,3].some(up=>st.isSolid(lip,surface-up)))continue;
            if(!support(lip,surface) || !st.isSolid(lip,surface))continue;
            this.swimLedge={x:lip,y:surface,until:tick+240};
            return swimToLedge();
          }
        }
        if(horizontal(this.swimDirection))return true;
        this.swimDirection*=-1;
        return horizontal(this.swimDirection);
      }
      if(this.failedClimb && tick<this.failedClimb.until && Math.abs(this.failedClimb.x-x)<=1 &&
        Math.abs(this.failedClimb.y-y)<=1) return false;
      const result=cut(foot.map(tx=>({x:tx,y:top-1})));
      if(result!=='clear') return result==='work';
      b.inputJump=true;
      if(b.onGround && !this.ledge) this.ledge={x,y,airborne:false};
      return true;
    };
    const horizontal=(dir:number)=>{
      const tx=dir>0?right+1:left-1;
      if (tx<3 || tx>st.w-4) return false;
      const wall=between(top,y).map(ty=>({x:tx,y:ty}));
      // Step over low obstacles on open terrain.
      if(st.isSolid(tx,y) && !st.isSolid(tx,y-1) && !st.isSolid(tx,y-2) &&
        !st.isSolid(tx,y-3) && foot.every(fx=>!st.isSolid(fx,top-1))){
        b.inputX=dir;b.inputJump=true;return true;
      }
      const result=cut(wall);
      if(result!=='clear') return result==='work';
      {
        let safeLanding=false, danger=false;
        // A held jump can lift the body six tiles. Check the dry landing
        // throughout the arc so a rejected crossing is not retried midair.
        const depthLimit=b.onGround?3:10;
        for(let depth=1;depth<=depthLimit;depth++) {
          if(hazardous(tx,y+depth)){danger=true;break;}
          if(waterAt(tx,y+depth)){safeLanding=true;break;}
          if(st.isSolid(tx,y+depth)||st.isPlatform(tx,y+depth)){safeLanding=true;break;}
        }
        if(!safeLanding && (dy<=2 || danger)){
          if(tick<this.buildAfter)return true;
          if(st.hasTile(tx,y+1) && TILE_DEFS[st.get(tx,y+1)]?.vanilla?.sheet===51)
            return cut([{x:tx,y:y+1}])==='work';
          if(!support(tx,y+1)){
            // A 20px body can overhang a single block. Its leading foot
            // column is then the missing link between this ledge and tx.
            if(b.onGround && foot.some(fx=>support(fx,y+1)))return true;
            return false;
          }
        }
      }
      b.inputX=dir;
      if(b.inWater && dy<=1) b.inputJump=true;
      return true;
    };
    const descend=()=>{
      if(unsafeDrop())return false;
      // Collision.cs:1610–1631 places the feet inside the occupied row on
      // half-blocks and floor slopes. Include that row of the collision box.
      const floorRows=b.onGround?[y,y+1]:[y+1];
      const result=cut(floorRows.flatMap(ty=>foot.map(tx=>({x:tx,y:ty}))));
      if(result!=='clear') return result==='work';
      b.inputDown=true;return true;
    };
    let detour=this.detour;
    if(detour && (tick>=detour.until || (detour.axis==='x'?Math.abs(x-detour.x):Math.abs(y-detour.y))>=5)){
      if(detour.axis==='x' && dy>0 && unsafeDrop()) {
        // Continue along the same bank while the open drop ahead is hazardous.
        detour.x=x;detour.until=tick+480;
      } else detour=this.detour=undefined;
    }
    const longitudinal=Math.abs(dx)>10 && (Math.abs(dy)<5 || Math.abs(dx)/16>=Math.abs(dy));
    if(detour) {
      this.debug='绕行'+detour.axis+detour.dir;
      if(detour.axis==='x'?horizontal(detour.dir):detour.dir<0?climb():descend())return true;
      this.detour=undefined;
    }
    if(longitudinal || Math.abs(dy)<=1 && Math.abs(dx)>4){
      this.debug='横向'+Math.sign(dx);
      if(horizontal(Math.sign(dx))) return true;
      const preferred=dy>2?1:-1;
      for(const dir of [preferred,-preferred]){
        if(!(dir<0?climb():descend()))continue;
        this.detour={dir,axis:'y',x,y,until:tick+420};this.attempts++;
        return true;
      }
      return false;
    }
    if(dy!==0){
      this.debug=dy<0?'上行':'下行';
      if(dy<0?climb():descend())return true;
      const dir=(Math.abs(dx)>40?Math.sign(dx):this.attempts%2?-1:1);
      this.detour={dir,axis:'x',x,y,until:tick+480};this.attempts++;
      return horizontal(dir);
    }
    return false;
  }
}
