import type { Game } from '../core/Game';
import { VI_ID } from '../data/itemKeys';
import { ITEM_DEFS } from '../data/items';
import { TILE_BY_KEY } from '../data/tiles';
import type { Player } from '../entities/Player';
import { canHitPoint } from '../physics/LineOfSight';
import { BuffType } from '../stats/Buffs';
import { LIQUID_TYPE, type TileStore } from '../world/TileStore';
import type { Footing } from './navigation';
import { bestTool } from './supplies';

const position=(b:Player):Footing=>({x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-.01)/16)});
const remaining=(b:Player)=>(b.buffs.active.get(BuffType.ObsidianSkin)??0)*60;
const oreId=VI_ID(174);
const terrain=(st:TileStore,x:number,y:number)=>st.isSolid(x,y) && !st.half[st.idx(x,y)] && !st.slope[st.idx(x,y)];
interface MiningTrip {ore:Footing;home:Footing;stand:Footing;stock:number;until:number;swing:number;lastOre?:number;retreat:boolean}

/** A known, level or single-step shelf. The safe end was physically occupied,
 * and is above the ore release. No other travel may enter liquid on this permit. */
export class LavaMining {
  private work?:MiningTrip;
  get active(){return !!this.work;}
  get ore(){return this.work?.ore;}
  clear(){this.work=undefined;}
  retreat(){if(this.work)this.work.retreat=true;}

