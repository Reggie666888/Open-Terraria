import type {Footing} from './navigation';

interface TracePoint extends Footing { surface?:true }
interface StationTrail { station:Footing; path:Footing[] }
export interface TravelTrailSave {
  recent: TracePoint[];
  paths: StationTrail[];
  leaving?: Footing;
}

const distance=(a:Footing,b:Footing)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
const copy=({x,y}:Footing)=>({x,y});
function lastMatch<T>(items:T[],test:(item:T)=>boolean){
  for(let i=items.length-1;i>=0;i--)if(test(items[i]))return i;
  return -1;
}
const compact=(points:Footing[])=>{
  const result:Footing[]=[];
  for(const p of points){
    const a=result[result.length-2],b=result[result.length-1];
    if(a && b && distance(a,p)<=5 && (b.x-a.x)*(p.y-b.y)===(b.y-a.y)*(p.x-b.x) &&
      (b.x-a.x)*(p.x-b.x)+(b.y-a.y)*(p.y-b.y)>0)result.pop();
    result.push(copy(p));
  }
  return result;
};

/** Records the feet after actual physics steps. Each saved route starts at a
 *  previously occupied entrance and ends at a previously occupied station stance. */
export class TravelTrails {
  readonly state:TravelTrailSave={recent:[],paths:[]};
  private indices=new Map<number,number>();
  private wasGrounded=false;
  private cursor?:{trail:StationTrail;index:number;best:number;since:number;goal:Footing};
  private rejected=new WeakMap<StationTrail,number>();
  constructor(private width:number,private height:number,saved?:TravelTrailSave){
    const valid=(p:Footing)=>p && Number.isInteger(p.x) && Number.isInteger(p.y) &&
      p.x>=0 && p.y>=0 && p.x<width && p.y<height;
    if(Array.isArray(saved?.recent) && saved.recent.length<=1600 &&
      saved.recent.every((p,i)=>valid(p) && (!i || distance(saved.recent[i-1],p)<=3)))
      this.state.recent=saved.recent.map(p=>p.surface?{...copy(p),surface:true}:copy(p));
    if(saved?.leaving && valid(saved.leaving))this.state.leaving=copy(saved.leaving);
    if(Array.isArray(saved?.paths))for(const r of saved.paths.slice(-36)){
      if(r && valid(r.station) && Array.isArray(r.path) && r.path.length>=2 && r.path.length<=1600 &&
        r.path.every((p,i)=>valid(p) && (!i || distance(r.path[i-1],p)<=6)))
        this.state.paths.push({station:copy(r.station),path:r.path.map(copy)});
    }
    this.reindex();
  }
  private reindex(){
    this.indices.clear();
    this.state.recent.forEach((p,i)=>this.indices.set(p.y*this.width+p.x,i));
  }
  interrupt(){
    this.state.recent=[];this.indices.clear();this.state.leaving=undefined;this.cursor=undefined;this.wasGrounded=false;
  }
  observe(pos:Footing,surface:()=>boolean,grounded=true) {
    let trace=this.state.recent;
    const last=trace[trace.length-1];
    const landed=grounded && !this.wasGrounded;
    this.wasGrounded=grounded;
    if(last && !distance(last,pos) && !landed)return;
    // A respawn, teleport or unloaded step cannot establish a route edge.
    if(last && distance(last,pos)>3){
      this.state.recent=trace=[];this.indices.clear();this.state.leaving=undefined;this.cursor=undefined;
    }
    const key=pos.y*this.width+pos.x,at=this.indices.get(key);
    if(at!==undefined){
      for(const p of trace.splice(at+1))this.indices.delete(p.y*this.width+p.x);
    }else{
      if(trace.length>=1600){trace.splice(0,240);this.reindex();}
      this.indices.set(key,trace.length);trace.push(copy(pos));
    }
    if(!grounded || !surface())return;
    trace[trace.length-1].surface=true;
    const from=this.state.leaving;
    if(from && from.y-pos.y>=10 && distance(from,pos)>=18){
      const start=lastMatch(trace,p=>distance(p,from)<=5);
      if(start>=0)this.store(from,trace.slice(start).reverse());
      this.state.leaving=undefined;
    }
  }
  reached(station:Footing) {
    const trace=this.state.recent, here=trace[trace.length-1];
    if(!here || distance(here,station)>5)return;
    if(this.state.leaving && distance(this.state.leaving,station)<=3)return;
    const entrance=lastMatch(trace,p=>!!p.surface && station.y-p.y>=8 && distance(p,station)>=16);
    if(entrance>=0)this.store(station,trace.slice(entrance));
    // Another station along the same tunnel still needs its real surface
    // entrance. The most recent near-station point already anchors returns.
    this.state.leaving=copy(station);
  }
  recentSurfaceApproach(here:Footing):Footing[]{
    const trace=this.state.recent;
    const i=lastMatch(trace,p=>!!p.surface && p.y+7<here.y);
    return i<0?[]:compact(trace.slice(i));
  }
  private store(station:Footing,trace:Footing[]) {
    if(trace.length<8)return;
    const path=compact(trace), paths=this.state.paths;
    const same=paths.filter(p=>distance(p.station,station)<=3);
    const duplicate=same.find(r=>distance(r.path[0],path[0])<=5 && [0.25,0.5,0.75].every(f=>
      distance(r.path[Math.floor((r.path.length-1)*f)],path[Math.floor((path.length-1)*f)])<=6));
    if(duplicate)return;
    if(same.length>=3)paths.splice(paths.indexOf(same[0]),1);
    if(paths.length>=36)paths.shift();
    paths.push({station:copy(station),path});
  }
  /** Try another traversed path when a changed wall, liquid or exhausted stock
   *  prevents progress. The caller owns all physical walking and excavation. */
  intoLayer(pos:Footing,depth:number,tick:number,visible:(p:Footing)=>boolean){
    if(pos.y>=depth-24)return;
    const trails=this.state.paths.filter(r=>r.station.y>=depth-24 && (this.rejected.get(r)??0)<=tick);
    const score=(r:StationTrail)=>distance(pos,r.path[0])+r.path.length;
    const site=trails.sort((a,b)=>score(a)-score(b))[0];
    if(site)return this.next(pos,site.station,tick,visible);
  }

