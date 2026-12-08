// WorldGen.CheckOrb :54259-54358, Player.cs:46052-46089 (hammer), :43107-43121,
// :43194-43208 (summon items), NPC.cs:52402-52450 / :32810-32826 (target biome).
import {expect,it,vi} from 'vitest';
import {Game} from './fixtures/companionGame';
import {World} from '../src/world/World';
import {LIQUID_TYPE} from '../src/world/TileStore';
import {Inventory} from '../src/items/Inventory';
import {Player} from '../src/entities/Player';
import {Enemy} from '../src/entities/Enemy';
import {ItemDrop} from '../src/entities/ItemDrop';
import {Arrow} from '../src/entities/Arrow';
import {EntityManager} from '../src/entities/Entity';
import type {GameHooks} from '../src/entities/types';
import {VI_ID} from '../src/data/itemKeys';
import {restoreSlots} from '../src/companion/supplies';
import {T,TILE_INTERNAL_BY_SHEET} from '../src/data/tiles';
import {carriesEvilRecipe,evilProgression,fightEvilBoss,rememberEvilApproach,shootCompanionRanged,surveyEvilAltars} from '../src/companion/evilProgression';
import {RNG} from '../src/core/rng';
import {WorldEvolution} from '../src/world/evolution/WorldEvolution';
import {nearestVisibleSand,observeDeepPool,PoolApproach,sandSurveyGoal} from '../src/companion/fieldResources';
import {stepCompanionCraft} from '../src/companion/crafting';
import {huntingDecision,observeHuntWorld,reportHuntPickup} from '../src/companion/HuntTask';

function field(crimson:boolean,height=250) {
  const g=Object.create(Game.prototype) as Game;
  const w=g.world=new World(800,height,17);
  w.crimson=crimson;w.groundLevel=100;w.rockLevel=140;
  g.player=new Player(640*16,94*16,new Inventory());
  const b=g.companion.body;
  b.x=200*16;b.y=94*16;
  for(let x=0;x<w.w;x++) for(let y=100;y<118;y++)
    w.store.setTileSilent(x,y,x>145&&x<255?TILE_INTERNAL_BY_SHEET.get(crimson?203:25)!:T.STONE);
  g.entities=new EntityManager();
  const noop=()=>{};
  Object.assign(g,{camera:{viewW:800,viewH:450,zoom:1},tickCount:1,sfx:{play:noop,playWavFile:noop,playFiles:()=>true},
    chunks:{markDirtyArea:noop},newText:noop,recLog:noop,spawnParticles:noop,announceBossSummon:noop,
    spawnTileDustAt:noop,cb:{onToast:noop},achievements:{notifyProgressionEvent:noop,notifyTileDestroyed:noop,handleMining:noop}});
  const orb=(tx:number,ty:number)=>{
    for(let dx=0;dx<2;dx++) for(let dy=0;dy<2;dy++) {
      w.store.setTileSilent(tx+dx,ty+dy,TILE_INTERNAL_BY_SHEET.get(31)!);
      const i=w.store.idx(tx+dx,ty+dy);
      w.store.frameX[i]=(crimson?36:0)+dx*18;w.store.frameY[i]=dy*18;
    }
  };
  return {g,b,w,orb};
}

// Liquid type comes from the physical TileStore, as in Player's lava contact.
it('remembers actual cavern lava immersion and approaches its depth on a previously travelled alternate lane',()=>{
  const {g,b,w}=field(true,440);
  const x=200,y=210;
  b.x=x*16;b.y=(y+1)*16-b.h;
  g.persistCompanionSupplies(b);
  const save=w.companionSave!;
  w.store.setLiquid(x,y,255,LIQUID_TYPE.WATER);
  observeDeepPool(g,b,x,y);
  expect(save.deepLavaPools).toBeUndefined();
  w.store.setLiquid(x,y,255,LIQUID_TYPE.LAVA);
  observeDeepPool(g,b,x,y);observeDeepPool(g,b,x,y);
  expect(save.deepLavaPools).toEqual([{x,y}]);
  const below=w.underworldLine+4;
  b.y=(below+1)*16-b.h;w.store.setLiquid(x,below,255,LIQUID_TYPE.LAVA);
  observeDeepPool(g,b,x,below);
  expect(save.deepLavaPools).toHaveLength(1);
  const approach=new PoolApproach(), known=[{path:[{x:163,y:190}]}];
  const next=(x:number,y:number,depth:number)=>approach.next({x,y},depth,save.deepLavaPools!,w.w,1,known);
  expect(next(200,190,175)).toBeUndefined();
  expect(next(200,190,260)).toEqual({x:163,y:190});
  expect(next(163,190,260)).toEqual({x:163,y:220});
  expect(next(163,220,260)).toBeUndefined();
});

