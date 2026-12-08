import { LIQUID_TYPE, type TileStore } from '../world/TileStore';

export interface Footing { x: number; y: number }
type Terrain = Pick<TileStore, 'isSolid' | 'isPlatform' | 'inBounds' | 'liquid' | 'liquidType' | 'idx'>;

function clear(t: Terrain, x: number, y: number) {
  if (!t.inBounds(x, y) || t.isSolid(x, y)) return false;
  const i = t.idx(x, y);
  return !(t.liquid[i] && (t.liquidType[i] === LIQUID_TYPE.LAVA || t.liquidType[i] === LIQUID_TYPE.SHIMMER));
}

function standing(t: Terrain, x: number, y: number) {
  return (t.isSolid(x, y + 1) || t.isPlatform(x, y + 1)) &&
    clear(t, x, y) && clear(t, x, y - 1) && clear(t, x, y - 2);
}

function canStep(t: Terrain, from: Footing, to: Footing, proposedPlatform=false) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if ((!dx && dy>=0) ||
      Math.abs(dx)>3 || dy < -3 || dy > 4) return false;
  if (proposedPlatform) {
    if (![0,1,2].every(h=>clear(t,to.x,to.y-h))) return false;
  } else if (!standing(t,to.x,to.y)) return false;
  const apex = Math.min(to.y, from.y) - (Math.abs(dx)>1 ? 1 : 0);
  for (let h=from.y; h>=apex; h--) if (!clear(t,from.x,h-2)) return false;
  for (let d=1; d<Math.abs(dx); d++) {
    const mid = from.x+d*Math.sign(dx);
    if (!clear(t,mid,apex) || !clear(t,mid,apex-1) || !clear(t,mid,apex-2)) return false;
  }
  for (let h=apex; h<to.y; h++) if (!clear(t,to.x,h)) return false;
  return true;
}

// Reachable sites for a missing stair in a mined-out switchback. The game
// separately validates attachment and consumes the actual platform on placement.
export function climbPlatformSites(t:Terrain, from:Footing, goal:Footing) {
  const result:Footing[]=[];
  for(let rise=2;rise>=1;rise--) for(let dx=-2;dx<=2;dx++) {
    const dest={x:from.x+dx,y:from.y-rise};
    if(clear(t,dest.x,dest.y+1) && !t.isPlatform(dest.x,dest.y+1) && canStep(t,from,dest,true))
      result.push({x:dest.x,y:dest.y+1});
  }
  return result.sort((a,b)=>a.y-b.y || Math.abs(a.x-goal.x)-Math.abs(b.x-goal.x));
}

/** Local foothold search. Each edge is a walk, a short jump or a bounded drop. */
export function nextFooting(t: Terrain, start: Footing, goal: Footing): Footing | null {
  // Workstations and ore faces may lie above/below the walkable platform.
  // Prefer walking along an open floor over jumping off it toward the target tile.
  const dx=goal.x-start.x, direction=Math.sign(dx);
  if (direction && Math.abs(goal.y-start.y)<=2) {
    const span=Math.min(40,Math.abs(dx));
    let p=start;
    for (let i=1;i<=span;i++) {
      const next={x:p.x+direction,y:p.y};
      if (!canStep(t,p,next)) break;
      if (i===span) return {x:start.x+direction,y:start.y};
      p=next;
    }
  }
  const queue = [{ ...start, first: null as Footing | null }];
  const seen = new Set([t.idx(start.x, start.y)]);
  const distance = (x: number, y: number) => Math.abs(x - goal.x) + Math.abs(y - goal.y);
  let best = distance(start.x, start.y), first: Footing | null = null;
  for (let i = 0; i < queue.length && i < 96; i++) {
    const p = queue[i];
    // Same-column ascent through a platform. Horizontal travel and drops
    // retain the existing edges so a miner stays on the floor above its vein.
    for(let y=p.y-3;y<p.y;y++) {
      if(!t.inBounds(p.x,y+1) || !canStep(t,p,{x:p.x,y})) continue;
      const key=t.idx(p.x,y);
      if(seen.has(key)) continue;
      seen.add(key);
      const next=p.first??{x:p.x,y};
      queue.push({x:p.x,y,first:next});
      const score=distance(p.x,y);
      if(score<best) {best=score;first=next;}
      if(!score) return first;
    }
    for (const sign of [1, -1]) {
      for (let step = 1; step <= 3; step++) {
        const x = p.x + sign * step;
        for (let y = p.y - 3; y <= p.y + 4; y++) {
          if (!t.inBounds(x, y + 1)) continue;
          const key = t.idx(x, y);
          if (seen.has(key) || !canStep(t,p,{x,y})) continue;
          seen.add(key);
          const next = p.first ?? { x, y };
          queue.push({ x, y, first: next });
          const score = distance(x, y);
          if (score < best) { best = score; first = next; }
          if (!score) return first;
        }
        // Adjacent level ground is walkable without a jump.
        if (standing(t, p.x + sign, p.y)) break;
      }
    }
  }
  return first;
}