  next(pos:Footing,goal:Footing,tick:number,visible:(p:Footing)=>boolean):Footing|undefined {
    if(distance(pos,goal)<=4){this.cursor=undefined;return;}
    const eligible=this.state.paths.filter(p=>distance(p.station,goal)<=3 && (this.rejected.get(p)??0)<=tick);
    let c=this.cursor;
    if(!c || distance(c.goal,goal)>3 || !eligible.includes(c.trail)){
      c=undefined;let best=Infinity;
      for(const trail of eligible){
        let index=0,score=distance(pos,trail.path[0]);
        for(let i=1;i<trail.path.length;i++){
          const d=distance(pos,trail.path[i]);
          if(d<=5 && d<=score && visible(trail.path[i])){score=d;index=i;}
        }
        if(score<best){best=score;c={trail,index,best:Infinity,since:tick,goal:copy(goal)};}
      }
      this.cursor=c;
    }
    if(!c)return;
    const path=c.trail.path;
    // Gravity can carry the actor past intermediate airborne foot tiles.
    // Rejoin a later actually occupied point after landing on the same path.
    for(let i=path.length-1;i>c.index;i--){
      if(distance(pos,path[i])<=2 && visible(path[i])){
        c.index=i;c.best=Infinity;c.since=tick;break;
      }
    }
    while(c.index<path.length && distance(pos,path[c.index])<=1){
      c.index++;c.best=Infinity;c.since=tick;
    }
    if(c.index===path.length){this.cursor=undefined;return;}
    const waypoint=path[c.index],d=distance(pos,waypoint);
    if(d<c.best){c.best=d;c.since=tick;}
    if(tick-c.since>450){
      this.rejected.set(c.trail,tick+2400);this.cursor=undefined;
      return this.next(pos,goal,tick,visible);
    }
    return waypoint;
  }
}
