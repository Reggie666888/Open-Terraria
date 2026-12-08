import {memberSave} from './memberState';
// Player.cs:45719–45888 (buckets), Liquid.cs:905–959 (water above lava).
// Remember witnessed banks, then repeat ordinary bucket actions there. The
// liquid simulator owns the reaction and the ordinary ore task owns its drops.
import type { Game } from '../core/Game';
import { VI_ID } from '../data/itemKeys';
import { TILE_BY_KEY, TILE_DEFS } from '../data/tiles';
import { collectOwnedItems, craftableCount, VANILLA_RECIPES } from '../data/vanillaRecipes';
import type { Player } from '../entities/Player';
import { canHitPoint } from '../physics/LineOfSight';
import { LIQUID_TYPE, type TileStore } from '../world/TileStore';
import type { Footing } from './navigation';
import { bestTool } from './supplies';

type Fluid='water'|'lava';
type Step=
  | {kind:'need';item:205;quantity:number;message:string}
  | {kind:'move';goal:Footing;message:string}
  | {kind:'search';liquid:Fluid;message:string}
  | {kind:'work';message:string};
interface Bank { source:Footing; stand:Footing }
const distance=(a:Footing,b:Footing)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
const feet=(body:Player):Footing=>({x:Math.floor(body.cx/16),y:Math.floor((body.y+body.h-1)/16)});
const bucketRecipe=VANILLA_RECIPES.find(r=>r.create===205)!;

export function liquidInSight(st:TileStore,cx:number,cy:number,x:number,y:number) {
  // A shallow puddle between two blocks can have a visible top surface even
  // when the centre ray collides with the bank. The actor must see that open face.
  return canHitPoint(st,cx,cy,x*16+8,y*16+8) ||
    (cy<=y*16 && !st.isSolid(x,y) && !st.isSolid(x,y-1) && canHitPoint(st,cx,cy,x*16+8,y*16-1));
}

function targetAt(st:TileStore,p:Footing,fluid:Fluid):Footing|undefined {
  if (!st.inBounds(p.x,p.y-1) || st.isSolid(p.x,p.y)) return;
  const i=st.idx(p.x,p.y);
  if (!st.liquid[i] || st.liquidType[i] !== (fluid==='water' ? LIQUID_TYPE.WATER : LIQUID_TYPE.LAVA)) return;
  if (fluid==='water') {
    // Prefer a scoop that independently clears the vanilla >100 total requirement.
    if (st.liquid[i]>100) return p;
    let sum=0;
    for(let y=p.y-1;y<=p.y+1;y++) for(let x=p.x-1;x<=p.x+1;x++) {
      if (!st.inBounds(x,y)) continue;
      const j=st.idx(x,y);
      if (st.liquidType[j]===LIQUID_TYPE.WATER) sum+=st.liquid[j];
    }
    return sum>100 ? p : undefined;
  }
  const above=st.idx(p.x,p.y-1);
  if (st.hasTile(p.x,p.y) || st.isSolid(p.x,p.y-1) || st.liquid[above]) return;
  return {x:p.x,y:p.y-1};
}

function canWork(st:TileStore,cx:number,cy:number,target:Footing) {
  // Leave the resulting block in normal mining reach too.
  const tx=target.x*16+8,ty=target.y*16+8;
  return Math.abs(tx-cx)<=64 && Math.abs(ty-cy)<=48 && liquidInSight(st,cx,cy,target.x,target.y);
}

function aboveWater(st:TileStore,source:Footing):Footing|undefined {
  for(let y=source.y;y>=Math.max(0,source.y-8);y--){
    const i=st.idx(source.x,y);
    if(st.isSolid(source.x,y))return;
    if(!st.liquid[i])return {x:source.x,y};
    if(st.liquidType[i]!==LIQUID_TYPE.WATER)return;
  }
}

function safeLavaPour(st:TileStore,b:Player,source:Footing):Footing|undefined {
  for(const dx of [0,-1,1,-2,2,-3,3])for(const dy of [0,1,-1]){
    const wet={x:source.x+dx,y:source.y+dy};
    if(!st.inBounds(wet.x,wet.y) || !st.liquid[st.idx(wet.x,wet.y)] ||
      st.liquidType[st.idx(wet.x,wet.y)]!==LIQUID_TYPE.WATER)continue;
    const p=aboveWater(st,wet);
    if(!p || !canWork(st,b.cx,b.cy,p))continue;
    if(b.x<(p.x+1)*16 && b.x+b.w>p.x*16 && b.y<(p.y+1)*16 && b.y+b.h>p.y*16)continue;
    return p;
  }
}

