// ShiniesPass.ts (WorldGen.cs:5863–5892, 15144–15152) distributes common
// ore in soil/rock bands and six gems in deep stone. Never inspect hidden veins.
import type { Game } from '../core/Game';
import { TILE_DEFS } from '../data/tiles';
import type { Player } from '../entities/Player';
import type { TileStore } from '../world/TileStore';
import type { World } from '../world/World';
import { WALL_HOUSE } from '../world/Housing';
import { bestTool } from './supplies';
import type { Footing } from './navigation';

const commonOres=new Set([11,12,13,14,699,700,701,702]);
const gems=new Set([177,178,179,180,181,182]);
export function mineralDepth(vid:number,world:World) {
  // UnderworldPass seeds Hellstone veins in the bottom 140 rows (WorldGen.cs:13697–13918).
  // Obsidian forms wherever lava touches water (Liquid.cs:888–1115); survey the lava band.
  if (vid===174) return world.h-140;
  if (vid===173) return world.lavaLine || world.rockLevel+8;
  if (vid===56 || vid===880) return world.seedFlags.remix ? world.groundLevel+12 : world.rockLevel+8;
  if (gems.has(vid) || [13,14,701,702].includes(vid)) return world.rockLevel+8;
  if (vid===3 || commonOres.has(vid)) return world.groundLevel+12;
  return undefined;
}

export function surveyDepth(vid:number,world:World,band:number) {
  const first=mineralDepth(vid,world);
  if(first===undefined) return;
  // ShiniesPass.ts:57-64 increases the number of copper/iron veins in the
  // lower bands. Sample as far as the rock layer after a shallow survey fails.
  const stride=commonOres.has(vid)?Math.max(24,Math.ceil((world.rockLevel-first)/3)):24;
  return Math.min(world.h-12,first+band*stride);
}

// Natural grass and loose surface piles are removable by ordinary mining.
// Echo furniture versions use separate tile IDs. Native hits still resolve drops.
const excavatable=new Set([0,1,2,3,59,60,73,185,186,187]);
const inertOre=new Set([6,7,8,9,63,64,65,66,67,68,166,167,168,169]);
function safeEnvelope(st:TileStore,p:Footing,dir:number,grade:0|1=1) {
  // Include the supports, adjacent walls and ceiling. Cutting a furniture
  // anchor or releasing a liquid/falling block can destroy an entire object.
  for(let dx=0;dx<=3;dx++) for(let dy=-4;dy<=3;dy++) {
    const x=p.x+dir*dx,y=p.y+dy;
    if (!st.inBounds(x,y)) return false;
    const i=st.idx(x,y);
    if (st.liquid[i] || st.wire[i] || st.paint[i] || st.coat[i] || st.paintWall[i] || WALL_HOUSE.has(st.wall[i])) return false;
    if (!st.hasTile(x,y)) continue;
    const sheet=TILE_DEFS[st.get(x,y)]?.vanilla?.sheet;
    // A previously built platform beside the new passage can stay in place.
    // The cut-cell check below still forbids removing it.
    if (sheet===undefined || (!excavatable.has(sheet) && !inertOre.has(sheet) && sheet!==19)) return false;
  }
  if (!(st.isSolid(p.x,p.y+1) || (grade===0 && st.isPlatform(p.x,p.y+1)))) return false;
  for(const dx of [1,2]) {
    const x=p.x+dir*dx;
    if(grade===1) {
      if(!st.isSolid(x,p.y+2)) return false;
    } else if(![1,2,3].some(d=>st.isSolid(x,p.y+d)||st.isPlatform(x,p.y+d))) return false;
    for(let y=p.y-2;y<=p.y+grade;y++) {
      if(!st.hasTile(x,y)) continue;
      const sheet=TILE_DEFS[st.get(x,y)]?.vanilla?.sheet??-1;
      if(!excavatable.has(sheet) && (grade!==0 || !inertOre.has(sheet))) return false;
    }
  }
  return true;
}

