// WorldGen.cs:18298–18347: Hellforges are placed on floors inside rooms
// with natural hellstone/obsidian brick background walls (13/14).
import type { Game } from '../core/Game';
import { VI_ID } from '../data/itemKeys';
import { TILE_DEFS } from '../data/tiles';
import type { Player } from '../entities/Player';
import { canHitPoint } from '../physics/LineOfSight';
import { openDoor } from '../world/Door';
import { LIQUID_TYPE, type TileStore } from '../world/TileStore';
import type { Footing } from './navigation';
import { bestTool } from './supplies';

const dist=(a:Footing,b:Footing)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
const key=(p:Footing)=>Math.floor(p.x/6)+','+Math.floor(p.y/4);
const ruinedWall=(w:number)=>w===13 || w===14;

function ruinBrick(st:TileStore,x:number,y:number) {
  if(!st.hasTile(x,y))return false;
  const i=st.idx(x,y),s=TILE_DEFS[st.type[i]]?.vanilla?.sheet;
  if(s!==75 && s!==76 || st.paint[i] ||st.coat[i] ||st.wire[i])return false;
  // The unsafe worldgen wall distinguishes the ruin from a built brick shell.
  return [[0,0],[0,-1],[0,1],[-1,0],[1,0]].some(([dx,dy])=>ruinedWall(st.wall[st.idx(x+dx,y+dy)]));
}

function surveyRooms(st:TileStore,body:Player,here:Footing) {
  const nearby=new Map<string,Footing>();
  for(let y=here.y-17;y<=here.y+17;y++)for(let x=here.x-30;x<=here.x+30;x++){
    if(!st.inBounds(x,y+1) || st.isSolid(x,y) || !ruinedWall(st.wall[st.idx(x,y)]))continue;
    if(!(st.isSolid(x,y+1)||st.isPlatform(x,y+1)) || st.liquid[st.idx(x,y)] || st.isSolid(x,y-1)||st.isSolid(x,y-2))continue;
    if(!canHitPoint(st,body.cx,body.cy,x*16+8,(y-1)*16+8))continue;
    const p={x,y},k=key(p),prior=nearby.get(k);
    if(!prior||dist(here,p)<dist(here,prior))nearby.set(k,p);
  }
  return nearby;
}

export class HellforgeSurvey {
  private st?:TileStore;
  private rooms=new Map<string,Footing>();
  private entrances=new Map<string,Footing>();
  private breached=new Set<string>();
  private refused=new Map<number,number>();
  private opening?:{x:number;y:number;damage:number};
  private visited=new Set<string>();
  private target?:Footing;
  private chosen=0;
  private entrance?:{key:string;since:number};
  private landing?:{x:number;until:number};
  private shore?:{x:number;checked:number};
  private underwater?:Footing & {since:number;outlet?:number};
  private risingBridge?:Footing & {until:number};
  private stairwell?:{left:number;floor:number;until:number;forge:Footing};
  private refusedStairs=new Map<number,number>();
  private descent?:{bank:Footing;best:number;changed:number};
  private rejectedBanks=new Map<string,number>();
  private bankScan=0;
  private scan=0;
  private build=0;
  private dir=1;
  private last?:Footing;
  private checked=0;
  private length=0;
  private end=0;
  private level=0;
  private lane=0;
  private focus?:Footing & {since:number};
  private surveyed:Footing[]=[];
  private trail:Footing[]=[];
  private returning?:{index:number;since:number};
  private progress?:{distance:number;since:number};
  private climb?:Footing & {across:number;level:number;phase:'approach'|'up'|'cross';until:number};