function bankAt(st:TileStore,x:number,y:number) {
  if (!st.inBounds(x,y-2) || !st.inBounds(x,y+1) || !(st.isSolid(x,y+1) || st.isPlatform(x,y+1))) return false;
  for(let h=y-2;h<=y;h++) {
    const i=st.idx(x,h);
    if (st.isSolid(x,h) || (st.liquid[i] && st.liquidType[i]!==LIQUID_TYPE.WATER)) return false;
  }
  return true;
}

function fitsAtBank(st:TileStore,body:Player,p:Footing,cx=p.x*16+8) {
  const feetY=(p.y+1)*16;
  for(let x=Math.floor((cx-body.w/2+.01)/16);x<=Math.floor((cx+body.w/2-.01)/16);x++)
    for(let y=Math.floor((feetY-body.h+.01)/16);y<=p.y;y++){
      const i=st.idx(x,y);
      if(st.isSolid(x,y)||st.liquid[i]&&st.liquidType[i]!==LIQUID_TYPE.WATER)return false;
    }
  return true;
}

type WorkBank=Footing & {centerX?:number};
function bankPose(st:TileStore,body:Player,p:Footing):WorkBank|undefined {
  for(const offset of [0,-3,3,-6,6]){
    const cx=p.x*16+8+offset;
    if(fitsAtBank(st,body,p,cx))return offset?{...p,centerX:cx}:p;
  }
}

/** A mined hellstone cell in the underworld releases 128 lava (WorldGen.cs:
 *  64406–64410). Choose independent support above the release or behind a dam.
 *  An already safe stance returns undefined; null means no visible bank in reach. */
export function safeHellstoneBank(game:Game,body:Player,ore:Footing,checkDrain=false):WorkBank|null|undefined {
  const st=game.world.store;
  if(ore.y<=st.h-200 || st.get(ore.x,ore.y)!==TILE_BY_KEY.ore_hellstone) return;
  const here=feet(body);
  function usable(pos:Footing,cx:number,cy:number) {
    if(pos.x===ore.x && pos.y+1===ore.y || !bankAt(st,pos.x,pos.y)) return false;
    if(pos.y>=ore.y) {
      // The released lava can fall or spread sideways, but cannot climb a
      // full bank. A continuous wall between the ore and the miner protects
      // a lateral stance even when the vein's top is covered in solid ash.
      let wall=false;
      for(let x=Math.min(pos.x,ore.x)+1;x<Math.max(pos.x,ore.x);x++){
        let sealed=true;
        for(let y=ore.y;y<=pos.y;y++){
          const i=st.idx(x,y);
          if(!st.isSolid(x,y)||st.half[i]||st.slope[i]){sealed=false;break;}
        }
        if(sealed){wall=true;break;}
      }
      if(!wall){
        // Liquid.cs:375–398 drains the whole 128 units down before lateral
        // flow. The exposed vertical chute must continue below both boots and
        // must have no liquid feeding it. Keep the whole body beside the chute.
        if(!checkDrain || pos.y>ore.y+1 || cx+body.w/2>ore.x*16 && cx-body.w/2<(ore.x+1)*16)return false;
        for(let ty=ore.y;ty<=pos.y+2;ty++){
          if(ty>ore.y && (st.hasTile(ore.x,ty) || st.liquid[st.idx(ore.x,ty)]))return false;
          if(st.liquid[st.idx(ore.x-1,ty)] || st.liquid[st.idx(ore.x+1,ty)])return false;
        }
        if(st.liquid[st.idx(ore.x,ore.y-1)])return false;
      }
    }
    // Keep the eventual drop within the ordinary pickup box and see one open ore face.
    if(Math.abs(cx-ore.x*16-8)>46 || Math.abs(cy-ore.y*16-8)>60) return false;
    return [[0,-1],[-1,0],[1,0]].some(([dx,dy])=>{
      const x=ore.x+dx,y=ore.y+dy;
      return !st.isSolid(x,y) && canHitPoint(st,cx,cy,x*16+8,y*16+8);
    });
  }
  if(body.onGround && usable(here,body.cx,body.cy))return;
  let best:WorkBank|null=null,bestDistance=Infinity;
  for(let y=ore.y-3;y<=ore.y+1;y++) for(let x=ore.x-3;x<=ore.x+3;x++){
    const pos={x,y},score=distance(here,pos),cy=(y+1)*16-body.h/2;
    if(score>=bestDistance)continue;
    const bank=bankPose(st,body,pos),cx=bank?.centerX??x*16+8;
    if(!bank || !canHitPoint(st,body.cx,body.cy,cx,cy) || !usable(pos,cx,cy))continue;
    best=bank;bestDistance=score;
  }
  return best;
}

