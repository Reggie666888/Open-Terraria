import type {Game} from '../core/Game';
import type {Player} from '../entities/Player';
import {ITEM_DEFS,vanillaItemCreateTile} from '../data/items';
import {TILE_DEFS,TILE_INTERNAL_BY_SHEET} from '../data/tiles';
import {WALL_HOUSE} from '../world/Housing';
import {canHitPoint} from '../physics/LineOfSight';
import {VI_ID} from '../data/itemKeys';
import type {Footing} from './navigation';
import {nextFooting} from './navigation';
import {skillMemory} from './skillMemory';

export interface StructureOffset {dx:number;dy:number}
interface StructureSite extends Footing {direction:1|-1;supportDx?:number;placed:number[]}
export interface SiteSurvey {
  at:Footing;
  pattern:StructureOffset[];
  width:number;
  height:number;
  suitable:boolean;
  foundation?:Footing;
  direction?:number;
}
export interface StructureWork {
  pattern:StructureOffset[];
  material?:string;
  site?:StructureSite;
}

// Leave an unused column between encoded rows so a horizontal neighbour
// never wraps onto the next row during the connectivity check.
const patternStride=8;
export function validStructurePattern(value:unknown):value is StructureOffset[] {
  if(!Array.isArray(value) || value.length<1 || value.length>18)return false;
  const cells=new Set<number>();
  for(const p of value){
    if(!p || !Number.isInteger(p.dx) || !Number.isInteger(p.dy) ||
       p.dx<0 || p.dx>5 || p.dy>0 || p.dy< -4)return false;
    cells.add(p.dx-p.dy*patternStride);
  }
  const base=value.find(p=>p.dy===0);
  if(!base || cells.size!==value.length)return false;
  const pending=[base.dx];cells.delete(base.dx);
  while(pending.length){
    const at=pending.pop()!;
    for(const next of [at-1,at+1,at-patternStride,at+patternStride])if(cells.delete(next))pending.push(next);
  }
  return !cells.size;
}

export const structureMaterials=[VI_ID(9),VI_ID(2),VI_ID(3)];
function patternKey(pattern:readonly StructureOffset[]) {
  return pattern.map(p=>p.dx-p.dy*patternStride).sort((a,b)=>a-b).join('.');
}

export function structureSkill(pattern:readonly StructureOffset[],id:number) {
  return 'place-pattern:'+patternKey(pattern)+':'+ITEM_DEFS[id].vid;
}

export function structureConfidence(b:Player,pattern:readonly StructureOffset[],id:number) {
  return skillMemory(b).rank(structureSkill(pattern,id),{solidBase:true,height:1-Math.min(...pattern.map(p=>p.dy))});
}

export function rememberStructure(b:Player,pattern:readonly StructureOffset[],id:number) {
  skillMemory(b).record(structureSkill(pattern,id),[{key:'solidBase',op:'eq',value:true},
    {key:'height',op:'eq',value:1-Math.min(...pattern.map(p=>p.dy))}],
    [{key:'verified-solid-pattern',op:'set',value:patternKey(pattern)},
     {key:'item:'+ITEM_DEFS[id].vid,op:'delta',value:-pattern.length}],true);
  skillMemory(b).flush();
}

export function structureCells(work:StructureWork) {
  const site=work.site!;
  return work.pattern.map(({dx,dy})=>({x:site.x+dx*site.direction,y:site.y+dy}));
}

export function structureFoundation(site:StructureSite):Footing {
  return {x:site.x+(site.supportDx??0)*site.direction,y:site.y+1};
}

function drawingGaps(pattern:StructureOffset[]) {
  const minX=Math.min(...pattern.map(p=>p.dx)),maxX=Math.max(...pattern.map(p=>p.dx));
  const top=Math.min(...pattern.map(p=>p.dy)),gaps:StructureOffset[]=[];
  for(let dx=minX;dx<=maxX;dx++)for(let dy=top;dy<=0;dy++){
    if(!pattern.some(p=>p.dx===dx && p.dy===dy))gaps.push({dx,dy});
  }
  return gaps;
}

function gapsClear(g:Game,site:StructureSite,gaps:StructureOffset[]) {
  const st=g.world.store;
  return gaps.every(({dx,dy})=>{
    const x=site.x+dx*site.direction,y=site.y+dy;
    return st.inBounds(x,y) && !st.isSolid(x,y) && !st.isPlatform(x,y);
  });
}

/** Collect exposed building material without undermining an occupied footing or furniture. */
export function canQuarryBlock(g:Game,b:Player,x:number,y:number) {
  const st=g.world.store,i=st.idx(x,y);
  if(st.wire[i] || st.paint[i] || st.coat[i] || WALL_HOUSE.has(st.wall[i]) ||
    st.hasTile(x,y-1) && TILE_DEFS[st.get(x,y-1)]?.framed)return false;
  return [b,...g.candidatePlayers(),...(g.entities.npcs??[])].every(p=>p.dead ||
    y!==Math.floor((p.y+p.h-1)/16)+1 || x*16>=p.x+p.w || (x+1)*16<=p.x);
}