// Player.cs:27873–27932 uses the body rectangle for LavaCollision. The
// center tile may be dry while the left edge is still burning.
it('interrupts an unsafe rest and moves to the dry side even when its foot center is already dry',()=>{
  const {g,b,w}=field(true,440),a=g.companion;
  a.command('obtain',1,'熔火之怒');
  b.x=200*16+10;b.y=190*16-b.h;b.onGround=true;b.baseMaxHp=220;b.hp=125;
  for(let x=196;x<=208;x++)w.store.setTileSilent(x,190,T.STONE);
  w.store.setLiquid(200,189,255,LIQUID_TYPE.LAVA);
  const center=Math.floor(b.cx/16);
  expect([center,w.store.liquid[w.store.idx(center,189)],b.touchesLava(w)]).toEqual([201,0,true]);
  a['resting']=true;a.tick();
  expect(b.hp).toBeLessThan(125);
  expect([a['resting'],b.inputJump,a.status]).toEqual([false,true,'脱离岩浆，寻找干燥的落脚处']);
  expect(b.inputX).toBeGreaterThan(0);
  let landedDry=false;
  for(let i=0;i<70;i++){
    g['stepRemoteProxy'](b);
    if(b.onGround && !b.touchesLava(w)){landedDry=true;break;}
    a.tick();
  }
  expect(landedDry && b.hp>0).toBe(true);
  expect(w.companionSave?.command?.kind).toBe('obtain');
});

// Player.PickTile and TileCollision. A nearby lava bank is on the
// subsequent horizontal transect, not on the safe downward leg.
it.each([VI_ID(174),-5])('reaches the requested depth before making a distant crossing for resource %i',resource=>{
  const {g,b,w}=field(false,440),a=g.companion,st=w.store;
  const x=200,start=280,depth=303,foot=()=>Math.floor((b.y+b.h-.01)/16);
  b.x=x*16;b.y=(start+1)*16-b.h;b.onGround=true;b.inv.add(VI_ID(3509),1);
  for(const row of [start+1,start+9,depth+1])
    for(let col=x-14;col<=x+20;col++)st.setTileSilent(col,row,T.STONE);
  st.setLiquid(x+3,start,255,LIQUID_TYPE.LAVA);
  const crossing=vi.spyOn(a['hellforgeSurvey'],'approach');
  for(let tick=1;tick<=400 && foot()<depth-4;tick++){
    a['ticks']=tick;b.inputX=0;b.inputDown=b.inputJump=false;
    a['fieldSearch'](resource,depth,Math.floor(b.cx/16),foot());
    g['stepRemoteProxy'](b);
  }
  expect(foot()).toBeGreaterThanOrEqual(depth-4);
  expect(st.hasTile(x,start+1)).toBe(false);
  expect(st.hasTile(x,start+9)).toBe(false);
  expect(st.liquid[st.idx(x+3,start)]).toBe(255);
  expect(crossing.mock.calls.some(([, ,goal])=>Math.abs(goal.x-x)>20)).toBe(false);
});

it.each([false,true])('observes and actually hammers three objects, emitting native items and summoning by the remote breaker (crimson %s)',crimson=>{
  const {g,b,w,orb}=field(crimson), required=VI_ID(crimson?1329:86);
  const hammer=VI_ID(196);
  expect(evilProgression(g,b,required,0)).toMatchObject({kind:'prepare',itemId:VI_ID(39)});
  orb(202,95);
  expect(evilProgression(g,b,required,100)).toMatchObject({kind:'prepare',itemId:hammer});
  expect(g.hitCompanionOrb(b,202,95,hammer,0)).toBe(0);
  b.inv.add(hammer,1);
  expect(g.hitCompanionOrb(g.player,202,95,hammer,0)).toBe(0);
  const first=101;
  for(let n=0;n<3;n++) {
    orb(202,95);
    const start=first+n*200;
    for(let i=0;i<76;i++) evilProgression(g,b,required,start+i);
    expect(w.store.hasTile(202,95)).toBe(false);
    expect(w.shadowOrbCount).toBe((n+1)%3);
  }
  const drops=g.entities.drops as ItemDrop[];
  expect(drops.some(d=>d.itemId===VI_ID(crimson?800:96))).toBe(true);
  expect(drops.some(d=>d.itemId===VI_ID(97)&&d.stack===100)).toBe(true);
  expect(g.boss?.vanillaId).toBe(crimson?266:13);
  expect(Math.abs(g.boss!.cx-b.cx)).toBeLessThan(80*16);
  expect(Math.abs(g.boss!.cx-g.player.cx)).toBeGreaterThan(300*16);
  expect(g.sceneForTarget(b)?.[crimson?'zoneCrimson':'zoneCorrupt']).toBe(true);
});