/** Attach an actual block or platform to the exposed vein when lava has
 *  left no bank to stand on. The native placement gates debit the miner's bag. */
export function buildHellstoneBank(game:Game,body:Player,ore:Footing):Footing|undefined {
  const st=game.world.store,here=feet(body);
  const options:Footing[]=[];
  for(let y=ore.y-1;y<=ore.y;y++)for(let x=ore.x-2;x<=ore.x+2;x++){
    if(!st.inBounds(x,y-3)||st.hasTile(x,y)||st.liquid[st.idx(x,y)])continue;
    if(!bankPose(st,body,{x,y:y-1}))continue;
    options.push({x,y});
  }
  for(const p of options.sort((a,b)=>distTo(a)-distTo(b))){
    if(game.placeCompanionFooting?.(body,p.x,p.y)||game.placeCompanionPlatform?.(body,p.x,p.y))
      return {x:p.x,y:p.y-1};
  }
  function distTo(p:Footing){return distance(here,p)+distance(ore,p);}
}

/** Descend through just one platform when a dry, independent landing is
 * visible below it. Release down in the air so the next platform catches us. */
export function descendToBank(game:Game,body:Player,bank:WorkBank) {
  const st=game.world.store,p=feet(body);
  if(bank.y<=p.y || bank.y-p.y>7 || Math.abs(bank.x-p.x)>1 || !bankAt(st,bank.x,bank.y))return false;
  const cx=bank.centerX??bank.x*16+8;
  if(Math.abs(cx-body.cx)>6){
    const dir=Math.sign(cx-body.cx),front=Math.floor((dir>0?body.x+body.w:body.x-.01)/16);
    for(let y=Math.floor(body.y/16);y<=p.y;y++)if(st.isSolid(front,y))return false;
    body.inputX=dir;return true;
  }
  for(let y=p.y+1;y<=bank.y;y++){
    const left=Math.floor(body.x/16),right=Math.floor((body.x+body.w-.01)/16);
    for(let x=left;x<=right;x++){
      const i=st.idx(x,y);
      if(st.isSolid(x,y)||st.liquid[i]&&st.liquidType[i]!==LIQUID_TYPE.WATER)return false;
    }
  }
  if(body.onGround&&!st.isPlatform(p.x,p.y+1))return false;
  body.inputDown=body.onGround;
  return true;
}

export class CompanionLiquidWork {
  constructor(private readonly owner?:Player) {}
  private store?: TileStore;
  private banks:Record<Fluid,Bank[]>={water:[],lava:[]};
  private nextScan=0;
  private nextUse=0;
  private loading=false;
  private nearbyLavaSurvey?:{source:Footing;began:number};
  private cover?:{cell:number;damage:number;next:number};
  private shaft?:{site:Footing;best:number;changed:number;depth:number};
  private failedShafts:Footing[]=[];
  private shaftScan=0;
  private oreSample=0;
  private oreStock?:number;
  private oreRegion?:{column:number;band:number;since:number};

  recordOreSearch(game:Game,body:Player,tick:number) {
    const st=game.world.store,p=feet(body),save=memberSave(game,body);
    if(!save || p.y<st.h-152){this.oreRegion=undefined;return;}
    if(tick<this.oreSample)return;
    const elapsed=this.oreSample?Math.min(30,Math.max(1,tick-this.oreSample+30)):1;
    this.oreSample=tick+30;
    const ore=body.inv.countOf(VI_ID(174)),column=Math.floor(p.x/48),band=Math.floor(p.y/20);
    const areas=save.hellstoneSurveys??=[];
    let area=areas.find(a=>a.column===column && a.band===band);
    if(!area){area={column,band,effort:0,visits:0};areas.push(area);if(areas.length>128)areas.shift();}
    const previous=this.oreRegion;
    if(!previous || previous.column!==column || previous.band!==band){
      if(!previous || tick-previous.since>=300)area.visits=(area.visits??0)+1;
      this.oreRegion={column,band,since:tick};
    }
    // Time away from the ore task earns no exploration credit. A collected
    // piece makes the current area worth working again immediately.
    if(this.oreStock!==undefined && ore>this.oreStock){area.effort=0;area.yielded=true;}
    else area.effort=Math.min(36000,area.effort+elapsed);
    this.oreStock=ore;
  }

