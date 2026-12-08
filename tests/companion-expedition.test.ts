// Collision.cs:388–480 (CanHit) and :590–785 (CanHitLine) differ on adjacent
// shaft walls. Player.cs:20384–20396 sets the duration of the held jump.
import { describe, expect, it, vi } from 'vitest';
import { Expedition } from '../src/companion/expedition';
import { Game } from './fixtures/companionGame';
import { VI_ID } from '../src/data/itemKeys';
import { T, TILE_DEFS } from '../src/data/tiles';
import { Player } from '../src/entities/Player';
import { EntityManager } from '../src/entities/Entity';
import { ItemDrop } from '../src/entities/ItemDrop';
import { Inventory } from '../src/items/Inventory';
import { LIQUID_TYPE } from '../src/world/TileStore';
import { World } from '../src/world/World';
import { LiquidSim } from '../src/world/liquid/LiquidSim';
import { TRACK_TILE, frameTrackArea, placeTrack } from '../src/world/MinecartTrack';

function expedition() {
  const game=Object.create(Game.prototype) as Game;
  const world=game.world=new World(96,160,17);
  const body=new Player(40*16,85*16-42,new Inventory());
  game.player=new Player(20*16,20*16,new Inventory());
  body.onGround=true;
  const trip=new Expedition();
  const foot=()=>Math.floor((body.y+body.h-0.01)/16);
  const step=(tick:number,goal:{x:number;y:number})=>{
    body.inputX=0;
    body.inputDown=body.inputJump=false;
    trip.step(game,body,goal,tick);
    game['stepRemoteProxy'](body);
  };
  return {game,world,body,trip,foot,step};
}