it('fires a physical projectile using owned ammunition, obeys use time, and cannot shoot through terrain',()=>{
  const {g,b,w}=field(false);
  const enemy=Enemy.fromVanilla(14,b.cx+110,b.cy)!;
  b.inv.add(VI_ID(96),1);
  expect(shootCompanionRanged(g,b,enemy,1)).toBe(false);
  b.inv.add(VI_ID(97),2);
  expect(shootCompanionRanged(g,b,enemy,2)).toBe(true);
  expect(shootCompanionRanged(g,b,enemy,3)).toBe(true);
  expect(g.entities.projectiles).toHaveLength(1);
  expect(g.entities.projectiles[0]).toBeInstanceOf(Arrow);
  expect((g.entities.projectiles[0] as Arrow).projId).toBe(14);
  expect(b.inv.countOf(VI_ID(97))).toBe(1);
  const loaded=new Inventory();restoreSlots(w.companionSave?.slots??[],loaded.slots);
  expect(loaded.countOf(VI_ID(97))).toBe(1);
  const wallX=Math.floor((b.cx+50)/16);
  for(let y=85;y<100;y++) w.store.setTileSilent(wallX,y,T.STONE);
  expect(shootCompanionRanged(g,b,enemy,60)).toBe(false);
  expect(g.entities.projectiles).toHaveLength(1);
});

// Native Jester's Arrow recipe and ProjectileID.JestersArrow (13).
it('recognizes the linked segments of a Bone Serpent and crafts piercing shots from its own supplies',()=>{
  const {g,b}=field(false),head=Enemy.fromVanilla(39,b.cx+100,b.cy)!,body=Enemy.fromVanilla(40,b.cx+80,b.cy)!;
  head.wormNext=body;body.wormFollow=head;
  const a=g.companion;
  a.command('obtain',1,'熔火之怒');
  b.inv.add(VI_ID(39),1);b.inv.add(VI_ID(40),20);b.inv.add(VI_ID(75),1);
  expect(a['strike'](body)).toBe(true);
  expect([b.inv.countOf(VI_ID(40)),b.inv.countOf(VI_ID(51)),b.inv.countOf(VI_ID(75))]).toEqual([10,9,0]);
  expect(g.entities.projectiles).toHaveLength(1);
});

it.each([3480,655,5282])('fires its stronger field bow %i using the same real arrow supply',vid=>{
  const {g,b}=field(false);
  b.inv.add(VI_ID(39),1);b.inv.add(VI_ID(vid),1);b.inv.add(VI_ID(40),2);
  expect(shootCompanionRanged(g,b,Enemy.fromVanilla(14,b.cx+100,b.cy)!,2)).toBe(true);
  expect(b.swingNet?.item).toBe(VI_ID(vid));
  expect(b.inv.countOf(VI_ID(40))).toBe(1);
  expect(g.entities.projectiles[0]).toBeInstanceOf(Arrow);
});

it('counts carried ammunition towards both self-defence and boss supplies',()=>{
  const {g,b}=field(false);
  b.inv.add(VI_ID(39),1);b.inv.add(VI_ID(51),97);b.inv.add(VI_ID(70),1);
  expect(evilProgression(g,b,VI_ID(86),1)).toMatchObject({kind:'prepare',itemId:VI_ID(40),quantity:3});
  expect(evilProgression(g,b,VI_ID(60),2)).not.toMatchObject({kind:'prepare',itemId:VI_ID(40)});
  b.inv.add(VI_ID(40),2);
  expect(evilProgression(g,b,VI_ID(86),3)).toMatchObject({kind:'prepare',itemId:VI_ID(40),quantity:3});
});

it('recognizes naturally found hellfire arrows by their native ammo family and consumes the actual arrow fired',()=>{
  const {g,b}=field(false),hellfire=VI_ID(265);
  b.inv.add(VI_ID(39),1);b.inv.add(hellfire,97);b.inv.add(VI_ID(70),1);
  expect(evilProgression(g,b,VI_ID(86),1)).toMatchObject({kind:'prepare',itemId:VI_ID(40),quantity:3});
  const enemy=Enemy.fromVanilla(14,b.cx+90,b.cy)!;
  expect(shootCompanionRanged(g,b,enemy,2)).toBe(true);
  expect(g.entities.projectiles[0]).toMatchObject({projId:41});
  expect(b.inv.countOf(hellfire)).toBe(96);
});

it('physically steps off an opaque support onto a firing platform before shooting an occluded segment',()=>{
  const {g,b,w}=field(false),pillar=200,deck=84;
  b.x=pillar*16+8-b.w/2;b.y=deck*16-b.h;b.onGround=true;
  for(let y=deck;y<100;y++)w.store.setTileSilent(pillar,y,T.STONE);
  for(const dx of [-3,-2,-1,1,2,3])w.store.setTileSilent(pillar+dx,deck,TILE_INTERNAL_BY_SHEET.get(19)!);
  b.inv.add(VI_ID(39),1);b.inv.add(VI_ID(51),100);
  const segment=Enemy.fromVanilla(14,(pillar+3)*16+8,(deck+8)*16)!;
  g.entities.add(segment,'enemies');
  const start=b.cx;
  let furthest=0;
  expect(shootCompanionRanged(g,b,segment,0)).toBe(false);
  for(let tick=1;tick<=75 && !g.entities.projectiles.length;tick++){
    b.inputX=0;b.inputJump=false;
    const status=fightEvilBoss(g,b,tick);
    if(tick===1)expect(status).toContain('变换射角');
    g['stepRemoteProxy'](b);
    furthest=Math.max(furthest,Math.abs(b.cx-start));
  }
  expect(furthest).toBeGreaterThan(5);
  expect(g.entities.projectiles).toHaveLength(1);
  expect(b.inv.countOf(VI_ID(51))).toBe(99);
});