  workedOreBand(game:Game,p:Footing) {
    const column=Math.floor(p.x/48),band=Math.floor(p.y/20);
    const area=memberSave(game,this.owner)?.hellstoneSurveys?.find(a=>a.column===column&&a.band===band);
    return !!area && area.effort>=12000 && (!!area.yielded || (area.visits??0)>=3);
  }

  nextOreBranch(game:Game,p:Footing,heading:number):Footing {
    const st=game.world.store,column=Math.floor(p.x/48),band=Math.floor(p.y/20);
    const effort=(dir:number)=>memberSave(game,this.owner)?.hellstoneSurveys?.find(a=>a.column===column+dir&&a.band===band)?.effort??0;
    const dir=effort(1)===effort(-1)?heading:effort(1)<effort(-1)?1:-1;
    return {x:Math.max(12,Math.min(st.w-13,(column+dir)*48+24)),
      y:Math.min(st.h-25,Math.max(st.h-105,(band+2)*20))};
  }

  prospectAsh(game:Game,body:Player,tick:number):Footing|undefined {
    const st=game.world.store,here=feet(body);
    if(this.shaft && here.y>=this.shaft.depth)this.shaft=undefined;
    const depth=this.shaft?.depth??(this.workedOreBand(game,here)?this.nextOreBranch(game,here,1).y:st.h-105);
    if(here.y>=depth || here.y<game.world.underworldLine)return;
    if(this.shaft){
      const s=this.shaft,range=Math.abs(here.x-s.site.x)+Math.max(0,depth-here.y);
      if(range<s.best){s.best=range;s.changed=tick;}
      if(tick-s.changed<360){
        if(Math.abs(here.x-s.site.x)<=1 && here.y>=s.site.y-2)return {x:s.site.x,y:depth};
        return s.site;
      }
      this.failedShafts.push(s.site);this.shaft=undefined;
      if(this.failedShafts.length>64)this.failedShafts.shift();
    }
    if(tick<this.shaftScan)return;
    this.shaftScan=tick+72;
    let best:Footing|undefined,score=Infinity;
    for(let y=here.y-10;y<=here.y+10;y++)for(let x=here.x-22;x<=here.x+22;x++){
      const p={x,y};
      if(!bankAt(st,x,y) || !st.hasTile(x,y+1) || TILE_DEFS[st.get(x,y+1)]?.vanilla?.sheet!==57)continue;
      if(this.failedShafts.some(s=>distance(s,p)<5))continue;
      if(!canHitPoint(st,body.cx,body.cy,x*16+8,y*16-2))continue;
      // Choose a visible ash outcrop with more than a single-block footing.
      if(![-1,1].some(d=>st.hasTile(x+d,y+1) && TILE_DEFS[st.get(x+d,y+1)]?.vanilla?.sheet===57))continue;
      const cost=distance(p,here)-Math.min(2,y-here.y);
      if(cost<score){best=p;score=cost;}
    }
    if(best){this.shaft={site:best,best:Infinity,changed:tick,depth};return best;}
  }

  clearVeinCover(game:Game,body:Player,ore:Footing,tick:number) {
    const st=game.world.store,tool=bestTool(body.inv,'pick');
    if(!tool || !body.onGround || game.net?.active)return false;
    const current=feet(body),left=Math.floor(body.x/16),right=Math.floor((body.x+body.w-.01)/16);
    let best:Footing|undefined,score=Infinity;
    for(let y=ore.y-4;y<=ore.y;y++)for(let x=ore.x-3;x<=ore.x+3;x++){
      if(!st.inBounds(x,y-1) || !st.hasTile(x,y) || x>=left&&x<=right&&y>=current.y)continue;
      const i=st.idx(x,y),sheet=TILE_DEFS[st.type[i]]?.vanilla?.sheet;
      if(sheet!==57 && sheet!==56 || st.wire[i] || st.paint[i] || st.coat[i])continue;
      if(Math.abs(x*16+8-body.cx)>64 || Math.abs(y*16+8-body.cy)>64)continue;
      if(game.canCompanionMine?.(x,y,tool.power)===false)continue;
      if([[0,-1],[-1,0],[1,0]].some(([dx,dy])=>{
        const j=st.idx(x+dx,y+dy);return st.liquid[j]&&st.liquidType[j]!==LIQUID_TYPE.WATER;
      }))continue;
      if(![[0,-1],[-1,0],[1,0],[0,1]].some(([dx,dy])=>!st.isSolid(x+dx,y+dy) &&
        canHitPoint(st,body.cx,body.cy,(x+dx)*16+8,(y+dy)*16+8)))continue;
      const priority=distance({x,y},ore)*3+distance({x,y},current);
      if(priority<score){best={x,y};score=priority;}
    }
    if(!best)return false;
    if(this.cover && tick<this.cover.next)return true;
    const cell=st.idx(best.x,best.y);
    const damage=game.hitCompanionOre(body,best.x,best.y,tool.power,this.cover?.cell===cell?this.cover.damage:0);
    this.cover={cell,damage:damage<100?damage:0,next:tick+tool.speed};
    return damage>0;
  }