  private shore(st:TileStore,b:Player,p:Footing){
    if(!st.inBounds(p.x-1,p.y-3)||!st.inBounds(p.x+1,p.y+1))return false;
    for(let x=Math.floor(p.x+.5-b.w/32);x<=Math.floor(p.x+.5+b.w/32-.001);x++){
      if(!terrain(st,x,p.y+1))return false;
      for(let y=p.y-2;y<=p.y;y++)if(st.hasTile(x,y)||st.liquid[st.idx(x,y)])return false;
    }
    return true;
  }
  private shelf(st:TileStore,x:number,home:Footing,ore:Footing):number|undefined {
    if(!st.inBounds(x,home.y-5)||!st.inBounds(x,home.y+3))return;
    const y=terrain(st,x,home.y+1)?home.y:home.y+1;
    if(!terrain(st,x,y+1) || x===ore.x && y+1===ore.y)return;
    // The one-block step back onto the bank requires clearance for a real jump.
    for(let row=home.y-5;row<=y;row++){
      const i=st.idx(x,row);
      if(st.isSolid(x,row) || st.liquid[i] && (st.liquidType[i]!==LIQUID_TYPE.LAVA || row!==y))return;
    }
    return y;
  }
  tryStart(g:Game,b:Player,ore:Footing,tick:number):boolean {
    const plan=this.plan(g,b,ore,tick);if(!plan)return false;
    this.work=plan;return true;
  }
  canStart(g:Game,b:Player,ore:Footing,tick:number):boolean {
    return !!this.plan(g,b,ore,tick);
  }
  private plan(g:Game,b:Player,ore:Footing,tick:number):MiningTrip|undefined {
    if(this.work || remaining(b)<=0 || g.net?.active || b.hp<=0 || !b.onGround || b.inLava)return;
    const st=g.world.store,home=position(b),dir=Math.sign(ore.x-home.x),pick=bestTool(b.inv,'pick');
    if(!dir||!pick || st.get(ore.x,ore.y)!==TILE_BY_KEY.ore_hellstone || !g.canCompanionMine(ore.x,ore.y,pick.power) ||
       ore.y<=home.y || ore.y>home.y+3 || Math.abs(ore.x-home.x)>7 || !this.shore(st,b,home))return;
    // The world drop bounces and settles on the floor below this cell. A
    // one-tile pocket between rock above and below fails the native pickup ray.
    if(st.isSolid(ore.x,ore.y-1) || !terrain(st,ore.x,ore.y+1))return;
    if(!b.inv.slots.slice(0,50).some(s=>!s || s.id===oreId && s.stack<ITEM_DEFS[oreId].maxStack))return;
    const faces=[[0,-1],[-1,0],[1,0]].map(([dx,dy])=>({x:ore.x+dx,y:ore.y+dy})).filter(p=>
      !st.isSolid(p.x,p.y) && canHitPoint(st,b.cx,b.cy,p.x*16+8,p.y*16+8));
    if(!faces.length)return;
    let wet=false;
    for(let d=1;d<=5;d++){
      const x=home.x+dir*d,y=this.shelf(st,x,home,ore);
      if(y===undefined || !canHitPoint(st,b.cx,b.cy,x*16+8,y*16-3))break;
      wet||=st.liquid[st.idx(x,y)]>0;
      if(!wet)continue;
      const cx=x*16+8,cy=(y+1)*16-b.h/2;
      if(Math.abs(cx-(ore.x*16+8))>32 || Math.abs(cy-(ore.y*16+8))>44 ||
        ![x-1,x+1].every(col=>this.shelf(st,col,home,ore)!==undefined) ||
        !canHitPoint(st,cx,cy,ore.x*16+8,ore.y*16-8) ||
        !faces.some(p=>canHitPoint(st,cx,cy,p.x*16+8,p.y*16+8)))continue;
      const hits=g.companionOreHitsNeeded(ore.x,ore.y,pick.power);
      const oneWay=(d+1)*38+30;
      const work=oneWay+(hits+1)*pick.speed+90;
      if(!Number.isFinite(hits) || remaining(b)<=work+oneWay+30)return;
      return {ore:{...ore},home,stand:{x,y},stock:b.inv.countOf(oreId),until:tick+work,swing:pick.speed,retreat:false};
    }
  }
  allowsExposure(g:Game,b:Player){
    const w=this.work;if(!w || remaining(b)<=0)return false;
    const p=position(b),st=g.world.store;
    if(!this.shore(st,b,w.home) || Math.abs(p.y-w.home.y)>4 ||
       p.x<Math.min(w.home.x,w.stand.x)-1 || p.x>Math.max(w.home.x,w.stand.x)+1)return false;
    for(let x=Math.min(w.home.x,w.stand.x);x<=Math.max(w.home.x,w.stand.x);x++)
      if(this.shelf(st,x,w.home,w.ore)===undefined)return false;
    return true;
  }
  private ready(b:Player,ore:Footing){
    const w=this.work,p=position(b);
    return !!w && !w.retreat && w.ore.x===ore.x && w.ore.y===ore.y && b.onGround &&
      Math.abs(b.cx-(w.stand.x*16+8))<=3 && Math.abs(p.y-w.stand.y)<=1 && remaining(b)>0;
  }
  step(g:Game,b:Player,tick:number):'move'|'mine'|'collect'|'return'|'finished'|undefined {
    const w=this.work;if(!w)return;
    if(!this.allowsExposure(g,b) || b.hp<=0){this.clear();return;}
    const p=position(b),st=g.world.store;
    const escape=(Math.abs(w.home.x-p.x)+1)*38+30;
    if(remaining(b)<=escape+w.swing+30 || tick>=w.until || b.inv.countOf(oreId)>w.stock)w.retreat=true;
    if(!st.hasTile(w.ore.x,w.ore.y) || st.get(w.ore.x,w.ore.y)!==TILE_BY_KEY.ore_hellstone){
      w.lastOre??=tick;
      if(tick-w.lastOre>40)w.retreat=true;
      if(!w.retreat)return 'collect';
    }
    const dest=w.retreat?w.home:w.stand,dx=dest.x*16+8-b.cx;
    if(w.retreat && Math.abs(dx)<=3 && b.onGround && !b.touchesLava(g.world)){
      this.clear();return 'finished';
    }
    if(!w.retreat && this.ready(b,w.ore))return 'mine';
    b.inputX=Math.abs(dx)>2?Math.sign(dx):0;
    if(b.inputX){
      const front=Math.floor((b.cx+b.inputX*(b.w/2+4))/16);
      if(st.isSolid(front,p.y) && (b.onGround||b.inWater))b.inputJump=true;
    }
    return w.retreat?'return':'move';
  }
}