describe('physical expedition travel',()=>{
  // WorldGen.cs:86569–86572 invokes FrameTrack(pound:false). Minecart.cs:984–990
  // retains even an isolated rail without a solid tile underneath.
  it.each([
    {water:0,wired:false}, {water:255,wired:false}, {water:0,wired:true},
  ])('preserves connected rails and respects wiring when crossing their floor ($water water, wired $wired)',({water,wired})=>{
    const {game,world,body,foot,step}=expedition(),st=world.store,x=40,y=foot();
    const noop=()=>{};
    body.inv.add(VI_ID(3509),1);game.entities=new EntityManager();
    Object.assign(game,{chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
      spawnParticles:noop,spawnTileDustAt:noop,recLog:noop,cb:{onInventoryChanged:noop},
      achievements:{notifyTileDestroyed:noop,handleMining:noop}});
    for(let col=x-9;col<=x+9;col++){
      st.setTileSilent(col,y+1,T.STONE);
      placeTrack(st,col,y,0);
      if(water)st.setLiquid(col,y,water,LIQUID_TYPE.WATER);
      if(wired)st.wire[st.idx(col,y)]=1;
      st.setTileSilent(col,y+7,T.STONE);
    }
    for(let col=x-9;col<=x+9;col++)frameTrackArea(st,col,y);
    const frames=Array.from({length:9},(_,i)=>st.frameX[st.idx(x+i-4,y)]);
    for(let t=1;t<=300 && foot()<y+5;t++)step(t,{x,y:y+8});
    if(wired){
      expect(foot()).toBe(y);
      expect(st.get(x,y+1)).toBe(T.STONE);
    }else expect(foot()).toBeGreaterThanOrEqual(y+5);
    for(let i=0;i<frames.length;i++){
      expect(st.get(x+i-4,y)).toBe(TRACK_TILE);
      expect(st.frameX[st.idx(x+i-4,y)]).toBe(frames[i]);
    }
  });
  it.each([32,69,352,655,636])('can tunnel under native cuttable growth %i while preserving a neighbouring placed workbench',sheet=>{
    const {game,world,body,foot,step}=expedition(),st=world.store,x=40,y=foot();
    const roof=Math.floor(body.y/16)-1,growth=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===sheet);
    const bench=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===18);
    body.inv.add(VI_ID(3509),1);game.entities=new EntityManager();
    const noop=()=>{};Object.assign(game,{chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
      spawnParticles:noop,spawnTileDustAt:noop,recLog:noop,cb:{onInventoryChanged:noop},
      achievements:{notifyTileDestroyed:noop,handleMining:noop}});
    for(let col=x-4;col<=x+4;col++){
      st.setTileSilent(col,y+1,T.STONE);
      st.setTileSilent(col,roof,T.STONE);
      st.setTileSilent(col,roof-1,growth);
    }
    st.setTileSilent(x+2,roof-1,bench);
    let damage=0;for(let n=0;n<12 && st.hasTile(x-1,roof);n++)damage=game.hitCompanionOre(body,x-1,roof,35,damage);
    expect(st.hasTile(x-1,roof)).toBe(false);
    for(let t=1;t<=200 && st.hasTile(x,roof);t++)step(t,{x,y:y-8});
    expect(st.hasTile(x,roof)).toBe(false);
    expect(st.get(x+2,roof)).toBe(T.STONE);expect(st.get(x+2,roof-1)).toBe(bench);
  });
  // Red Moss (Main.tileMoss, Main.cs:7146–7187) is a natural stone face.
  it('opens the floor of a natural moss cavern with ordinary pick strikes',()=>{
    const {world,body,game,foot,step}=expedition(),y=foot();
    const moss=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===181);
    body.inv.add(VI_ID(103),1);
    game.entities=new EntityManager();
    const noop=()=>{};
    Object.assign(game,{chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
      spawnParticles:noop,recLog:noop,cb:{onInventoryChanged:noop},achievements:{notifyTileDestroyed:noop,handleMining:noop}});
    for(let x=33;x<=47;x++)for(let row=y+1;row<=y+5;row++)world.store.setTileSilent(x,row,moss);
    for(let t=1;t<1000 && foot()<y+4;t++)step(t,{x:40,y:y+12});
    expect(foot()).toBeGreaterThanOrEqual(y+4);
  });
  it('reroutes if KillTile preserves the original active block after a full pick hit',()=>{
    const {game,world,body,foot,step}=expedition(), y=foot(), x=42;
    body.inv.add(VI_ID(3509),1);
    for(let tx=35;tx<=50;tx++)world.store.setTileSilent(tx,y+1,T.STONE);
    for(let ty=y-2;ty<=y;ty++)world.store.setTileSilent(x,ty,T.STONE);
    const hit=vi.spyOn(game,'hitCompanionOre').mockImplementation((_actor,_x,_y,power,prior)=>prior+power);
    for(let t=1;t<=120;t++)step(t,{x:49,y});
    const attempts=hit.mock.calls.filter(([,tx,ty])=>tx===x && ty===y-2);
    expect(attempts.map(([, , , , previous])=>previous)).toEqual([0,35,70]);
    expect(world.store.isSolid(x,y-2)).toBe(true);
    expect(Math.max(...hit.mock.calls.map(([, , , , previous])=>previous))).toBeLessThan(100);
  });

  it.each(['half','slope'] as const)('targets the occupied foot row when descending from a %s tile',kind=>{
    const {game,world,body,foot,step}=expedition();
    body.inv.add(VI_ID(3509),1);
    body.x=40*16-.005;
    body.y+=8;
    const y=foot(), supportX=39;
    world.store.setTileSilent(supportX,y,T.STONE);
    world.store[kind][world.store.idx(supportX,y)]=1;
    const hit=vi.spyOn(game,'hitCompanionOre').mockReturnValue(35);
    step(1,{x:40,y:y+12});
    expect(hit).toHaveBeenCalledWith(body,supportX,y,35,0);
  });

  it('swims across a deep water surface when there is no ground to bridge from',()=>{
    const {world,body,foot,step}=expedition(), y=foot();
    body.onGround=false;
    for(let x=33;x<=60;x++)for(let yy=y;yy<y+18;yy++)world.store.setLiquid(x,yy,255,LIQUID_TYPE.WATER);
    for(let t=1;t<=180 && body.cx<52*16;t++)step(t,{x:54,y});
    expect(body.cx).toBeGreaterThanOrEqual(52*16);
    expect(foot()).toBeLessThan(y+6);
  });

  it('swims to shore and gains stable dry height when the target is far above a pool',()=>{
    const {world,body,foot,step}=expedition(), y=foot();
    body.onGround=false;
    body.inv.add(VI_ID(3),30);
    for(let x=31;x<=46;x++)for(let yy=y;yy<y+16;yy++)world.store.setLiquid(x,yy,255,LIQUID_TYPE.WATER);
    for(let x=22;x<=30;x++)for(let yy=y+1;yy<=y+17;yy++)world.store.setTileSilent(x,yy,T.STONE);
    let landed=false, climbed=false;
    for(let t=1;t<=5000;t++){
      step(t,{x:37,y:y-18});
      if(body.onGround && Math.floor(body.cx/16)<=30)landed=true;
      if(landed && body.onGround && foot()<=y-7){climbed=true;break;}
    }
    expect(landed).toBe(true);
    expect(climbed).toBe(true);
    expect(body.inv.countOf(VI_ID(3))).toBeLessThan(30);
  });

  it('leaves Hellstone intact when travelling downwards with a qualifying pick',()=>{
    const {world,body,game,foot,step}=expedition(), y=foot();
    const hellstone=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===58);
    body.inv.add(VI_ID(103),1);
    for(const x of [40,41])world.store.setTileSilent(x,y+1,hellstone);
    const hit=vi.spyOn(game,'hitCompanionOre');
    step(1,{x:40,y:y+15});
    expect(hit).not.toHaveBeenCalled();
    expect(world.store.get(40,y+1)).toBe(hellstone);
  });

  // WorldGen.PlaceTile (:59966) retains water in a normal placed solid.
  it('builds at a sheer unmineable bank and climbs out of a deep flooded shaft',()=>{
    const {world,body,foot,step}=expedition(), y=foot(), stone=VI_ID(3);
    const ebonstone=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===25);
    body.onGround=false;
    body.inv.add(stone,40);
    body.inv.add(VI_ID(3509),1);
    for(const x of [34,45])for(let yy=y-16;yy<=y+17;yy++)world.store.setTileSilent(x,yy,ebonstone);
    for(let x=35;x<=44;x++)for(let yy=y;yy<=y+17;yy++)world.store.setLiquid(x,yy,255,LIQUID_TYPE.WATER);
    let climbed=false;
    for(let t=1;t<4000;t++){
      step(t,{x:40,y:y-15});
      if(body.onGround && foot()<=y-6){climbed=true;break;}
    }
    expect(climbed).toBe(true);
    for(const x of [34,45])for(let yy=y-16;yy<=y+17;yy++)expect(world.store.get(x,yy)).toBe(ebonstone);
    let paid=0;
    for(let x=35;x<=44;x++)for(let yy=y-14;yy<=y;yy++)if(world.store.isSolid(x,yy))paid++;
    expect(paid).toBeGreaterThan(0);
    expect(body.inv.countOf(stone)).toBe(40-paid);
  });

  it.each([LIQUID_TYPE.LAVA,LIQUID_TYPE.HONEY,LIQUID_TYPE.SHIMMER])('preserves a non-water pool when building a footing (%i)',kind=>{
    const {game,world,body,foot}=expedition(), y=foot()+1, stone=VI_ID(3);
    body.inv.add(stone,1);
    world.store.setTileSilent(43,y,T.STONE);
    world.store.setLiquid(42,y,255,kind);
    expect(game.placeCompanionFooting(body,42,y)).toBe(false);
    expect(world.store.hasTile(42,y)).toBe(false);
    expect(world.store.liquid[world.store.idx(42,y)]).toBe(255);
    expect(body.inv.countOf(stone)).toBe(1);
  });

  it('swims or jumps out of existing lava to a visible dry bank before pursuing a deeper destination',()=>{
    // Seed 871306415: a copper-start traveller arrived submerged at (2072,927).
    const {game,world,body,foot,step}=expedition(),bottom=foot(),surface=bottom-5,st=world.store;
    for(let tx=34;tx<=52;tx++){
      st.setTileSilent(tx,bottom+1,T.STONE);
      for(let ty=surface;ty<=bottom;ty++){
        if(tx>=46)st.setTileSilent(tx,ty,T.STONE);
        else st.setLiquid(tx,ty,255,LIQUID_TYPE.LAVA);
      }
    }
    const hits=vi.spyOn(game,'hitCompanionOre');let landed=false;
    for(let tick=1;tick<=300 && !landed;tick++){
      step(tick,{x:40,y:bottom+20});
      landed=body.onGround && Math.floor(body.cx/16)>=46 && foot()<surface;
    }
    expect(landed).toBe(true);expect(hits).not.toHaveBeenCalled();
    expect(st.liquid[st.idx(41,surface)]).toBe(255);
  });

  it('uses carried material to gain a real dry footing in a sheer lava shaft without opening its walls',()=>{
    const {game,world,body,foot,step}=expedition(),bottom=foot(),surface=bottom-5,st=world.store;
    const stone=VI_ID(3);body.inv.add(stone,4);
    for(let ty=surface-16;ty<=bottom+1;ty++)for(const tx of [39,45])st.setTileSilent(tx,ty,T.STONE);
    for(let tx=40;tx<45;tx++){
      st.setTileSilent(tx,bottom+1,T.STONE);
      for(let ty=surface;ty<=bottom;ty++)st.setLiquid(tx,ty,255,LIQUID_TYPE.LAVA);
    }
    const hits=vi.spyOn(game,'hitCompanionOre');let landed=false;
    for(let tick=1;tick<=300 && !landed;tick++){
      step(tick,{x:40,y:bottom+20});
      landed=body.onGround && foot()<surface;
    }
    expect(landed).toBe(true);expect(hits).not.toHaveBeenCalled();
    let paid=0;
    for(let x=40;x<45;x++)for(let ty=surface-8;ty<surface;ty++)if(st.isSolid(x,ty))paid++;
    expect(paid).toBeGreaterThan(0);expect(body.inv.countOf(stone)).toBe(4-paid);
    expect(st.liquid[st.idx(40,surface)]).toBe(255);
  });

  it('swims under the observed sealing lip and rises through the outlet beyond the submerged shelf',()=>{
    const {game,world,body,foot,step}=expedition(),start=foot();
    // 871306415, columns 2060..2083, lava starts at row 923. The
    // one-tile vertical lip blocks the straight line to the nearest island.
    const rows=[
      '............#####222222#',
      '............#####222####',
      '............####.###....',
      '...........#............',
      '...........#............',
      '222222222#22222222222222',
      '2222222###222######222#2',
      '222222#####2222222222###',
      '22222######2222222222###',
      '2222#######2222222222###',
      '22#########2############',
      '########################',
    ];
    const st=world.store;body.x=40*16-7.35;body.inv.add(VI_ID(3),12);
    rows.forEach((row,j)=>[...row].forEach((c,i)=>{
      const tx=28+i,ty=start-9+j;
      if(c==='#')st.setTileSilent(tx,ty,T.STONE);
      if(c==='2')st.setLiquid(tx,ty,255,LIQUID_TYPE.LAVA);
    }));
    const hits=vi.spyOn(game,'hitCompanionOre');let insideOutlet=false;
    for(let tick=1;tick<=320 && !insideOutlet;tick++){
      step(tick,{x:21,y:start});
      insideOutlet=body.cx/16>=47 && body.cx/16<51 && foot()<=start-3 && body.vy<0;
    }
    expect(insideOutlet).toBe(true);expect(hits).not.toHaveBeenCalled();
  });

  it.each([[1,0],[-1,0],[0,-1]])('preserves a lava barrier with a source at offset (%i,%i)',(dx,dy)=>{
    const {world,body,game,foot,step}=expedition(), y=foot()-2, x=42, st=world.store;
    const sim=new LiquidSim(world);
    body.inv.add(VI_ID(3509),1);
    // Enclose the source on every side except the stone between it and the route.
    const sx=x+dx, sy=y+dy;
    for(const [ox,oy] of [[0,1],[0,-1],[-1,0],[1,0]])st.setTileSilent(sx+ox,sy+oy,T.STONE);
    st.setLiquid(sx,sy,255,LIQUID_TYPE.LAVA);
    const hit=vi.spyOn(game,'hitCompanionOre').mockReturnValue(0);
    step(1,{x:x+8,y:foot()});
    expect(hit.mock.calls.some(([,tx,ty])=>tx===x && ty===y)).toBe(false);
    expect(st.isSolid(x,y)).toBe(true);
    for(let t=0;t<120;t++)sim.step();
    expect(st.liquid[st.idx(x,y)]).toBe(0);
    // Same native liquid, now with the barrier removed: that cell is flooded.
    st.setTile(x,y,T.EMPTY);
    sim.addWater(sx,sy);
    let flooded=false;
    for(let t=0;t<240 && !flooded;t++){sim.step();flooded=st.liquid[st.idx(x,y)]>0;}
    expect(flooded).toBe(true);
  });

  it('physically cuts ordinary cavern cobwebs along the route',()=>{
    const {world,body,game,foot,step}=expedition(), y=foot();
    const web=TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===51);
    body.inv.add(VI_ID(3509),1);
    game.entities=new EntityManager();
    const noop=()=>{};
    Object.assign(game,{chunks:{markDirtyArea:noop},sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
      spawnParticles:noop,recLog:noop,cb:{onInventoryChanged:noop},achievements:{notifyTileDestroyed:noop,handleMining:noop}});
    for(let x=35;x<=53;x++)world.store.setTileSilent(x,y+1,T.STONE);
    for(let yy=y-2;yy<=y;yy++)world.store.setTileSilent(42,yy,web);
    for(let t=1;t<300 && body.cx<47*16;t++)step(t,{x:50,y});
    expect(body.cx).toBeGreaterThanOrEqual(47*16);
    expect(world.store.hasTile(42,y)).toBe(false);
    expect(game.entities.drops.some(d=>d instanceof ItemDrop && d.itemId===VI_ID(150))).toBe(true);
  });

  it('returns through a two-tile-wide 60-tile shaft using only paid blocks',()=>{
    const {world,body,foot,step}=expedition();
    const start=foot(), goal={x:40,y:start-60}, stone=VI_ID(3);
    body.inv.add(stone,60);
    for(let y=goal.y-6;y<=start+1;y++)for(const x of [39,42]) world.store.setTileSilent(x,y,T.STONE);
    for(const x of [40,41]) world.store.setTileSilent(x,start+1,T.STONE);
    let arrived=false;
    for(let t=1;t<7500;t++){
      step(t,goal);
      if(body.onGround && foot()<=goal.y){arrived=true;break;}
    }
    expect(arrived).toBe(true);
    let placed=0;
    for(let y=goal.y;y<=start;y++)for(const x of [40,41]) if(world.store.isSolid(x,y))placed++;
    expect(placed).toBe(60-body.inv.countOf(stone));
    expect(placed).toBeGreaterThanOrEqual(59);
  });

  it('does not enter a shallow lava pit with a solid floor and no building stock',()=>{
    const {world,body,foot,step}=expedition(), y=foot();
    for(let x=33;x<=41;x++)world.store.setTileSilent(x,y+1,T.STONE);
    for(let x=42;x<=52;x++){
      world.store.setLiquid(x,y+2,255,LIQUID_TYPE.LAVA);
      world.store.setTileSilent(x,y+3,T.STONE);
    }
    const goal={x:50,y};
    for(let t=1;t<200;t++)step(t,goal);
    expect(body.x+body.w).toBeLessThanOrEqual(42*16);
    expect(foot()).toBeLessThanOrEqual(y);
  });

  it('stays on a platform over visible lava and walks to the first clear drop',()=>{
    const {world,body,foot,step}=expedition(), y=foot();
    for(let x=27;x<=54;x++){
      world.store.setTileSilent(x,y+1,T.PLATFORM);
      world.store.setLiquid(x,y+3,255,LIQUID_TYPE.LAVA);
    }
    for(let x=20;x<=64;x++)world.store.setTileSilent(x,y+9,T.STONE);
    for(let t=1;t<=1200 && foot()<y+7;t++){
      step(t,{x:40,y:y+8});
      const x=Math.floor(body.cx/16);
      if(x>=27 && x<=54)expect(foot()).toBeLessThan(y+3);
    }
    expect(foot()).toBeGreaterThanOrEqual(y+7);
  });

  it('moves sideways after a jump that could not establish a foothold',()=>{
    const {world,body,foot,step}=expedition(), y=foot();
    for(let x=30;x<=55;x++)world.store.setTileSilent(x,y+1,T.STONE);
    for(const x of [40,41])world.store.wire[world.store.idx(x,y)]=1;
    body.inv.add(VI_ID(3),20);
    const startX=body.cx;
    for(let t=1;t<=220;t++)step(t,{x:45,y:y-20});
    expect(body.cx).toBeGreaterThan(startX+16);
    expect(world.store.hasTile(40,y)).toBe(false);
  });

  it('cannot build at a supported point behind a continuous wall',()=>{
    const {world,body,game,foot}=expedition(), y=foot(), stone=VI_ID(3);
    for(let yy=y-6;yy<=y+2;yy++)world.store.setTileSilent(42,yy,T.STONE);
    body.inv.add(stone,1);
    expect(game.placeCompanionFooting(body,43,y)).toBe(false);
    expect(body.inv.countOf(stone)).toBe(1);
  });

  it('can bridge the same visible lava pit using stock from the traveller',()=>{
    const {world,body,foot,step}=expedition(), y=foot(), stone=VI_ID(3);
    for(let x=33;x<=41;x++)world.store.setTileSilent(x,y+1,T.STONE);
    for(let x=42;x<=45;x++){
      world.store.setLiquid(x,y+2,255,LIQUID_TYPE.LAVA);
      world.store.setTileSilent(x,y+3,T.STONE);
    }
    for(let x=46;x<=52;x++)world.store.setTileSilent(x,y+1,T.STONE);
    body.inv.add(stone,4);
    const originallySolid=new Set<number>();
    for(let x=33;x<=52;x++)for(let yy=y-8;yy<=y+3;yy++)
      if(world.store.isSolid(x,yy))originallySolid.add(world.store.idx(x,yy));
    for(let t=1;t<300 && body.cx<47*16;t++){
      step(t,{x:49,y});
      expect(foot()).toBeLessThan(y+2);
    }
    expect(body.cx).toBeGreaterThanOrEqual(47*16);
    let placed=0;
    for(let x=33;x<=52;x++)for(let yy=y-8;yy<=y+3;yy++)
      if(world.store.get(x,yy)===T.STONE && !originallySolid.has(world.store.idx(x,yy)))placed++;
    expect(placed).toBeGreaterThan(0);
    expect(body.inv.countOf(stone)).toBe(4-placed);
  });

  it.each([-1,1])('extends the unsupported foot column before bridging away from a one-block peak (%i)',dir=>{
    const {game,world,body,foot,step}=expedition(), y=foot(), stone=VI_ID(3);
    const anchor=dir>0?40:41, first=anchor+dir, far=first+dir;
    body.inv.add(stone,12);
    world.store.setTileSilent(anchor,y+1,T.STONE);
    for(let i=1;i<=7;i++)world.store.setLiquid(anchor+i*dir,y+3,255,LIQUID_TYPE.LAVA);
    for(let i=8;i<=14;i++)world.store.setTileSilent(anchor+i*dir,y+1,T.STONE);
    expect(game.placeCompanionFooting(body,far,y+1)).toBe(false);
    step(1,{x:anchor+10*dir,y});
    expect(world.store.get(first,y+1)).toBe(T.STONE);
    expect(body.inv.countOf(stone)).toBe(11);
    for(let t=2;t<750 && (body.cx/16-anchor)*dir<8;t++){
      step(t,{x:anchor+10*dir,y});
      expect(foot()).toBeLessThanOrEqual(y);
    }
    expect((body.cx/16-anchor)*dir).toBeGreaterThanOrEqual(8);
    expect(body.inv.countOf(stone)).toBe(5);
  });
});