it('disengages with supplies only after physically collecting the whole order, and hands them over alive',()=>{
  const {g,b}=field(false,440),a=g.companion,scale=VI_ID(86);
  b.inv.add(VI_ID(39),1);b.inv.add(VI_ID(51),20);b.onGround=true;
  g.cb.onInventoryChanged=()=>{};
  g.entities.add(Enemy.fromVanilla(14,b.cx-180,b.cy)!,'enemies');
  a.active=true;a.command('obtain',6,String(scale));
  g.entities.add(new ItemDrop(b.x,b.y,scale,6),'drops');
  a.tick();
  expect(a.status).not.toContain('材料已实际收齐');expect(b.inv.countOf(scale)).toBe(0);
  a['pickup'](scale);a.tick();
  expect(a.status).toContain('材料已实际收齐');expect(g.player.inv.countOf(scale)).toBe(0);
  g.player.x=b.x+28;g.player.y=b.y;a.tick();
  expect(a.status).toContain('已交付');expect(a.outcome).toBe('done');
  expect(b.hp).toBeGreaterThan(0);expect(g.player.inv.countOf(scale)).toBe(6);
  expect(g.entities.enemies[0].dead).toBe(false);
});

it('requires both recipe costs before withdrawing with evil pickaxe materials',()=>{
  const {b}=field(false),wanted:[number,number][]=[[VI_ID(103),1]];
  b.inv.add(VI_ID(56),35);b.inv.add(VI_ID(86),5);
  expect(carriesEvilRecipe(b,wanted)).toBe(false);
  b.inv.add(VI_ID(56),1);expect(carriesEvilRecipe(b,wanted)).toBe(false);
  b.inv.add(VI_ID(86),1);expect(carriesEvilRecipe(b,wanted)).toBe(true);
  expect(carriesEvilRecipe(b,[[VI_ID(103),2]])).toBe(false);
});

it('climbs a deep sky-lit chasm on real supplies when it needs lumber',()=>{
  const {g,b,w}=field(false,440),actor=g.companion;
  b.x=200*16;b.y=100*16-b.h;b.onGround=true;
  b.inv.add(VI_ID(2),90);
  const rock=TILE_INTERNAL_BY_SHEET.get(25)!;
  for(let y=68;y<100;y++)for(let x=180;x<=220;x++)if(x<198||x>202)w.store.setTileSilent(x,y,rock);
  const top=68*16-b.h;
  actor.active=true;actor.command('obtain',1,String(VI_ID(9)));
  g.cb.onInventoryChanged=()=>{};
  let climb=false;
  for(let t=0;t<1600 && b.y>top+6*16;t++){
    actor.tick();if(actor.status.includes('返回地表林地'))climb=true;
    g['stepRemoteProxy'](b);
  }
  expect(climb).toBe(true);expect(b.y,actor.status).toBeLessThanOrEqual(top+6*16);
  expect(b.inv.countOf(VI_ID(2))).toBeLessThan(90);
});

it('swims to a visible dry bank instead of aligning to the sky above a cave lake',()=>{
  const {g,b,w}=field(false,440),a=g.companion,line=139;
  b.x=200*16;b.y=(line+1)*16-b.h;b.inWater=true;b.onGround=false;
  for(let tx=183;tx<=215;tx++){
    for(let ty=line;ty<line+8;ty++){
      if(tx<188 || tx>=207)w.store.setTileSilent(tx,ty,T.STONE);
      else w.store.setLiquid(tx,ty,255,LIQUID_TYPE.WATER);
    }
    w.store.setTileSilent(tx,line+8,T.STONE);
  }
  a.active=true;a.command('obtain',1,String(VI_ID(9)));
  let dry=false;
  for(let t=0;t<400 && !dry;t++){
    a.tick();g['stepRemoteProxy'](b);
    dry=b.onGround && !b.inWater && Math.floor(b.cx/16)>=207;
  }
  expect(dry,a.status).toBe(true);
});

it('moves from persistently empty crimson ground to a different witnessed source of vertebrae',()=>{
  const {g,b}=field(true,440),part=VI_ID(1330);b.onGround=true;b.x=146*16;
  const actual=new ItemDrop(b.x,b.y,part,1);
  g.entities.add(actual,'drops');g.companion['pickup'](part);
  expect(actual.dead).toBe(true);
  reportHuntPickup(g,b,part,1,actual);
  b.x=211*16;g['tickCount']=10;observeHuntWorld(g,b);
  const first=huntingDecision(g,b,part);
  expect(first.status).not.toContain('另一处猎场');
  g['tickCount']=3800;
  const next=huntingDecision(g,b,part);
  expect(next.status).toContain('另一处猎场');
  expect(next.goal?.x).toBe(146);
  expect(b.inv.countOf(part)).toBe(1);
});

