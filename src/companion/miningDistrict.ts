import type { Game } from '../core/Game';
import type { Player } from '../entities/Player';
import { canHitPoint } from '../physics/LineOfSight';
import { LIQUID_TYPE } from '../world/TileStore';
import type { Footing } from './navigation';
import { itemName } from './supplies';
import { ITEM_DEFS } from '../data/items';
import { surveyDepth } from './excavation';

export interface MiningDistrictEvidence extends Footing {itemId:number}
export interface MiningDistrictPlan {
  id:string;description:string;itemId:number;origin:Footing;destination:Footing;direction:-1|1;
}
export interface MiningDistrictState {
  stage:'ascend'|'cross'|'descend';
  crossingY:number;
  shaftX:number;
  attemptedShafts:number[];
}
export type MiningDistrictStep=
  | {stage:MiningDistrictState['stage'];remaining:number}
  | {kind:'complete';site:Footing;evidence:string};
export interface MiningDistrictMotion {travel:(p:Footing)=>void;surface?:(dir:-1|1)=>void}

const districtWidth=48;
const feet=(body:Player):Footing=>({x:Math.floor(body.cx/16),y:Math.floor((body.y+body.h-.01)/16)});

export function harvestedInDestination(plan:MiningDistrictPlan,itemId:number,p:Footing){
  const withinDepth=plan.id==='explore-deeper-mineral-band' ? Math.abs(p.y-plan.destination.y)<=4 :
    Math.abs(p.y-plan.destination.y)<districtWidth;
  return itemId===plan.itemId && Math.abs(p.x-plan.destination.x)<districtWidth &&
    withinDepth && (p.x-plan.origin.x)*plan.direction>=districtWidth*1.5;
}

/** Offer directions out of the observed search area. No world tiles at the
 * destination are read: the new column is a place to explore, not an ore location. */
export function miningDistrictOptions(game:Game,body:Player,itemId:number,depth:number,history:readonly MiningDistrictEvidence[],considerDeeper=false):MiningDistrictPlan[] {
  const w=game.world;
  if(!Number.isFinite(depth) || depth<5 || depth>=w.h-3)return [];
  const here=feet(body),layer=Math.round(depth);
  const sites=history.filter(p=>p.itemId===itemId && w.store.inBounds(p.x,p.y) && Math.abs(p.y-layer)<=districtWidth);
  const observed=sites[sites.length-1]??(Math.abs(here.y-layer)<=districtWidth?here:undefined);
  if(!observed)return [];
  const origin={x:observed.x,y:observed.y};
  const plans=([-1,1] as const).flatMap(direction=>{
    let x=(Math.floor(origin.x/districtWidth)+3*direction)*districtWidth+districtWidth/2;
    while(sites.some(site=>Math.abs(site.x-x)<districtWidth))x+=direction*districtWidth;
    x=Math.max(8,Math.min(w.w-9,x));
    if((x-origin.x)*direction<districtWidth*2 || sites.some(site=>Math.abs(site.x-x)<districtWidth))return [];
    const destination={x,y:layer};
    return [{id:'change-mining-district-'+(direction<0?'left':'right'),itemId,origin,destination,direction,
      description:'离开已搜索的'+itemName(itemId)+'采区，经较浅的通道向'+(direction<0?'左':'右')+
        '移动约'+Math.abs(x-origin.x)+'格，到新列后再下探至'+layer+'层。'}];
  });
  if(considerDeeper && plans.length){
    // Compare a different depth with changing only the column. The target
    // comes from the mineral's generation band and previously visited depths.
    const vid=ITEM_DEFS[itemId]?.vid??-1,first=surveyDepth(vid,w,0),second=surveyDepth(vid,w,1);
    const deepest=Math.max(layer,...sites.map(p=>p.y));
    if(first!==undefined && second!==undefined && second>first){
      const band=Math.max(1,Math.ceil((deepest+16-first)/(second-first)));
      const y=surveyDepth(vid,w,band)!;
      const base=plans.reduce((a,b)=>Math.abs(a.destination.x-here.x)<=Math.abs(b.destination.x-here.x)?a:b);
      if(y>=deepest+16)plans.push({...base,id:'explore-deeper-mineral-band',destination:{x:base.destination.x,y},
        description:'换一条矿井，穿过先前搜索过的深度，到'+itemName(itemId)+'可能生成的下一层（'+base.destination.x+'，'+y+'）再勘探。'});
    }
  }
  return plans;
}

/** The actor retains all native motion and mining. This action owns the
 * waypoint order so a remembered deep shaft cannot pull a surface crossing back. */