const STORAGE_KEY = 'ai-companion.routes.v2';

// Record only the cells supporting this step or swept by this jump/drop. A
// different wall outside this footprint has no bearing on its applicability.
function stepConditions(t:Terrain, from:Footing, to:Footing):string {
  let geometry='';
  const shape=t as Terrain & Partial<Pick<TileStore,'half'|'slope'>>;
  function sample(x:number,y:number) {
    if (!t.inBounds(x,y)) { geometry+='!'; return; }
    const i=t.idx(x,y);
    const solid=t.isSolid(x,y), platform=t.isPlatform(x,y);
    const material=solid?2:platform?1:0;
    const fluid=t.liquid[i] ? t.liquidType[i] : LIQUID_TYPE.NONE;
    geometry+=String.fromCharCode(65+material*32+fluid*5+Math.ceil(t.liquid[i]/64));
    if (solid || platform) geometry+=String.fromCharCode(65+(shape.half?.[i]??0)*8+(shape.slope?.[i]??0));
  }
  const dx=to.x-from.x;
  const apex=Math.min(to.y,from.y)-(Math.abs(dx)>1 ? 1 : 0);
  sample(from.x,from.y+1);
  for (let h=from.y;h>=apex-2;h--) sample(from.x,h);
  for (let d=1;d<Math.abs(dx);d++)
    for (let h=apex-2;h<=apex;h++) sample(from.x+Math.sign(dx)*d,h);
  for (let h=apex-2;h<=to.y+1;h++) sample(to.x,h);
  return geometry;
}

// Distances up to a single jump matter; distant targets share the same intent.
function routeIntent(from:Footing, goal:Footing) {
  const bucket=(n:number)=>Math.max(-4,Math.min(4,n));
  return bucket(goal.x-from.x)+','+bucket(goal.y-from.y)+':';
}
const LIMIT = 64;
export class RouteMemory {
  private readonly storageKey:string;
  constructor(id='primary') { this.storageKey=id==='primary'?STORAGE_KEY:STORAGE_KEY+'.'+id; }
  source: 'memory' | 'search' | 'idle' = 'idle';
  private entries = new Map<string, Footing>();
  private loaded = false;
  private pending?: { key: string; start: Footing; dest: Footing };
  private dirty = false;

  lookup(t: Terrain, start: Footing, goal: Footing): Footing | null {
    if (!this.loaded) {
      this.loaded = true;
      try {
        const saved: unknown = JSON.parse(localStorage.getItem(this.storageKey) ?? '[]');
        if (Array.isArray(saved)) for (const pair of saved.slice(-LIMIT)) {
          if (!Array.isArray(pair)) continue;
          const [k, v] = pair;
          if (typeof k === 'string' && k.length < 300 && v && Number.isInteger(v.x) &&
              Number.isInteger(v.y) && Math.abs(v.x)<=3 && Math.abs(v.y)<=4) this.entries.set(k,v);
        }
      } catch { /* storage unavailable */ }
    }
    const intent=routeIntent(start,goal);
    for (const [key,offset] of this.entries) {
      if (!key.startsWith(intent)) continue;
      const dest={x:start.x+offset.x,y:start.y+offset.y};
      // A detour that worked around an old obstacle can be a wrong turn here.
      // Search for detours in the current terrain; reuse only steps toward this goal.
      if (Math.abs(goal.x-dest.x)+Math.abs(goal.y-dest.y)>=Math.abs(goal.x-start.x)+Math.abs(goal.y-start.y)) continue;
      const prefix=intent+offset.x+','+offset.y+':';
      if (key!==prefix+stepConditions(t,start,dest) || !canStep(t,start,dest)) continue;
      this.pending={key,start,dest}; this.source='memory';
      return dest;
    }
    const dest=nextFooting(t,start,goal);
    this.source='search';
    this.pending=dest ? {
      key:intent+(dest.x-start.x)+','+(dest.y-start.y)+':'+stepConditions(t,start,dest),start,dest,
    } : undefined;
    return dest;
  }

  observe(x: number, y: number, grounded: boolean) {
    const sample = this.pending;
    if (!sample || !grounded || x!==sample.dest.x || y!==sample.dest.y) return;
    this.pending = undefined;
    if (this.entries.has(sample.key)) return;
    if (this.entries.size>=LIMIT) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(sample.key,{x:x-sample.start.x,y:y-sample.start.y});
    this.dirty = true;
  }

  invalidate() {
    if (this.pending && this.entries.delete(this.pending.key)) this.dirty = true;
    this.pending = undefined;
  }

  flush() {
    if (!this.dirty) return;
    try { localStorage.setItem(this.storageKey,JSON.stringify([...this.entries])); this.dirty = false; }
    catch { /* keep learning in memory */ }
  }
}