it('returns to the witnessed evil region after respawning far from its altar survey',()=>{
  const {g,b}=field(true,440);
  g['tickCount']=1;surveyEvilAltars(g,b,1);
  const home=Math.floor(b.cx/16);
  b.x+=200*16;g['tickCount']=500;
  const step=surveyEvilAltars(g,b,500);
  expect(step.status).toContain('返回亲自勘察过的邪恶地带');
  expect(step.goal.x).toBe(home);
});

it('keeps an obtain order active when the route to a loose drop has an unsafe tread',()=>{
  const {g,b,w}=field(false,440),a=g.companion;
  b.y=100*16-b.h;b.onGround=true;a.active=true;
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-.01)/16);
  for(let dx=1;dx<5;dx++)w.store.setLiquid(x+dx,y,255,LIQUID_TYPE.LAVA);
  a.command('obtain',1,String(VI_ID(120)));
  a['ticks']=1000;a['descentSince']=10;a['descentY']=y;
  a['navigate']({x:x+3,y:y+10},true);
  expect(a.status).toContain('换安全路线');
  expect(a.outcome).toBe('running');
  expect(w.companionSave?.command?.kind).toBe('obtain');
});

it('can swing its own axe at an exposed trunk from a ledge above the roots',()=>{
  const {g,b,w}=field(false,440),a=g.companion;
  const trunk=202,root=105;
  b.x=200*16;b.y=97*16-b.h;b.onGround=true;
  for(let x=198;x<=200;x++)w.store.setTileSilent(x,97,T.STONE);
  for(let y=88;y<=root;y++)w.store.setTileSilent(trunk,y,TILE_INTERNAL_BY_SHEET.get(5)!);
  w.store.setTileSilent(trunk,root+1,T.DIRT);
  const hit=vi.spyOn(g,'hitCompanionTree');
  a.active=true;a.command('obtain',1,String(VI_ID(9)));
  for(let i=0;i<90 && !hit.mock.calls.length;i++)a.tick();
  expect(hit.mock.calls.length,a.status).toBeGreaterThan(0);
  const [actor,x,y,power]=hit.mock.calls[0];
  expect(actor).toBe(b);expect(x).toBe(trunk);expect(y).toBeLessThan(root);
  expect(Math.abs(y*16+8-b.cy)).toBeLessThanOrEqual(64);expect(power).toBeGreaterThan(0);
});

it('keeps the worm food when open sky overhead is the bottom of a narrow unmineable fissure',()=>{
  const {g,b,w}=field(false),food=VI_ID(70);
  b.onGround=true;b.inv.add(VI_ID(39),1);b.inv.add(VI_ID(40),100);b.inv.add(food,1);
  b.x=185*16;b.y=100*16-b.h;
  g.persistCompanionSupplies(b);
  rememberEvilApproach(g,b);
  const bank=g.world.companionSave!.evilBank;
  expect(bank).toBeDefined();
  b.x=208*16;
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16),rock=TILE_INTERNAL_BY_SHEET.get(25)!;
  for(const dx of [-2,2])for(let h=0;h<=8;h++)w.store.setTileSilent(x+dx,y-h,rock);
  for(const tick of [1,600,1200,1800,2400]){
    expect(evilProgression(g,b,VI_ID(86),tick)).toMatchObject({kind:'travel',goal:bank});
    expect(g.entities.enemies).toHaveLength(0);expect(b.inv.countOf(food)).toBe(1);
  }
  b.x=185*16;
  evilProgression(g,b,VI_ID(86),2401);
  expect(g.boss?.vanillaId).toBe(13);expect(b.inv.countOf(food)).toBe(0);
});

it('spends real fallen stars on piercing arrows before summoning and uses their native projectile',()=>{
  const {g,b}=field(false);
  b.inv.add(VI_ID(39),1);b.inv.add(VI_ID(40),100);b.inv.add(VI_ID(75),2);b.inv.add(VI_ID(70),1);
  expect(evilProgression(g,b,VI_ID(86),1)).toMatchObject({kind:'prepare',itemId:VI_ID(51),quantity:20});
  for(let i=0;i<2;i++)expect(stepCompanionCraft(g,b,VI_ID(51),20).kind).toBe('progress');
  expect(b.inv.countOf(VI_ID(40))).toBe(80);
  expect(b.inv.countOf(VI_ID(75))).toBe(0);
  const enemy=Enemy.fromVanilla(14,b.cx+90,b.cy)!;
  expect(shootCompanionRanged(g,b,enemy,10)).toBe(true);
  expect(g.entities.projectiles[0]).toMatchObject({projId:5,pierce:-1,extraUpdates:1});
  expect(b.inv.countOf(VI_ID(51))).toBe(19);
});