export function validStructureWork(game:Game,work:StructureWork) {
  if(!work || !validStructurePattern(work.pattern))return false;
  const s=work.site;
  if(work.material!==undefined && !structureMaterials.some(id=>work.material===ITEM_DEFS[id].key))return false;
  if(!s)return true;
  if(!work.material)return false;
  return (s.direction===-1 || s.direction===1) && Number.isSafeInteger(s.x) && Number.isSafeInteger(s.y) &&
    work.pattern.some(p=>p.dx===(s.supportDx??0) && p.dy===0) &&
    structureCells(work).every(p=>game.world.store.inBounds(p.x,p.y)) &&
    Array.isArray(s.placed) && s.placed.length<=work.pattern.length && new Set(s.placed).size===s.placed.length &&
    s.placed.every(i=>Number.isSafeInteger(i) && i>=0 && i<work.pattern.length);
}

export function matchesStructure(game:Game,work:StructureWork|undefined,pattern:readonly StructureOffset[],id:number) {
  if(!work?.site || !validStructureWork(game,work) || !validStructurePattern(pattern) ||
     patternKey(pattern)!==patternKey(work.pattern) || work.site.placed.length!==pattern.length)return false;
  const st=game.world.store,tile=TILE_INTERNAL_BY_SHEET.get(vanillaItemCreateTile(ITEM_DEFS[id]?.vid??-1));
  const base=structureFoundation(work.site);
  return tile!==undefined && st.isSolidStrict(base.x,base.y) && gapsClear(game,work.site,drawingGaps(work.pattern)) &&
    structureCells(work).every(p=>st.isSolidStrict(p.x,p.y) && st.get(p.x,p.y)===tile);
}

export function chooseStructureSite(g:Game,b:Player,pattern:StructureOffset[],player:Footing,side:number):StructureSite|undefined {
  const st=g.world.store,preferred=side<0?-1:1;
  const feet=pattern.filter(p=>p.dy===0).sort((a,b)=>a.dx-b.dx),gaps=drawingGaps(pattern);
  for(const direction of [preferred,-preferred] as (1|-1)[])for(const distance of [2,3,4,5]) {
    const x=player.x+distance*direction;
    for(const rise of [0,-1,1,-2,2]) {
      const y=player.y+rise;
      const support=feet.find(p=>st.isSolidStrict(x+direction*p.dx,y+1));
      if(!support)continue;
      const site:StructureSite={x,y,direction,supportDx:support.dx,placed:[]};
      if(gapsClear(g,site,gaps) && pattern.every(p=>g.companionBuildCellFree(b,x+direction*p.dx,y+p.dy)))return site;
    }
  }
}

export function surveyStructureSite(g:Game,b:Player,pattern:StructureOffset[],at:Footing,side:number):SiteSurvey {
  const site=chooseStructureSite(g,b,pattern,at,side);
  return {at:{...at},pattern,width:1+Math.max(...pattern.map(p=>p.dx))-Math.min(...pattern.map(p=>p.dx)),
    height:1-Math.min(...pattern.map(p=>p.dy)),suitable:!!site,
    ...(site?{foundation:structureFoundation(site),direction:site.direction}:{})};
}

/** Look inside an actual roofed drawing while the owner is still beside it. */
export function housingSample(work:StructureWork,player:Footing):Footing|undefined {
  const site=work.site;
  if(!site || Math.abs(site.x-player.x)>10 || Math.abs(site.y-player.y)>6)return;
  const cells=work.pattern,left=Math.min(...cells.map(p=>p.dx)),right=Math.max(...cells.map(p=>p.dx));
  const gaps=drawingGaps(cells).filter(p=>p.dx>left && p.dx<right &&
    cells.some(roof=>roof.dx===p.dx && roof.dy<p.dy));
  // Prefer a point close to the middle and above the floor rather than a door.
  gaps.sort((a,b)=>Math.abs(a.dx-(left+right)/2)+Math.abs(a.dy+1)-Math.abs(b.dx-(left+right)/2)-Math.abs(b.dy+1));
  const gap=gaps[0];
  return gap && {x:site.x+site.direction*gap.dx,y:site.y+gap.dy};
}

/** Choose a real, reachable standing position. A completed cell may support the builder. */
export function structureStand(g:Game,b:Player,targets:Footing[]):Footing|undefined {
  const s=g.world.store,from={x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-1)/16)};
  let best:Footing|undefined,cost=Infinity;
  for(const target of targets)for(let y=target.y-1;y<=target.y+4;y++)for(let x=target.x-3;x<=target.x+3;x++) {
    const distance=Math.abs(x-from.x)+Math.abs(y-from.y);
    if(!distance || distance>=cost || !s.inBounds(x,y-2) || !(s.isSolid(x,y+1)||s.isPlatform(x,y+1)) ||
       s.isSolid(x,y) || s.isSolid(x,y-1) || s.isSolid(x,y-2) || (x===target.x && y>=target.y && y-2<=target.y))continue;
    const px=x*16+8,py=(y+1)*16-b.h/2;
    if(Math.abs(py-target.y*16-8)>64 || !canHitPoint(s,px,py,target.x*16+8,target.y*16+8))continue;
    // Check a route only for a viable, better candidate, outside the render loop.
    if(!nextFooting(s,from,{x,y}))continue;
    best={x,y};cost=distance;
  }
  return best;
}