  coolVein(game:Game,body:Player,ore:Footing,tick:number) {
    if(!body.inv.countOf(VI_ID(206)) || tick<this.nextUse || !body.onGround)return false;
    const st=game.world.store;
    for(let y=ore.y-2;y<=ore.y;y++)for(let x=ore.x-1;x<=ore.x+1;x++){
      const p={x,y},target=targetAt(st,p,'lava');
      if(!target || !canWork(st,body.cx,body.cy,target))continue;
      if(game.useCompanionBucket(body,206,target.x,target.y)){
        this.nextUse=tick+36;this.nextScan=tick+1;return true;
      }
    }
    return false;
  }

  surveyDepth(game:Game,y:number,fluid:Fluid) {
    const w=game.world;
    if(fluid==='lava')return w.lavaLine+10;
    // TerrainPass.cs:215–219 puts the ordinary water line 50–79 tiles
    // above the lava line. Water falling deeper converts during worldgen.
    const shallow=w.groundLevel+16;
    const aquifer=w.genWaterLine>0?w.genWaterLine-10:
      w.lavaLine>w.rockLevel+80?w.lavaLine-90:w.rockLevel;
    return Math.max(shallow,Math.min(y,aquifer));
  }

  observe(game:Game,body:Player,tick:number) {
    const st=game.world.store;
    if (st!==this.store) {
      this.store=st; this.banks={water:[],lava:[]}; this.nextScan=this.nextUse=0; this.loading=false;
      this.nearbyLavaSurvey=undefined;
    }
    if (tick<this.nextScan) return;
    this.nextScan=tick+30;
    const here=feet(body),visible:Record<Fluid,Footing[]>={water:[],lava:[]};
    for(let y=here.y-11;y<=here.y+10;y++) for(let x=here.x-16;x<=here.x+16;x++) {
      if (!st.inBounds(x,y)) continue;
      const i=st.idx(x,y);
      if (!st.liquid[i]) continue;
      const type=st.liquidType[i];
      if (type!==LIQUID_TYPE.WATER && type!==LIQUID_TYPE.LAVA) continue;
      const fluid=type===LIQUID_TYPE.WATER ? 'water' : 'lava';
      const source={x,y};
      const target=targetAt(st,source,fluid);
      if (target && liquidInSight(st,body.cx,body.cy,x,y))
        visible[fluid].push(source);
    }
    for(const fluid of ['water','lava'] as const) {
      const points=visible[fluid].sort((a,b)=>distance(a,here)-distance(b,here));
      for (const source of points) {
        const target=targetAt(st,source,fluid)!;
        let stand:Footing|undefined;
        if(body.onGround && bankAt(st,here.x,here.y) && canWork(st,body.cx,body.cy,target)) stand=here;
        else {
          let best=Infinity;
          for(let y=target.y-1;y<=target.y+4;y++) for(let x=target.x-4;x<=target.x+4;x++) {
            const candidate={x,y},score=distance(here,candidate)+distance(source,candidate);
            if(score>=best || !bankAt(st,x,y) || !fitsAtBank(st,body,candidate) || !canWork(st,x*16+8,(y+1)*16-body.h/2,target)) continue;
            stand=candidate; best=score;
          }
        }
        if(!stand) continue;
        const banks=this.banks[fluid];
        // Keep a bounded set of separate pools or shores, including earlier levels.
        const same=banks.findIndex(b=>distance(b.source,source)<=4);
        if (same>=0) banks.splice(same,1);
        banks.push({source,stand});
        if (banks.length>80) banks.shift();
        break;
      }
    }
  }