it('consumes one owned ironskin potion through ordinary use and reduces real companion contact damage',()=>{
  const {g,b}=field(false),potion=VI_ID(292);
  Object.assign(g,{playSfxFile:()=>{}});g.cb.onInventoryChanged=()=>{};
  const base=b.defense,damage=b.damagePreview(22);
  expect(g.consumeCompanionIronskin(b)).toBe(false);
  b.inv.add(potion,2);
  expect(g.consumeCompanionIronskin(b)).toBe(true);
  expect(b.defense).toBe(base+8);
  expect(b.damagePreview(22)).toBeLessThan(damage);
  expect(g.consumeCompanionIronskin(b)).toBe(false);
  expect(b.inv.countOf(potion)).toBe(1);
  const loaded=new Inventory();restoreSlots(g.world.companionSave?.slots??[],loaded.slots);
  expect(loaded.countOf(potion)).toBe(1);
  expect(g.world.companionSave?.ironskinSeconds).toBe(480);
  expect(g.player.defense).toBe(base);
});

it('carries worm food out of the altar cave along the observed approach before using it',()=>{
  const {g,b,w}=field(false);
  w.companionSave={x:b.x,y:b.y,wood:0};b.onGround=true;
  rememberEvilApproach(g,b);
  const camp=w.companionSave.evilApproach![0];
  b.x+=12*16;b.y+=6*16;
  w.store.setTile(Math.floor(b.cx/16),Math.floor(b.y/16)-1,T.STONE);
  rememberEvilApproach(g,b);
  b.inv.add(VI_ID(39),1);b.inv.add(VI_ID(40),100);b.inv.add(VI_ID(70),1);
  expect(evilProgression(g,b,VI_ID(86),10)).toMatchObject({kind:'travel',goal:camp});
  expect(g.entities.enemies).toHaveLength(0);
  expect(b.inv.countOf(VI_ID(70))).toBe(1);
  b.x=camp.x*16;b.y=(camp.y+1)*16-b.h;
  w.store.setTile(camp.x,Math.floor(b.y/16)-1,T.STONE);
  expect(evilProgression(g,b,VI_ID(86),20)).toMatchObject({kind:'travel',surfaceExit:true});
  expect(w.companionSave.evilApproach).toHaveLength(0);
});

it.each([false,true])('settles projectile hits, native loot rolls and physical pickup by the distant companion (crimson %s)',crimson=>{
  const {g,b,w}=field(crimson);
  const rng=new RNG(91463);
  const random=vi.spyOn(Math,'random').mockImplementation(()=>rng.next());
  try {
  const noop=()=>{};
  const hooks={world:w,player:g.player,entities:g.entities,enemies:()=>g.entities.enemies,
    localLootPlayerAt:()=>b,spawnDrop:g.spawnDrop.bind(g),addDamageNumber:noop,
    spawnParticles:noop,playSfx:noop,playSfxWav:noop,playSfxFiles:noop,spawnDust:()=>({}),
    onEnemyKilled:noop,damagePlayer:()=>0,cutTile:noop,addLightAt:noop} as unknown as GameHooks;
  const material=VI_ID(crimson?1329:86);
  b.inv.add(VI_ID(crimson?800:96),1);b.inv.add(VI_ID(97),100);
  for(let n=0;n<8 && !g.entities.drops.some(e=>(e as ItemDrop).itemId===material);n++) {
    const enemy=Enemy.fromVanilla(crimson?267:14,b.cx+32,b.cy)!;
    g.entities.add(enemy,'enemies');
    for(let t=0;t<800 && !enemy.dead;t++) {
      shootCompanionRanged(g,b,enemy,n*800+t);
      for(const shot of g.entities.projectiles) if(!shot.dead) shot.fixedUpdate(1/60,hooks);
    }
    expect(enemy.dead).toBe(true);
  }
  expect((g.entities.drops as ItemDrop[]).some(d=>d.itemId===material && !d.dead)).toBe(true);
  expect(b.inv.countOf(material)).toBe(0);
  g.companion.command('wait');
  for(let t=0;t<12;t++) g.companion.tick();
  expect(b.inv.countOf(material)).toBeGreaterThan(0);
  } finally {random.mockRestore();}
});

it.each([false,true])('ordinary evil grass grows harvestable mushrooms through real world updates (crimson %s)',crimson=>{
  const {w}=field(crimson),st=w.store;
  for(let x=100;x<600;x++) st.setTile(x,60,TILE_INTERNAL_BY_SHEET.get(crimson?199:23)!);
  const evo=new WorldEvolution({store:st,seed:17,worldSurface:100,rockLevel:140,dungeonX:50,difficulty:0,
    flags:{},crimson,isDay:true,raining:false,maxRaining:0,windSpeedCurrent:0,playerTile:()=>null});
  const update=evo as unknown as {grassGrowth(x:number,y:number,x0:number,x1:number,y0:number,y1:number,underground:boolean):void};
  for(let i=0;i<60;i++) for(let x=105;x<595;x++) update.grassGrowth(x,60,x-1,x+2,59,62,false);
  const mushrooms=Array.from({length:490},(_,j)=>st.idx(105+j,59)).filter(i=>st.type[i]===TILE_INTERNAL_BY_SHEET.get(crimson?201:24) &&
    st.frameX[i]===(crimson?270:144));
  expect(mushrooms.length).toBeGreaterThanOrEqual(6);
});