export function canStartTread(st:TileStore,p:Footing,dir:number,grade:0|1=1) {
  if (!safeEnvelope(st,p,dir,grade)) return false;
  for (const dx of [1,2]) for (let y=p.y-2;y<=p.y+grade;y++) {
    if (st.hasTile(p.x+dx*dir,y)) return true;
  }
  return false;
}

type Result={kind:'working'|'blocked'|'arrived';message:string;unsafeSite?:boolean;brokeBlock?:boolean};
export class StairExcavation {
  active=false;
  private from?:Footing;
  private dir=1;
  grade:0|1=1;
  private nextHit=0;
  private lastCell=-1;
  private damage=0;
  private remaining=64;
  private budget=64;
  private expires=0;
  pause() {this.active=false;this.from=undefined;}
  reset() {
    this.active=false;this.from=undefined;this.damage=0;this.lastCell=-1;this.remaining=this.budget=64;
  }
  planDepth(levels:number) {
    // A tread clears at most two columns of four blocks. Budget once for the
    // route to the resource band; repeated planning must not refill spent hits.
    const required=Math.ceil(levels)*8;
    if (Number.isFinite(required) && required>this.budget) {
      this.remaining+=required-this.budget;
      this.budget=required;
    }
  }
  step(g:Game,b:Player,tick:number,direction:number,grade:0|1=1):Result {
    const st=g.world.store;
    const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
    const blocked=(message:string):Result=>{this.active=false;this.from=undefined;return {kind:'blocked',message};};
    if(this.grade!==grade) this.pause();
    if (!this.from) {
      this.grade=grade;
      this.from={x,y}; this.dir=direction<0?-1:1; this.expires=tick+600;
      this.lastCell=-1;this.damage=0;
    }
    const p=this.from,dir=this.dir;
    this.active=true;
    if (tick>=this.expires || Math.abs(x-p.x)>3 || Math.abs(y-p.y)>2) return blocked('无法安全通过已挖的阶梯');
    if (!safeEnvelope(st,p,dir,grade)) return {...blocked('前方有液体、建筑、危险方块或缺少稳固落脚点，停止开挖'),unsafeSite:true};
    for(const dx of [1,2]) for(let ty=p.y-2;ty<=p.y+grade;ty++) {
      const tx=p.x+dir*dx;
      if(!st.hasTile(tx,ty)) continue;
      if (this.remaining<=0) return blocked('本次找矿的开路预算已用完');
      const message=grade?'正在挖可返回的斜阶':'正在岩层中开挖水平探矿道';
      if (tick<this.nextHit) return {kind:'working',message};
      const tool=bestTool(b.inv,'pick');
      if (!tool) return blocked('缺少开路所需的镐');
      const key=st.idx(tx,ty);
      if(key!==this.lastCell) {this.damage=0;this.lastCell=key;}
      b.facing=dir>0?1:-1;
      b.swingNet={t:tool.speed,dur:tool.speed,item:tool.id,useStyle:1};
      this.nextHit=tick+tool.speed;
      const original=st.get(tx,ty);
      this.damage=g.hitCompanionOre(b,tx,ty,tool.power,this.damage);
      if (!this.damage && st.get(tx,ty)===original)
        return {...blocked('当前镐力或距离无法挖通这一级'),unsafeSite:true};
      const brokeBlock=!st.hasTile(tx,ty);
      if (brokeBlock) {this.remaining--;this.damage=0;}
      return {kind:'working',message,brokeBlock};
    }
    // Two columns provide room for the 20 px body without breaking its
    // current foothold. The original tread stays available for the return jump.
    const center=(p.x+(dir>0?2:-1))*16;
    const delta=center-b.cx;
    b.inputX=Math.abs(delta)>2?Math.sign(delta):0;
    const landed=grade===0 ? y>=p.y && y<=p.y+2 : y===p.y+1;
    if(b.onGround && landed && Math.abs(delta)<5) {
      this.active=false;this.from=undefined;
      return {kind:'arrived',message:'已下到新的落脚点'};
    }
    return {kind:'working',message:'正在走下斜阶'};
  }
}