  step(game:Game,body:Player,vid:number,tick:number,remaining=1):Step|undefined {
    if(vid!==173 || !Number.isSafeInteger(remaining) || remaining<1) return;
    this.observe(game,body,tick);
    if(tick<this.nextUse) return {kind:'work',message:'等待桶动作和液体反应'};
    const filled=body.inv.countOf(VI_ID(206)),empty=body.inv.countOf(VI_ID(205));
    const carriedLava=body.inv.countOf(VI_ID(207));
    const here=feet(body),st=game.world.store;
    const nearest=(fluid:Fluid)=>this.banks[fluid].reduce<Bank|undefined>((best,b)=>
      !best || distance(here,b.stand)<distance(here,best.stand)?b:best,undefined);
    const water=nearest('water'),lava=nearest('lava');
    // Use the return leg too. An empty bucket already on a distant lava
    // shore can carry real lava to the water instead of making the trip empty.
    if(!filled && empty && carriedLava<remaining && lava && (!water || distance(here,water.stand)>60) &&
      body.onGround && canWork(st,body.cx,body.cy,lava.source) && targetAt(st,lava.source,'lava') &&
      game.useCompanionBucket(body,205,lava.source.x,lava.source.y)){
      this.nextUse=tick+10;this.nextScan=tick+1;
      return {kind:'work',message:'从岩浆池装满桶，带往水源制作黑曜石'};
    }
    // For distant pools share the walking cost across a load. Choose a modest
    // batch when metal is scarce, or use the buckets affordable from bars already carried.
    const journey=water && lava ? distance(water.stand,lava.stand) :
      water ? Math.abs(game.world.lavaLine-water.stand.y) : 0;
    const affordable=!filled && journey>80 && remaining>1 ? craftableCount(bucketRecipe,collectOwnedItems(body.inv)) : 0;
    const batch=journey>80 ? Math.min(remaining,Math.max(1,empty+affordable)) : 1;
    if(!filled && !carriedLava && empty<batch) return {kind:'need',item:205,quantity:batch,message:'为搬运水准备空桶 × '+batch};
    // Load the remaining empty buckets while still beside the water. After
    // departure, finish pouring the carried water before starting a return trip.
    const full=filled>0 && !(this.loading && empty>0 && filled<remaining && water && distance(here,water.stand)<18);
    if(full) this.loading=false;
    const fluid=full?'lava':'water';
    if(full && water && lava && game.world.genWaterLine>0 &&
      game.world.lavaLine>game.world.genWaterLine+20){
      // Water and lava bands meet in the caverns. After scooping this far
      // from the known lava, survey the nearby lower band before committing
      // to a journey all the way back to the underworld.
      const band=game.world.lavaLine+10,known=distance(here,lava.stand);
      if(known>170 && Math.abs(water.stand.y-band)+80<distance(water.stand,lava.stand) &&
        Math.abs(here.y-band)<Math.abs(lava.stand.y-here.y)+40){
        if(!this.nearbyLavaSurvey || distance(this.nearbyLavaSurvey.source,water.stand)>48)
          this.nearbyLavaSurvey={source:{...water.stand},began:tick};
        if(tick-this.nearbyLavaSurvey.began<18000)
          return {kind:'search',liquid:'lava',message:'带水勘察含水层下方的岩浆池'};
      }
    }
    const banks=this.banks[fluid];
    for (const bank of [...banks].sort((a,b)=>distance(here,a.stand)-distance(here,b.stand))) {
      const nearby=Math.abs(here.x-bank.source.x)<=16 && Math.abs(here.y-bank.source.y)<=11;
      if(nearby) {
        let target=targetAt(st,bank.source,fluid);
        if(target && !full && carriedLava && distance(here,bank.stand)<4)
          target=safeLavaPour(st,body,bank.source);
        if(!target) {banks.splice(banks.indexOf(bank),1);continue;}
        if(body.onGround && canWork(st,body.cx,body.cy,target) &&
          (full || !carriedLava || distance(here,bank.stand)<4)){
          const bucket=full?206:carriedLava?207:205;
          if(game.useCompanionBucket(body,bucket,target.x,target.y)) {
            this.nextUse=tick+(bucket===205?10:36); this.nextScan=tick+1;
            this.loading=bucket===205;
            return {kind:'work',message:full?'把水倒在岩浆上方，等待生成黑曜石':
              carriedLava?'把岩浆倒在水面上方，等待生成黑曜石':'从水源装满了水桶'};
          }
        }
      }
      return {kind:'move',goal:bank.stand,message:full?'带水前往岩浆池岸边':'前往见过的水源装水'};
    }
    return {kind:'search',liquid:fluid,message:full?'寻找能在岸边倒水的岩浆池':'寻找能装水的水源'};
  }
}