it.each([false,true])('prefers a ripe mushroom and physically cuts competing plants to free its growing bed (crimson %s)',crimson=>{
  const {g,b,w}=field(crimson),st=w.store;
  const x=Math.floor(b.cx/16),y=Math.floor(b.cy/16);
  const plant=TILE_INTERNAL_BY_SHEET.get(crimson?201:24)!, grass=TILE_INTERNAL_BY_SHEET.get(crimson?199:23)!;
  const desired=VI_ID(crimson?2887:60);
  for(let dx=1;dx<=3;dx++) {
    st.setTile(x+dx,y+1,grass);st.setTile(x+dx,y,plant,dx===3?(crimson?270:144):0);
  }
  for(let tick=1;tick<170;tick++) {
    evilProgression(g,b,desired,tick);
    if(tick===1) {
      expect(st.hasTile(x+3,y)).toBe(false);
      expect(st.hasTile(x+1,y)).toBe(true);
    }
  }
  expect(st.hasTile(x+1,y)).toBe(false);
  expect(st.get(x+1,y+1)).toBe(grass);
  expect((g.entities.drops as ItemDrop[]).some(e=>e.itemId===desired)).toBe(true);
});

it('rejects a one-tile skylight at the bottom of a shaft as a surface exit',()=>{
  const {g,b,w}=field(false);
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16),st=w.store;
  for(let tx=x-20;tx<=x+20;tx++) {
    if(tx!==x)st.setTile(tx,y-4,T.STONE);
    st.setTile(tx,y+1,T.STONE);
  }
  const actor=g.companion as unknown as {surfaceExit(x:number,y:number):{x:number;y:number}|undefined};
  const exit=actor.surfaceExit(x,y);
  expect(exit?.y??-1).toBeLessThan(y);
  st.setTileSilent(x+1,y-4,T.EMPTY);
  expect(actor.surfaceExit(x,y)).not.toEqual({x,y});
  for(let tx=x+2;tx<=x+5;tx++)st.setTileSilent(tx,y-4,T.EMPTY);
  const forward=actor.surfaceExit(x,y);
  expect(forward).toBeDefined();
  expect(Math.abs(forward!.x-x)>=2 || forward!.y<=y-2).toBe(true);
});

it('continues searching a different bank after the old mushroom patch is at its feet under an overhang',()=>{
  const {g,b,w}=field(false),st=w.store;
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16),mushroom=VI_ID(60);
  st.setTile(x,y+1,TILE_INTERNAL_BY_SHEET.get(23)!);
  expect(evilProgression(g,b,mushroom,1)).toMatchObject({kind:'travel',surface:true});
  st.setTile(x,y-4,T.STONE);
  const escape=evilProgression(g,b,mushroom,2);
  expect(escape?.kind).toBe('travel');
  if(escape?.kind==='travel')expect(Math.abs(escape.goal.x-x)).toBeGreaterThan(8);
});

it('walks past a long overhang to harvest an initially unseen mushroom on the next bank',()=>{
  const {g,b,w}=field(false),st=w.store, mushroom=VI_ID(60);
  const x=Math.floor(b.cx/16),y=99;
  b.y=(y+1)*16-b.h;b.onGround=true;
  for(let tx=x;tx<=x+48;tx++)st.setTile(tx,y+1,TILE_INTERNAL_BY_SHEET.get(23)!);
  for(let tx=x+4;tx<=x+23;tx++)st.setTile(tx,y-8,T.STONE);
  st.setTile(x+44,y,TILE_INTERNAL_BY_SHEET.get(24)!,144,0);
  let crossed=false;
  for(let tick=1;tick<2200 && !b.inv.countOf(mushroom);tick++){
    const step=evilProgression(g,b,mushroom,tick);
    b.inputX=step?.kind==='travel'?Math.sign(step.goal.x*16+8-b.cx):0;
    g['stepRemoteProxy'](b);
    g.companion['pickup'](mushroom);
    if(b.cx>(x+24)*16)crossed=true;
  }
  expect(crossed).toBe(true);
  expect(st.hasTile(x+44,y)).toBe(false);
  expect(b.inv.countOf(mushroom)).toBe(1);
});

it('turns into the evil grassland after walking past its outer boundary',()=>{
  const {g,b,w}=field(false),st=w.store, mushroom=VI_ID(60), y=99;
  b.y=(y+1)*16-b.h;b.onGround=true;
  for(let tx=146;tx<255;tx++)st.setTile(tx,y+1,TILE_INTERNAL_BY_SHEET.get(23)!);
  st.setTile(157,y,TILE_INTERNAL_BY_SHEET.get(24)!,144,0);
  let crossedBoundary=false;
  for(let tick=1;tick<6000 && !b.inv.countOf(mushroom);tick++){
    g['tickCount']=tick;
    const step=evilProgression(g,b,mushroom,tick);
    if(step?.status==='回到观察过的邪恶草地采蘑菇')crossedBoundary=true;
    b.inputX=step?.kind==='travel'?Math.sign(step.goal.x*16+8-b.cx):0;
    g['stepRemoteProxy'](b);g.companion['pickup'](mushroom);
  }
  expect(crossedBoundary).toBe(true);
  expect(b.inv.countOf(mushroom)).toBe(1);
});