  private rememberFloor(st:TileStore,b:Player) {
    if(!b.onGround)return;
    const p={x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-.01)/16)};
    if(st.liquid[st.idx(p.x,p.y)] || this.trail.length && dist(p,this.trail[this.trail.length-1])<4)return;
    // Erase loops on a surveyed floor so the return path follows the actual
    // crossing, without retracing every unsuccessful room inspection.
    const previous=this.trail.findIndex(s=>dist(p,s)<=2);
    if(previous>=0)this.trail.splice(previous+1);
    else this.trail.push(p);
    if(this.trail.length>768)this.trail.shift();
  }

  climbDetour(g:Game,b:Player,goal:Footing,tick:number):Footing|undefined {
    const p={x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-.01)/16)};
    const st=g.world.store;
    if(this.climb && tick>=this.climb.until)this.climb=undefined;
    if(this.climb){
      const c=this.climb;
      if(c.phase==='approach' && Math.abs(c.x-p.x)<=1 && Math.abs(c.y-p.y)<=2)c.phase='up';
      if(c.phase==='up' && p.y<=c.level && b.onGround)c.phase='cross';
      if(c.phase==='cross' && Math.abs(p.x-c.across)<=2)this.climb=undefined;
      else return c.phase==='approach'?c:c.phase==='up'?{x:c.x,y:c.level}:{x:c.across,y:c.level};
    }
    const distance=dist(p,goal);
    if(!this.progress || distance+5<this.progress.distance)this.progress={distance,since:tick};
    if(tick-this.progress.since>360 && Math.abs(goal.x-p.x)>14 && b.onGround){
      this.progress={distance,since:tick};
      const dir=Math.sign(goal.x-p.x);
      const blocked=[1,2,3].some(d=>[0,1,2].some(h=>st.isSolid(p.x+dir*d,p.y-h)));
      if(blocked){
        // A flooded retaining wall can seal the former path. On its dry side
        // look for room to jump and build up above the obstacle before crossing.
        for(const rise of [12,7])for(let back=0;back<=10;back++)for(const delta of [0,1,-1,2,-2]){
          const tx=p.x-dir*back,ty=p.y+delta;
          if(!st.inBounds(tx,ty-rise-2) || !canHitPoint(st,b.cx,b.cy,tx*16+8,ty*16-6))continue;
          if(st.hasTile(tx,ty)||!st.isSolid(tx,ty+1)&&!st.isPlatform(tx,ty+1))continue;
          let clear=true;
          for(let h=0;h<=rise+2;h++)if(st.isSolid(tx,ty-h)||st.liquid[st.idx(tx,ty-h)]){
            clear=false;break;
          }
          if(!clear)continue;
          this.climb={x:tx,y:ty,level:ty-rise,across:p.x+dir*12,phase:'approach',until:tick+820};
          return this.climb;
        }
      }
    }
  }

  returnGoal(g:Game,b:Player,player:Footing,tick:number):Footing {
    const p={x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-.01)/16)};
    if(g.world.store!==this.st || this.trail.length<2 || dist(this.trail[0],player)+8>=dist(p,player))return player;
    const detour=this.climbDetour(g,b,player,tick);
    if(detour)return detour;
    if(!this.returning){
      let best=Infinity,index=0;
      for(let i=0;i<this.trail.length;i++){
        const d=dist(p,this.trail[i]);if(d<best){best=d;index=i;}
      }
      if(best>24)return player;
      this.returning={index,since:tick};
    }
    const r=this.returning;
    while(r.index>0 && (dist(p,this.trail[r.index])<=3 || tick-r.since>420)){
      r.index--;r.since=tick;
    }
    return r.index || dist(p,this.trail[0])>3?this.trail[r.index]:player;
  }

  goal(g:Game,b:Player,tick:number):Footing|undefined {
    const st=g.world.store,here={x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-1)/16)};
    if(here.y<g.world.underworldLine)return;
    if(this.st!==st){
      this.st=st;this.rooms.clear();this.entrances.clear();this.breached.clear();this.visited.clear();this.refused.clear();this.target=this.opening=undefined;
      this.last=here;this.checked=this.build=this.scan=tick;this.level=here.y;
      // WorldGen schedules approximately one forge per 200 world columns.
      this.length=Math.min(240,Math.floor(st.w/2));
      this.lane=0;this.entrance=this.landing=this.focus=this.returning=this.shore=this.progress=this.climb=undefined;this.surveyed=[];this.trail=[];
      // Head toward the nearest visible dry natural bank on entry to a lava sea.
      let best=Infinity;this.dir=here.x<st.w/2?1:-1;
      for(const dir of [-1,1]) for(let d=3;d<=26;d++)for(let h=-4;h<=6;h++){
        const x=here.x+dir*d,y=here.y+h;
        if(!st.inBounds(x,y+1)||!st.isSolid(x,y+1)||st.isSolid(x,y)||st.liquid[st.idx(x,y)])continue;
        const score=d+Math.abs(h)*2;
        if(score<best && canHitPoint(st,b.cx,b.cy,x*16+8,y*16+8)){best=score;this.dir=dir;}
      }
      this.end=here.x+this.dir*this.length;
    }
    if(tick%12===0)this.rememberFloor(st,b);
    this.returning=undefined;
    const inSurveyedRoom=(p:Footing)=>this.surveyed.some(s=>Math.abs(p.x-s.x)<=32&&Math.abs(p.y-s.y)<=11);
    if(this.focus && tick-this.focus.since>1100){
      // A large ruin contains many equivalent sections of the same brick
      // facade. After inspecting this floor, continue towards another wing.
      this.surveyed.push(this.focus);
      this.focus=this.target=this.entrance=undefined;
      this.rooms.clear();this.entrances.clear();
      this.end=Math.max(14,Math.min(st.w-14,here.x+this.dir*100));
    }
    if(tick>=this.scan){
      this.scan=tick+30;
      for(const [k,p] of surveyRooms(st,b,here))
        if(!this.visited.has(k) && !inSurveyedRoom(p))this.rooms.set(k,p);
      for(let y=here.y-20;y<=here.y+20;y++)for(let x=here.x-36;x<=here.x+36;x++){
        if(!st.inBounds(x,y+1) || !ruinBrick(st,x,y))continue;
        const p={x,y},k=key(p);
        if(this.breached.has(k) || inSurveyedRoom(p))continue;
        if(![[0,-1],[-1,0],[1,0]].some(([dx,dy])=>!st.isSolid(x+dx,y+dy) &&
          canHitPoint(st,b.cx,b.cy,(x+dx)*16+8,(y+dy)*16+8)))continue;
        const old=this.entrances.get(k);
        if(!old || dist(here,p)<dist(here,old))this.entrances.set(k,p);
      }
      this.visited.add(key(here));this.rooms.delete(key(here));
      if(!this.focus && (this.rooms.size||this.entrances.size))this.focus={...here,since:tick};
    }
    if(this.target&&(dist(this.target,here)<=3||tick-this.chosen>540)){
      this.visited.add(key(this.target));this.rooms.delete(key(this.target));this.target=undefined;
    }
    if(!this.target && this.rooms.size) {
      this.target=[...this.rooms.values()].sort((a,z)=>dist(here,a)-dist(here,z))[0];this.chosen=tick;
    }
    if(!this.target && this.entrances.size) {
      const brick=[...this.entrances.values()].filter(p=>!this.breached.has(key(p))&&ruinBrick(st,p.x,p.y))
        .sort((a,z)=>dist(here,a)-dist(here,z))[0];
      if(brick){
        const k=key(brick);
        if(this.entrance?.key!==k)this.entrance={key:k,since:tick};
        if(tick-this.entrance.since<720)return brick;
        this.breached.add(k);this.entrance=undefined;
      }
    }
    if(!this.target && here.y<st.h-160){
      // UnderworldPass carves the ceiling between h-190 and h-160.
      // Crossing the biome boundary can still leave the miner in a cavern
      // above the open region that contains the towers. Descend through an
      // actual dry bank until a room or the main underworld is visible.
      return this.dryDescent(g,b,tick)??{x:here.x,y:st.h-152};
    }
    const stalled=tick-this.checked>600 && this.last && dist(here,this.last)<4;
    if(stalled || Math.abs(here.x-this.end)<10 || here.x<12 || here.x>st.w-12) {
      this.dir*=-1;this.length=Math.min(this.length+80,st.w/2);
      // Rooms in a multistorey fort can lie well beyond a single sight radius.
      // Survey another elevation even when both ends of the first transect are dry.
      this.lane++;
      const rise=this.lane<3?0:this.lane%2?-16:24;
      this.level=Math.max(g.world.underworldLine+12,Math.min(st.h-45,here.y+rise));
      this.end=Math.max(14,Math.min(st.w-14,here.x+this.dir*this.length));
    }
    if(tick-this.checked>600){this.checked=tick;this.last=here;}
    // A transect across a lava sea follows the elevation of its actual deck.
    // Climbing to a remembered height while braking at the far end can carry
    // a jumping character past the last connected platform.
    const onRock=st.isSolid(here.x,here.y+1) && !st.isPlatform(here.x,here.y+1);
    const level=this.lane>=3 && onRock?this.level:here.y;
    return this.target??{x:this.end,y:level};
  }

  atLavaCrossing(g:Game,b:Player,goal:Footing) {
    if(this.risingBridge)return true;
    const st=g.world.store,x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-.01)/16);
    const dir=Math.sign(goal.x-x);
    return [0,1,2,3].some(d=>{
      const tx=x+dir*d;
      for(let ty=y;ty<=y+4;ty++){
        if(st.isSolid(tx,ty)||st.isPlatform(tx,ty))break;
        const i=st.idx(tx,ty);if(st.liquid[i]&&st.liquidType[i]===LIQUID_TYPE.LAVA)return true;
      }
      return false;
    });
  }

  dryDescent(g:Game,b:Player,tick:number,tryPoolFloor=false):Footing|undefined {
    const st=g.world.store,x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-.01)/16);
    if(this.descent){
      const s=this.descent,d=Math.abs(x-s.bank.x)+Math.max(0,s.bank.y+9-y);
      if(d<s.best){s.best=d;s.changed=tick;}
      if(y<s.bank.y+8 && tick-s.changed<480)
        return Math.abs(x-s.bank.x)<=1&&y>=s.bank.y-2?{x:s.bank.x,y:s.bank.y+9}:s.bank;
      this.rejectedBanks.set(key(s.bank),tick+3600);this.descent=undefined;
    }
    if(tick<this.bankScan)return;
    this.bankScan=tick+36;
    const feetCell=st.idx(x,Math.floor((b.y+b.h-4)/16));
    if(tryPoolFloor && st.liquid[feetCell]>100 && st.liquidType[feetCell]===LIQUID_TYPE.WATER){
      // Facing a distant biome marker can keep a swimmer stroking sideways
      // across the same pool. Dive above an observed, mineable floor so the
      // normal expedition can cut a passage down instead.
      const pick=bestTool(b.inv,'pick');
      for(const dx of [0,-2,2,-4,4,-6,6])for(let ty=y;ty<=y+6;ty++){
        const tx=x+dx,i=st.idx(tx,ty);
        if(!st.isSolid(tx,ty))continue;
        if(!pick || !st.inBounds(tx,ty-1) || st.wire[i] || st.paint[i] ||
          TILE_DEFS[st.get(tx,ty)]?.framed || !g.canCompanionMine?.(tx,ty,pick.power) ||
          !canHitPoint(st,b.cx,b.cy,tx*16+8,ty*16-3))break;
        const bank={x:tx,y:ty-1};
        if((this.rejectedBanks.get(key(bank))??0)>tick)break;
        this.descent={bank,best:Infinity,changed:tick};return bank;
      }
    }
    if(![-1,1].some(dir=>this.atLavaCrossing(g,b,{x:x+dir*4,y:y+8})))return;
    let bank:Footing|undefined,score=Infinity;
    for(let ty=y-8;ty<=y+9;ty++)for(let tx=x-30;tx<=x+30;tx++){
      if(!st.inBounds(tx,ty+3) || !st.isSolid(tx,ty+1) ||
        [0,1,2].some(d=>st.isSolid(tx,ty-d)||st.liquid[st.idx(tx,ty-d)]))continue;
      const p={x:tx,y:ty};
      if((this.rejectedBanks.get(key(p))??0)>tick || !canHitPoint(st,b.cx,b.cy,tx*16+8,ty*16))continue;
      // Select a wide, exposed solid shore. Leave small isolated spikes
      // and the last bank holding an adjacent pool intact.
      if(![-2,-1,1,2].every(dx=>st.isSolid(tx+dx,ty+1)))continue;
      if([-2,-1,0,1,2].some(dx=>[0,1,2].some(dy=>{
        const i=st.idx(tx+dx,ty+dy);return st.liquid[i]&&st.liquidType[i]===LIQUID_TYPE.LAVA;
      })))continue;
      const cost=dist({x,y},p)-Math.min(3,ty-y);
      if(cost<score){bank=p;score=cost;}
    }
    if(bank){this.descent={bank,best:Infinity,changed:tick};return bank;}
  }

  private swimShore(st:TileStore,b:Player,x:number,y:number,goal:Footing,tick:number){
    if(this.shore && tick-this.shore.checked<=12)return this.shore.x;
    let shore:Footing|undefined;
    for(let ty=y-10;ty<=y+3;ty++)for(let tx=x-24;tx<=x+24;tx++){
      if(!st.inBounds(tx,ty+1) || !st.isSolid(tx,ty+1) && !st.isPlatform(tx,ty+1))continue;
      if([0,1,2].some(h=>st.isSolid(tx,ty-h)||st.liquid[st.idx(tx,ty-h)]))continue;
      const p={x:tx,y:ty};
      if((!shore||dist({x,y},p)<dist({x,y},shore)) &&
        canHitPoint(st,b.cx,b.cy,tx*16+8,ty*16+8))shore=p;
    }
    const previous=this.trail.slice().reverse().find(p=>Math.abs(p.x-x)>2);
    this.shore={x:shore?.x??previous?.x??(Math.abs(goal.x-x)>2?goal.x:x+this.dir*12),checked:tick};
    return this.shore.x;
  }

  private climbRuinFloor(g:Game,b:Player,forge:Footing,tick:number){
    const st=g.world.store,x=Math.floor(b.cx/16),feet=Math.floor((b.y+b.h-.01)/16);
    let stair=this.stairwell;
    if(stair && (dist(forge,stair.forge)>4 || feet<stair.floor && b.onGround || tick>=stair.until)){
      if(tick>=stair.until)this.refusedStairs.set(st.idx(stair.left,stair.floor),tick+1200);
      this.stairwell=stair=undefined;
    }
    if(!stair){
      if(!b.onGround || forge.y>=feet-3 || Math.abs(forge.x-x)>24)return false;
      const floor=Math.floor((b.y+.01)/16)-1;
      if(![-3,-2,-1,0,1,2,3].some(dx=>ruinBrick(st,x+dx,floor)))return false;
      let score=Infinity;
      for(let left=x-4;left<=x+3;left++){
        const tiles=[left,left+1];
        if((this.refusedStairs.get(st.idx(left,floor))??0)>tick ||
          tiles.some(tx=>st.isSolid(tx,floor-1) || st.hasTile(tx,floor-1)&&TILE_DEFS[st.get(tx,floor-1)]?.framed ||
            st.isSolid(tx,floor)&&!ruinBrick(st,tx,floor) || st.isSolid(tx,floor+1) ||
            [st.idx(tx,floor-1),st.idx(tx-1,floor),st.idx(tx+1,floor)].some(i=>st.liquid[i]&&st.liquidType[i]!==LIQUID_TYPE.WATER) ||
            !canHitPoint(st,b.cx,b.cy,tx*16+8,(floor+1)*16+4)))continue;
        const cost=tiles.filter(tx=>st.isSolid(tx,floor)).length*4+Math.abs(x-left-.5);
        if(cost<score){score=cost;stair={left,floor,until:tick+480,forge:{...forge}};}
      }
      if(!stair)return false;
      this.stairwell=stair;
    }
    const {left,floor}=stair,pick=bestTool(b.inv,'pick');
    if(!pick)return false;
    for(const tx of [left,left+1]){
      if(!ruinBrick(st,tx,floor))continue;
      const above=TILE_DEFS[st.get(tx,floor-1)];
      if(st.hasTile(tx,floor-1)&&above?.framed ||
        [st.idx(tx,floor-1),st.idx(tx-1,floor),st.idx(tx+1,floor)].some(i=>st.liquid[i]&&st.liquidType[i]!==LIQUID_TYPE.WATER)){
        this.refusedStairs.set(st.idx(left,floor),tick+1200);this.stairwell=undefined;return false;
      }
      if(Math.abs(b.cx-tx*16-8)>64 || Math.abs(b.cy-floor*16-8)>64){b.inputX=Math.sign(tx*16+8-b.cx);return true;}
      if(tick<this.build)return true;
      const old=this.opening;
      const damage=g.hitCompanionOre(b,tx,floor,pick.power,old?.x===tx && old.y===floor?old.damage:0);
      this.build=tick+pick.speed;this.opening={x:tx,y:floor,damage};
      if(st.hasTile(tx,floor) && (!damage||damage>=100)){
        this.refusedStairs.set(st.idx(left,floor),tick+1200);this.stairwell=undefined;
      }
      return true;
    }
    const dx=(left+1)*16-b.cx;
    b.inputX=Math.abs(dx)>4?Math.sign(dx):0;
    if(Math.abs(dx)<=6)b.inputJump=true;
    if(b.y+b.h<=floor*16+.01){
      if([left,left+1].some(tx=>g.placeCompanionFooting?.(b,tx,floor)||g.placeCompanionPlatform?.(b,tx,floor))){
        this.stairwell=undefined;this.landing={x:left,until:tick+18};return true;
      }
      b.inputX=st.isSolid(left-1,floor)?-1:1;
    }
    return true;
  }

  approach(g:Game,b:Player,goal:Footing,tick:number,route:'survey'|'station'|'deliver'='survey') {
    if(g.net?.active)return false;
    const st=g.world.store,dir=Math.sign(goal.x*16+8-b.cx);
    if(route==='station' && tick%12===0)this.rememberFloor(st,b);
    const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
    const wet=st.idx(x,Math.floor((b.y+b.h-4)/16));
    if(st.liquid[wet]>100 && st.liquidType[wet]===LIQUID_TYPE.LAVA){
      // Get out of a flooded corridor before resuming a search. Use the
      // normal swimming input, steering towards a visible dry lip.
      const shore=this.swimShore(st,b,x,y,goal,tick);
      b.inputJump=true;
      // A submerged overhang can block upward motion while the last dry
      // shore is hidden behind it. Swim sideways into an open column first.
      if(!this.underwater || Math.abs(this.underwater.y-y)>2 || Math.abs(this.underwater.x-x)>8){
        this.underwater={x,y,since:tick};
      }
      const u=this.underwater;
      if(tick-u.since>84 && (u.outlet===undefined || tick%30===0)){
        let score=0;
        for(let tx=x-8;tx<=x+8;tx++){
          if(!st.inBounds(tx,y-14) || !canHitPoint(st,b.cx,b.cy,tx*16+8,b.cy))continue;
          let rise=0;
          for(let ty=y;ty>=y-14;ty--){
            if(st.isSolid(tx,ty) || st.isSolid(tx+(tx<x?-1:1),ty))break;
            rise++;
          }
          const value=rise*3-Math.abs(tx-x);
          if(value>score){score=value;u.outlet=tx;}
        }
      }
      const target=u.outlet??shore;
      b.inputX=u.outlet!==undefined && Math.abs(target*16+8-b.cx)<=5?0:Math.sign(target*16+8-b.cx);
      return true;
    }else this.underwater=undefined;
    if(this.risingBridge){
      const base=this.risingBridge;
      if(tick>base.until || Math.abs(x-base.x)>1)this.risingBridge=undefined;
      else{
        b.inputX=0;b.inputJump=true;
        if(b.y+b.h<=base.y*16+.01 &&
          (g.placeCompanionFooting?.(b,base.x,base.y)||g.placeCompanionPlatform?.(b,base.x,base.y))){
          this.risingBridge=undefined;this.landing={x:base.x,until:tick+22};this.build=tick+10;
        }
        return true;
      }
    }
    if(route==='station' && this.stairwell && this.climbRuinFloor(g,b,goal,tick))return true;
    for(const side of [dir||1,-(dir||1)])for(let d=1;d<=2;d++)for(let dy=-2;dy<=0;dy++){
      const tx=x+d*side,ty=y+dy;
      if(TILE_DEFS[st.get(tx,ty)]?.vanilla?.sheet!==10 ||
        ![-1,0,1].some(n=>ruinedWall(st.wall[st.idx(tx+n,ty)])))continue;
      if(!canHitPoint(st,b.cx,b.cy,(tx-side)*16+8,ty*16+8))continue;
      const opts={killCell:(tx:number,ty:number)=>g.breakTile(tx,ty)};
      if(openDoor(st,tx,ty,side,opts)||openDoor(st,tx,ty,-side,opts))return true;
    }
    if(!b.onGround) {
      if(this.landing && tick<this.landing.until){
        const dx=this.landing.x*16+8-b.cx;
        b.inputX=Math.abs(dx)>5?Math.sign(dx):0;
        return true;
      }
      // A missed ledge leaves no grounded jump from a lava surface. Attach a
      // real platform to the bank or cool an exposed lava cell with carried water.
      for(let h=0;h<=3;h++){
        const i=st.idx(x,y+h);
        if(st.isSolid(x,y+h)||st.isPlatform(x,y+h))break;
        if(!st.liquid[i] || st.liquidType[i]!==LIQUID_TYPE.LAVA)continue;
        for(const dx of [0,-1,1,-2,2])for(const ty of [y+1,y,y-1]){
          if(g.placeCompanionFooting?.(b,x+dx,ty) ||
            g.canPlaceCompanionPlatform?.(b,x+dx,ty)&&g.placeCompanionPlatform(b,x+dx,ty)){
            this.landing={x:x+dx,until:tick+20};b.inputX=Math.sign(dx);return true;
          }
        }
        if(tick<this.build)return false;
        const surface=y+h;
        if(b.inv.countOf(VI_ID(206)) && st.liquid[st.idx(x,surface-1)]===0 &&
          g.useCompanionBucket(b,206,x,surface-1)){
          this.build=tick+36;this.landing={x,until:tick+20};return true;
        }
        const shore=this.swimShore(st,b,x,y,goal,tick);
        b.inputJump=true;b.inputX=Math.sign(shore*16+8-b.cx);return true;
      }
      if(route!=='deliver')return false;
    }else this.landing=this.shore=undefined;
    if(route==='station' && this.climbRuinFloor(g,b,goal,tick))return true;
    let widening=false;
    if(route==='station' && goal.y<y-2 && Math.abs(goal.x-x)<=18){
      // A forge seen from the next room may be directly above an intact
      // floor. Open the exposed underside beside it, keeping the supports
      // of the forge and other furniture intact.
      const top=Math.floor((b.y+.01)/16),left=Math.floor(b.x/16),right=Math.floor((b.x+b.w-.01)/16);
      for(const tx of [x,left,right,x+dir,x-dir,x+2*dir,x-2*dir]){
        const ty=top-1,above=TILE_DEFS[st.get(tx,ty-1)];
        if(!ruinBrick(st,tx,ty) || st.hasTile(tx,ty-1)&&above?.framed ||
          (this.refused.get(st.idx(tx,ty))??0)>tick)continue;
        if(!canHitPoint(st,b.cx,b.cy,tx*16+8,(ty+1)*16+3))continue;
        goal={x:tx,y:ty};widening=true;break;
      }
    }
    if(!widening && (route!=='survey' || ruinedWall(st.wall[st.idx(x,y)])) && Math.abs(goal.x-x)>1){
      // Widen only the bricks actually blocking the body's path through an
      // observed opening. A single broken tile can admit sight before a person fits.
      const edge=Math.floor((dir>0?b.x+b.w-.01:b.x+.01)/16)+dir;
      const front=[y,y-1,y-2].find(ty=>ruinBrick(st,edge,ty));
      if(front!==undefined){goal={x:edge,y:front};widening=true;}
    }
    if(ruinBrick(st,goal.x,goal.y) && Math.abs(goal.x*16+8-b.cx)<=64 && Math.abs(goal.y*16+8-b.cy)<=64){
      const k=key(goal),pick=bestTool(b.inv,'pick');
      const i=st.idx(goal.x,goal.y);
      if((this.refused.get(i)??0)>tick)return false;
      if(route==='survey' && !widening && this.breached.has(k))return false;
      if(tick<this.build)return true;
      if(![[0,-1],[-1,0],[1,0],[0,1]].some(([dx,dy])=>
        !st.isSolid(goal.x+dx,goal.y+dy) &&
        canHitPoint(st,b.cx,b.cy,(goal.x+dx)*16+8,(goal.y+dy)*16+8)))return false;
      const above=TILE_DEFS[st.get(goal.x,goal.y-1)];
      const hazard=[[0,0],[-1,0],[1,0],[0,-1]].some(([dx,dy])=>{
        const i=st.idx(goal.x+dx,goal.y+dy);
        return st.liquid[i] && st.liquidType[i]!==LIQUID_TYPE.WATER;
      });
      if(!pick || hazard || st.hasTile(goal.x,goal.y-1)&&above?.framed){this.breached.add(k);return false;}
      const old=this.opening;
      const damage=g.hitCompanionOre(b,goal.x,goal.y,pick.power,old?.x===goal.x&&old.y===goal.y?old.damage:0);
      this.build=tick+pick.speed;
      this.opening={...goal,damage};
      if(damage>=100 || !damage || !st.hasTile(goal.x,goal.y)){
        if(st.hasTile(goal.x,goal.y))this.refused.set(i,tick+900);
        this.breached.add(k);this.entrances.delete(k);this.scan=tick+1;this.opening=undefined;
      }
      return true;
    }
    if(!b.onGround || !dir || tick<this.build)return false;
    // Extend a supported walkway above, not into, a lava surface.
    const next=x+dir*2;
    if(Math.abs(goal.x-x)<2 || !st.inBounds(next,y+5))return false;
    let deepGap=true;
    for(let n=1;n<=5;n++) {
      const i=st.idx(next,y+n);
      if(st.liquid[i] && st.liquidType[i]===LIQUID_TYPE.LAVA)break;
      if(st.isSolid(next,y+n)||st.isPlatform(next,y+n)){deepGap=false;break;}
    }
    if(!deepGap)return false;
    for(const level of [y+1,y])for(let d=1;d<=2;d++){
      const tx=x+dir*d;
      if(st.hasTile(tx,level)||st.liquid[st.idx(tx,level)])continue;
      if(g.placeCompanionFooting?.(b,tx,level)||g.placeCompanionPlatform?.(b,tx,level)){
        this.build=tick+12;return true;
      }
    }
    // On a one-block tip the first side cell may already hold lava, while
    // the next dry cell has no attachment. Jump and place on the actual
    // bank under the boots, then extend the raised deck over the surface.
    if(this.atLavaCrossing(g,b,goal) && [2,3,94,172,192].some(id=>b.inv.countOf(VI_ID(id)))){
      const left=Math.floor((b.x+.01)/16),right=Math.floor((b.x+b.w-.01)/16);
      const supports=[x,...[left,right].filter(col=>col!==x)];
      const base=supports.find(col=>!st.hasTile(col,y) && !st.liquid[st.idx(col,y)] &&
        (st.isSolid(col,y+1)||st.isPlatform(col,y+1)) && [0,1,2,3].every(h=>!st.isSolid(col,y-h)));
      if(base!==undefined){
        this.risingBridge={x:base,y,until:tick+36};b.inputX=0;b.inputJump=true;return true;
      }
    }
    return false;
  }
}