export class MiningDistrictTravel {
  readonly state:MiningDistrictState;
  private best=Infinity;
  private lastChange?:number;
  constructor(readonly plan:MiningDistrictPlan,previous?:MiningDistrictState){
    this.state=previous?{...previous,attemptedShafts:[...previous.attemptedShafts]}:
      {stage:'ascend',crossingY:Math.max(5,Math.min(plan.origin.y,plan.destination.y)-districtWidth),
        shaftX:plan.destination.x,attemptedShafts:[]};
  }
  private stage(which:MiningDistrictState['stage']){
    if(which!==this.state.stage){this.state.stage=which;this.best=Infinity;this.lastChange=undefined;}
  }
  private stalled(remaining:number,tick:number){
    if(this.lastChange===undefined || remaining<this.best-2){this.best=remaining;this.lastChange=tick;}
    return tick-this.lastChange>900;
  }
  private spareShaft(game:Game,body:Player){
    const st=game.world.store,p=feet(body),target=this.plan.destination.x;
    let best:Footing|undefined,score=Infinity;
    for(let x=Math.max(p.x-20,target-22);x<=Math.min(p.x+20,target+22);x++)for(let y=p.y-6;y<=p.y+5;y++){
      if(!st.inBounds(x,y+1) || !st.inBounds(x+1,y-2) || this.state.attemptedShafts.some(old=>Math.abs(old-x)<4) ||
        ![x,x+1].every(col=>(st.isSolid(col,y+1)||st.isPlatform(col,y+1)) && [0,1,2].every(h=>{
          const i=st.idx(col,y-h);return !st.isSolid(col,y-h) && !st.liquid[i];
        })))continue;
      if(!canHitPoint(st,body.cx,body.cy,x*16+8,y*16-4))continue;
      const d=Math.abs(p.x-x)+Math.abs(p.y-y)+Math.abs(target-x)/4;
      if(d<score){score=d;best={x,y};}
    }
    return best;
  }
  step(game:Game,body:Player,tick:number,motion:MiningDistrictMotion):MiningDistrictStep{
    const p=feet(body),s=this.state,target=this.plan.destination,shaftDx=s.shaftX-p.x,dy=target.y-p.y;
    if(Math.abs(target.x-p.x)<=24 && Math.abs(dy)<=4)return {kind:'complete',site:{...p},evidence:'已实际抵达新采区的目标地层'};
    const onSurface=p.y<=game.world.groundLevel+5;
    if(s.stage==='descend' && Math.abs(shaftDx)>24)this.stage('ascend');
    if(s.stage!=='descend'){
      if(Math.abs(shaftDx)<=4)this.stage('descend');
      else if(onSurface || p.y<=s.crossingY+2){
        if(s.stage!=='cross')s.crossingY=Math.min(s.crossingY,p.y);
        this.stage('cross');
      }
      else if(s.stage==='cross' && p.y>s.crossingY+9)this.stage('ascend');
    }
    if(s.stage==='ascend'){
      const remaining=Math.max(0,p.y-s.crossingY);
      motion.travel({x:p.x,y:s.crossingY});
      return {stage:'ascend',remaining};
    }
    if(s.stage==='cross'){
      const remaining=Math.abs(shaftDx);
      if(onSurface && motion.surface)motion.surface(shaftDx<0?-1:1);
      else if(this.stalled(remaining,tick)){
        // A failed lateral passage may have a roof above the obstruction.
        // Change only the transit level; retain the chosen distant column.
        s.crossingY=Math.max(5,Math.min(s.crossingY,p.y)-12);this.stage('ascend');
        motion.travel({x:p.x,y:s.crossingY});
        return {stage:'ascend',remaining:p.y-s.crossingY};
      }else motion.travel({x:s.shaftX,y:Math.min(p.y,s.crossingY)});
      return {stage:'cross',remaining};
    }
    let remaining=Math.abs(s.shaftX-p.x)+Math.abs(dy);
    if(this.stalled(remaining,tick)){
      if(!s.attemptedShafts.includes(s.shaftX))s.attemptedShafts.push(s.shaftX);
      const alternate=this.spareShaft(game,body);
      if(alternate)s.shaftX=alternate.x;
      this.best=Infinity;this.lastChange=tick;
    }
    const shifted=Math.abs(p.x-s.shaftX)>2;
    const aim=shifted?{x:s.shaftX,y:p.y}:{x:s.shaftX,y:target.y};
    const st=game.world.store,i=st.inBounds(p.x,p.y+1)?st.idx(p.x,p.y+1):-1;
    if(!shifted && i>=0 && st.liquid[i] && st.liquidType[i]===LIQUID_TYPE.LAVA){
      if(!s.attemptedShafts.includes(s.shaftX))s.attemptedShafts.push(s.shaftX);
      const bank=this.spareShaft(game,body);
      if(bank){s.shaftX=bank.x;aim.x=bank.x;aim.y=bank.y;}
    }
    remaining=Math.abs(s.shaftX-p.x)+Math.abs(dy);
    motion.travel(aim);
    return {stage:'descend',remaining};
  }
}