it('remembers a personally surveyed growing bed after loading away from it',()=>{
  const stored=new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string)=>stored.get(key)??null,setItem:(key:string,value:string)=>stored.set(key,value)});
  try{
    const first=field(false),plant=VI_ID(60),at={x:Math.floor(first.b.cx/16),y:Math.floor((first.b.y+first.b.h-1)/16)};
    first.w.store.setTile(at.x,at.y+1,TILE_INTERNAL_BY_SHEET.get(23)!);
    evilProgression(first.g,first.b,plant,1);
    const reload=field(false);
    reload.w.worldId=first.w.worldId;reload.w.name=first.w.name;
    reload.b.x=(at.x+160)*16;
    expect(evilProgression(reload.g,reload.b,plant,1)).toMatchObject({kind:'travel',goal:at});
  }finally{vi.unstubAllGlobals();}
});

it('tries the other direction after a survey without a known growing bed fails to advance',()=>{
  const {g,b}=field(false),plant=VI_ID(60),x=Math.floor(b.cx/16);
  g['tickCount']=1;
  const first=evilProgression(g,b,plant,1);
  expect(first?.kind==='travel' && first.goal.x>x).toBe(true);
  g['tickCount']=1000;
  const next=evilProgression(g,b,plant,1000);
  expect(next?.kind==='travel' && next.goal.x<x).toBe(true);
});

it('leaves an underground hunting site after a sustained absence of eligible prey',()=>{
  const {g,b,w}=field(false),chunk=VI_ID(68);
  w.store.setTile(Math.floor(b.cx/16),Math.floor(b.y/16)-1,T.STONE);
  expect(evilProgression(g,b,chunk,10)).toBeUndefined();
  expect(evilProgression(g,b,chunk,920)).toMatchObject({kind:'travel',surfaceExit:true});
});

it('uses a locally visible cave altar to craft worm food and cannot detect it through a wall',()=>{
  const {g,b,w}=field(false),st=w.store,altar=TILE_INTERNAL_BY_SHEET.get(26)!;
  const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
  for(let dx=0;dx<3;dx++)for(let dy=0;dy<2;dy++)st.setTile(x+16+dx,y-1+dy,altar,dx*18,dy*18);
  for(let ty=y-15;ty<=y+2;ty++)st.setTile(x+9,ty,T.STONE);
  const food=VI_ID(70);b.inv.add(VI_ID(67),30);b.inv.add(VI_ID(68),15);
  expect(stepCompanionCraft(g,b,food,1)).toMatchObject({kind:'searchStation',tile:26});
  expect(surveyEvilAltars(g,b,1).status).not.toContain('靠近观察到');
  for(let ty=y-15;ty<=y+2;ty++)st.setTileSilent(x+9,ty,T.EMPTY);
  const found=surveyEvilAltars(g,b,47);
  expect(found.status).toContain('靠近观察到');
  b.x=found.goal.x*16;
  expect(stepCompanionCraft(g,b,food,1).kind).toBe('progress');
  expect(b.inv.countOf(food)).toBe(1);
});

it('uses a visible alternative sand for glass and continues toward the same coast between sightings',()=>{
  const {g,b,w}=field(false),x=Math.floor(b.cx/16),y=Math.floor(b.cy/16);
  w.store.setTile(x-1,y,TILE_INTERNAL_BY_SHEET.get(17)!);
  w.store.setTile(x+2,y,TILE_INTERNAL_BY_SHEET.get(397)!); // hardened sand is in recipe group 27
  expect(nearestVisibleSand(g,b)).toBe(3272);
  expect(stepCompanionCraft(g,b,VI_ID(170),1)).toMatchObject({kind:'acquire',itemId:VI_ID(3272),quantity:2});
  expect(b.inv.countOf(VI_ID(169))).toBe(0);
  const goal=sandSurveyGoal(g,b);
  expect(goal.x).toBeLessThan(x);
  b.x=450*16;
  expect(sandSurveyGoal(g,b).x).toBe(goal.x);
});

it('surveys demonite with the real underground 55% pick threshold before committing to travel',()=>{
  // Player.cs:54553–54615. Surface demonite and underground demonite have different gates.
  const {g,w}=field(false),x=180,ore=TILE_INTERNAL_BY_SHEET.get(22)!;
  for(const y of [w.groundLevel-10,w.groundLevel+10]){
    w.store.setTileSilent(x,y,ore);
    expect(g.canCompanionMine(x,y,35)).toBe(y<w.groundLevel);
    expect(g.canCompanionMine(x,y,65)).toBe(true);
    expect(w.store.get(x,y)).toBe(ore);
  }
});
