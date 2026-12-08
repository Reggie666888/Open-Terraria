import { observeRecoveryConsumables, observeRecoveryPotionRecipes, canUseRecoveryConsumable, executeRecoveryConsumable, recoveryPotionReserve, type RecoveryPotionContext } from './recoveryConsumables';
import { Expedition } from './expedition';
import { restoreJump, stepJump, type JumpWork } from './movement';
import { RecoveryDirector, type RecoveryOption, type RecoverySample, type RecoveryLesson, type RecoveryExecution } from './recovery';
interface RecoveryMove extends RecoveryOption {duringDanger?:boolean;valid():boolean;step():RecoveryExecution}
import { FieldPack } from './fieldPack';
import { TravelTrails, type TravelTrailSave } from './travelTrails';
import { StationApproach } from './stationApproach';
import { craftReadyWeapon, readyWeaponOffer } from './crafting';
import { VANILLA_RECIPES, stationSatisfierTiles } from '../data/vanillaRecipes';
import { buildHellstoneBank, CompanionLiquidWork, descendToBank, safeHellstoneBank } from './liquidWork';
import { LavaMining } from './lavaMining';
import { HellforgeSurvey } from './hellforgeSurvey';
import { carriesEvilRecipe, evilProgression, fightEvilBoss, rememberEvilApproach, shootCompanionRanged, stockOfArrows, surveyEvilAltars } from './evilProgression';
import { BuffType } from '../stats/Buffs';
import { HurtCooldownBuckets, ImmunityCooldownID } from '../player/HurtCooldownBuckets';
import { CompanionTrace } from './CompanionTrace';
import type { Game } from '../core/Game';
import type { Enemy } from '../entities/Enemy';
import { ITEM_BY_KEY, ITEM_DEFS, vanillaItemCreateTile } from '../data/items';
import { canHitLinePoint, canHitPoint } from '../physics/LineOfSight';
import { packSlots, restoreSlots, transferSlot, listInventory, equipFromBag, bestTool, consumeHeal,
  resolveCompanionItem, itemName, fieldBowPower, strongestFieldBow, type StoredSlot } from './supplies';
import { fieldArmorOptions, affordableFieldArmor, affordableOreBow, affordableWoodBow, canProvideFieldStation, chooseCompanionArtifact, isArtifactGoal, type ArtifactGoal, chooseCompanionSword, describeCompanionRecipe, nearestRecipeStation, pendingCraftWork, stationName, stepCompanionCraft } from './crafting';
import { openSurface, huntingDecision, observeHuntWorld, resetHuntSearch, reportHuntPickup, noteHuntKill, hasHuntOrigin, invalidateHuntGoal, knownResourceSite, companionRegion } from './HuntTask';
import { bindMember } from './memberState';
import { validStructurePattern, validStructureWork, chooseStructureSite, canQuarryBlock, structureCells, structureStand,
  surveyStructureSite, structureFoundation, housingSample, type SiteSurvey,
  structureConfidence, structureMaterials, matchesStructure, rememberStructure,
  type StructureOffset, type StructureWork } from './structure';
import { skillMemory, type Atom, type Fact } from './skillMemory';
import {inspectHousingAt,describeHousing,type HousingInspection} from './housingInspection';
import { inNarrowSurfaceShaft, materialAt, observeDeepPool, PoolApproach, resourceHabitat, sandSurveyGoal, visibleWaterBank } from './fieldResources';
import { describeDropSources, canHuntItem, npcLabel, habitatLabel } from './acquisition';
import { VI_ID } from '../data/itemKeys';
import { armorSlotIndexOfInternal, isFunctionalAccessory, statOfInternal } from '../data/vanillaItemStats';
import { itemCombat } from '../data/vanillaItemCombat';
import { itemFuncOfVid } from '../data/vanillaItemFunc';
import { TILE_DEFS, TILE_INTERNAL_BY_SHEET } from '../data/tiles';
import { LIQUID_TYPE } from '../world/TileStore';
import { Player } from '../entities/Player';
import { ItemDrop } from '../entities/ItemDrop';
import { coinIndexOf, Inventory } from '../items/Inventory';
import { defaultAppearance } from '../player/Appearance';
import { WorkshopAlcove, findStationSite, nearbyStationDrop } from './stationSiting';
import { StairExcavation, canStartTread, surveyDepth } from './excavation';
import { climbPlatformSites, RouteMemory, type Footing } from './navigation';
import { SurfaceBypass, visibleVerticalPassage } from './surfaceBypass';
import { harvestedInDestination, miningDistrictOptions, MiningDistrictTravel, type MiningDistrictPlan, type MiningDistrictState } from './miningDistrict';
import { HarvestMemory, type HarvestSite } from './harvestMemory';
import { combatLoadout, observeDefeat, restoreDefeats, visibleHostileDistance, visibleHostiles, type DefeatObservation } from './dangerObservations';

export type CompanionAction = 'jump' | 'auto' | 'follow' | 'wait' | 'explore' | 'gather' | 'deliver' | 'craft' | 'equip' | 'heal' | 'hunt' | 'pickup' | 'mine' | 'obtain' | 'place' | 'buildStructure' | 'surveySite' | 'inspectHousing';
const actionName:Record<CompanionAction,string>={jump:'跳跃',auto:'自主行动',follow:'跟随玩家',wait:'原地等待',explore:'探索周围',gather:'采集',deliver:'交付',craft:'制作并交付',equip:'装备',heal:'治疗',hunt:'狩猎',pickup:'拾取',mine:'挖掘',obtain:'获取并交付',place:'在玩家身边放置',buildStructure:'按图样搭建实体方块',surveySite:'勘察地基',inspectHousing:'检查住房'};
const idleReason:Record<string,string>={recover:'生命低于 55%，背包里有可用治疗物品',pickup:'附近观察到可拾取的掉落物',lights:'玩家携带的光源少于 6 个',arm:'当前近战装备弱于木剑，并且有木材来源',stock:'玩家木材储备不足，队友背包里有木材',timber:'玩家木材储备不足，白天附近有可砍的树'};
type SourceMethod='drop'|'mine'|'hunt';
interface SourceAttempt {mode:SourceMethod; id:number; key:string; facts:Record<string,Fact>; guards:Atom[]}
export interface CompanionSave {
  party?:{selected:string; members:{id:string;name:string;state:CompanionSave}[]};
  chatHistory?:{role:'user'|'assistant';content:string}[];
  pendingLesson?:string;
  learnedRoutines?:unknown;
  lessonProgress?:import('./orderQueue').LessonProgress;
  stagedLesson?:import('./orderQueue').VerifiedStage;
  trails?: TravelTrailSave;
  recoveryLessons?:RecoveryLesson[];
  recoveryDeaths?:number;
  defeats?:DefeatObservation[];
  harvestSites?:HarvestSite[];
  hellstoneSurveys?:{column:number;band:number;effort:number;visits?:number;yielded?:boolean}[];
  remaining?:import('./orderQueue').CompanionOrderStep[]; returnAtDusk?:boolean;
  queue?:import('./orderQueue').CompanionOrderCheckpoint;
  x:number; y:number; wood:number; hp?:number; baseMaxHp?:number; slots?:StoredSlot[]; armor?:StoredSlot[];
  stations?:[number,Footing][]; combatLosses?:number; evilApproach?:Footing[]; evilBank?:Footing; ironskinSeconds?:number;
  stoneQuarries?:Footing[];
  excavatedSupplies?:[string,number][]; keepGiftCoins?:boolean; giftedBuildingSupplies?:string[];
  fieldCache?:import('./fieldPack').FieldCacheStack[];
  fieldChestStacks?:import('./fieldPack').FieldChestStack[];
  deepLavaPools?:Footing[];
  selected?:number; weapon?:string; healingDelay?:number; recover?:number;
  buffs?:[number,number][];
  lava?:{grace:number;cooldown:number;fire?:number;skin?:number};
  lastStructure?:StructureWork;
  lastSurvey?:SiteSurvey;
  lastHousing?:HousingInspection;
  command?:{kind:CompanionAction,quantity:number,item?:string,category?:'artifact',jump?:JumpWork,structure?:StructureWork,delivery?:number,placed?:number,supplies?:{key:string;quantity:number;optional?:boolean;reserved?:[string,number][]},district?:{item:string;site:Footing},miningTrip?:{item:string;origin:Footing;destination:Footing;deeper?:boolean;progress?:MiningDistrictState}};
}
const WOOD = VI_ID(9), AXE = VI_ID(3506);
const recipeStations=new Set([...new Set(VANILLA_RECIPES.map(r=>r.tile))].filter(t=>t>=0)
  .flatMap(tile=>[...stationSatisfierTiles(tile)]));

export class CompanionActor {
  readonly body: Player;
  active = false;
  private observed = false;
  get watching() { return this.observed; }
  set watching(value:boolean) {
    if(value) this.game.watchCompanion?.(this);
    this.observed=value;
  }
  readonly save:CompanionSave;
  outcome: 'running' | 'done' | 'failed' = 'running';
  status = '准备出发';
  action: CompanionAction = 'auto';
  readonly routes:RouteMemory;
  readonly trace=new CompanionTrace();
  readonly recovery:RecoveryDirector;
  private recoveryOptions:RecoveryMove[]=[];
  private reason='正在观察周围';
  private lastPlan='';
  private lastIdleRule='';
  private lastHuntStatus='';
  private lastRisk='平静';
  private lastInjury=-Infinity;
  private lastDefeat=-Infinity;
  private lethalContact?:Enemy;
  private lastRoute='';
  private nextRouteTrace=0;
  private evidenceSignatures=new Map<string,string>();
  private bagCounts=new Map<number,number>();
  private bagRevision=0;
  private recipeCache?:{key:string;rows:string[]};
  private targetWood = 0;
  private item?: number;
  private itemText?: string;
  private artifact?:ArtifactGoal;
  private nextArtifactReview=0;
  get artifactExplanation() { return this.artifact?.description; }
  hasResumedCommand = false;
  private unknownSlots: StoredSlot[] = [];
  private unknownArmor: StoredSlot[] = [];
  private nextCraft = 0;
  private craftStep?: ReturnType<typeof stepCompanionCraft>;
  private nextScan = 0;
  private threat?: Enemy;
  private risk = '平静';
  private hurtTick = -1000;
  private readonly hazardCooldowns=new HurtCooldownBuckets();
  private attackReady = 0;
  private healReady = 0;
  private recover = 0;
  private searchItem = -1;
  private stations = new Map<number,Footing>();
  private stationScanAfter = 0;
  private delivered = 0;
  private nextTorchSiteCheck = 0;
  private lastBuildProgress=0;
  private buildStand?:Footing;
  private huntRetries = 0;
  private huntItem?:number;
  private looseDrop?:ItemDrop;
  private minedDrop?:{drop:ItemDrop;at:Footing;until:number};
  private miningBank?:{ore:number;range:number;since:number};
  private readonly oreApproaches=new Map<number,{range:number;ticks:number}>();
  private readonly deferredVeins=new Map<number,Footing & {bank?:Footing}>();
  private preferredWeapon?:number;
  private attempt?:SourceAttempt;
  private readonly dropOrigins=new WeakMap<ItemDrop,{source:SourceAttempt;stack:number}>();
  private learnedHunt=false;
  private rejectedMethods=new Set<string>();
  private directItem?:number;
  private nextDirectCheck=0;
  private placementRetries = 0;
  private stationSite?:ReturnType<typeof findStationSite>;
  private stationSiteSince=0;
  private placementSheet=-1;
  private readonly rejectedSites=new Set<number>();
  private patrolX = 0;
  private direction = 1;
  private tree: Footing | null = null;
  private swingTicks = 0;
  private damage = 0;
  private ticks = 0;
  get simulationTicks() { return this.ticks; }
  private blocked = 0;
  private previousX = 0;
  private previousY = 0;
  private climbAfter = 0;
  private waypoint: Footing | null = null;
  private gatheringUntil = 0;
  private searchTicks = 0;
  private deepestSurvey = 0;
  private surveyLeft=0;
  private surveyRight=0;
  private surveyBands=0;
  private commandDepth = 0;
  private surveyTrail:Footing[]=[];
  private surveyBranch?:{stand:Footing;direction:number;until:number};
  private rejectedBranches=new Set<string>();
  private bypassTreads=0;
  private openedDescent=false;
  private idleJob?: { purpose:string; until:number };
  private nextIdleDecision=0;
  private readonly idleCooldowns=new Map<string,{after:number;failures:number}>();
  private nextSearch = 0;
  private readonly stairs=new StairExcavation();
  private readonly expedition=new Expedition();
  private readonly travelTrails:TravelTrails;
  private readonly liquidWork:CompanionLiquidWork;
  private readonly lavaMining=new LavaMining();
  private nextOreBranch=0;
  private readonly hellforgeSurvey=new HellforgeSurvey();
  private underworldApproach?:{site:Footing;best:number;changed:number;blockedUntil:number};
  private seekHellforge(x:number,y:number) {
    const b=this.body,g=this.game;
    const goal=this.hellforgeSurvey.goal(g,b,this.ticks);
    if(goal) {
      if(!this.hellforgeSurvey.approach(g,b,goal,this.ticks))this.expeditionTravel(goal);
    } else {
      const missed=this.quarry?.id===-77 && this.quarry.lanes>=3;
      const shore=this.hellforgeSurvey.dryDescent(g,b,this.ticks,missed);
      if(shore){
        if(!this.hellforgeSurvey.approach(g,b,shore,this.ticks))this.expeditionTravel(shore);
        return;
      }
      const known=knownResourceSite(g,'Biomes.TheUnderworld',x,y,this.body);
      if(known){
        // A remembered biome can be reached at another entrance if the
        // original approach now ends in a flooded or sealed cavern.
        const distance=Math.abs(known.x-x)+Math.abs(known.y-y);
        let watch=this.underworldApproach;
        if(!watch || Math.abs(watch.site.x-known.x)+Math.abs(watch.site.y-known.y)>20)
          watch=this.underworldApproach={site:known,best:distance,changed:this.ticks,blockedUntil:0};
        if(distance+3<watch.best){watch.best=distance;watch.changed=this.ticks;}
        if(this.ticks>=watch.blockedUntil && this.ticks-watch.changed>600){
          watch.blockedUntil=this.ticks+3600;watch.changed=watch.blockedUntil;watch.best=distance;
        }
        if(this.ticks>=watch.blockedUntil){
          if(!this.hellforgeSurvey.atLavaCrossing(g,b,known) || !this.hellforgeSurvey.approach(g,b,known,this.ticks))
            this.expeditionTravel(known);
          return;
        }
      }
      this.fieldSearch(-77,g.world.underworldLine+26,x,y);
    }
  }
  private materialTravel?:{goal:Footing;at:Footing;since:number};
  private supplyApproach?:{id:number;goal:Footing;best:number;since:number};
  private staleSupply(id:number,target:Footing,x:number,y:number) {
    const distance=Math.abs(target.x-x)+Math.abs(target.y-y),track=this.supplyApproach;
    if(!track || track.id!==id || track.goal.x!==target.x || track.goal.y!==target.y || distance<track.best-2){
      this.supplyApproach={id,goal:target,best:distance,since:this.ticks};return false;
    }
    if(this.ticks-track.since<=720)return false;
    this.faces.get(id)?.delete(this.game.world.store.idx(target.x,target.y));
    this.supplyApproach=undefined;return true;
  }
  private returnFromField(goal:Footing) {
    const b=this.body,g=this.game;
    if((b.y+b.h)/16<g.world.underworldLine){this.expeditionTravel(goal);return;}
    const next=this.hellforgeSurvey.returnGoal(g,b,goal,this.ticks);
    if(!this.hellforgeSurvey.approach(g,b,next,this.ticks,'deliver'))this.expeditionTravel(next);
  }
  private preparation?:{id:number;quantity:number;optional?:boolean;reserved?:[number,number][]};
  private quarry?:{id:number;depth:number;end:number;dir:number;lanes:number;last:Footing;checked:number;bypass?:number};
  private stoneExitHeading=0;
  private stoneQuarries:Footing[];
  private chestGoal?:Footing;
  private chestScan=0;
  private readonly inspectedChests=new Set<string>();
  private readonly workshop=new WorkshopAlcove();
  private readonly faces=new Map<number,Map<number,Footing>>();
  private readonly veinCenters=new Map<number,Footing>();
  private mineralDistrict?:{itemId:number;site:Footing};
  private districtTrip?:MiningDistrictTravel;
  private returnToDistrict?:MiningDistrictTravel;
  private departure?:{route:MiningDistrictTravel;best:Map<string,number>;idle:number};
  private veinProbe?:{id:number;x:number;y:number;until:number};
  private travelWatch?:{x:number;y:number;at:number;dir:number;sidestep?:Footing;until:number};
  private workDestination?:{goal:Footing;command:NonNullable<CompanionSave['command']>;phase:string;focus:number;until:number};
  private surfaceBypass=new SurfaceBypass();
  private stationDescent?:Footing;
  private nextDescentLook=0;
  private readonly stationSearch=new StationApproach();
  private attemptedStation?:Footing & {sheet:number;best:number;since:number;last:number};
  private bypassedStation?:Footing & {sheet:number;until:number};
  private observeStationApproach(site:Footing,sheet:number,x:number,y:number){
    const distance=Math.abs(x-site.x)+Math.abs(y-site.y),trip=this.attemptedStation;
    if(!trip || trip.sheet!==sheet || trip.x!==site.x || trip.y!==site.y || distance+2<trip.best ||
      this.ticks-trip.last>120){
      this.attemptedStation={...site,sheet,best:distance,since:this.ticks,last:this.ticks};return;
    }
    trip.last=this.ticks;
    if(this.ticks-trip.since>=900 && canProvideFieldStation(this.game,this.body,sheet)){
      this.bypassedStation={...site,sheet,until:this.ticks+3600};
      this.attemptedStation=undefined;this.nextCraft=0;
    }
  }
  private approachStation(goal:Footing,sheet:number){
    const b=this.body,w=this.game.world,y=Math.floor((b.y+b.h-.01)/16);
    const x=Math.floor(b.cx/16);
    const localDrop=nearbyStationDrop(w.store,b,goal);
    if(localDrop){
      const dx=localDrop.x*16+8-b.cx;
      b.inputX=Math.abs(dx)>3?Math.sign(dx):0;b.inputDown=true;return;
    }
    const waypoint=this.travelTrails.next({x,y},goal,this.ticks,p=>canHitPoint(w.store,b.cx,b.cy,p.x*16+8,p.y*16-4));
    if(waypoint){
      if(Math.abs(waypoint.x-x)>16 && Math.abs(waypoint.y-y)<14 && openSurface(this.game,b))
        this.travelSurface(x,y,Math.sign(waypoint.x-x));
      else this.expeditionTravel(waypoint);
      return;
    }
    if(sheet===77){
      if(!this.hellforgeSurvey.approach(this.game,b,goal,this.ticks,'station'))this.expeditionTravel(goal);
      return;
    }
    if(y>=w.underworldLine){this.returnFromField(goal);return;}
    if(goal.y<w.groundLevel && y>w.groundLevel+12 && Math.abs(goal.x-x)>32 && goal.y<y-20){
      this.returnToSurface(x,y,Math.sign(goal.x-x));return;
    }
    if(sheet===26 && goal.y>w.spawnY+12){
      const pos={x,y};
      const route=this.stationSearch.next(pos,goal,this.ticks,openSurface(this.game,b),
        Math.abs(x-goal.x)+Math.abs(y-goal.y)<=16 && canHitPoint(w.store,b.cx,b.cy,goal.x*16+8,goal.y*16+8),
        accept=>visibleVerticalPassage(w,b,goal,accept),()=>this.travelTrails.recentSurfaceApproach(pos));
      if(route?.kind==='surface'){this.travelSurface(x,y,route.direction);return;}
      if(route?.kind==='ascend'){this.returnToSurface(x,y,Math.sign(goal.x-x));return;}
      if(route?.kind==='walk'){this.expeditionTravel(route.point);return;}
      if(route?.kind==='shaft'){
        const dx=route.point.x*16+8-b.cx;
        b.inputX=Math.abs(dx)>4?Math.sign(dx):0;b.inputDown=true;return;
      }
      if(route?.kind==='survey'){
        const passage=surveyEvilAltars(this.game,b,this.ticks);
        this.status=passage.status;
        if(passage.surface && Math.abs(passage.goal.x-x)>3)this.travelSurface(x,y,Math.sign(passage.goal.x-x));
        else this.expeditionTravel(passage.goal);
        return;
      }
    }
    // An observed underground station can survive a save made before its
    // approach was learned. Cross above the rock first and look for an
    // entrance near its column, instead of tunnelling diagonally into a bank.
    if(sheet!==26 && Math.abs(goal.x-x)>55 && goal.y>w.spawnY+20 && goal.y-y>=10 && y<=w.groundLevel+16){
      if(openSurface(this.game,b))this.travelSurface(x,y,Math.sign(goal.x-x));
      else this.returnToSurface(x,y,Math.sign(goal.x-x));
      return;
    }
    if(goal.y-y>=8 && y<w.underworldLine-20){
      if(this.ticks>=this.nextDescentLook){
        this.stationDescent=visibleVerticalPassage(w,b,goal);
        this.nextDescentLook=this.ticks+30;
      }
      const shaft=this.stationDescent;
      if(shaft && shaft.y>y){
        const dx=shaft.x*16+8-b.cx;
        b.inputX=Math.abs(dx)>4?Math.sign(dx):0;
        b.inputDown=true;return;
      }
    }
    this.expeditionTravel(goal);
  }
  private observeWorkDestination(goal:Footing){
    const command=this.save.command;
    if(!command || !this.recoverableOrder() || this.risk!=='平静' || this.body.inLava ||
       this.threat && !this.threat.dead || this.recovery.intervention)return;
    const d=this.craftStep,focus=d?.kind==='acquire'?d.itemId:this.item??WOOD;
    this.workDestination={goal:{x:goal.x,y:goal.y},command,phase:d?.kind??this.action,focus,until:this.ticks+300};
  }

  private expeditionTravel(goal:Footing,recordDestination=true) {
    const b=this.body,w=this.game.world,x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
    if(recordDestination)this.observeWorkDestination(goal);
    const detour=this.surfaceBypass.next(w,b,goal,this.ticks);
    if(detour){
      this.travelWatch=undefined;
      this.expedition.step(this.game,b,detour,this.ticks);return;
    }
    let watch=this.travelWatch;
    if(!watch || Math.abs(x-watch.x)+Math.abs(y-watch.y)>=5){
      watch=this.travelWatch={x,y,at:this.ticks,dir:watch?.dir??1,until:0};
    }else if(this.ticks-watch.at>510 && Math.abs(goal.x-x)+Math.abs(goal.y-y)>3){
      watch.at=this.ticks;watch.dir*=-1;
      watch.sidestep={x:Math.max(4,Math.min(w.w-5,x+watch.dir*7)),y};
      watch.until=this.ticks+300;
      this.expedition.reset();
    }
    const dest=watch.sidestep && this.ticks<watch.until ? watch.sidestep : goal;
    if(this.expedition.step(this.game,b,dest,this.ticks))return;
    const step=this.routes.lookup(w.store,{x,y},dest);
    if(step){
      b.inputX=Math.sign(step.x*16+8-b.cx);
      b.inputDown=step.y>y && w.store.isPlatform(x,y+1);
      b.inputJump=!b.inputDown && (step.y<y || Math.abs(step.x-x)>1 || b.jumpHold>0);
    }
  }
  private prepare(id:number,quantity:number,priority:'required'|'optional'|'unclassified'='required',reserved?:[number,number][]){
    const optional=priority==='unclassified'?undefined:priority==='optional';
    this.preparation={id,quantity,optional,reserved};this.nextCraft=0;this.craftStep=undefined;
    const command=this.save.command;
    if(command && ITEM_DEFS[id])command.supplies={key:ITEM_DEFS[id].key,quantity,optional,
      ...(reserved?{reserved:reserved.map(([item,n]):[string,number]=>[ITEM_DEFS[item].key,n])}:{})};
  }
  private followLayerRoute(x:number,y:number,depth:number){
    const w=this.game.world;
    if(depth<w.underworldLine || y>=w.underworldLine-20)return false;
    const detour=this.poolApproach.next({x,y},depth,this.save.deepLavaPools??[],w.w,this.ticks,this.travelTrails.state.paths);
    if(detour){this.status='避开亲身陷入过的地下熔岩池，另选矿道';this.expeditionTravel(detour);return true;}
    const step=this.travelTrails.intoLayer({x,y},w.underworldLine,this.ticks,
      p=>canHitPoint(w.store,this.body.cx,this.body.cy,p.x*16+8,p.y*16-8));
    if(!step)return false;
    this.expeditionTravel(step);return true;
  }
  private fieldSearch(id:number,depth:number,x:number,y:number){
    const g=this.game, edge=12;
    if(this.followLayerRoute(x,y,depth))return;
    if(!this.quarry || this.quarry.id!==id){
      const dir=x<g.world.w/2?1:-1;
      this.quarry={id,depth,end:Math.max(edge,Math.min(g.world.w-edge,x+dir*160)),dir,lanes:0,last:{x,y},checked:this.ticks};
    }
    const q=this.quarry;
    if(this.ticks-q.checked>420){
      if(Math.abs(x-q.last.x)+Math.abs(y-q.last.y)<3){
        // A stratum is an area. A protected object, cliff or liquid straight
        // ahead should move the survey to a different entrance.
        q.lanes++;q.dir*=-1;
        q.bypass=Math.max(edge,Math.min(g.world.w-edge,x+q.dir*(10+q.lanes%3*6)));
        if(Math.abs(q.depth-y)<=4){
          // Veins span the bottom 140 rows (UnderworldPass). A failed lateral
          // traverse at the upper boundary should try deeper ash on the next
          // approach, instead of repeatedly skimming the same lava shoreline.
          q.depth=id===VI_ID(174) && y>=g.world.h-148
            ?Math.min(g.world.h-25,y+12+(q.lanes%3)*6):y;
        }
        q.end=Math.max(edge,Math.min(g.world.w-edge,x+q.dir*160));
        this.expedition.reset();
        this.trace.write('decision','探矿','寻路器','改走另一处矿道入口',{当前位置:{x,y},新入口:q.bypass,勘察高度:q.depth});
      }
      q.checked=this.ticks;q.last={x,y};
    }
    if(q.bypass!==undefined && Math.abs(x-q.bypass)<=2)q.bypass=undefined;
    if(q.bypass===undefined && Math.abs(x-q.end)<=3 && Math.abs(y-q.depth)<=4){
      q.lanes++;q.dir*=-1;
      q.depth=Math.max(10,Math.min(g.world.h-15,depth+(q.lanes%6)*9));
      q.end=Math.max(edge,Math.min(g.world.w-edge,x+q.dir*(160+Math.min(440,q.lanes*32))));
    }
    // Crossing a bank serves the current leg. A distant endpoint in the
    // target layer cannot identify a wall blocking the descent from here.
    const vertical=q.bypass===undefined && Math.abs(y-q.depth)>4;
    let goal=vertical?{x,y:q.depth}:{x:q.bypass??q.end,y};
    if(vertical && q.depth>y){
      const bank=this.hellforgeSurvey.dryDescent(g,this.body,this.ticks,q.lanes>0);
      if(bank)goal=bank;
    }
    if(!vertical && y>=g.world.underworldLine){
      const detour=this.hellforgeSurvey.climbDetour(g,this.body,goal,this.ticks);
      if(detour){this.status='绕过挡路的岸墙，继续勘察地层';goal=detour;}
      if(this.hellforgeSurvey.approach(g,this.body,goal,this.ticks))return;
    }else if(Math.abs(goal.x-x)>2 && this.hellforgeSurvey.atLavaCrossing(g,this.body,goal) &&
      this.hellforgeSurvey.approach(g,this.body,goal,this.ticks))return;
    this.expeditionTravel(goal);
  }
  private checkSupplyChest(x:number,y:number,wanted:Map<number,number>) {
    const g=this.game,b=this.body;
    if(this.ticks>=this.chestScan){
      this.chestScan=this.ticks+90;
      this.chestGoal=g.observeCompanionSupplyChests?.(b).find(p=>!this.inspectedChests.has(p.x+','+p.y))??this.chestGoal;
    }
    const goal=this.chestGoal;
    if(!goal)return false;
    if(this.save.combatLosses){
      const doses=b.inv.slots.reduce((n,s)=>n+(s && (itemFuncOfVid(ITEM_DEFS[s.id]?.vid??0)?.healLife??0)>0?s.stack:0),0);
      if(doses<3){
        for(const vid of [188,28,5]){
          const id=VI_ID(vid);if(!wanted.has(id))wanted.set(id,3-doses);
        }
      }
    }
    const result=g.takeCompanionChestSupplies(b,goal.x,goal.y,wanted);
    if(result.reached) {
      if(result.taken.length){
        this.trace.write('local','天然箱','背包','天然箱取出所需物品',{位置:goal,取出:result.taken});
        this.syncBag();this.nextCraft=0;
      }else this.inspectedChests.add(goal.x+','+goal.y);
      this.chestGoal=undefined;
      return !!result.taken.length;
    }
    if(Math.abs(x-goal.x)+Math.abs(y-goal.y)<3){this.chestGoal=undefined;this.inspectedChests.add(goal.x+','+goal.y);return false;}
    this.status='前往观察到的天然箱寻找所需材料';this.expeditionTravel(goal);return true;
  }
  private descentSince=0;
  private descentY=0;
  private continueDescent=false;
  private readonly rejectedTrees = new Set<number>();
  private readonly harvestSites = new Map<number,Footing>();
  private readonly harvestMemory:HarvestMemory;

  private readonly fieldPack:FieldPack;
  private strikingAt?:Footing;
  private readonly poolApproach=new PoolApproach();
  constructor(private game: Game, state:CompanionSave = game.world.companionSave ??= {
    x:game.player.x, y:game.player.y, wood:0
  }, readonly id='primary', readonly name='星野') {
    const p=game.player;
    this.save=state;
    this.routes=new RouteMemory(id);
    if(state?.defeats)state.defeats=restoreDefeats(state.defeats,game);
    this.harvestMemory=new HarvestMemory(state?.harvestSites,game.world.w,game.world.h);
    if(state?.harvestSites)state.harvestSites=this.harvestMemory.sites;
    this.stoneQuarries=Array.isArray(state?.stoneQuarries)?state.stoneQuarries.filter(at=>at &&
      Number.isSafeInteger(at.x) && Number.isSafeInteger(at.y) && game.world.store.inBounds(at.x,at.y)).slice(-12):[];
    this.fieldPack=new FieldPack(state?.excavatedSupplies,state);
    this.travelTrails=new TravelTrails(game.world.w,game.world.h,state?.trails);
    const restored = state && Number.isFinite(state.x) && Number.isFinite(state.y)
      && game.world.store.inBounds(Math.floor(state.x / 16), Math.floor(state.y / 16));
    this.body = new Player(restored ? state.x : p.x, restored ? state.y : p.y, new Inventory());
    bindMember(this.body,id,state);
    this.liquidWork=new CompanionLiquidWork(this.body);
    this.recovery=new RecoveryDirector(skillMemory(this.body),(title,data)=>this.trace.write('decision','解困学习','执行器',title,data),
      Date.now,history=>{this.save.recoveryLessons=history;});
    this.body.appearance = { ...defaultAppearance(name), hair: 21, hairColor: { r: 91, g: 180, b: 175 } };
    if(id!=='primary') {
      let color=0;
      for(const c of name) color=(Math.imul(color,31)+c.codePointAt(0)!)>>>0;
      const shade=(n:number)=>65+(n%165);
      this.body.appearance.hair=color%51;
      this.body.appearance.hairColor={r:shade(color),g:shade(color>>>5),b:shade(color>>>12)};
      this.body.appearance.shirtColor={r:shade(color>>>7),g:shade(color>>>13),b:shade(color)};
    }
    if (Array.isArray(state?.slots)) {
      this.unknownSlots = restoreSlots(state.slots,this.body.inv.slots);
      this.unknownArmor = restoreSlots(state.armor ?? [],this.body.inv.armor);
    } else {
      this.body.inv.add(AXE,1,undefined,undefined,false,true);
      this.body.inv.add(VI_ID(3509),1,undefined,undefined,false,true);
      if (state && Number.isSafeInteger(state.wood) && state.wood>0) this.body.inv.add(WOOD,state.wood);
    }
    if (Number.isInteger(state?.selected) && state!.selected!>=0 && state!.selected!<10) this.body.inv.selected=state!.selected!;
    if(Number.isFinite(state?.baseMaxHp))this.body.baseMaxHp=Math.min(400,Math.max(100,state!.baseMaxHp!));
    if (Number.isFinite(state?.hp)) this.body.hp=Math.max(0,Math.min(this.body.maxHp,state!.hp!));
    if(Number.isFinite(state?.ironskinSeconds) && state!.ironskinSeconds!>0)this.body.buffs.apply(BuffType.Ironskin,state!.ironskinSeconds!);
    if (state?.weapon) this.preferredWeapon=ITEM_BY_KEY[state.weapon];
    this.recover=Math.max(0,state?.recover ?? 0);
    this.healReady=Math.max(0,state?.healingDelay ?? 0);
    if(state?.lava){
      const {grace,cooldown,fire,skin}=state.lava;
      if(Number.isFinite(grace))this.body.lavaImmuneTicks=Math.max(0,grace);
      if(Number.isFinite(cooldown) && cooldown>0)this.hazardCooldowns.applyAfterHit(ImmunityCooldownID.Lava,cooldown);
      if(fire && Number.isFinite(fire))this.body.buffs.apply(BuffType.OnFire,fire);
      if(skin && Number.isFinite(skin))this.body.buffs.apply(BuffType.ObsidianSkin,skin);
    }
    if(Array.isArray(state?.buffs))this.body.buffs.applySaved(state.buffs.filter(r=>
      Array.isArray(r) && r.length===2 && Number.isSafeInteger(r[0]) && Number.isFinite(r[1]) && r[1]>0));
    this.recovery.restore(state?.recoveryLessons);
    this.recovery.resurvey=()=>this.resurveyAfterFailure();
    this.bagCounts=this.inventoryCounts();
    if(Array.isArray(state?.stations)) for(const [sheet,p] of state.stations){
      if(p && Number.isInteger(p.x) && Number.isInteger(p.y) && game.world.store.inBounds(p.x,p.y))
        this.stations.set(sheet,{x:p.x,y:p.y});
    }
    if(state?.command?.kind==='jump'){
      const {jump,quantity}=state.command;
      this.command('jump',quantity);
      if(state.command && restored)state.command.jump=restoreJump(jump,this.targetWood,this.body.y);
      this.hasResumedCommand=true;
    }else if (state?.command) {
      const delivered=state.command.delivery;
      const placed=state.command.placed;
      const supplies=state.command.supplies;
      const district=state.command.district;
      const trip=state.command.miningTrip;
      const structure=state.command.structure;
      this.command(state.command.kind,state.command.quantity,state.command.item,state.command.category,structure?.pattern);
      if(this.action==='buildStructure' && structure){
        state.command!.structure=validStructureWork(game,structure)?structure:undefined;
      }
      if(this.action==='place' && placed!==undefined && Number.isSafeInteger(placed) && placed>0 && placed<=this.targetWood)
        state.command!.placed=placed;
      if(district && district.site && Number.isSafeInteger(district.site.x) && Number.isSafeInteger(district.site.y) &&
        game.world.store.inBounds(district.site.x,district.site.y)){
        const id=resolveCompanionItem(district.item);
        if(id!==undefined)this.setMineralDistrict(id,district.site);
      }
      if(trip && [trip.origin,trip.destination].every(p=>p && Number.isSafeInteger(p.x) && Number.isSafeInteger(p.y) && game.world.store.inBounds(p.x,p.y))){
        const itemId=resolveCompanionItem(trip.item);
        if(itemId!==undefined && Math.abs(trip.origin.x-trip.destination.x)>=48){
          const direction=trip.destination.x>trip.origin.x?1:-1;
          const plan:MiningDistrictPlan={id:trip.deeper===true?'explore-deeper-mineral-band':'change-mining-district-'+(direction<0?'left':'right'),description:'继续上次选定的'+itemName(itemId)+'采区行程，目的地（'+trip.destination.x+'，'+trip.destination.y+'）',
            itemId,origin:trip.origin,destination:trip.destination,direction};
          const saved=trip.progress;
          const valid=saved && ['ascend','cross','descend'].includes(saved.stage) &&
            Number.isSafeInteger(saved.shaftX) && Number.isSafeInteger(saved.crossingY) && game.world.store.inBounds(saved.shaftX,saved.crossingY) &&
            Array.isArray(saved.attemptedShafts) && saved.attemptedShafts.length<=game.world.w &&
            saved.attemptedShafts.every(x=>Number.isSafeInteger(x) && game.world.store.inBounds(x,saved.crossingY));
          this.districtTrip=new MiningDistrictTravel(plan,valid?saved:undefined);
          state.command!.miningTrip={...trip,progress:this.districtTrip.state};
          this.recovery.failure('读档后需要重新判断上次未走完的采区行程');
        }
      }
      // A discretionary recovery trial requires its live observer. Resume the
      // original order on load; any ingredients already gathered remain owned.
      if(supplies && !supplies.reserved && Number.isSafeInteger(supplies.quantity) && supplies.quantity>0){
        const id=resolveCompanionItem(supplies.key);
        if(id!==undefined && this.body.inv.countOf(id)<supplies.quantity){
          // Older saves have no provenance. On obstruction, reevaluate the
          // original order once. Its planner will identify any true prerequisite.
          this.prepare(id,supplies.quantity,supplies.optional===undefined?'unclassified':supplies.optional?'optional':'required');
        }
      }
      const deliveringAllWood=this.action==='deliver' && this.item===undefined && !this.itemText;
      if(delivered!==undefined && Number.isSafeInteger(delivered) && delivered>=0 && (deliveringAllWood || delivered<this.targetWood)){
        this.delivered=delivered;state.command!.delivery=delivered;
      }
      this.hasResumedCommand=true;
    }
  }

  flushMemory(){this.routes.flush();skillMemory(this.body).flush();}
  get wood() { return this.body.inv.countOf(WOOD); }
  bag() { return listInventory(this.body.inv); }
  playerBag() { return listInventory(this.game.player.inv); }
  stats() {
    const b=this.body, w=bestTool(b.inv,'weapon',this.preferredWeapon);
    return {hp:b.hp,maxHp:b.maxHp,defense:b.defense,attack:w ? Math.round(w.power*b.damageMult('melee')) : 0,
      equipped:[...(w?[itemName(w.id)]:[]),...b.inv.armor.filter(s=>!!s).map(s=>itemName(s!.id))],risk:this.risk};
  }
  give(slot:number,quantity:number) {
    if (this.game.net?.active || !this.active || Math.hypot(this.body.cx-this.game.player.cx,this.body.cy-this.game.player.cy)>96) return 0;
    const offered=this.game.player.inv.slots[slot];
    if(!offered || !Number.isSafeInteger(quantity) || quantity<1)return 0;
    this.manageFieldPack(offered.id);
    const moved=transferSlot(this.game.player.inv,slot,this.body.inv,quantity);
    if (moved) {
      this.recovery.reset();
      this.syncBag();const state=this.save;
      if(coinIndexOf(offered.id)>=0)state.keepGiftCoins=true;
      this.fieldPack.protectGift(this.game,offered.id);
      this.nextCraft=0; this.game.cb.onInventoryChanged();
    }
    return moved;
  }
  private inventoryCounts() {
    const totals=new Map<number,number>();
    for (const s of this.body.inv.slots) if(s) totals.set(s.id,(totals.get(s.id)??0)+s.stack);
    return totals;
  }
  inspection() {
    const id=this.item??(['gather','mine','deliver'].includes(this.action)?WOOD:undefined);
    const goal=actionName[this.action]+(id!==undefined?' '+itemName(id)+' × '+this.targetWood:this.itemText?' '+this.itemText:'');
    const requirements:string[]=[];
    if(this.action==='buildStructure' && this.outcome==='running'){
      const work=this.save.command?.structure;
      if(work)requirements.push('按图样搭建：已放置 '+(work.site?.placed.length??0)+' / '+work.pattern.length+' 格','完成后逐格复查实体碰撞和地基');
    }
    const d=this.craftStep;
    if(this.sourcingMaterials && id!==undefined) {
      const placed=this.save.command?.placed??0;
      const needed=this.targetWood-placed;
      const key=[id,needed,this.bagRevision,d?.message,this.artifact?.milestone?.itemId,this.artifact?.waitFor].join('|');
      if(this.recipeCache?.key!==key) {
        const rows=this.artifact?.source ? [] : pendingCraftWork(this.game,this.body,id,needed,t=>this.stations.has(t));
        this.recipeCache={key,rows};
      }
      if(this.outcome==='running') {
        requirements.push(...this.recipeCache.rows);
        if(this.idleJob?.purpose==='arm') requirements.push('装备'+itemName(id));
        else if(this.action==='place') requirements.push('在玩家身边放置'+itemName(id)+'　'+placed+'/'+this.targetWood);
        else requirements.push('交给玩家　'+itemName(id)+' × '+this.targetWood);
      }
    }
    if (this.artifact?.waitFor) requirements.push('世界进度：'+this.artifact.waitFor);
    if (d?.kind==='acquire') requirements.push('当前还需 '+itemName(d.itemId)+' × '+d.quantity);
    if (!d && id!==undefined && ['mine','gather','hunt','pickup','deliver','obtain'].includes(this.action)) {
      requirements.push('背包现有 '+(this.bagCounts.get(id)??0)+'，目标 '+this.targetWood);
    }
    return {goal,action:actionName[this.action],status:this.status,reason:this.reason,requirements,
      currentStep:d?.message??this.status,outcome:this.outcome};
  }
  syncBag() {
    const b=this.body, state=this.save;
    const current=this.inventoryCounts();
    const changes=[];
    for(const id of new Set([...current.keys(),...this.bagCounts.keys()])) {
      const before=this.bagCounts.get(id)??0,after=current.get(id)??0;
      if(before!==after) changes.push({物品:itemName(id),原数量:before,现数量:after,变化:after-before});
    }
    if(changes.length) {
      this.bagRevision++;
      this.trace.write('local','背包','执行器','队友背包发生变化',{变化:changes,游戏帧:this.ticks});
    }
    this.fieldPack.reconcile(this.bagCounts,current);
    state.excavatedSupplies=this.fieldPack.saved();this.bagCounts=current;
    state.wood=this.wood; state.slots=packSlots(b.inv.slots,this.unknownSlots);
    state.armor=packSlots(b.inv.armor,this.unknownArmor); state.selected=b.inv.selected; state.hp=b.hp;
    state.ironskinSeconds=b.buffs.active.get(BuffType.Ironskin);
    if(b.buffs.active.size || state.buffs?.length)state.buffs=b.buffs.toSave();
    state.weapon=this.preferredWeapon===undefined ? undefined : ITEM_DEFS[this.preferredWeapon]?.key;
    state.healingDelay=Math.max(0,this.healReady-this.ticks);
  }
  private resolveItem(text:string) {
    if (isArtifactGoal(text)) return chooseCompanionArtifact(this.game,this.body).itemId;
    return text==='@sword' ? chooseCompanionSword(this.game,this.body) : resolveCompanionItem(text);
  }
  acceptsItem(text:string) { return text==='@readyWeapon' || isArtifactGoal(text) || text==='@sword' || resolveCompanionItem(text)!==undefined; }
  readyWeaponOffer(quantity:number) { return readyWeaponOffer(this.game,this.body,quantity); }
  acceptsPlacement(text:string) {
    const id=resolveCompanionItem(text);
    return id!==undefined && vanillaItemCreateTile(ITEM_DEFS[id]?.vid??-1)===4;
  }
  private get sourcingMaterials() {
    return this.action==='craft' || this.action==='obtain' || this.action==='place';
  }
  itemStackSize(text:string):number|undefined {
    const id=this.resolveItem(text);
    return id===undefined ? undefined : ITEM_DEFS[id]?.maxStack;
  }

  describeItem(text:string) {
    if(text==='@readyWeapon')return this.readyWeaponOffer(1).message;
    if (isArtifactGoal(text)) return chooseCompanionArtifact(this.game,this.body).description;
    const id=this.resolveItem(text);
    if (id===undefined || !ITEM_DEFS[id]) return '没有识别出这个物品';
    const habitat=resourceHabitat(ITEM_DEFS[id].vid ?? -1);
    const difficulty=this.game.world.isMaster?2:this.game.world.isExpert?1:0;
    return [itemName(id),describeCompanionRecipe(this.game,this.body,id),habitat && '在'+habitatLabel(habitat)+'寻找可采植物',describeDropSources(id,difficulty)].filter(Boolean).join(' · ');
  }
  describeExperience(text:string) {
    const id=this.resolveItem(text);
    if (id===undefined || !ITEM_DEFS[id]) return '没有识别出这个物品';
    const vid=ITEM_DEFS[id].vid ?? id;
    const entries=skillMemory(this.body).producers('item:'+vid).slice(0,5);
    if (!entries.length) return '还没有实际获得'+itemName(id)+'的经验。';
    const names:Record<string,string>={item:'目标',armed:'已装备武器',visibleDrop:'见到掉落物',
      visibleTile:'见到可采资源',visibleFoe:'见到可狩猎敌怪',meleePower:'近战威力',sheet:'地块类型',difficulty:'世界难度',hardmode:'困难模式',axe:'斧力',pick:'镐力',npc:'敌怪'};
    return entries.map(rule=>{
      const mode=rule.action.split(':');
      const verb=mode[0]==='craft'?'制作':mode[0]==='hunt' || mode[2]==='hunt'?'狩猎':mode[2]==='mine'?'采集':'拾取';
      const conditions=rule.guards.filter(g=>g.key!=='item').map(guard=>{
        const key=guard.key, raw=guard.value;
        const name=names[key] ?? (key.startsWith('item:') ? itemName(VI_ID(Number(key.slice(5)))) :
          key.startsWith('station:') ? '工作站 '+key.slice(8) : key);
        const value=key==='npc' && typeof raw==='number' ? npcLabel(raw) : raw===true?'是':raw===false?'否':String(raw);
        return name+(guard.op==='eq'?'=':guard.op==='gte'?'≥':'≤')+value;
      }).join('、');
      const effect=rule.effects.filter(e=>e.key==='item:'+vid && e.op==='delta' && Number(e.value)>0)
        .map(e=>'+'+e.value).join('、');
      return verb+'（'+conditions+'），实际获得'+itemName(id)+' '+effect;
    }).join('。');
  }

  verifyStructure(pattern:readonly StructureOffset[]):boolean {
    const receipt=this.save.lastStructure,id=receipt?.material && ITEM_BY_KEY[receipt.material];
    return typeof id==='number' && matchesStructure(this.game,receipt,pattern,id);
  }

  verifyHousing():boolean {
    const result=this.save.lastHousing;
    return !!result?.habitable && Number.isInteger(result.at?.x) && Number.isInteger(result.at?.y) &&
      inspectHousingAt(this.game,result.at).habitable;
  }

  command(kind:CompanionAction,quantity=kind==='jump'?1:12,item?:string,category?:'artifact',pattern?:readonly StructureOffset[]) {
    if(item==='@readyWeapon' && (kind==='craft' || kind==='obtain')){
      const result=craftReadyWeapon(this.game,this.body,Math.max(1,Math.min(9999,Math.floor(quantity)||1)));
      if(result.itemId===undefined){
        this.command('wait');
        this.finish(result.message,true);
      }else{
        // Persist the crafted output and a delivery together. Resuming this
        // order must only transfer the finished items, never craft a second batch.
        this.command('deliver',quantity,ITEM_DEFS[result.itemId].key);
        this.syncBag();
        this.status=this.reason=result.message;
      }
      return;
    }
    this.lavaMining.clear();
    this.recovery.reset();this.recoveryOptions=[];
    this.mineralDistrict=this.districtTrip=this.returnToDistrict=undefined;
    this.departure=undefined;
    this.travelWatch=undefined;this.expedition.reset();this.preparation=this.quarry=this.chestGoal=undefined;this.inspectedChests.clear();
    this.stairs.reset(); this.descentSince=0; this.continueDescent=false;
    this.commandDepth=Math.floor((this.body.y+this.body.h-1)/16);
    this.surveyTrail=[]; this.surveyBranch=undefined;
    this.bypassTreads=0;
    this.openedDescent=false;
    this.action=kind;
    this.outcome='running'; this.status='正在观察周围';
    this.targetWood=Math.max(1,Math.min(9999,Math.floor(quantity)||12));
    this.artifact=undefined;
    if (item && (kind==='craft' || kind==='obtain') && (isArtifactGoal(item) || category==='artifact')) {
      const fixed=category==='artifact' ? resolveCompanionItem(item) : undefined;
      this.artifact=chooseCompanionArtifact(this.game,this.body,fixed,t=>this.stations.has(t));
      this.status=this.artifact.description;
    }
    this.nextArtifactReview=this.ticks+120;
    this.item=this.artifact?.itemId ?? (item ? this.resolveItem(item) : undefined);
    this.itemText=item;
    if (this.item!==undefined) this.itemText=ITEM_DEFS[this.item]?.key;
    this.tree=this.waypoint=null;
    this.nextSearch=this.nextCraft=this.nextScan=this.searchTicks=this.swingTicks=this.blocked=this.climbAfter=0;
    this.huntRetries=this.damage=this.gatheringUntil=this.delivered=this.placementRetries=0;
    this.nextTorchSiteCheck=0;
    this.stationSite=undefined; this.placementSheet=-1; this.rejectedSites.clear();
    this.craftStep=undefined; this.searchItem=-1; this.huntItem=undefined; this.looseDrop=undefined; this.idleJob=undefined; this.nextIdleDecision=0;
    this.rejectedTrees.clear(); this.rejectedMethods.clear(); this.attempt=undefined;
    this.directItem=undefined; this.nextDirectCheck=0; this.learnedHunt=false; resetHuntSearch(this.body);
    this.direction*=-1;
    this.patrolX=Math.max(2,Math.min(this.game.world.w-3,Math.floor(this.body.cx/16)+this.direction*22));
    const state=this.save;
    state.command={kind,quantity:this.targetWood,item:this.itemText,...(this.artifact?{category:'artifact' as const}:{})};
    if(kind==='jump'){
      if(!Number.isSafeInteger(quantity) || quantity<1 || quantity>20){
        this.finish('跳跃次数需要是 1 到 20 之间的整数',true);
        return;
      }
      state.command.jump=restoreJump(undefined,quantity);
    }
    if(kind==='inspectHousing' || kind==='buildStructure')delete state.lastHousing;
    if(kind==='buildStructure' || kind==='surveySite'){
      if(kind==='buildStructure')delete state.lastStructure;
      else {
        delete state.lastSurvey;
        if(pattern===undefined)pattern=[{dx:0,dy:0}];
      }
      this.lastBuildProgress=this.ticks;this.buildStand=undefined;
      if(validStructurePattern(pattern)){
        this.targetWood=state.command.quantity=pattern.length;
        state.command.structure={pattern:pattern.map(({dx,dy})=>({dx,dy}))};
      }
    }
    this.lastPlan=this.lastIdleRule=this.lastHuntStatus='';this.recipeCache=undefined;
    this.evidenceSignatures.clear();this.lastRoute='';this.nextRouteTrace=0;
    this.reason=this.artifact?.description??(kind==='auto'?'等待本地自主规则评估':'收到任务，按当前世界和队友背包执行');
    this.trace.write('local','世界观测','本地规划器','读取任务起点的环境与背包',{...this.observation(),生命:this.body.hp,背包:this.bag(),游戏帧:this.ticks});
    this.trace.write('decision','本地规划器','执行器','启用'+actionName[kind],{动作:kind,物品:this.item!==undefined?itemName(this.item):item,数量:this.targetWood,原因:this.reason});
  }

  private isTree(x: number, y: number) {
    const t = this.game.world.store;
    return t.inBounds(x,y) && t.hasTile(x,y) && TILE_DEFS[t.get(x,y)]?.vanilla?.sheet === 5;
  }

  observation() {
    const t = this.game.world.store, p = this.body;
    const tileX = Math.floor(p.cx / 16), tileY = Math.floor((p.y + p.h - 1) / 16);
    let terrain = '', nearbyTrees = 0;
    for (let y = tileY - 3; y <= tileY + 3; y++) {
      for (let x = tileX - 4; x <= tileX + 4; x++) {
        if (!t.inBounds(x,y)) { terrain += '#'; continue; }
        const i = t.idx(x,y);
        const tree = this.isTree(x,y);
        if (tree && !this.isTree(x,y+1)) nearbyTrees++;
        terrain += tree ? 'T' : t.isSolid(x,y) ? '#' : t.isPlatform(x,y) ? '='
          : t.liquid[i] ? String(t.liquidType[i]) : '.';
      }
    }
    const step = this.waypoint;
    return {tileX, tileY, terrain, nearbyTrees, grounded:p.onGround,
      routeSource:step ? this.routes.source : 'idle' as const,
      nextStep:step ? {dx:step.x-tileX,dy:step.y-tileY} : null,
      light:this.game.world.clock.isDay ? 'day' as const : 'night' as const,
      world:String(this.game.world.worldId ?? this.game.world.seed)};
  }

  private fieldHeading=1;
  private ascent?:Footing;
  private ascentCheck=0;
  private ascentBank?:Footing & {until:number};
  private nextBankLook=0;
  private ascentProgress?:{high:number;since:number;dir:number;side?:Footing;until:number};
  private strandedAscent?:{high:number;since:number;last:number};
  private returnToSurface(x:number,y:number,heading=0){
    const g=this.game,b=this.body;
    // A ledge or a swim to the nearest bank is one leg of this ascent. Keep
    // the intended elevation visible to recovery even on a horizontal leg.
    this.observeWorkDestination({x,y:Math.max(4,Math.min(g.world.spawnY,y-10))});
    if(y>g.world.spawnY+32 && b.inv.countOf(VI_ID(2350))){
      let trip=this.strandedAscent;
      if(!trip || this.ticks-trip.last>720 || y<trip.high-5)
        trip=this.strandedAscent={high:y,since:this.ticks,last:this.ticks};
      trip.last=this.ticks;
      if(this.ticks-trip.since>1800 && g.beginCompanionRecall(b)){
        this.status='使用回忆药水返回出生点';this.strandedAscent=undefined;this.syncBag();return;
      }
    }else this.strandedAscent=undefined;
    let progress=this.ascentProgress;
    if(!progress || (b.onGround && y<progress.high-3) || y>progress.high+30){
      progress=this.ascentProgress={high:y,since:this.ticks,dir:heading||this.direction||1,until:0};
    }
    const st=g.world.store,wetCell=st.idx(x,Math.floor((b.y+b.h-4)/16));
    const swimming=b.inWater && st.liquidType[wetCell]===LIQUID_TYPE.WATER;
    if(this.ascentBank && (this.ticks>this.ascentBank.until || (!b.inWater && b.onGround)))this.ascentBank=undefined;
    if(swimming && !this.ascentBank && this.ticks>=this.nextBankLook){
      this.nextBankLook=this.ticks+35;
      const bank=visibleWaterBank(g,b);
      if(bank)this.ascentBank={...bank,until:this.ticks+360};
    }
    if(this.ascentBank || swimming){
      const bank=this.ascentBank??{x:x+progress.dir*14,y:y-9};
      this.expeditionTravel(bank,false);
      if(swimming){
        const dx=bank.x*16+8-b.cx;
        if(Math.abs(dx)>24 && !b.inputX)b.inputX=Math.sign(dx);
        b.inputJump=true;
      }
      return;
    }
    if(this.ticks-progress.since>540 && b.onGround){
      if(progress.side && Math.abs(x-progress.side.x)>8)progress.dir*=-1;
      progress.since=this.ticks;progress.until=this.ticks+360;
      progress.side={x:Math.max(4,Math.min(g.world.w-5,x+progress.dir*18)),y};
    }
    if(progress.side && this.ticks<progress.until && Math.abs(progress.side.x-x)>2){
      this.expeditionTravel(progress.side,false);return;
    }
    if(this.ticks>=this.ascentCheck){
      this.ascentCheck=this.ticks+40;
      this.ascent=visibleVerticalPassage(g.world,b,{x,y:y-14});
    }
    const shaft=this.ascent;
    if(shaft && shaft.y<y){
      const dx=shaft.x*16+8-b.cx;
      if(Math.abs(dx)>4){b.inputX=Math.sign(dx);b.inputJump=b.onGround || b.inWater;return;}
      this.expeditionTravel(shaft,false);return;
    }
    const exit=y<=g.world.groundLevel?this.surfaceExit(x,y):undefined;
    this.expeditionTravel(exit??{x,y:Math.min(g.world.spawnY,y-10)},false);
  }
  private surfaceRoute?:{at:Footing;dir:number;until:number};
  private surfaceLeap?:{dir:number;back:number;until:number;airborne:boolean};
  private travelSurface(x:number,y:number,dir:number){
    const g=this.game,b=this.body,st=g.world.store;
    if(y>g.world.groundLevel+8){this.expeditionTravel({x,y:g.world.spawnY});return;}
    const route=this.surfaceRoute;
    if(route && route.dir===dir && route.until>this.ticks &&
       Math.abs(route.at.x-x)+Math.abs(route.at.y-y)>2){
      this.expeditionTravel(route.at);return;
    }
    this.surfaceRoute=undefined;
    const leap=this.surfaceLeap;
    if(leap && this.ticks<leap.until && dir===leap.dir){
      if(!leap.airborne && (x-leap.back)*dir>0){
        b.inputX=-dir;return;
      }
      leap.airborne=true;b.inputJump=true;b.inputX=dir;return;
    }
    this.surfaceLeap=undefined;
    const tx=Math.max(4,Math.min(g.world.w-5,x+dir*6));
    let best:Footing|undefined;
    for(let ty=y-7;ty<=y+5;ty++){
      if(!st.inBounds(tx,ty+1) || !(st.isSolid(tx,ty+1)||st.isPlatform(tx,ty+1)) ||
        [0,1,2].some(h=>st.isSolid(tx,ty-h)))continue;
      // The top outline of a bank is visible from the mouth of its overhang,
      // even when the direct ray to its floor grazes the lip.
      if(![0,2,4].some(h=>canHitPoint(st,b.cx,b.y+2,tx*16+8,(ty-h)*16)))continue;
      best={x:tx,y:ty};break;
    }
    if(best && best.y<y-1 && b.onGround){
      for(let retreat=0;retreat<=5;retreat++){
        const back=x-dir*retreat;
        if(![0,1,2,3,4,5,6,7].every(h=>!st.isSolid(back,y-h)))continue;
        this.surfaceLeap={dir,back,until:this.ticks+Math.max(26,retreat*10+26),airborne:!retreat};
        b.inputX=retreat?-dir:dir;b.inputJump=!retreat;return;
      }
    }
    // Low ceilings can block the traveller's shoulders anywhere in a
    // complete jump. A higher block occludes the sky but leaves that walk
    // and jump free, including a bridge extending straight across a gap.
    let underOverhang=false;
    if(!best){
      const head=Math.floor(b.y/16);
      for(let col=Math.floor(b.x/16);col<=Math.floor((b.x+b.w-.01)/16);col++){
        for(let row=head-1;row>=Math.max(0,head-6);row--) {
          if(st.isSolid(col,row)){underOverhang=true;break;}
        }
      }
    }
    if(underOverhang && !best){
      const edge=dir>0?Math.floor((b.x+b.w-.01)/16):Math.floor(b.x/16);
      const head=Math.floor(b.y/16);
      let walkThrough=true;
      for(let step=1;step<=3 && walkThrough;step++)for(let row=head;row<=y;row++){
        const col=edge+dir*step;
        if(!st.inBounds(col,row) || st.isSolid(col,row)){walkThrough=false;break;}
      }
      if(walkThrough){this.expeditionTravel({x:tx,y});return;}
      const exit=this.surfaceExit(x,y,dir)??{x,y:Math.min(g.world.spawnY,y-8)};
      this.surfaceRoute={at:exit,dir,until:this.ticks+480};
      this.expeditionTravel(exit);return;
    }
    this.expeditionTravel(best??{x:tx,y});
  }

  private surfaceExit(x:number,y:number,heading=0):Footing|undefined {
    const st=this.game.world.store,b=this.body;
    let best:Footing|undefined,score=Infinity;
    for(let dx=-16;dx<=16;dx++) for(let rise=-2;rise<=9;rise++){
      const tx=x+dx,ty=y-rise;
      if(Math.abs(dx)<2 && rise<2 || rise<=0 && heading && Math.sign(dx)!==heading)continue;
      const cost=Math.abs(dx)+Math.abs(rise)*1.5+(heading && dx*heading<0?4:0);
      if(cost>=score || !st.inBounds(tx,ty+1) || !st.isSolid(tx,ty+1) ||
         !canHitPoint(st,b.cx,b.cy,tx*16+8,ty*16-4))continue;
      const clear=(col:number)=>{
        for(let h=0;h<=24;h++)if(st.isSolid(col,ty-h))return false;
        return true;
      };
      if(clear(tx) && (clear(tx-1)||clear(tx+1))){best={x:tx,y:ty};score=cost;}
    }
    return best;
  }

  private nearestTree(cx: number, cy: number): Footing | null {
    for (let range = 0; range <= 36; range++) for (const x of [cx-range,cx+range]) {
      for (let y = cy+11; y >= cy-15; y--) {
        if (!this.isTree(x,y) || this.isTree(x,y+1) || !this.game.world.store.isSolid(x,y+1))continue;
        const key=this.game.world.store.idx(x,y),previous=this.deferredVeins.get(key);
        if(this.rejectedTrees.has(key)){
          if(!previous || Math.abs(previous.x-cx)+Math.abs(previous.y-cy)<16)continue;
          this.rejectedTrees.delete(key);this.deferredVeins.delete(key);
        }
        for(let row=y;row>=y-15 && this.isTree(x,row);row--){
          if(canHitPoint(this.game.world.store,this.body.cx,this.body.cy,x*16+8,row*16+8))return {x,y};
        }
      }
    }
    return null;
  }

  private requiredSupplies(extra?:number) {
    const ids=new Set<number>();
    for(const id of [extra,this.item,this.preparation?.id,this.searchItem,this.huntItem])if(id!==undefined && id>=0)ids.add(id);
    const d=this.craftStep;
    if(d && 'itemId' in d)ids.add(d.itemId);
    for(const [id] of d?.wanted??[])ids.add(id);
    for(const [id] of this.preparation?.reserved??[])ids.add(id);
    return ids;
  }
  private manageFieldPack(extra?:number,blockedOutput=false){
    if(!this.fieldPack.makeRoom(this.game,this.body,this.requiredSupplies(extra),blockedOutput))return false;
    this.syncBag();this.nextCraft=0;return true;
  }
  private nextPickupSpaceCheck=0;
  private makePickupSpace(required:ReadonlySet<number>){
    if(this.ticks<this.nextPickupSpaceCheck)return false;
    this.nextPickupSpaceCheck=this.ticks+30;
    if(!this.fieldPack.makeRoom(this.game,this.body,required,true))return false;
    this.syncBag();this.nextCraft=0;return true;
  }
  private pickup(wanted?: number) {
    let changed=false;
    const b=this.body;
    const required=this.requiredSupplies(wanted);
    for (const e of this.game.entities.drops) {
      if(e instanceof ItemDrop && e.pickup==='heart' && b.hp<b.maxHp){
        if(e.collectHeart(b,this.game))changed=true;
        continue;
      }
      if (!(e instanceof ItemDrop) || e.dead || e.pickup || e.noGrabDelay>0 || e.stack<=0 ||
          wanted!==undefined && e.itemId!==wanted || Math.abs(e.cx-b.cx)>46 || Math.abs(e.cy-b.cy)>60 ||
          !canHitPoint(this.game.world.store,b.cx,b.cy,e.cx,e.cy)) continue;
      const old=e.stack;
      // Normal pickups consolidate coin stacks. An order for an exact
      // denomination must retain that denomination until handover.
      const exact=coinIndexOf(e.itemId)>=0 && (this.save.keepGiftCoins===true || [...required].some(id=>coinIndexOf(id)>=0));
      const priority=required.has(e.itemId);
      e.stack=this.fieldPack.accept(b.inv,e,priority,exact);
      if(priority && e.stack===old && this.makePickupSpace(required)){
        changed=true;
        e.stack=this.fieldPack.accept(b.inv,e,true,exact);
      }
      if (!e.stack) e.dead=true;
      if (old>e.stack) {
        changed=true;
        if(this.fieldPack.isSetAside(e)){
          this.trace.write('local','取回寄存','背包','取回实际寄存的物资',{物品:itemName(e.itemId),数量:old-e.stack});
          continue;
        }
        const excavated=this.fieldPack.observePickup(b,e,old-e.stack);
        if(excavated){
          const save=this.save;
          this.harvestMemory.record(ITEM_DEFS[e.itemId].key,excavated,old-e.stack);
          save.harvestSites=this.harvestMemory.sites;
          if(e.itemId===this.searchItem){
            const here={x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-1)/16)},previous=this.harvestSites.get(e.itemId);
            if(here.y>=this.game.world.underworldLine && (!previous || Math.abs(here.x-previous.x)+Math.abs(here.y-previous.y)>12))
              this.travelTrails.reached(here);
            this.harvestSites.set(e.itemId,here);
          }
          const plan=this.districtTrip?.plan;
          if(plan && harvestedInDestination(plan,e.itemId,excavated))this.setMineralDistrict(e.itemId,excavated);
        }
        if(excavated && ITEM_DEFS[e.itemId]?.vid===3){
          const stone=excavated;
          this.stoneQuarries=this.stoneQuarries.filter(p=>Math.abs(p.x-stone.x)+Math.abs(p.y-stone.y)>12);
          this.stoneQuarries.push(stone);
          if(this.stoneQuarries.length>12)this.stoneQuarries.shift();
          const save=this.save;
          save.stoneQuarries=this.stoneQuarries;
        }
        // Attribute only a witnessed world drop produced by the corresponding hit.
        // Unattributed drops still teach a valid pickup rule.
        const origin=this.dropOrigins.get(e);
        const a=origin && origin.stack===old ? origin.source : this.sourceAttempt(e.itemId,'drop');
        if (origin) {
          if (e.stack && origin.stack===old) origin.stack=e.stack; else this.dropOrigins.delete(e);
        }
        this.recovery.collected(e.itemId,old-e.stack);
        const vid=ITEM_DEFS[e.itemId]?.vid ?? e.itemId;
        skillMemory(this.body).record(a.key,a.guards,[{key:'item:'+vid,op:'delta',value:old-e.stack}],true);
        this.trace.write('local','实际拾取','经验库','记录物品实际入包',{物品:itemName(e.itemId),数量:old-e.stack,方法:a.mode,条件:a.guards});
        if (this.attempt?.id===e.itemId) this.attempt=undefined;
        if (e.itemId===this.huntItem || hasHuntOrigin(e)) reportHuntPickup(this.game,b,e.itemId,old-e.stack,e);
      }
    }
    if (changed) { this.syncBag(); this.nextCraft=0; }
  }

  private useKnownStation(sheet:number) {
    const site=this.stations.get(sheet);
    if(!site)return false;
    const b=this.body;
    const bypass=this.bypassedStation;
    if(bypass?.sheet===sheet && bypass.x===site.x && bypass.y===site.y && this.ticks<bypass.until &&
      canProvideFieldStation(this.game,b,sheet))return false;
    // A party carrying its own station can deploy it at the work site. A
    // ten-wood bench is also portable when the journey would be much longer.
    if(Math.abs(site.x-b.cx/16)+Math.abs(site.y-b.cy/16)>30 && canProvideFieldStation(this.game,b,sheet))return false;
    return true;
  }

  private stationDistance(sheet:number):number|false {
    const site=this.stations.get(sheet);
    if(!site || !this.useKnownStation(sheet))return false;
    const b=this.body;
    return Math.hypot(site.x-Math.floor(b.cx/16),site.y-Math.floor((b.y+b.h-1)/16));
  }

  private scanStations(x:number,y:number) {
    if (this.ticks<this.stationScanAfter) return;
    this.stationScanAfter=this.ticks+90;
    const st=this.game.world.store;
    // Remember observed stations across short excursions; recheck the tile before reuse.
    for (const [sheet,p] of this.stations) {
      if (!st.hasTile(p.x,p.y) || TILE_DEFS[st.get(p.x,p.y)]?.vanilla?.sheet!==sheet) this.stations.delete(sheet);
    }
    for (let ty=Math.max(0,y-14);ty<=Math.min(st.h-1,y+14);ty++)
      for (let tx=Math.max(0,x-30);tx<=Math.min(st.w-1,x+30);tx++) {
        if (!st.hasTile(tx,ty)) continue;
        const def=TILE_DEFS[st.get(tx,ty)];
        if (!def?.framed || !def.vanilla || !canHitPoint(st,this.body.cx,this.body.cy,tx*16+8,ty*16+8)) continue;
        const prior=this.stations.get(def.vanilla.sheet);
        if (!prior || Math.abs(prior.x-x)+Math.abs(prior.y-y)>Math.abs(tx-x)+Math.abs(ty-y))
          this.stations.set(def.vanilla.sheet,{x:tx,y:ty});
      }
    this.rememberReachedStation(x,y);
    this.save.stations=[...this.stations];
  }

  private rememberReachedStation(x:number,y:number) {
    const st=this.game.world.store;
    let reached:Footing|undefined,closest=6;
    for(const [sheet,p] of this.stations){
      const d=Math.abs(p.x-x)+Math.abs(p.y-y);
      if(d<closest && recipeStations.has(sheet) && st.hasTile(p.x,p.y) &&
        TILE_DEFS[st.get(p.x,p.y)]?.vanilla?.sheet===sheet && canHitPoint(st,this.body.cx,this.body.cy,p.x*16+8,p.y*16+8)){
        reached=p;closest=d;
      }
    }
    if(reached)this.travelTrails.reached(reached);
  }

  private findMaterial(id:number,x:number,y:number) {
    const st=this.game.world.store,power=bestTool(this.body.inv,'pick')?.power??0;
    const inspectDrain=id===VI_ID(174) && this.liquidWork.workedOreBand(this.game,{x,y});
    let best:Footing|null=null, distance=Infinity;
    let faces=this.faces.get(id);
    if(!faces){faces=new Map();this.faces.set(id,faces);}
    for(const [key,p] of faces) if(Math.abs(p.x-x)<=32 && Math.abs(p.y-y)<=12 && materialAt(st,p.x,p.y)!==id)faces.delete(key);
    for (let ty=Math.max(1,y-10);ty<=Math.min(st.h-2,y+12);ty++)
      for (let tx=Math.max(1,x-32);tx<=Math.min(st.w-2,x+32);tx++) {
        const d=Math.abs(tx-x)+Math.abs(ty-y);
        if (!st.hasTile(tx,ty))continue;
        const index=st.idx(tx,ty);
        if(this.rejectedTrees.has(index)){
          const from=this.deferredVeins.get(index);
          if(id!==VI_ID(174) || !from || materialAt(st,tx,ty)!==id)continue;
          const bank=safeHellstoneBank(this.game,this.body,{x:tx,y:ty},inspectDrain);
          if(bank===null && !this.lavaMining.canStart(this.game,this.body,{x:tx,y:ty},this.ticks) || bank && (Math.abs(x-from.x)+Math.abs(y-from.y)<7 ||
            bank.x===from.bank?.x && bank.y===from.bank.y))continue;
          this.rejectedTrees.delete(index);this.deferredVeins.delete(index);this.oreApproaches.delete(index);
        }
        const found=materialAt(st,tx,ty);
        if(found===undefined || found!==id && ![6,7,8,9,22,56,58,166,167,168,169,204].includes(TILE_DEFS[st.get(tx,ty)]?.vanilla?.sheet??-1))continue;
        if(this.action==='buildStructure' && !canQuarryBlock(this.game,this.body,tx,ty))continue;
        // An exposed face must actually be visible from the actor. This avoids
        // selecting an ore vein or plant behind an unbroken wall.
        const visible=canHitPoint(st,this.body.cx,this.body.cy,tx*16+8,ty*16+8)
          || (st.isSolid(tx,ty) && [[-1,0],[1,0],[0,-1],[0,1]].some(([dx,dy])=>
            !st.isSolid(tx+dx,ty+dy) && canHitPoint(st,this.body.cx,this.body.cy,(tx+dx)*16+8,(ty+dy)*16+8)));
        if (!visible || this.game.canCompanionMine?.(tx,ty,power)===false)continue;
        if(found!==id){
          let other=this.faces.get(found);
          if(!other){other=new Map();this.faces.set(found,other);}
          other.set(st.idx(tx,ty),{x:tx,y:ty});
          if(other.size>192)other.delete(other.keys().next().value!);
          continue;
        }
        faces.set(st.idx(tx,ty),{x:tx,y:ty});
        if(faces.size>192)faces.delete(faces.keys().next().value!);
        let effort=d;
        if(id===VI_ID(174) && ty>this.game.world.underworldLine){
          const bank=safeHellstoneBank(this.game,this.body,{x:tx,y:ty},inspectDrain);
          effort+=bank===null?36:bank?12:0;
        }
        if(effort>=distance)continue;
        best={x:tx,y:ty}; distance=effort;
      }
    return best;
  }

  private setMineralDistrict(itemId:number,site:Footing){
    this.mineralDistrict={itemId,site};
    this.tree=this.waypoint=null;this.veinProbe=undefined;this.quarry=undefined;this.nextScan=0;
    const command=this.save.command;
    this.districtTrip=this.returnToDistrict=undefined;
    this.departure=undefined;
    if(command){command.district={item:ITEM_DEFS[itemId].key,site};delete command.miningTrip;}
  }
  private inCurrentDistrict(itemId:number,p:Footing){
    const district=this.mineralDistrict;
    return !district || district.itemId!==itemId || Math.abs(p.x-district.site.x)<64;
  }

  private resumeProductiveDistrict(id:number,x:number,y:number){
    const district=this.mineralDistrict,g=this.game;
    const pending=this.districtTrip;
    // A defeat can interrupt an unverified trip. At the surface the actor has
    // a new approach: walk to the chosen column before entering a shaft.
    if(pending?.plan.itemId===id){
      if(this.departure?.route!==pending){
        if(y>g.world.groundLevel+5)return false;
        this.departure={route:pending,best:new Map(),idle:0};
      }
      const d=this.departure;
      const step=pending.step(g,this.body,this.ticks,{travel:p=>this.expeditionTravel(p),surface:dir=>this.travelSurface(x,y,dir)});
      if('kind' in step){this.setMineralDistrict(id,step.site);return false;}
      const waypoint=step.stage==='descend'?pending.state.shaftX:pending.state.crossingY;
      const leg=step.stage+':'+waypoint,previous=d.best.get(leg);
      if((previous===undefined && d.best.size<32) || (previous!==undefined && step.remaining<previous)){
        d.best.set(leg,step.remaining);d.idle=0;
      }else if(++d.idle>=1800){
        this.departure=this.districtTrip=undefined;
        if(this.save.command)delete this.save.command.miningTrip;
        this.recovery.failure('从地表重走所选矿道仍无法前进，需要重新评估入口');return false;
      }
      this.status='从地表新入口继续上次选定的'+itemName(id)+'勘探路线';return true;
    }
    if(!district || district.itemId!==id)return false;
    const site=district.site;
    if(!this.returnToDistrict){
      if(Math.abs(x-site.x)<64 || y>=site.y-48 ||
        !this.harvestMemory.recent(ITEM_DEFS[id].key).some(p=>Math.abs(p.x-site.x)+Math.abs(p.y-site.y)<=12))return false;
      const direction=x<site.x?1:-1;
      this.returnToDistrict=new MiningDistrictTravel({id:'revisit-source',itemId:id,origin:{x,y:site.y},
        destination:site,direction,description:'返回曾实际采到'+itemName(id)+'的采区'});
    }
    const route=this.returnToDistrict;
    const step=route.step(g,this.body,this.ticks,{travel:p=>this.expeditionTravel(p),surface:dir=>this.travelSurface(x,y,dir)});
    if('kind' in step){this.returnToDistrict=undefined;return false;}
    this.status=route.plan.description;return true;
  }

  private sourceAttempt(id:number, mode:SourceMethod, usingTool?:'axe'|'pick', origin?:number):SourceAttempt {
    const key='obtain:'+id+':'+mode;
    const facts:Record<string,Fact>={item:id};
    const guards:Atom[]=[{key:'item',op:'eq',value:id}];
    if (mode==='mine') {
      const tool=usingTool ?? (id===WOOD?'axe':'pick');
      const sheet=origin ?? (this.tree ? TILE_DEFS[this.game.world.store.get(this.tree.x,this.tree.y)]?.vanilla?.sheet : undefined);
      if (sheet!==undefined) { facts.sheet=sheet; guards.push({key:'sheet',op:'eq',value:sheet}); }
      facts.visibleTile=true; guards.push({key:'visibleTile',op:'eq',value:true});
      facts[tool]=bestTool(this.body.inv,tool)?.power ?? 0;
      guards.push({key:tool,op:'gte',value:Math.max(1,Number(facts[tool]))});
    } else if (mode==='hunt') {
      facts.visibleFoe=true; guards.push({key:'visibleFoe',op:'eq',value:true});
      if (origin!==undefined) {facts.npc=origin;guards.push({key:'npc',op:'eq',value:origin});}
      facts.difficulty=this.game.world.difficulty; guards.push({key:'difficulty',op:'eq',value:facts.difficulty});
      facts.meleePower=bestTool(this.body.inv,'weapon',this.preferredWeapon)?.power ?? 0;
      guards.push({key:'meleePower',op:'gte',value:facts.meleePower});
      facts.armed=Number(facts.meleePower)>0;
      guards.push({key:'armed',op:'eq',value:facts.armed});
    } else {
      facts.visibleDrop=true; guards.push({key:'visibleDrop',op:'eq',value:true});
    }
    return {id,mode,key,facts,guards};
  }

  private sourceConfidence(candidate:SourceAttempt) {
    const vid=ITEM_DEFS[candidate.id]?.vid ?? candidate.id;
    const producers=skillMemory(this.body).producers('item:'+vid,candidate.facts);
    const match=producers.find(r=>r.action===candidate.key && r.ready);
    const score=(match?.score??0) + Math.min(0,skillMemory(this.body).rank(candidate.key,candidate.facts));
    const signature=[match?'hit':'miss',Math.round(score*100)].join('|');
    if(this.evidenceSignatures.get(candidate.key)!==signature) {
      this.evidenceSignatures.set(candidate.key,signature);
      this.trace.write('local','经验库','来源规划器',match?'当前条件匹配已有经验':'未匹配可执行的已有经验',{
        方法:candidate.key,当前条件:candidate.facts,经验前提:match?.guards,效应:match?.effects,评分:score});
    }
    return score;
  }

  private markDrops(since:number, mode:'mine'|'hunt', tool?:'axe'|'pick', origin?:number) {
    const drops=this.game.entities.drops;
    for (let i=since;i<drops.length;i++) {
      const e=drops[i];
      if (e instanceof ItemDrop && !e.dead) this.dropOrigins.set(e,{source:this.sourceAttempt(e.itemId,mode,tool,origin),stack:e.stack});
    }
  }

  private knownHunt(id:number) {
    const key='obtain:'+id+':hunt';
    if (!skillMemory(this.body).producers('item:'+(ITEM_DEFS[id]?.vid ?? id)).some(p=>p.action===key)) return;
    const enemy=huntingDecision(this.game,this.body,id).enemy;
    if (enemy) return this.sourceAttempt(id,'hunt',undefined,enemy.vanillaId ?? undefined);
  }

  private beginSource(id:number,mode:SourceMethod) {
    if (this.attempt?.mode===mode && this.attempt.id===id) return;
    this.attempt=this.sourceAttempt(id,mode);
    this.reason=mode==='mine'?'已观察到可采资源，检查工具与路径':mode==='hunt'?'掉落表或已学经验给出狩猎来源':'附近实际观察到目标掉落物';
    this.trace.write('decision','来源规则','执行器','选择'+({mine:'采集',hunt:'狩猎',drop:'拾取'}[mode]),{
      目标:itemName(id),条件:this.attempt.facts,原因:this.reason});
  }

  private nearbyDrop(id:number) {
    const b=this.body;
    let nearest:ItemDrop|undefined, distance=400;
    for (const drop of this.game.entities.drops) {
      if (!(drop instanceof ItemDrop) || drop.dead || drop.pickup || drop.itemId!==id) continue;
      const d=Math.abs(drop.cx-b.cx)+Math.abs(drop.cy-b.cy);
      if (d<distance && canHitPoint(this.game.world.store,b.cx,b.cy,drop.cx,drop.cy)) {
        nearest=drop;distance=d;
      }
    }
    return nearest;
  }
  private hunt(id:number) {
    this.huntItem=id;
    this.beginSource(id,'hunt');
    const d=huntingDecision(this.game,this.body,id);
    this.status=d.status;
    if(d.status!==this.lastHuntStatus) {
      this.lastHuntStatus=d.status;this.reason=d.status;
      this.trace.write('decision','狩猎规划器','执行器',d.status,{目标:itemName(id),地点:d.goal,敌怪:d.enemy?.def.name,失败:d.failed??false});
    }
    if (d.failed) { this.finish(d.status,true); return; }
    if (d.enemy && this.strike(d.enemy)) return;
    if (d.goal) {
      if(!this.idleJob && this.sourcingMaterials){
        const x=Math.floor(this.body.cx/16),y=Math.floor((this.body.y+this.body.h-.01)/16);
        if(d.surface && Math.abs(d.goal.x-x)>4)this.travelSurface(x,y,Math.sign(d.goal.x-x));
        else this.expeditionTravel(d.goal);
      }
      else this.navigate(d.goal,!d.enemy && d.goal.y>Math.floor((this.body.y+this.body.h-1)/16)+3);
    }
  }

  private acquire(id:number,forceHunt=false) {
    const b=this.body, g=this.game;
    const x=Math.floor(b.cx/16), y=Math.floor((b.y+b.h-1)/16);
    const need=this.craftStep?.kind==='acquire' && this.craftStep.itemId===id?this.craftStep.quantity:Math.max(1,this.targetWood-b.inv.countOf(id));
    const restored=this.fieldPack.retrieve(g,b,id,need,()=>this.makePickupSpace(this.requiredSupplies(id)));
    if(restored){
      this.status='从寄存箱取回'+itemName(id)+' × '+restored;
      this.trace.write('local','寄存箱','背包','取回实际寄存的物资',{物品:itemName(id),数量:restored});
      this.syncBag();this.nextCraft=0;return;
    }
    if(id===VI_ID(174))this.liquidWork.recordOreSearch(g,b,this.ticks);
    if (this.searchItem!==id) {
      this.oreApproaches.clear();this.deferredVeins.clear();
      this.veinProbe=undefined;
      this.searchItem=id; this.tree=null; this.nextScan=0; this.damage=this.searchTicks=0;
      this.stoneExitHeading=0;
      this.huntRetries=0; this.huntItem=undefined; this.looseDrop=undefined;
      if(this.attempt?.id!==id) this.attempt=undefined;
      this.deepestSurvey=y;
      this.surveyLeft=this.surveyRight=x;
      this.surveyBands=0;
      this.surveyBranch=undefined;
      this.rejectedBranches.clear();
      this.bypassTreads=0;
      this.openedDescent=false;
      this.rejectedTrees.clear();
    }
    if (this.ticks<this.gatheringUntil) { this.status='正在收起掉落物'; return; }
    const deposit=this.fieldPack.cacheSite(g,b,id);
    if(deposit && id!==VI_ID(3) && Math.abs(deposit.x-x)+Math.abs(deposit.y-y)>3){
      this.status='返回暂存物资的位置取'+itemName(id);this.expeditionTravel(deposit);return;
    }
    if (this.ticks%12===0 || this.ticks===1 || this.gatheringUntil===this.ticks) this.looseDrop=this.nearbyDrop(id);
    const mined=this.minedDrop;
    if(mined && (mined.drop.dead || this.ticks>=mined.until)) this.minedDrop=undefined;
    else if(mined?.drop.itemId===id && (!this.looseDrop || this.looseDrop.dead || this.looseDrop.itemId!==id)) {
      // The miner witnessed this drop at the block it broke. A bank can hide
      // the item's centre ray until the miner walks closer to its last location.
      this.status='前往刚才采出的'+itemName(id);
      if(!this.idleJob && this.sourcingMaterials)this.goToMaterial(mined.at,x,y);
      else this.navigate(mined.at,mined.at.y>y+3);
      return;
    }
    if (this.looseDrop && !this.looseDrop.dead && this.looseDrop.itemId===id && !this.rejectedMethods.has('drop:'+id)) {
      if (this.attempt?.id!==id) this.beginSource(id,'drop');
      this.status='前往拾取'+itemName(id);
      const target={x:Math.floor(this.looseDrop.cx/16),y:Math.floor(this.looseDrop.cy/16)};
      if(!this.idleJob && this.sourcingMaterials)this.goToMaterial(target,x,y);
      else this.navigate(target,target.y>y+3);
      return;
    }
    if (forceHunt && ![56,86,880,1329].includes(ITEM_DEFS[id]?.vid??-1)) { this.hunt(id); return; }
    const tree=id===WOOD;
    const common=tree || id===VI_ID(3) || id===VI_ID(2);
    const valid=(p:Footing) => {
      if (!g.world.store.hasTile(p.x,p.y)) return false;
      if (tree) return this.isTree(p.x,p.y);
      return materialAt(g.world.store,p.x,p.y)===id;
    };
    if (this.tree && !valid(this.tree)) {this.tree=null; this.damage=0;}
    if(common && this.tree && (Math.abs(this.tree.x-x)>32 || Math.abs(this.tree.y-y)>12) &&
        this.ticks>=this.nextScan){
      this.nextScan=this.ticks+45;
      const nearby=tree?this.nearestTree(x,y):this.findMaterial(id,x,y);
      if(nearby || this.staleSupply(id,this.tree,x,y)){this.tree=nearby;this.damage=0;}
    }
    if (!this.tree && this.ticks>=this.nextScan) {
      this.nextScan=this.ticks+45;
      this.tree=tree ? this.nearestTree(x,y) : this.findMaterial(id,x,y);
      // A previous empty survey describes that location. A newly exposed,
      // reachable face is fresh evidence even when the last survey timed out.
      if(this.tree) this.rejectedMethods.delete('mine:'+id);
      if (this.tree && this.action!=='mine' && canHuntItem(id) && !this.rejectedMethods.has('hunt:'+id)) {
        const mine=this.sourceAttempt(id,'mine'), hunt=this.knownHunt(id);
        if (hunt && this.sourceConfidence(hunt)>this.sourceConfidence(mine)+0.25) this.tree=null;
      }
    }
    if(deposit && id===VI_ID(3) && this.tree &&
      Math.abs(deposit.x-x)+Math.abs(deposit.y-y)<Math.abs(this.tree.x-x)+Math.abs(this.tree.y-y)){
      this.status='返回暂存物资的位置取石块';this.goToMaterial(deposit,x,y);return;
    }
    if (!this.tree && !this.idleJob && this.sourcingMaterials) {
      const vid=ITEM_DEFS[id]?.vid??-1;
      if(this.resumeProductiveDistrict(id,x,y))return;
      if(tree){
        if(!openSurface(g,b) || inNarrowSurfaceShaft(g,b)){
          this.status='返回地表林地补充木材';this.returnToSurface(x,y);return;
        }
        if(x<12 || x>g.world.w-12)this.direction=x<12?1:-1;
        this.status='沿地表寻找可砍的树';this.travelSurface(x,y,this.direction);return;
      }
      const known=[...(this.faces.get(id)?.values()??[])].filter(p=>this.inCurrentDistrict(id,p) && !this.rejectedTrees.has(g.world.store.idx(p.x,p.y)) && Math.abs(p.x-x)+Math.abs(p.y-y)>4)
        .sort((a,z)=>Math.abs(a.x-x)+Math.abs(a.y-y)-Math.abs(z.x-x)-Math.abs(z.y-y))[0];
      if(vid===3){
        const distance=(p:Footing)=>Math.abs(p.x-x)+Math.abs(p.y-y);
        // Arrival triggers a fresh local survey. A worked face can have been
        // exhausted since the pickup that established this site's provenance.
        if(this.ticks===this.nextScan-45){
          this.stoneQuarries=this.stoneQuarries.filter(p=>distance(p)>8);
          this.save.stoneQuarries=this.stoneQuarries;
        }
        const old=this.stoneQuarries.filter(p=>this.inCurrentDistrict(id,p)).sort((a,z)=>distance(a)-distance(z))[0];
        const nearest=[deposit,old,known].filter((p):p is Footing=>!!p).sort((a,z)=>distance(a)-distance(z))[0];
        if(nearest && (nearest===old || nearest===deposit)){
          if(nearest===old && this.staleSupply(id,old,x,y)){
            this.stoneQuarries=this.stoneQuarries.filter(p=>p!==old);
            this.save.stoneQuarries=this.stoneQuarries;
            this.nextScan=0;return;
          }
          this.status=nearest===deposit?'返回暂存物资的位置取石块':'返回曾采得普通石块的矿点';
          this.goToMaterial(nearest,x,y);return;
        }
      }
      if(known){
        if(common && this.staleSupply(id,known,x,y)){this.nextScan=0;return;}
        if(vid===174 || vid===173) {
          const k=g.world.store.idx(known.x,known.y),range=Math.abs(known.x-x)+Math.abs(known.y-y);
          let attempt=this.oreApproaches.get(k);
          if(!attempt || range<attempt.range){attempt={range,ticks:0};this.oreApproaches.set(k,attempt);}
          if(++attempt.ticks>(range<20?220:780)){
            this.rejectedTrees.add(k);this.deferredVeins.set(k,{x,y});this.nextScan=0;return;
          }
          if(vid===174 && attempt.ticks>24 && this.liquidWork.clearVeinCover(g,b,known,this.ticks)){
            this.status='从可见矿脉旁清理灰烬和黑曜石';return;
          }
        }
        this.status='返回曾看见的'+itemName(id);this.goToMaterial(known,x,y);return;
      }
      const center=surveyDepth(vid,g.world,0)!==undefined ? this.veinCenters.get(id) : undefined;
      if(center && this.inCurrentDistrict(id,center) && !this.veinProbe && Math.abs(center.y-y)<12){
        // Continue surveying the exposed shelf on the other side of the first
        // successful hit before leaving the worked stratum.
        this.veinProbe={id,x:Math.min(g.world.w-5,Math.max(5,center.x+(x<=center.x?36:-36))),y:center.y,until:this.ticks+3100};
      }
      if(this.veinProbe?.id===id && this.ticks<this.veinProbe.until && Math.abs(this.veinProbe.x-x)>3){
        this.status='沿已发现的矿层继续勘察';
        if(vid===174){
          if(!this.hellforgeSurvey.approach(g,b,this.veinProbe,this.ticks))this.expeditionTravel(this.veinProbe);
        }else this.navigate(this.veinProbe);
        return;
      }
      if(this.veinProbe?.id===id){this.veinProbe=undefined;this.veinCenters.delete(id);}
      if(vid===169) {
        this.status='前往沙漠或海滩寻找可采沙块';
        this.expeditionTravel(sandSurveyGoal(g,b));return;
      }
      const e=evilProgression(g,b,id,this.ticks);
      if(e){
        this.status=e.status;
        if(e.kind==='prepare')this.prepare(e.itemId,e.quantity);
        if(e.kind==='travel') {
          if(e.surfaceExit)this.returnToSurface(x,y);
          else if(e.surface && Math.abs(e.goal.x-x)>3) this.travelSurface(x,y,Math.sign(e.goal.x-x));
          else this.expeditionTravel(e.goal);
        }
        if(e.kind==='combat' && !this.strike(e.enemy))this.expeditionTravel({x:Math.floor(e.enemy.cx/16),y:Math.floor(e.enemy.cy/16)});
        return;
      }
      if(vid===173 && this.nextScan!==this.ticks+45 && this.harvestSites.has(id) && !this.veinProbe){
        this.nextScan=0;return;
      }
      const water=this.liquidWork.step(g,b,vid,this.ticks,this.craftStep?.kind==='acquire' && this.craftStep.itemId===id ? this.craftStep.quantity : 1);
      if(water){
        this.status=water.message;
        if(water.kind==='need')this.prepare(VI_ID(water.item),water.quantity);
        if(water.kind==='move' &&
          (y<g.world.underworldLine && !this.hellforgeSurvey.atLavaCrossing(g,b,water.goal) ||
            !this.hellforgeSurvey.approach(g,b,water.goal,this.ticks)))
          this.expeditionTravel(water.goal);
        if(water.kind==='work')this.syncBag();
        if(water.kind==='search')this.fieldSearch(water.liquid==='lava'?-4:-5,
          this.liquidWork.surveyDepth(g,y,water.liquid),x,y);
        return;
      }
      const depth=surveyDepth(vid,g.world,0);
      if(depth!==undefined){
        this.status='勘探'+itemName(id)+'所在的地层';
        if(vid===3 && this.quarry?.id===id && this.quarry.lanes>=2){
          // CorruptionPass converts ordinary stone to Ebonstone or Crimstone.
          // Both sides of an exhausted shaft can belong to the same conversion.
          const region=companionRegion(g,b);
          if(region.zoneCorrupt || region.zoneCrimson){
            const origin=this.harvestSites.get(id)?.x??g.world.spawnX;
            this.stoneExitHeading||=Math.abs(origin-x)>24?Math.sign(origin-x):this.direction||1;
            if(x<=16 || x>=g.world.w-16)this.stoneExitHeading=x<=16?1:-1;
            this.status='离开邪恶地层寻找普通石块';
            if(!openSurface(g,b) || inNarrowSurfaceShaft(g,b))this.returnToSurface(x,y,this.stoneExitHeading);
            else this.travelSurface(x,y,this.stoneExitHeading);
            return;
          }
          if(this.stoneExitHeading){this.stoneExitHeading=0;this.quarry=undefined;}
        }
        const exhausted=vid===174 && this.liquidWork.workedOreBand(g,{x,y});
        if(vid===174 && (exhausted || this.rejectedTrees.size>=3 || (this.quarry?.lanes??0)>=2)){
          if(!exhausted && y>=g.world.h-145 && this.ticks%120<72){
            // Sample the exposed side and floor of the ash, advancing between
            // pick strokes. Each new face is revealed through a real block break.
            const face={x:x+(this.quarry?.dir??this.direction)*2,y:y+2};
            if(this.liquidWork.clearVeinCover(g,b,face,this.ticks)){this.status='在干燥灰烬中开探矿支路';return;}
          }
          const shaft=this.liquidWork.prospectAsh(g,b,this.ticks);
          if(shaft){
            this.status='从露出的灰烬地层下探狱石矿脉';this.expeditionTravel(shaft);return;
          }
          if(exhausted && this.quarry?.id===id && this.ticks>=this.nextOreBranch){
            const alternate=this.liquidWork.nextOreBranch(g,{x,y},this.quarry.dir);
            this.quarry.depth=alternate.y;this.quarry.dir=Math.sign(alternate.x-x)||this.quarry.dir;
            this.quarry.end=alternate.x;this.quarry.bypass=undefined;
            this.nextOreBranch=this.ticks+2400;
          }
        }
        this.fieldSearch(id,vid===174 || vid===173 ? depth : Math.max(depth,Math.min(y,g.world.rockLevel+90)),x,y);return;
      }
      const habitat=resourceHabitat(vid);
      if(!habitat && canHuntItem(id)){
        // A former obstructed chase says nothing about an eligible enemy in
        // the current biome. Consult the live drop/encounter planner again.
        this.hunt(id);return;
      }
      if(habitat && !canHuntItem(id)){
        const at=knownResourceSite(g,habitat,x,y,this.body);
        if(!habitat.includes('Underground')){
          if(x>g.world.w-50 || x<50)this.fieldHeading=x<50?1:-1;
          const heading=at && Math.abs(at.x-x)>12?Math.sign(at.x-x):this.fieldHeading;
          this.status='沿地表寻找'+habitatLabel(habitat)+'的'+itemName(id);
          this.travelSurface(x,y,heading);return;
        }
        if(at && Math.abs(at.x-x)+Math.abs(at.y-y)>24){this.expeditionTravel(at);return;}
        this.fieldSearch(id,g.world.rockLevel+10,x,y);return;
      }
    }
    if (!this.tree) {
      const depth=surveyDepth(ITEM_DEFS[id]?.vid ?? -1,g.world,this.surveyBands);
      if (depth!==undefined && !this.idleJob && (this.action==='obtain' || this.action==='craft')) {
        this.stairs.planDepth(Math.min(depth,g.world.h-1)-this.commandDepth);
      }
      if (depth!==undefined && this.deepestSurvey<depth && y>=this.deepestSurvey+4) {
        this.deepestSurvey=y; this.searchTicks=0;
      }
      // A trip to a station can put a worked vein outside the local survey.
      // Return to the last successful site once and look for exposed material there.
      const worked=this.harvestSites.get(id);
      if (worked && !this.rejectedMethods.has('mine:'+id)) {
        if (Math.abs(worked.x-x)+Math.abs(worked.y-y)>6 && this.searchTicks<1800) {
          this.searchTicks++;
          this.status='返回上次采到'+itemName(id)+'的位置';
          this.navigate(worked,worked.y>y+3); return;
        }
        if (this.nextScan===this.ticks+45) this.harvestSites.delete(id);
      }
      const preferHunt=depth===undefined || this.rejectedMethods.has('mine:'+id) || this.huntItem===id ||
        (this.action!=='mine' && this.nextScan===this.ticks+45 && !!this.knownHunt(id));
      if (preferHunt && canHuntItem(id) && !tree && this.action!=='mine' && !this.rejectedMethods.has('hunt:'+id)) { this.hunt(id); return; }
      if (++this.searchTicks>1800) {
        if(depth!==undefined && y>=depth-3 && this.surveyBands<3 && depth<g.world.h-36 &&
            !this.idleJob && (this.action==='obtain' || this.action==='craft')) {
          this.surveyBands++; this.searchTicks=0; this.nextScan=0;
          this.descentSince=0; this.bypassTreads=0; this.direction*=-1;
          this.trace.write('decision','探矿','执行器','当前矿道未见矿脉，换到下一层',{物品:itemName(id),已勘察深度:depth});
          return;
        }
        this.finish('附近没有找到可采集的'+itemName(id),true); return;
      }
      const tag=resourceHabitat(ITEM_DEFS[id]?.vid ?? -1);
      const site=tag && knownResourceSite(g,tag,x,y,this.body);
      const descend=(site ? site.y>y+3 : tag?.startsWith('Biomes.Underground') || (depth!==undefined && y<depth));
      if(depth!==undefined && !site && !this.idleJob && (this.action==='obtain' || this.action==='craft')) {
        // Walking into a rock face cannot reveal the next vein. Extend the
        // surveyed band by real pick hits and retain a walkable return floor.
        if(x<this.surveyLeft-4 || x>this.surveyRight+4) {
          this.surveyLeft=Math.min(this.surveyLeft,x); this.surveyRight=Math.max(this.surveyRight,x);
          if(this.surveyRight-this.surveyLeft<=200) this.searchTicks=0;
        }
        if(!descend || this.bypassTreads>0 || this.searchTicks>450 && !this.stairs.active) {
          this.stairs.planDepth(Math.max(0,depth-this.commandDepth)+75);
          const heading=[this.direction,-this.direction].find(dir=>canStartTread(g.world.store,{x,y},dir,0));
          if((this.stairs.active && this.stairs.grade===0) || (b.onGround && heading!==undefined)) {
            if(heading!==undefined && !this.stairs.active) {
              this.direction=heading;
              if(descend && this.bypassTreads===0) this.bypassTreads=3;
            }
            const step=this.stairs.step(g,b,this.ticks,this.direction,0);
            this.status=step.message; this.waypoint=null;
            if(step.brokeBlock) this.searchTicks=0;
            if(step.kind==='arrived') {this.nextScan=0;this.bypassTreads=Math.max(0,this.bypassTreads-1);}
            if(step.kind!=='blocked') return;
            if(!step.unsafeSite) {this.finish(step.message,true);return;}
          }
          this.bypassTreads=0;
        }
      }
      this.status='正在'+(tag?'寻找'+habitatLabel(tag)+'的':depth!==undefined && y<depth?'向地下寻找':'沿地形寻找')+itemName(id);
      const branch=this.surveyBranch;
      if (branch && this.ticks>=branch.until) this.rejectBranch();
      else if (branch) {
        if (x!==branch.stand.x || y!==branch.stand.y) {
          this.status='返回走过的落脚点，尝试另一条下行路线';
          this.navigate(branch.stand); return;
        }
        this.direction=branch.direction; this.continueDescent=true;
      }
      this.surveyBranch=undefined;
      // In a switchback, the next lower tread can lie opposite the initial
      // heading. Aim down the shaft; walking ten tiles sideways favours
      // climbing back out over taking an already excavated downward turn.
      const followShaft=descend && this.openedDescent && depth!==undefined &&
        depth<=g.world.rockLevel && !g.world.store.isPlatform(x,y+1);
      this.navigate(site || {x:x+this.direction*(followShaft?2:10),y:y+(followShaft?10:descend?6:0)},!!descend,!site);
      return;
    }
    this.beginSource(id,'mine');
    let goal=this.tree;
    if(tree && Math.abs(goal.x*16+8-b.cx)<=48 && Math.abs(goal.y*16+8-b.cy)>64){
      for(let row=goal.y-1;row>=goal.y-16 && this.isTree(goal.x,row);row--){
        if(Math.abs(row*16+8-b.cy)<=64 && canHitPoint(g.world.store,b.cx,b.cy,goal.x*16+8,row*16+8)){
          goal={x:goal.x,y:row};break;
        }
      }
    }
    // Aim from the actor's centre using the same reach as hitCompanionOre /
    // hitCompanionTree. The resource itself need not be a walkable foothold.
    const inReach=Math.abs(goal.x*16+8-b.cx)<=(tree?48:64) && Math.abs(goal.y*16+8-b.cy)<=64;
    if(id===VI_ID(174) && goal.y>g.world.underworldLine){
      let bank=safeHellstoneBank(g,b,goal,this.liquidWork.workedOreBand(g,{x,y}));
      if(bank===null && this.lavaMining.tryStart(g,b,goal,this.ticks)){
        this.lavaMining.step(g,b,this.ticks);
        this.status='趁黑曜石皮肤生效，沿浅滩靠近矿面';return;
      }
      if(bank===null && b.onGround)bank=buildHellstoneBank(g,b,goal)??null;
      if(bank!==undefined) {
        const ore=g.world.store.idx(goal.x,goal.y),stand=bank??goal,range=Math.abs(x-stand.x)+Math.abs(y-stand.y);
        if(this.miningBank?.ore!==ore || range<this.miningBank.range)
          this.miningBank={ore,range,since:this.ticks};
        else if(this.ticks-this.miningBank.since>480){
          this.rejectedTrees.add(ore);this.deferredVeins.set(ore,{x,y,bank:bank??undefined});this.miningBank=undefined;
          this.tree=null;this.damage=0;this.nextScan=0;return;
        }
        if(bank) {
          this.status='移到狱石上方的安全落脚点';
          if(bank.centerX!==undefined && x===bank.x && Math.abs(y-bank.y)<=1 && Math.abs(bank.centerX-b.cx)>1){
            b.inputX=Math.sign(bank.centerX-b.cx);return;
          }
          if(!descendToBank(g,b,bank) && !this.hellforgeSurvey.approach(g,b,bank,this.ticks))this.expeditionTravel(bank);
          return;
        }
        if(this.liquidWork.coolVein(g,b,goal,this.ticks)){this.status='用水冷却矿脉旁的岩浆';this.syncBag();return;}
        if(this.liquidWork.clearVeinCover(g,b,goal,this.ticks)){this.status='清理矿脉上方的覆盖块';return;}
      }
      if(bank===null && inReach){
        if(!b.onGround){this.status='落地后再选狱石采掘点';return;}
        const index=g.world.store.idx(goal.x,goal.y);
        this.rejectedTrees.add(index);this.deferredVeins.set(index,{x,y});
        this.tree=null;this.damage=0;this.nextScan=0;return;
      }
    }
    if (!inReach || tree && !b.onGround) {
      if(tree && this.staleSupply(id,this.tree,x,y)){
        const key=g.world.store.idx(this.tree.x,this.tree.y);
        this.rejectedTrees.add(key);this.deferredVeins.set(key,{x,y});
        this.tree=null;this.nextScan=0;this.damage=0;return;
      }
      this.status=tree ? '正在前往附近的树' : '前往采集'+itemName(id);
      if(!this.idleJob && this.sourcingMaterials)this.goToMaterial(goal,x,y);
      else this.navigate(goal,!tree && goal.y>y+2); return;
    }
    this.swingAtMaterial(id,goal,tree,x,y);
  }

  private swingAtMaterial(id:number,goal:Footing,tree:boolean,x:number,y:number){
    const b=this.body,g=this.game;
    if(this.action==='buildStructure' && !tree && !canQuarryBlock(g,b,goal.x,goal.y)){
      this.tree=null;this.nextScan=0;return;
    }
    // Mining a vein can take longer than a stair manoeuvre's deadline.
    // Resume navigation from the actual footing after the mining work.
    this.stairs.pause(); this.continueDescent=false; this.descentSince=0;
    const tool=bestTool(b.inv,tree ? 'axe' : 'pick');
    if (!tool) { this.finish(tree ? '缺少斧头':'缺少镐',true); return; }
    this.status=tree ? '正在砍树' : '正在挖掘'+itemName(id);
    this.waypoint=null; b.facing=goal.x>=x ? 1 : -1;
    if (!b.swingNet) b.swingNet={t:tool.speed,dur:tool.speed,item:tool.id,useStyle:1};
    if (this.swingTicks-->0) return;
    this.swingTicks=tool.speed-1;
    if(this.strikingAt?.x!==goal.x || this.strikingAt?.y!==goal.y){
      this.strikingAt={...goal};this.damage=0;
    }
    const before=g.entities.drops.length;
    const sheet=TILE_DEFS[g.world.store.get(goal.x,goal.y)]?.vanilla?.sheet;
    this.damage=tree ? g.hitCompanionTree(b,goal.x,goal.y,tool.power,this.damage)
      : g.hitCompanionOre(b,goal.x,goal.y,tool.power,this.damage);
    if (!this.damage && sheet===TILE_DEFS[g.world.store.get(goal.x,goal.y)]?.vanilla?.sheet) { this.finish('当前工具无法采集'+itemName(id),true); return; }
    if (this.damage>=100) {
      this.trace.write('local','采集动作','本地规划器','完成方块破坏',{物品:itemName(id),目标:goal,工具:itemName(tool.id),原版地块:sheet,新增掉落:g.entities.drops.length-before});
      this.markDrops(before,'mine',tree?'axe':'pick',sheet);
      const mined=g.entities.drops.slice(before).find((d):d is ItemDrop=>d instanceof ItemDrop && d.itemId===id);
      if (mined) {
        this.minedDrop={drop:mined,at:{...goal},until:this.ticks+300};
        if(!this.veinCenters.has(id))this.veinCenters.set(id,{x,y});
        this.searchTicks=0;
      }
      this.looseDrop=this.nearbyDrop(id);
      this.damage=0; this.tree=null; this.gatheringUntil=this.ticks+(tree?80:18);
    }
  }

  private goToMaterial(goal:Footing,x:number,y:number) {
    if(this.followLayerRoute(x,y,goal.y))return;
    if(y>=this.game.world.underworldLine && this.hellforgeSurvey.atLavaCrossing(this.game,this.body,goal) &&
      this.hellforgeSurvey.approach(this.game,this.body,goal,this.ticks))return;
    // An exposed face overhead can be approached on the floor. Digging
    // straight upward first leaves the actor jumping alongside the vein.
    if(Math.abs(goal.x-x)>3){
      if(Math.abs(goal.y-y)<=3 && this.body.onGround){
        const watch=this.materialTravel;
        if(!watch || goal.x!==watch.goal.x || goal.y!==watch.goal.y || Math.abs(x-watch.at.x)+Math.abs(y-watch.at.y)>2)
          this.materialTravel={goal:{...goal},at:{x,y},since:this.ticks};
        if(this.ticks-this.materialTravel!.since<150){this.navigate({x:goal.x,y});return;}
      }
      if(Math.abs(goal.y-y)<=12){this.expeditionTravel({x:goal.x,y});return;}
    }
    this.expeditionTravel(goal);
  }

  private rejectBranch() {
    const branch=this.surveyBranch;
    if(!branch) return;
    this.rejectedBranches.add([branch.stand.x,branch.stand.y,branch.direction].join(','));
    this.surveyBranch=undefined;
    this.waypoint=null; this.nextSearch=0;
  }

  private navigate(goal:Footing, allowDescent=false, prospecting=false) {
    const b=this.body, st=this.game.world.store;
    const x=Math.floor(b.cx/16), y=Math.floor((b.y+b.h-1)/16);
    if (prospecting && allowDescent && b.onGround) {
      const last=this.surveyTrail[this.surveyTrail.length-1];
      if (!last || last.x!==x || last.y!==y) {
        this.surveyTrail.push({x,y});
        if (this.surveyTrail.length>64) this.surveyTrail.shift();
      }
    }
    if (!this.stairs.active && b.onGround && (this.ticks>=this.nextSearch || this.waypoint?.x===x)) {
      this.nextSearch=this.ticks+12;
      this.waypoint=this.routes.lookup(st,{x,y},goal);
      if(this.ticks>=this.nextRouteTrace) {
        const source=this.waypoint?this.routes.source:'blocked';
        const key=[source,this.waypoint?Math.sign(this.waypoint.x-x):0,this.waypoint?Math.sign(this.waypoint.y-y):0].join('|');
        if(key!==this.lastRoute) {
          this.lastRoute=key;
          this.trace.write('local','地形寻路','移动执行',source==='memory'?'复用已验证的局部走法':source==='blocked'?'当前没有安全落脚点':'通过地形搜索选择落脚点',{
            起点:{x,y},目标:goal,下一步:this.waypoint,依据:source});
        }
        this.nextRouteTrace=this.ticks+60;
      }
    }
    if (allowDescent) {
      if (!this.descentSince || y>this.descentY) {this.descentSince=this.ticks;this.descentY=y;}
      // First follow an existing path. Flat travel without gaining depth
      // eventually permits a single switchback tread; survey again on landing.
      const stalled=this.ticks-this.descentSince;
      if (this.stairs.active || (b.onGround && (this.continueDescent || stalled>=90) &&
          (!this.waypoint || this.waypoint.y<=y || stalled>=180))) {
        const step=this.stairs.step(this.game,b,this.ticks,Math.sign(goal.x-x)||this.direction);
        this.status=step.message; this.waypoint=null;
        if(step.brokeBlock) {this.searchTicks=0;this.openedDescent=true;}
        if (step.kind==='blocked') {
          this.continueDescent=false; this.descentSince=this.ticks;
          if (prospecting && step.unsafeSite) {
            if([this.direction,-this.direction].some(dir=>canStartTread(st,{x,y},dir,0))) {
              this.bypassTreads=3;
              this.status='下方没有安全落脚点，尝试从侧面开路';
              return;
            }
            // Backtrack to a visited foothold with solid support for a new
            // branch. A blocked pocket can have no forward walking exit.
            const reverse=-this.direction;
            const stand=this.surveyTrail.slice().reverse().find(p=>
              !this.rejectedBranches.has([p.x,p.y,reverse].join(',')) && canStartTread(st,p,reverse));
            if (stand) this.surveyBranch={stand,direction:reverse,until:this.ticks+600};
            this.status='此处不宜开挖，沿地形寻找其他入口';
            this.nextSearch=0;
          } else if(this.tree && step.unsafeSite) {
            this.rejectedTrees.add(st.idx(this.tree.x,this.tree.y));
            this.tree=null;this.damage=0;this.nextScan=0;
          } else if(step.unsafeSite && !this.idleJob && (this.action==='obtain'||this.action==='craft')){
            this.stairs.pause();this.nextSearch=0;
            this.expeditionTravel(goal);this.status='当前台阶不宜开挖，换安全路线继续委托';
          } else this.finish(step.message,true);
        }
        if (step.kind==='arrived') {this.continueDescent=true;this.nextScan=this.nextSearch=this.descentSince=0;this.blocked=0;}
        return;
      }
    } else {this.descentSince=0;this.continueDescent=false;this.stairs.pause();}
    if (b.onGround && goal.y<y-2 && this.ticks>=this.climbAfter && !this.idleJob &&
        (this.action==='obtain' || this.action==='craft') && (!this.waypoint || this.blocked>=2)) {
      this.climbAfter=this.ticks+45;
      const site=climbPlatformSites(st,{x,y},goal).find(s=>this.game.canPlaceCompanionPlatform?.(b,s.x,s.y));
      if(site) {
        const platform=VI_ID(94);
        if(!b.inv.countOf(platform) && stepCompanionCraft(this.game,b,platform,1).kind==='progress') this.syncBag();
        if(this.game.placeCompanionPlatform(b,site.x,site.y)) {
          this.syncBag(); this.nextSearch=0; this.blocked=0;
          this.trace.write('local','地形寻路','移动执行','搭设返程平台',{地点:site});
          this.waypoint={x:site.x,y:site.y-1};
        }
      }
    }
    if (this.waypoint) {
      const delta=this.waypoint.x*16+8-b.cx;
      b.inputX=Math.abs(delta)>3 ? Math.sign(delta) : 0;
      b.inputDown=this.waypoint.y>y && st.isPlatform(x,y+1);
      b.inputJump=!b.inputDown && (this.waypoint.y<y || Math.abs(this.waypoint.x-x)>1 || b.jumpHold>0);
    }
    if (this.ticks%60!==0) return;
    this.blocked=Math.abs(b.cx-this.previousX)<5 && Math.abs(b.cy-this.previousY)<5 ? this.blocked+1 : 0;
    this.previousX=b.cx; this.previousY=b.cy;
    if (this.blocked<3) return;
    this.blocked=0; this.routes.invalidate();
    if(this.surveyBranch) {this.rejectBranch();return;}
    if (prospecting) {
      this.direction*=-1; this.waypoint=null; this.nextSearch=0;
      this.continueDescent=false; this.descentSince=this.ticks;
      this.status='这边没有通路，换个方向寻找入口'; return;
    }
    if(this.stationSite && this.craftStep?.kind==='place') {
      this.rejectedSites.add(st.idx(this.stationSite.origin.x,this.stationSite.origin.y));
      this.stationSite=undefined;this.nextCraft=0;this.waypoint=null;return;
    }
    if (this.risk==='撤退') { this.direction*=-1; return; }
    if (this.huntItem!==undefined && this.huntRetries++<5) {
      invalidateHuntGoal(this.game,b); this.waypoint=null; return;
    }
    if (this.tree && this.rejectedTrees.size<4) {
      this.rejectedTrees.add(st.idx(this.tree.x,this.tree.y)); this.tree=this.waypoint=null;
      this.damage=this.searchTicks=0;
    } else this.finish('前方没有可安全通行的路线',true);
  }

  private strike(enemy:Enemy) {
    const b=this.body;
    if((enemy.wormNext || enemy.wormFollow) && (this.action==='obtain' || this.action==='craft') &&
      strongestFieldBow(b.inv) && !b.inv.countOf(VI_ID(51)) && b.inv.countOf(VI_ID(40))>=10 && b.inv.countOf(VI_ID(75))){
      const protectedItems=this.requiredSupplies();
      if(![40,51,75].some(vid=>protectedItems.has(VI_ID(vid))) &&
        stepCompanionCraft(this.game,b,VI_ID(51),10,()=>false,true).kind==='progress'){
        this.syncBag();
        this.trace.write('decision','战斗观察','配方规划器','用随身材料制作穿透箭对付连续节段',{敌怪:enemy.def.name});
      }
    }
    if (shootCompanionRanged(this.game,b,enemy,this.ticks)){
      // Keep a short firing distance as ordinary contact enemies approach.
      // Waiting motionless through the bow's use time lets them keep hitting.
      const dx=b.cx-enemy.cx,dy=b.cy-enemy.cy,st=this.game.world.store;
      if(Math.abs(dx)<100+enemy.w/2 && Math.abs(dy)<56+enemy.h/2){
        const dir=Math.sign(dx) || -b.facing;
        const tx=Math.floor((b.cx+dir*(b.w/2+12))/16),y=Math.floor((b.y+b.h-.01)/16);
        let landing=false;
        for(let row=y;row<=y+5 && st.inBounds(tx,row);row++){
          const i=st.idx(tx,row);
          if(st.liquid[i] && st.liquidType[i]!==LIQUID_TYPE.WATER)break;
          if(st.isSolid(tx,row) || st.isPlatform(tx,row)){landing=true;break;}
        }
        if(landing && !st.isSolid(tx,y-2) && !st.isSolid(tx,y-3)){
          b.inputX=dir;b.inputJump=b.onGround && (st.isSolid(tx,y) || Math.abs(dx)<36);
        }
      }
      return true;
    }
    if (enemy.dead || enemy.def.friendly || enemy.dontTakeDamage ||
        Math.abs(b.cx-enemy.cx)>36+enemy.w/2 || Math.abs(b.cy-enemy.cy)>24+enemy.h/2 ||
        !canHitLinePoint(this.game.world.store,b.cx,b.cy,enemy.cx,enemy.cy)) return false;
    const w=bestTool(b.inv,'weapon',this.preferredWeapon);
    if (!w) return false;
    this.status='正在迎击'+enemy.def.name;
    if (this.ticks>=this.attackReady) {
      b.facing=enemy.cx>=b.cx ? 1 : -1;
      b.swingNet={t:w.speed,dur:w.speed,item:w.id,useStyle:1};
      const before=this.game.entities.drops.length;
      enemy.hurt(Math.max(1,Math.round(w.power*b.damageMult('melee'))),b.facing*w.knockback,0,this.game,b.meleeArmorPen);
      if (enemy.dead) {
        this.markDrops(before,'hunt',undefined,enemy.vanillaId ?? undefined);
        noteHuntKill(this.game,enemy,before,this.huntItem,this.body);
      }
      this.attackReady=this.ticks+w.speed;
    }
    return true;
  }

  private recoveryPotionContext():RecoveryPotionContext {
    const order=this.save.command;
    return {combat:!!this.threat && !this.threat.dead,
      order:order && this.item!==undefined && ['craft','obtain','deliver','mine','pickup','hunt'].includes(order.kind)
        ?{itemId:this.item,quantity:Math.max(0,this.targetWood-this.delivered)}:undefined,
      wanted:this.preparation?.reserved??this.craftStep?.wanted};
  }

  private heal(requested?:number) {
    if (this.ticks<this.healReady || this.body.buffs.healBlocked) return 0;
    const context=this.recoveryPotionContext();
    const result=consumeHeal(this.body,requested,id=>recoveryPotionReserve(this.body,id,context));
    if (!result) return 0;
    if (itemFuncOfVid(result.vid)?.potion) {
      this.healReady=this.ticks+this.game.applyPotionSickness(result.vid,this.body);
    }
    this.syncBag();
    return result.gain;
  }

  private rearmAtWorkshop=false;
  private nextGearAttempt=0;
  private protectExpedition() {
    const g=this.game,b=this.body;
    if(!this.item || (this.action!=='obtain' && this.action!=='craft'))return;
    for(const s of b.inv.slots){
      if(!s || s.id===this.item || s.id===this.preparation?.id)continue;
      const stats=statOfInternal(s.id),slot=armorSlotIndexOfInternal(s.id);
      if(!stats?.def || slot<0 && (!isFunctionalAccessory(s.id) || b.inv.armor.some(a=>a?.id===s.id)))continue;
      const worn=slot>=0?b.inv.armor[slot]:undefined;
      if((worn?(statOfInternal(worn.id)?.def??0):0)>=stats.def)continue;
      if(equipFromBag(b,s.id)){this.syncBag();return;}
    }
    if(this.ticks<this.nextGearAttempt || !this.save.combatLosses || b.inv.countOf(this.item))return;
    const reserve=new Set(this.craftStep?.wanted?.map(([id])=>id));
    reserve.add(this.item);
    const knownWorkshop=this.rearmAtWorkshop && this.stations.has(16) && this.stations.has(17);
    const strongerBow=!this.preparation && knownWorkshop && affordableOreBow(b,this.item);
    const wooden=affordableWoodBow(g,b,reserve,stockOfArrows(b)?0:1);
    if(wooden && (!strongerBow || fieldBowPower(ITEM_DEFS[wooden].vid!)>=fieldBowPower(ITEM_DEFS[strongerBow].vid!)) &&
      stepCompanionCraft(g,b,wooden,1,()=>false,true).kind==='progress'){
      this.syncBag();this.nextCraft=0;this.craftStep=undefined;
      this.trace.write('decision','生存规则','本地规划器','在工作台用携带的木材升级弓',{物品:itemName(wooden)});
      return;
    }
    if(this.preparation)return;
    if(strongerBow){
      this.trace.write('decision','生存规则','本地规划器','返回已知工位，用挖到的金属升级弓',{物品:itemName(strongerBow)});
      this.prepare(strongerBow,1,'optional');return;
    }
    if(b.defense>=16){this.rearmAtWorkshop=false;return;}
    const armor=affordableFieldArmor(g,b,this.item,knownWorkshop || !!this.searchItem &&
      surveyDepth(ITEM_DEFS[this.searchItem]?.vid??-1,g.world,0)!==undefined,reserve,knownWorkshop);
    if(armor){
      this.trace.write('decision','生存规则','背包','使用现有材料补强探险护甲',{物品:itemName(armor),防御:b.defense});
      this.prepare(armor,1,'optional');
    }else this.rearmAtWorkshop=false;
  }

  private resting=false;
  private leavingLava=false;
  private vitalitySite?:{x:number;y:number;since:number};
  private vitalityRetry=0;
  private gatherNearbyVitality(x:number,y:number){
    const b=this.body,g=this.game;
    if(b.baseMaxHp>=400 || !this.save.combatLosses || !this.item ||
      b.inv.countOf(this.item) || this.item===VI_ID(29) ||
      (this.action!=='obtain' && this.action!=='craft'))return false;
    if(b.inv.countOf(VI_ID(29)) && g.useCompanionCarriedLifeCrystal(b)){
      this.status='使用自己背包里的生命水晶';
      this.trace.write('local','生存规则','背包','使用生命水晶',{基础生命上限:b.baseMaxHp});
      this.save.baseMaxHp=b.baseMaxHp;
      this.syncBag();return true;
    }
    if(y<=g.world.groundLevel || this.ticks<this.vitalityRetry)return false;
    const seen=this.stations.get(12);
    if(!seen || Math.abs(seen.x-x)+Math.abs(seen.y-y)>26)return false;
    if(!this.vitalitySite || this.vitalitySite.x!==seen.x || this.vitalitySite.y!==seen.y)
      this.vitalitySite={...seen,since:this.ticks};
    if(this.ticks-this.vitalitySite.since>480){
      this.vitalitySite=undefined;this.vitalityRetry=this.ticks+1800;return false;
    }
    if(g.useCompanionLifeCrystal(b,seen.x,seen.y)){
      this.status='吸收了亲自发现的生命水晶';
      this.trace.write('local','生存规则','探险','吸收生命水晶',{位置:seen,基础生命上限:b.baseMaxHp});
      this.save.baseMaxHp=b.baseMaxHp;
      this.stations.delete(12);this.vitalitySite=undefined;this.syncBag();return true;
    }
    this.status='前往附近发现的生命水晶';this.goToMaterial(seen,x,y);return true;
  }
  private survival() {
    const b=this.body, g=this.game, state=this.save;
    if (this.recover>0 || b.hp<=0) {
      this.lavaMining.clear();
      if (!this.recover) this.recover=600;
      this.recover--; state.recover=this.recover;
      this.risk='休养'; this.status='倒地休养，'+Math.ceil(this.recover/60)+' 秒后返回';
      if (!this.recover) {
        b.x=g.player.x; b.y=g.player.y; b.hp=b.maxHp; b.vx=b.vy=0;
        b.buffs.remove(BuffType.OnFire);b.lavaImmuneTicks=b.equipStats.lavaMax;
        this.rearmAtWorkshop=true;this.leavingLava=this.resting=false;
        this.hurtTick=this.ticks; this.threat=undefined; this.nextSearch=0; this.syncBag();
        if(this.item && !this.preparation && !b.inv.countOf(this.item) &&
          (this.action==='obtain' || this.action==='craft') && this.searchItem &&
          surveyDepth(ITEM_DEFS[this.searchItem]?.vid??-1,g.world,0)!==undefined &&
          this.ticks>=this.nextGearAttempt && strongestFieldBow(b.inv) && stockOfArrows(b)<20){
          this.trace.write('decision','生存规则','本地规划器','返回矿区前补充已经耗尽的远程弹药',{目标:itemName(this.searchItem)});
          this.prepare(VI_ID(40),125-stockOfArrows(b)+b.inv.countOf(VI_ID(40)),'optional');
        }
      }
      return true;
    }
    if (this.ticks%8===1) {
      this.threat=undefined;
      let best=180;
      for (const e of (g.entities.enemies ?? []) as Enemy[]) {
        const score=visibleHostileDistance(g,b,e,best);
        if (score<best) {best=score;this.threat=e;}
      }
    }
    const e=this.threat;
    if (e && !e.dead && b.iframes<=0 && this.ticks-this.hurtTick>=55 && Math.abs(e.cx-b.cx)<(e.w+b.w)/2 &&
        Math.abs(e.cy-b.cy)<(e.h+b.h)/2) {
      b.hp=Math.max(0,b.hp-b.damagePreview(e.def.damage)); this.hurtTick=this.ticks; state.hp=b.hp;
      b.lifeRegenTime=0;
      if (!b.hp) {
        this.lethalContact=e;
        const undergroundLoss=!this.idleJob && (this.action==='obtain'||this.action==='craft') && b.cy/16>=g.world.rockLevel;
        if(undergroundLoss || (g.entities.enemies as Enemy[]).some(foe=>!foe.dead && (foe.def.boss || [13,14,15,266,267].includes(foe.vanillaId??-1)) &&
             Math.abs(foe.cx-b.cx)+Math.abs(foe.cy-b.cy)<1200))state.combatLosses=(state.combatLosses??0)+1;
        this.recover=600; state.recover=this.recover; this.status='倒地休养'; return true; }
    }
    if((b.inLava || this.leavingLava && !b.onGround) && !this.lavaMining.allowsExposure(g,b)){
      this.lavaMining.clear();
      this.leavingLava=true;this.resting=false;this.risk='撤退';
      if(b.hp<b.maxHp*.55)this.heal();
      this.status='脱离岩浆，寻找干燥的落脚处';
      this.expedition.step(g,b,{x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-1)/16)-3},this.ticks);
      return true;
    }
    this.leavingLava=false;
    const handleBoss=()=>{
      if(this.action!=='craft' && this.action!=='obtain' && this.action!=='hunt')return false;
      const tactic=fightEvilBoss(g,b,this.ticks,()=>{
        if(this.action==='hunt' || this.item===undefined)return false;
        const completed=b.inv.countOf(this.item)>=this.targetWood-this.delivered;
        if(!completed && !carriesEvilRecipe(b,this.craftStep?.wanted??[]))return false;
        const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-.01)/16);
        const home={x:Math.floor(g.player.cx/16),y:Math.floor((g.player.y+g.player.h-.01)/16)};
        if(Math.hypot(b.cx-g.player.cx,b.cy-g.player.cy)<80){
          if(completed){this.deliver(this.item,this.targetWood,home);return true;}
          return false;
        }
        if(openSurface(g,b) && Math.abs(home.x-x)>5)this.travelSurface(x,y,Math.sign(home.x-x));
        else this.returnFromField(home);
        return true;
      });
      if(!tactic)return false;
      if(this.outcome==='done')return true;
      this.risk='警戒';this.status=tactic;return true;
    };
    if (!e || e.dead) {
      if(handleBoss())return true;
      this.risk='平静';
      if(b.hp<b.maxHp*.55 && this.ticks%30===0)this.heal();
      if(this.action==='obtain' || this.action==='craft'){
        const st=g.world.store,i=st.idx(Math.floor(b.cx/16),Math.floor((b.y+b.h-1)/16));
        if(b.hp<b.maxHp*.42 && b.onGround && !st.liquid[i])this.resting=true;
        if(b.hp>=b.maxHp*.72 || !b.onGround || st.liquid[i])this.resting=false;
        if(this.resting){this.status='在安全落脚处休整，恢复后继续委托';return true;}
      }
      return false;
    }
    if (b.hp<b.maxHp*.55) this.heal();
    if(handleBoss())return true;
    if (b.hp<Math.max(b.maxHp*.3,b.damagePreview(e.def.damage)*2)) {
      this.risk='撤退'; this.status='受伤，先退到安全位置';
      shootCompanionRanged(g,b,e,this.ticks);
      this.navigate({x:Math.floor(b.cx/16)+(b.cx<e.cx?-10:10),y:Math.floor((b.y+b.h-1)/16)});
      return true;
    }
    this.risk='警戒';
    // A builder facing a distant hostile can keep working from cover. Contact
    // and emergency retreat above still take priority over the commission.
    if(this.action==='buildStructure' && this.outcome==='running' &&
      Math.abs(e.cx-b.cx)>(b.w+e.w)/2+24)return false;
    return this.strike(e);
  }

  private recoverableOrder() {
    if(this.action==='place')return this.outcome==='running' && this.item!==undefined &&
      vanillaItemCreateTile(ITEM_DEFS[this.item]?.vid??-1)===4 && this.body.inv.countOf(this.item)===0;
    return !this.idleJob && this.outcome==='running' && ['obtain','craft','mine','hunt','pickup','deliver','gather'].includes(this.action) &&
      (this.item!==undefined || this.action==='gather' || this.action==='deliver');
  }

  private observeRecovery() {
    const b=this.body,w=this.game.world,d=this.craftStep;
    const product=this.item??WOOD, carrying=b.inv.countOf(product)>=this.targetWood-this.delivered;
    const focus=d?.kind==='acquire' && !carrying?d.itemId:product;
    const x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
    const s:RecoverySample={x,y,focus,stock:b.inv.countOf(focus),product:b.inv.countOf(product),delivered:this.delivered,
      losses:this.save.recoveryDeaths??0,area:y>=w.underworldLine?'underworld':y>=w.rockLevel?'cavern':y>w.groundLevel?'underground':'surface',
      hazard:b.inLava?'lava':b.inWater?'water':this.threat && !this.threat.dead?'hostile':'clear',
      phase:carrying && ['obtain','craft','deliver'].includes(this.action)?'deliver':d?.kind??this.action};
    this.recovery.observe(s,this.ticks,id=>b.inv.countOf(id),obstacle=>{
      const inspection=this.inspection();
      this.recoveryOptions=this.availableRecoveries(focus,x,y);
      return {goal:inspection.goal,obstacle,observation:{position:[x,y],phase:s.phase,area:s.area,hazard:s.hazard,
        hp:b.hp,maxHp:b.maxHp,losses:s.losses,work:inspection.currentStep,status:this.status,needed:itemName(focus),
        loadout:combatLoadout(b,this.preferredWeapon),visibleHostiles:visibleHostiles(this.game,b),recentDefeats:this.save.defeats??[],
        stock:s.stock,destination:this.recoveryDestination(focus,x,y),requirements:inspection.requirements.slice(0,7),terrain:this.observation().terrain,
        workSites:this.harvestMemory.observations(ITEM_DEFS[focus].key,this.recovery.observedSites(focus)),
        bag:this.bag().slice(0,55).map(i=>[i.name,i.quantity])},
        options:this.recoveryOptions.map(({id,description,scope})=>({id,description,scope})),attempts:[]};
    },id=>this.recoveryOptions.some(o=>o.id===id && o.valid()));
  }

  private resurveyAfterFailure(){
    this.direction*=-1;this.nextScan=this.nextCraft=this.nextDirectCheck=this.stationScanAfter=0;
    this.quarry=undefined;this.tree=this.waypoint=null;this.expedition.reset();this.routes.invalidate();
  }

  private recoveryDestination(focus:number,x:number,y:number):Footing|undefined {
    const b=this.body,w=this.game.world,d=this.craftStep;
    if(this.action==='deliver' || this.item!==undefined && b.inv.countOf(this.item)>=this.targetWood-this.delivered &&
       (this.action==='craft' || this.action==='obtain'))return {x:Math.floor(this.game.player.cx/16),y:Math.floor((this.game.player.y+this.game.player.h-1)/16)};
    const recent=this.workDestination;
    const destination=recent && recent.command===this.save.command &&
      recent.phase===(d?.kind??this.action) && recent.focus===focus && recent.until>=this.ticks ? recent.goal:undefined;
    if(destination && Math.abs(destination.y-y)>8)return destination;
    if(d?.kind==='station')return this.stations.get(d.tile)??destination;
    const depth=surveyDepth(ITEM_DEFS[focus]?.vid??-1,w,0);
    if(depth!==undefined && y<depth-8 && ['acquire','mine','obtain'].includes(d?.kind??this.action))return {x,y:depth};
    return destination;
  }

  private prepareForRecovery(id:number,quantity:number,completed:()=>boolean,evidence:string):RecoveryExecution {
    const wanted=this.recoveryPotionContext().wanted??[];
    this.prepare(id,quantity,'optional',wanted.map(([item,n])=>[item,n]));
    const job=this.preparation;
    return {cancel:()=>{
      if(this.preparation===job)this.deferPreparation();
    },inspect:()=>{
      if(this.preparation!==job)return completed()?{kind:'complete',evidence}:{kind:'failed'};
      const d=this.craftStep,b=this.body;
      if(d?.kind==='station'){
        const site=this.stations.get(d.tile);
        if(site)return {kind:'running',stage:'station:'+d.tile,remaining:Math.ceil(Math.abs(b.cx/16-site.x)+Math.abs((b.y+b.h)/16-site.y))};
      }
      if(d?.kind==='acquire')return {kind:'running',stage:'item:'+d.itemId,remaining:d.quantity};
      return {kind:'running',stage:d?.kind??'prepare',remaining:Math.max(0,quantity-b.inv.countOf(id))};
    }};
  }

  private cancelRecoveryPreparation(){
    this.preparation=undefined;this.craftStep=undefined;this.nextCraft=0;
    const command=this.save.command;
    if(command)delete command.supplies;
  }

  private canDeferPreparation(){
    const job=this.preparation;
    return !!job && job.optional!==false && job.id!==this.item;
  }
  private deferPreparation(){
    this.cancelRecoveryPreparation();
    this.rearmAtWorkshop=false;this.nextGearAttempt=this.ticks+7200;
    this.status='暂缓备用物资，继续玩家委托';
  }

  private availableRecoveries(focus:number,x:number,y:number):RecoveryMove[] {
    const b=this.body,g=this.game,st=g.world.store,options:RecoveryMove[]=[];
    if(this.canDeferPreparation()){
      const job=this.preparation!;
      const valid=()=>this.preparation===job && this.canDeferPreparation();
      const description=job.optional===undefined?'回到原委托，重新核实旧存档中'+itemName(job.id)+'的用途':
        '暂缓受阻的备用'+itemName(job.id)+'，使用现有装备继续玩家的原委托';
      options.push({id:'resume-primary-order',scope:'actor',description,
        valid,step:()=>{if(!valid())return 'unavailable';this.deferPreparation();return 'done';}});
    }
    const move=(id:string,description:string,to:Footing,valid:()=>boolean)=>{
      options.push({id,description,valid,step:()=>{
        if(!valid())return 'unavailable';
        const dx=Math.abs(b.cx/16-to.x-.5),dy=Math.abs((b.y+b.h-1)/16-to.y);
        if(dx<=2 && dy<=3)return 'done';
        this.status=description;this.expeditionTravel(to);return {stage:'approach',remaining:Math.ceil(dx+dy)};
      }});
    };
    const destination=this.recoveryDestination(focus,x,y);
    const vertical=destination && Math.abs(destination.y-y)>8?Math.sign(destination.y-y):0;
    if(destination && vertical){
      const opening=visibleVerticalPassage(g.world,b,destination);
      if(opening)move(vertical>0?'descend-opening':'ascend-opening',
        '进入现已看见的纵向通道，朝目标高度 '+destination.y+' 前进',opening,
        ()=>!!visibleVerticalPassage(g.world,b,destination,p=>Math.abs(p.x-opening.x)<=2 && Math.abs(p.y-opening.y)<=5));
    }
    // Scout only dry, supported ground seen from this position. The far side
    // of a wall is not evidence of an exit.
    const visibleBank=(tx:number,ty:number)=>{
      if(!st.inBounds(tx,ty-3)||!st.inBounds(tx,ty+1)||!(st.isSolid(tx,ty+1)||st.isPlatform(tx,ty+1)))return false;
      return [tx-1,tx,tx+1].every(col=>st.inBounds(col,ty) && [0,1,2].every(h=>
        !st.isSolid(col,ty-h) && !st.liquid[st.idx(col,ty-h)])) &&
        canHitPoint(st,b.cx,b.cy,tx*16+8,ty*16-8);
    };
    for(const dir of [-1,1]){
      let bank:Footing|undefined;
      for(let distance=20;distance>=5 && !bank;distance--)for(let offset=0;offset<=6 && !bank;offset++){
        for(const dy of offset?[offset,-offset]:[0]){
          const tx=x+dir*distance,ty=y+dy;
          if(visibleBank(tx,ty)){bank={x:tx,y:ty};break;}
        }
      }
      if(bank){
        const at=bank;
        move(dir<0?'survey-left':'survey-right','向'+(dir<0?'左':'右')+'勘察已看见的干燥落脚处（'+at.x+'，'+at.y+'），再搜索目标',at,
          ()=>visibleBank(at.x,at.y));
        if(destination && vertical){
          let second=false;
          const below={x:at.x,y:at.y+vertical*Math.min(18,Math.abs(destination.y-at.y))};
          const id=(dir<0?'via-left-':'via-right-')+(vertical>0?'down':'up');
          const label='先走到'+(dir<0?'左':'右')+'侧可见落脚点，再从那里向'+(vertical>0?'下':'上')+'另开通道，前往目标高度 '+destination.y;
          options.push({id,description:label,valid:()=>visibleBank(at.x,at.y),step:()=>{
            const px=Math.floor(b.cx/16),py=Math.floor((b.y+b.h-1)/16);
            if(!second){
              if(!visibleBank(at.x,at.y))return 'unavailable';
              second=Math.abs(px-at.x)<=2 && Math.abs(py-at.y)<=3;
            }
            if(second && (py-below.y)*vertical>=-2)return 'done';
            this.status=label;
            const waypoint=second?below:at;
            this.expeditionTravel(waypoint);return {stage:second?'branch':'approach',remaining:Math.abs(px-waypoint.x)+Math.abs(py-waypoint.y)};
          }});
        }

      }
    }
    // Revisit a witnessed source or an actually traversed junction when the
    // view ahead contains only rock. No world-wide resource query is needed.
    const distance=(p:Footing)=>Math.abs(p.x-x)+Math.abs(p.y-y);
    if(['mine','gather','craft','obtain'].includes(this.action)){
      const faces=[...(this.faces.get(focus)?.values()??[])].filter(p=>distance(p)>4 && distance(p)<=96 &&
        !this.rejectedTrees.has(st.idx(p.x,p.y)));
      const receipts=this.harvestMemory.recent(ITEM_DEFS[focus].key);
      const known=faces.filter(p=>this.inCurrentDistrict(focus,p)).sort((a,z)=>distance(a)-distance(z))[0]
        ??receipts.slice().reverse().find(p=>distance(p)>4 && this.inCurrentDistrict(focus,p))??this.harvestSites.get(focus);
      if(known && distance(known)>4){
        const inspect=()=>b.hp>0 && this.inCurrentDistrict(focus,known);
        move('revisit-source','从另一个方向重新接近曾亲眼发现的'+itemName(focus)+'产地（'+known.x+'，'+known.y+'）',known,inspect);
      }
      const oreLayer=surveyDepth(ITEM_DEFS[focus]?.vid??-1,g.world,0);
      if(oreLayer!==undefined && !this.preparation && bestTool(b.inv,'pick')){
        const sites=this.recovery.observedSites(focus).filter(p=>p.y>=oreLayer-40);
        const worked=this.harvestSites.get(focus);
        const repeated=sites.filter(p=>!p.ok).length>=2 || sites.length>0 && (this.save.recoveryDeaths??0)>=2;
        const pending=this.districtTrip?.plan.itemId===focus?this.districtTrip:undefined;
        if(repeated || pending){
          const history=[...sites,...receipts.filter(p=>p.y>=oreLayer-40).map(p=>({itemId:focus,x:p.x,y:p.y}))];
          if(worked && worked.y>=oreLayer-40)history.push({itemId:focus,...worked});
          const depth=Math.max(oreLayer,Math.min(st.h-12,history[history.length-1]?.y??oreLayer));
          const plans=miningDistrictOptions(g,b,focus,depth,history,repeated).filter(p=>p.id!==pending?.plan.id);
          if(pending)plans.unshift(pending.plan);
          for(const plan of plans){
            const route=plan===pending?.plan?pending:new MiningDistrictTravel(plan);
            const valid=()=>b.hp>0 && !!bestTool(b.inv,'pick') && !this.preparation;
            options.push({id:plan.id,description:plan.description+'原采区曾多次无收获或倒地。',scope:'actor',valid,step:()=>{
              if(!valid())return 'unavailable';
              if(this.districtTrip!==route){
                this.districtTrip=route;
                const command=this.save.command;
                if(command)command.miningTrip={item:ITEM_DEFS[focus].key,origin:plan.origin,destination:plan.destination,progress:route.state,
                  ...(plan.id==='explore-deeper-mineral-band'?{deeper:true}:{})};
              }
              const cx=Math.floor(b.cx/16),cy=Math.floor((b.y+b.h-1)/16);
              const step=route.step(g,b,this.ticks,{travel:p=>this.expeditionTravel(p),surface:dir=>this.travelSurface(cx,cy,dir)});
              if('kind' in step){this.setMineralDistrict(focus,step.site);return 'done';}
              if(this.ticks%45===0 && harvestedInDestination(plan,focus,{x:cx,y:cy})){
                const exposed=this.findMaterial(focus,cx,cy);
                if(exposed && harvestedInDestination(plan,focus,exposed)){this.setMineralDistrict(focus,{x:cx,y:cy});this.tree=exposed;return 'done';}
              }
              this.status=plan.description;
              const waypoint=step.stage==='descend'?route.state.shaftX:route.state.crossingY;
              return {stage:step.stage+':'+waypoint,remaining:step.remaining,
                arrived:()=>harvestedInDestination(plan,focus,{x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-1)/16)}) ||
                  this.districtTrip!==route && !!this.mineralDistrict && harvestedInDestination(plan,this.mineralDistrict.itemId,this.mineralDistrict.site)};
            }});
          }
        }
      }
      if(oreLayer!==undefined && y>=oreLayer-25 && bestTool(b.inv,'pick')){
        for(const dir of [-1,1]){
          const id=dir<0?'prospect-left':'prospect-right';
          // Prior failures expand the next survey within the resource's
          // natural depth band. Nothing behind the exposed walls is inspected.
          const misses=this.recovery.history.filter(row=>!row.ok && row.id===id).length;
          const reach=24+Math.min(misses,4)*12;
          const to={x:Math.max(5,Math.min(st.w-6,x+dir*reach)),
            y:Math.max(oreLayer,Math.min(st.h-14,y+6+Math.min(misses,4)*3))};
          if(Math.abs(to.x-x)<12)continue;
          move(id,'在'+itemName(focus)+'可能生成的深度，向'+(dir<0?'左':'右')+'下方另开探矿支路，使用携带的镐和垫脚材料',to,
            ()=>!!bestTool(b.inv,'pick') && b.hp>0 && !b.inLava);
        }
      }
      if(b.onGround && bestTool(b.inv,'pick')){
        for(const dir of [-1,1]){
          if(!canStartTread(st,{x,y},dir,0))continue;
          const dig=new StairExcavation();
          const valid=()=>dig.active || b.onGround && canStartTread(st,
            {x:Math.floor(b.cx/16),y:Math.floor((b.y+b.h-1)/16)},dir,0);
          options.push({id:dir<0?'cut-left':'cut-right',description:'用现有镐向'+(dir<0?'左':'右')+'开一段可返回的短通道，检查新露出的资源',
            valid,step:()=>{
              if(!valid())return 'unavailable';
              const result=dig.step(g,b,this.ticks,dir,0);this.status=result.message;
              return result.kind==='working'?'acting':result.kind==='arrived'?'done':'unavailable';
            }});
        }
      }
    }
    const previous=this.travelTrails.state.recent.slice().reverse().find(p=>distance(p)>=10 && distance(p)<=25 &&
      (st.isSolid(p.x,p.y+1)||st.isPlatform(p.x,p.y+1)) && !st.liquid[st.idx(p.x,p.y)]);
    if(previous)move('backtrack','沿亲自走过的路线退到一个有支撑的落脚处，再从那里改道',previous,
      ()=>!st.liquid[st.idx(previous.x,previous.y)] && (st.isSolid(previous.x,previous.y+1)||st.isPlatform(previous.x,previous.y+1)));
    const drop=this.nearbyDrop(focus);
    if(drop)move('approach-drop','靠近实际可见的'+itemName(focus)+'掉落物',{x:Math.floor(drop.cx/16),y:Math.floor(drop.cy/16)},()=>!drop.dead && drop.stack>0);
    const d=this.craftStep;
    if(d?.kind==='station'){
      const site=this.stations.get(d.tile);
      if(site)move('reach-workstation','返回实地登记的工作站，重新接近其操作位置',site,()=>this.stations.has(d.tile));
    }
    if(this.action==='obtain' || this.action==='craft' || this.action==='hunt'){
      if(canHuntItem(focus)){
        const valid=()=>!!huntingDecision(g,b,focus).enemy;
        if(valid())options.push({id:'hunt-source',description:'猎取附近已发现的掉落来源来取得'+itemName(focus),valid,
          step:()=>{if(!valid())return 'unavailable';this.hunt(focus);return 'acting';}});
      }
      if(d?.kind==='acquire')for(const [id,qty] of (d.wanted??[]).slice(0,8)){
        if(id===focus || id===this.item || b.inv.countOf(id)>=qty)continue;
        const available=()=>!!this.nearbyDrop(id) || (id===WOOD?!!this.nearestTree(x,y):!!this.faces.get(id)?.size);
        if(available())options.push({id:'ingredient:'+id,description:'改为先收集同一配方仍缺的'+itemName(id)+'，已有可见来源',
          valid:()=>b.inv.countOf(id)<qty && available(),step:()=>{
            if(b.inv.countOf(id)>=qty)return 'done';
            this.acquire(id);return 'acting';
          }});
      }
    }
    if(this.action==='deliver' || (this.item!==undefined && b.inv.countOf(this.item)>=this.targetWood-this.delivered)){
      const home={x:Math.floor(g.player.cx/16),y:Math.floor((g.player.y+g.player.h-1)/16)};
      if(Math.abs(home.x-x)+Math.abs(home.y-y)>40 && b.inv.countOf(VI_ID(2350))>0)
        options.push({id:'recall',description:'使用自己携带的回忆药水，经出生点返回玩家附近交付',
          valid:()=>b.inv.countOf(VI_ID(2350))>0,step:()=>{
            return g.beginCompanionRecall(b)?'done':'unavailable';
          }});
    }
    if(this.item!==undefined && (this.action==='obtain' || this.action==='craft') && !this.preparation &&
       (this.threat && !this.threat.dead || b.hp<b.maxHp || (this.save.combatLosses??0)>0)){
      const choices=()=>{
        if(this.preparation || this.item===undefined)return [];
        const context=this.recoveryPotionContext(),protectedItems=this.requiredSupplies();
        return fieldArmorOptions(g,b,this.item,protectedItems,t=>this.stations.has(t)).filter(option=>
          option.materials.every(m=>b.inv.countOf(m.itemId)-m.quantity>=recoveryPotionReserve(b,m.itemId,context)));
      };
      for(const armor of choices().slice(0,2)){
        const materials=armor.materials.map(m=>itemName(m.itemId)+' × '+m.quantity).join('、');
        const travel=armor.distantStations.map(sheet=>{
          const station=nearestRecipeStation(sheet,tile=>this.stationDistance(tile));
          return station?stationName(station.tile)+'距当前位置直线约'+Math.round(station.distance)+'格':
            stationName(sheet)+'可用随身材料在现场放置';
        });
        const valid=()=>choices().some(current=>current.itemId===armor.itemId);
        options.push({id:'equip-armor:'+armor.itemId,scope:'actor',description:'先用已有的'+materials+'制作并穿上'+itemName(armor.itemId)+
          '，防御提升 '+armor.gain+'，需要 '+armor.crafts+' 次制作。'+(travel.length?'须前往工位（'+travel.join('、')+'）':'所需工位就在身边')+'，再继续原委托',
          valid,step:()=>{
            if(!valid())return 'unavailable';
            return this.prepareForRecovery(armor.itemId,1,()=>b.inv.armor[armorSlotIndexOfInternal(armor.itemId)]?.id===armor.itemId,
              '已实际穿上'+itemName(armor.itemId)+'，恢复原委托');
          }});
      }
    }
    if(this.item!==undefined && (this.action==='obtain' || this.action==='craft') && !this.preparation){
      const recipes=()=>observeRecoveryPotionRecipes(g,b,this.recoveryPotionContext(),{
        recentlyHurt:this.ticks-this.lastInjury<=1800,recentDefeats:this.ticks-this.lastDefeat<=10800?1:0,
        knownStation:sheet=>this.stations.has(sheet),
        knownSource:id=>!!this.faces.get(id)?.size || this.harvestSites.has(id) || !!this.nearbyDrop(id),
      });
      for(const option of recipes()){
        const valid=()=>!this.preparation && recipes().some(p=>p.id===option.id && p.quantity===option.quantity);
        options.push({...option,scope:'actor',valid,step:()=>{
          if(!valid())return 'unavailable';
          return this.prepareForRecovery(option.itemId,option.quantity,()=>b.inv.countOf(option.itemId)>=option.quantity,
            '已在队友背包确认'+itemName(option.itemId)+'，恢复原委托');
        }});
      }
    }
    for(const potion of observeRecoveryConsumables(g,b,this.recoveryPotionContext())){
      options.push({...potion,scope:'actor',duringDanger:true,valid:()=>canUseRecoveryConsumable(g,b,potion.itemId,this.recoveryPotionContext()),
        step:()=>{
          if(!executeRecoveryConsumable(g,b,potion.itemId,this.recoveryPotionContext()))return 'unavailable';
          this.syncBag();return 'done';
        }});
    }
    if(!options.length || d?.kind==='blocked'){
      options.push({id:'resurvey',description:'重新核实附近可采资源和工作站，并从另一侧寻找路线',
        valid:()=>true,step:()=>{
          this.resurveyAfterFailure();return 'done';
        }});
    }
    return options;
  }

  private finish(message:string, failed=false) {
    this.status=message;this.reason=message;
    if(failed && this.recoverableOrder())this.recovery.failure(message);
    if (failed) {
      this.routes.invalidate();
      if (this.attempt) {
        const a=this.attempt;
        if(a.mode==='mine' && this.tree) this.rejectedTrees.add(this.game.world.store.idx(this.tree.x,this.tree.y));
        skillMemory(this.body).record(a.key,a.guards,[{key:'item:'+(ITEM_DEFS[a.id]?.vid ?? a.id),op:'delta',value:0}],false);
        this.rejectedMethods.add(a.mode+':'+a.id); this.attempt=undefined;
        const hasAlternative=(['drop','mine','hunt'] as const).some(m=>!this.rejectedMethods.has(m+':'+a.id));
        if ((this.action==='obtain' || this.action==='craft') && hasAlternative) {
          this.tree=this.waypoint=null; this.looseDrop=undefined; this.directItem=undefined;
          this.nextCraft=this.nextDirectCheck=this.nextScan=0; this.searchTicks=this.blocked=0;
          this.status=message+'，正在尝试其他来源';
          this.trace.write('decision','执行器','本地规划器','来源失败，重新选择',{来源:a.mode,目标:itemName(a.id),原因:message});
          return;
        }
      }
    }
    if(failed && !this.idleJob && this.sourcingMaterials &&
        /附近没有找到|没有安全通行|没有可安全|没有找到可通|未找到可达|没有发现|无法安全通过|预算已用完|附近没有.*目标|找不到|搜寻期间|未发现.*敌|没有.*踪迹/.test(message)) {
      this.tree=this.waypoint=null;this.huntItem=undefined;this.searchTicks=this.blocked=0;
      this.placementRetries=0;this.nextCraft=this.nextScan=0;this.direction*=-1;
      this.routes.invalidate();invalidateHuntGoal(this.game,this.body);
      this.status=message+'，继续勘探';return;
    }
    if(failed && this.recovery.consult && this.recoverableOrder()){
      this.status=message+'，正在重新判断';return;
    }
    if (this.action!=='auto') this.trace.write('local','执行器','任务调度',failed?'任务失败':'任务完成',{动作:this.action,结果:message,游戏帧:this.ticks});
    if (this.idleJob) {
      this.endIdleJob(message,failed);
      return;
    }
    if (this.action!=='auto') {
      this.outcome=failed?'failed':'done';
      const queue=this.save.queue;
      if(queue)queue.receipt={outcome:this.outcome,status:message};
      if (this.action!=='follow') delete this.save.command;
    }
    this.tree=this.waypoint=null; this.damage=0;
    this.blocked=this.searchTicks=0;
    this.direction*=-1;
    this.patrolX=Math.floor(this.game.player.cx/16)+this.direction*8;
  }

  private endIdleJob(message:string, failed:boolean) {
    const purpose=this.idleJob!.purpose;
    const failures=failed ? (this.idleCooldowns.get(purpose)?.failures ?? 0)+1 : 0;
    const delay=failed ? Math.min(18000,300*2**Math.min(6,failures-1)) : 90;
    this.idleCooldowns.set(purpose,{after:this.ticks+delay,failures});
    this.command('auto');
    this.nextIdleDecision=this.ticks+45;
    this.status=message;
  }

  private planIdle(x:number,y:number,playerX:number) {
    const b=this.body, g=this.game, inv=b.inv, player=g.player.inv;
    this.nextIdleDecision=this.ticks+90;
    const start=(purpose:string,kind:CompanionAction,count:number,id?:number)=>{
      if ((this.idleCooldowns.get(purpose)?.after ?? 0)>this.ticks) return false;
      this.command(kind,count,id===undefined ? undefined : ITEM_DEFS[id].key);
      this.reason=idleReason[purpose];
      this.trace.write('decision','自主规则','执行器','选择'+actionName[kind],{原因:this.reason,目标:id!==undefined?itemName(id):undefined,数量:count,生命:b.hp,位置:{x,y}});
      this.idleJob={purpose,until:this.ticks+2400};
      this.save.command={kind:'auto',quantity:12};
      return true;
    };
    if (b.hp<b.maxHp*.55) {
      const potion=inv.slots.find(s=>s && (itemFuncOfVid(ITEM_DEFS[s.id]?.vid ?? 0)?.healLife ?? 0)>0);
      if (potion && this.ticks>=this.healReady) start('recover','heal',1,potion.id);
      return;
    }
    if (Math.abs(playerX-x)>24) return;
    const drop=g.entities.drops.find(e=>e instanceof ItemDrop && !e.dead && !e.pickup && !this.fieldPack.isSetAside(e) && e.noGrabDelay<=0 && e.stack>0 && Math.abs(e.cx-b.cx)+Math.abs(e.cy-b.cy)<160);
    if (drop instanceof ItemDrop && start('pickup','pickup',inv.countOf(drop.itemId)+1,drop.itemId)) return;
    const torch=VI_ID(8), lights=player.countOf(torch)+player.countOf(VI_ID(282))+player.countOf(VI_ID(286));
    if (lights<6 && (inv.countOf(torch) || inv.countOf(VI_ID(23)) || !g.world.clock.isDay) &&
        start('lights','obtain',Math.min(6-lights,inv.countOf(torch)||6),torch)) return;
    const sword=VI_ID(24);
    if ((bestTool(inv,'weapon')?.power ?? 0)<(itemCombat(24)?.damage ?? 7) &&
        (this.wood>=7 || this.nearestTree(x,y)) && start('arm','craft',1,sword)) return;
    const shortage=24-player.countOf(WOOD);
    if (shortage>0 && this.wood && start('stock','deliver',Math.min(shortage,8,this.wood),WOOD)) return;
    if (shortage>0 && g.world.clock.isDay && this.nearestTree(x,y)) start('timber','gather',Math.min(8,shortage),WOOD);
  }

  private placeNearPlayer(id:number,placed:number,p:Footing) {
    const b=this.body,g=this.game;
    this.craftStep=undefined;
    if(Math.abs(b.cx-g.player.cx)>24 || Math.abs(b.cy-g.player.cy)>40){
      this.status='正在赶到你身边放置'+itemName(id);
      this.returnFromField(p);return;
    }
    if(this.ticks<this.nextTorchSiteCheck)return;
    // Prefer opposite sides of the player, then other nearby wall, side or floor anchors.
    for(const dy of [0,-1,1,-2,2])for(const dx of [-2,2,0,-4,4,-1,1,-3,3]){
      const x=p.x+dx,y=p.y+dy;
      if(!g.placeCompanionTorch(b,id,x,y))continue;
      const count=placed+1;
      this.save.command!.placed=count;
      this.syncBag();
      this.trace.write('local','放置动作','世界','已放置'+itemName(id),{x,y,数量:count,目标:this.targetWood});
      this.nextTorchSiteCheck=this.ticks+14;
      this.nextCraft=0;
      if(count>=this.targetWood)this.finish('已在你身边放置 '+count+' 个'+itemName(id));
      else this.status='已在你身边放置'+itemName(id)+'　'+count+'/'+this.targetWood;
      return;
    }
    this.status='你身边暂时没有可放置'+itemName(id)+'的落点，已放置 '+placed+'/'+this.targetWood+'，我会重新查看';
    this.nextTorchSiteCheck=this.ticks+90;
  }

  private chooseBuildMaterial(work:StructureWork) {
    const b=this.body,x=Math.floor(b.cx/16),y=Math.floor((b.y+b.h-1)/16);
    // Experiment with a currently obtainable material. Prior successful
    // receipts break ties between equally available options for this shape.
    const stocked=structureMaterials.filter(id=>b.inv.countOf(id)>=work.pattern.length);
    const candidates=stocked.length?stocked:structureMaterials.filter(id=>this.nearbyDrop(id) ||
      (id===WOOD?this.nearestTree(x,y):this.findMaterial(id,x,y)));
    return candidates.sort((a,c)=>structureConfidence(b,work.pattern,c)-structureConfidence(b,work.pattern,a) ||
      b.inv.countOf(c)-b.inv.countOf(a))[0];
  }

  private inspectSite(kind:'surveySite'|'inspectHousing',player:Footing) {
    const b=this.body,g=this.game;
    if(Math.abs(b.cx-g.player.cx)>56 || Math.abs(b.cy-g.player.cy)>48){
      if(this.ticks-this.lastBuildProgress>3600){this.finish('没能走到你身边完成现场检查。',true);return;}
      this.status='正在走到你身边查看现场';this.returnFromField(player);return;
    }
    if(kind==='surveySite'){
      const pattern=this.save.command?.structure?.pattern;
      if(!pattern){this.finish('勘察需要有效的图样。',true);return;}
      const result=surveyStructureSite(g,b,pattern,player,this.threat && !this.threat.dead?this.threat.cx-g.player.cx:g.player.facing);
      this.save.lastSurvey=result;
      this.trace.write('decision','地形勘察','世界','地基与图样净空',result);
      this.finish(result.foundation?'勘察到实心地基（'+result.foundation.x+'，'+result.foundation.y+'），可容纳宽 '+result.width+'、高 '+result.height+' 格的图样。':'已勘察你身边，缺少能支撑这份图样的地基或净空。');return;
    }
    const work=this.save.lastStructure;
    const at=work && validStructureWork(g,work) && housingSample(work,player);
    const result=inspectHousingAt(g,at||player);
    this.save.lastHousing=result;
    this.trace.write('decision','住房核验','世界','检查房间与入住条件',result);
    this.finish(describeHousing(result));
  }

  private buildStructure(player:Footing) {
    const g=this.game,b=this.body,st=g.world.store,work=this.save.command?.structure;
    if(!work){this.finish('没有可执行的连通方块图样，需要重新规划。',true);return;}
    const id=work.material?ITEM_BY_KEY[work.material]:(this.item??this.chooseBuildMaterial(work));
    if(id===undefined){this.finish('周围找不到可取得的木材、泥土或石块，背包也没有足够的建材。',true);return;}
    if(!structureMaterials.includes(id)){this.finish('这项搭建需要木材、泥土或石块。',true);return;}
    if(!work.material){
      work.material=ITEM_DEFS[id].key;
      const known=structureConfidence(b,work.pattern,id)>0;
      this.reason=known?'相同图样和材料已经成功过，正在重新核对现场':'按新图样试建，逐格检查支撑、库存和碰撞';
      this.trace.write('decision','建造规划','执行器',this.reason,{图样:work.pattern,材料:itemName(id),目标格数:work.pattern.length});
    }
    this.item=id;
    const site=work.site,remaining=work.pattern.length-(site?.placed.length??0);
    if(b.inv.countOf(id)<remaining){
      if(this.ticks-this.lastBuildProgress>3600 || site?.placed.length && !this.nearbyDrop(id)){
        this.finish('建造还缺 '+itemName(id)+' × '+(remaining-b.inv.countOf(id))+'，尚未搭完整。',true);return;
      }
      this.acquire(id);return;
    }
    if(!site){
      if(Math.abs(b.cx-g.player.cx)>56 || Math.abs(b.cy-g.player.cy)>48){
        if(this.ticks-this.lastBuildProgress>3600){this.finish('带着建材未能走到你身边，尚未动工。',true);return;}
        this.status='带着建材赶到你身边勘察地基';this.returnFromField(player);return;
      }
      const side=this.threat && !this.threat.dead?Math.sign(this.threat.cx-g.player.cx):g.player.facing;
      work.site=chooseStructureSite(g,b,work.pattern,player,side);
      if(!work.site){this.finish('你身边缺少放得下图样的空地和实心地基。',true);return;}
      this.lastBuildProgress=this.ticks;
      this.trace.write('decision','现场勘察','建造动作','选定空地和实心地基',{地基:structureFoundation(work.site),方向:work.site.direction});
      return;
    }
    const cells=structureCells(work),tile=TILE_INTERNAL_BY_SHEET.get(vanillaItemCreateTile(ITEM_DEFS[id].vid!));
    const foundation=structureFoundation(site);
    if(!st.isSolidStrict(foundation.x,foundation.y) || site.placed.some(i=>!st.isSolidStrict(cells[i].x,cells[i].y) || st.get(cells[i].x,cells[i].y)!==tile)){
      this.finish('地基或已经放好的方块发生变化，现场复核未通过。',true);return;
    }
    if(this.ticks-this.lastBuildProgress>900){
      this.finish('剩余位置受遮挡或没有可达的落脚点，已搭 '+site.placed.length+' / '+cells.length+' 格。',true);return;
    }
    if(this.buildStand)this.navigate(this.buildStand);
    if(this.ticks<this.nextTorchSiteCheck)return;
    this.nextTorchSiteCheck=this.ticks+8;
    const ready:Footing[]=[];
    // Work inward so that nearby blocks do not hide the far side of the drawing.
    const pending=cells.map((p,i)=>({i,distance:Math.hypot(p.x*16+8-b.cx,p.y*16+8-b.cy)}))
      .filter(p=>!site.placed.includes(p.i)).sort((a,c)=>c.distance-a.distance);
    for(const {i} of pending){
      const {x,y}=cells[i];
      if(st.hasTile(x,y)){this.finish('图样内的位置已被占用，已停止放置。',true);return;}
      if(!(st.isSolidStrict(x,y+1) || st.isSolidStrict(x+1,y) || st.isSolidStrict(x-1,y) || st.isSolidStrict(x,y-1)))continue;
      ready.push(cells[i]);
      if(!g.placeCompanionBlock(b,x,y,id))continue;
      site.placed.push(i);this.lastBuildProgress=this.ticks;this.buildStand=undefined;this.syncBag();
      this.status='按图搭建 '+site.placed.length+' / '+cells.length+' 格';
      this.trace.write('local','建造动作','世界','放置实心方块',{x,y,材料:itemName(id),已放:site.placed.length,剩余库存:b.inv.countOf(id)});
      if(site.placed.length===cells.length){
        if(!matchesStructure(g,work,work.pattern,id)){this.finish('完工复核发现图样缺格或方块不能阻挡通行。',true);return;}
        this.save.lastStructure=work;
        rememberStructure(b,work.pattern,id);
        this.trace.write('decision','世界复核','技能记忆','已验证图样和实心碰撞',{方块:cells,材料:itemName(id),实扣:site.placed.length});
        this.finish('搭好了，使用'+itemName(id)+' × '+cells.length+'，已逐格核实图样和实心碰撞。');
      }
      return;
    }
    this.buildStand=structureStand(g,b,ready);
    this.status=this.buildStand?'正在换到能触及下一格的落脚点':'正在找安全的落脚点，已搭 '+site.placed.length+' / '+cells.length+' 格';
  }

  private deliver(id:number,requested:number, p:Footing) {
    if(this.outcome!=='running')return;
    const b=this.body, g=this.game;
    this.status='正在给你送'+itemName(id);
    if (Math.abs(b.cx-g.player.cx)>48 || Math.abs(b.cy-g.player.cy)>64) {
      this.returnFromField(p);
      return;
    }
    const due=requested-this.delivered;
    let remaining=Math.min(b.inv.countOf(id),due);
    const offered=remaining;
    for (let i=0;i<b.inv.slots.length && remaining>0;i++) {
      if (b.inv.slots[i]?.id===id) remaining-=transferSlot(b.inv,i,g.player.inv,remaining);
    }
    const moved=offered-remaining;
    this.delivered+=moved;
    let inventoryChange='';
    if (moved>0) {
      const after=g.player.inv.countOf(id),before=after-moved;
      inventoryChange='（你的背包 '+before+' → '+after+'）';
      this.recovery.delivered(moved);
      this.syncBag();
      g.cb.onInventoryChanged();
      this.trace.write('local','队友背包','玩家背包','实际交付',{物品:itemName(id),请求:requested,转入:moved,玩家原数量:before,玩家现数量:after});
    }
    if (remaining) {
      if(this.idleJob){this.finish('你的背包装不下，剩余物品我先保管',true);return;}
      if(this.save.command)this.save.command.delivery=this.delivered;
      this.status='你的背包装不下，剩余物品我先保管'+(this.delivered?'。这单已交付 '+this.delivered+' 个'+itemName(id):'')+inventoryChange;
    }
    else if (!this.delivered) this.finish('我身上没有可交付的'+itemName(id),true);
    else if (offered<due) this.finish('已交付 '+this.delivered+' 个'+itemName(id)+inventoryChange+'，我身上的数量还不够',true);
    else this.finish('已交付 '+this.delivered+' 个'+itemName(id)+inventoryChange);
  }

  tick() {
    const b=this.body,g=this.game;
    this.ticks++; b.inputX=0; b.inputJump=false; b.inputDown=false;
    // stepRemoteProxy advances locomotion only; the controlled player's
    // ordinary update decrements this same item-use clock once per frame.
    if(b.useTime>0)b.useTime--;
    if(b.iframes>0)b.iframes--;
    const wasAlive=b.hp>0 && !this.recover;
    const foundDefeated=!this.recover && b.hp<=0 && (this.save.hp??0)>0;
    let lavaLethal=false;
    this.lethalContact=undefined;
    const buffHeal=b.buffs.active.size?b.buffs.tick(1/60):0;
    this.hazardCooldowns.tick();
    if(wasAlive){
      if(buffHeal)b.hp=Math.max(0,Math.min(b.maxHp,b.hp+buffHeal));
      b.tickNaturalLifeRegen(g,buffHeal);
      b.inLava=b.touchesLava(g.world);
      if(b.hp>0 && (b.inLava || b.equipStats.lavaMax || b.lavaImmuneTicks)){
        b.tickLavaExposure(g,b.equipStats,this.hazardCooldowns);
        lavaLethal=b.inLava && b.hp<=0;
        b.hp=Math.max(0,b.hp);
      }
    }
    if (b.swingNet && --b.swingNet.t<=0) b.swingNet=null;
    const state=this.save;
    const cooldown=this.hazardCooldowns.remaining(ImmunityCooldownID.Lava),fire=b.buffs.active.get(BuffType.OnFire),skin=b.buffs.active.get(BuffType.ObsidianSkin);
    if(b.lavaImmuneTicks || cooldown || fire || skin)state.lava={grace:b.lavaImmuneTicks,cooldown,fire,skin};
    else if(state.lava)delete state.lava;
    if(wasAlive && b.hp<=0 && (this.action==='obtain' || this.action==='craft'))
      state.combatLosses=(state.combatLosses??0)+1;
    if(this.ticks===1)this.fieldPack.restoreCache(g);
    if(state.hp!==undefined && b.hp<state.hp)this.lastInjury=this.ticks;
    state.x=b.x; state.y=b.y; state.hp=b.hp;
    const recall=g.advanceCompanionRecall?.(b);
    if(recall){
      b.itemAnimTicks=b.useTime;
      if(recall==='used'){
        state.x=b.x;state.y=b.y;this.travelTrails.interrupt();this.syncBag();
        this.status='已使用回忆药水返回出生点';
      }
      if(this.action==='jump' && this.outcome==='running')this.finish('回城打断了跳跃',true);
      return;
    }
    state.ironskinSeconds=b.buffs.active.get(BuffType.Ironskin);
    if(b.buffs.active.size || state.buffs?.length)state.buffs=b.buffs.toSave();
    state.healingDelay=Math.max(0,this.healReady-this.ticks);
    const x=Math.floor(b.cx/16), y=Math.floor((b.y+b.h-1)/16);
    const p={x:Math.floor(g.player.cx/16),y:Math.floor((g.player.y+g.player.h-1)/16)};
    if(b.hp>0 && !this.recover){
      this.travelTrails.observe({x,y},()=>openSurface(g,b),b.onGround);
      if(this.ticks%12===0 && this.stations.size)this.rememberReachedStation(x,y);
    }
    else if(this.travelTrails.state.recent.length)this.travelTrails.interrupt();
    state.trails=this.travelTrails.state;
    this.routes.observe(x,y,b.onGround);
    if (this.ticks%300===0) this.routes.flush();
    if (this.ticks%90===0) observeHuntWorld(g,b);
    if (this.ticks%24===0 && (this.action==='obtain'||this.action==='craft'))rememberEvilApproach(g,b);
    if(this.action==='obtain' || this.action==='craft'){
      this.liquidWork.observe(g,b,this.ticks);
      if(this.ticks%12===1)observeDeepPool(g,b,x,y);
    }
    if(this.ticks%90===1 && this.outcome==='running' && this.action!=='wait')this.manageFieldPack();
    if (this.ticks%5===0 && b.hp>0 && !this.recover) this.pickup();
    if(this.ticks%180===0)this.protectExpedition();
    const interrupted=this.survival();
    if(interrupted && this.action==='jump' && this.outcome==='running')this.finish('跳跃被生存动作打断',true);
    if(interrupted && this.lavaMining.active){
      this.lavaMining.retreat();
      this.lavaMining.step(g,b,this.ticks);
    }
    if((wasAlive || foundDefeated) && b.hp<=0){
      this.lastDefeat=this.ticks;
      state.defeats=[...(state.defeats??[]).slice(-5),observeDefeat(g,b,this.lethalContact,lavaLethal)];
      state.recoveryDeaths=(state.recoveryDeaths??0)+1;this.recovery.defeated();
    }
    if(this.risk!==this.lastRisk) {
      this.trace.write('decision','生存规则','执行器','风险状态变化',{之前:this.lastRisk,现在:this.risk,生命:b.hp,可见敌怪:this.threat?.def?.name});
      this.lastRisk=this.risk;
    }
    if(this.recovery.consult && b.hp>0 && !this.recover && this.ticks%30===0 && this.recoverableOrder())this.observeRecovery();
    if(this.recovery.consult && !this.lavaMining.active && !this.recover && b.hp>0 && this.recovery.perform(this.ticks,id=>{
      const option=this.recoveryOptions.find(o=>o.id===id);
      return option?.step()??'unavailable';
    },interrupted?id=>this.recoveryOptions.some(o=>o.id===id && o.duringDanger):undefined,id=>{
      const focus=this.craftStep?.kind==='acquire'?this.craftStep.itemId:this.item??WOOD;
      this.recoveryOptions=this.availableRecoveries(focus,x,y);
      return this.recoveryOptions.some(o=>o.id===id && o.valid());
    }))return;
    if (interrupted) return;
    const lavaJob=this.lavaMining.step(g,b,this.ticks);
    if(lavaJob && lavaJob!=='finished'){
      if(lavaJob==='mine' && this.lavaMining.ore){
        this.swingAtMaterial(VI_ID(174),this.lavaMining.ore,false,x,y);
      } else this.status=lavaJob==='return'?'沿浅滩退回干岸':lavaJob==='collect'?'等待狱石掉落入包':'趁黑曜石皮肤生效，沿浅滩靠近矿面';
      return;
    }
    if (this.outcome!=='running' && !(this.action==='follow' && this.outcome==='done')) return;
    if(this.action==='jump'){
      const work=state.command!.jump!;
      const result=stepJump(b,work,this.targetWood);
      if(result==='done')this.finish('已跳跃并落地 '+work.landed+' 次');
      else if(result==='blocked')this.finish('未能完成起跳和落地，已完成 '+work.landed+'/'+this.targetWood+' 次',true);
      else this.status=(work.phase==='ready'?'等待站稳':work.phase==='pressed'?'正在起跳':'等待落地')+'　'+work.landed+'/'+this.targetWood;
      return;
    }
    if(state.command?.delivery!==undefined && this.item!==undefined){this.deliver(this.item,this.targetWood,p);return;}
    if(this.gatherNearbyVitality(x,y))return;
    if (this.idleJob && this.ticks>=this.idleJob.until) {
      this.endIdleJob('暂时无法完成这项补给，稍后再试',true);
      return;
    }
    if (this.action==='auto' && this.ticks>=this.nextIdleDecision) this.planIdle(x,y,p.x);
    let kind=this.action;
    if (kind==='auto') {
      kind=Math.abs(p.x-x)>4 || Math.abs(p.y-y)>3 ? 'follow' : b.hp<b.maxHp*.55 ? 'wait' : 'explore';
      if (kind!==this.lastIdleRule) {
        this.lastIdleRule=kind;this.reason=kind==='wait'?'低生命值，先休整':kind==='follow'?'与玩家拉开了距离':'当前无需补给，观察周围';
        this.trace.write('decision','自主规则','执行器',actionName[kind],{原因:this.reason,生命:b.hp,距玩家格数:{x:p.x-x,y:p.y-y}});
      }
      if (!this.patrolX || Math.abs(this.patrolX-p.x)>14) this.patrolX=p.x+this.direction*8;
    }
    if (this.itemText && this.item===undefined) { this.finish('没有识别出物品 '+this.itemText,true); return; }
    if(kind==='buildStructure'){this.buildStructure(p);return;}
    if(kind==='surveySite' || kind==='inspectHousing'){this.inspectSite(kind,p);return;}
    let needed=this.targetWood;
    if(kind==='place'){
      if(this.item===undefined || vanillaItemCreateTile(ITEM_DEFS[this.item]?.vid??-1)!==4){
        this.finish('暂时无法放置'+(this.itemText??'未指定物品'),true);return;
      }
      const placed=state.command?.placed??0;
      needed-=placed;
      if(needed<=0){this.finish('已在你身边放置 '+placed+' 个'+itemName(this.item));return;}
      if(b.inv.countOf(this.item)>0){this.placeNearPlayer(this.item,placed,p);return;}
      kind='craft';
    }
    if (kind==='craft' || kind==='obtain') {
      if (!this.item) { this.finish('请指定制作物品',true); return; }
      if (kind==='obtain' && b.inv.countOf(this.item)>=this.targetWood) { this.deliver(this.item,this.targetWood,p); return; }
      if (this.artifact && this.ticks>=this.nextArtifactReview) {
        this.nextArtifactReview=this.ticks+120;
        this.scanStations(x,y);
        let current=chooseCompanionArtifact(g,b,this.item,t=>this.stations.has(t));
        if ((current.waitFor || this.artifact.source && !current.source) && !b.inv.countOf(this.item)) {
          const alternative=chooseCompanionArtifact(g,b,undefined,t=>this.stations.has(t));
          if (alternative.source || !alternative.waitFor) current=alternative;
        }
        if (current.itemId!==this.item) {
          this.item=current.itemId; this.itemText=ITEM_DEFS[this.item]?.key; this.craftStep=undefined;
          this.directItem=undefined; this.nextDirectCheck=0; this.rejectedMethods.clear();
          const command=this.save.command;
          if(command) command.item=this.itemText;
        }
        if (current.milestone?.itemId!==this.artifact.milestone?.itemId || current.waitFor!==this.artifact.waitFor) this.craftStep=undefined;
        this.artifact=current;
      }
      if (this.artifact?.source && b.inv.countOf(this.item)<this.targetWood) {
        this.acquire(this.item,this.artifact.source==='hunt');
        return;
      }
      if(this.preparation && b.inv.countOf(this.preparation.id)>=this.preparation.quantity){
        if(state.command)delete state.command.supplies;
        if(armorSlotIndexOfInternal(this.preparation.id)>=0 && equipFromBag(b,this.preparation.id))this.syncBag();
        this.preparation=undefined;this.nextCraft=0;this.craftStep=undefined;
        this.protectExpedition();
      }
      const milestone=this.artifact?.milestone;
      if (this.artifact?.waitFor && !milestone) {
        this.status='目标是'+itemName(this.item)+'，等待'+this.artifact.waitFor+'。';
        return;
      }
      if (this.artifact?.recipe && (milestone || !b.inv.countOf(this.item))) kind='craft';
      if (kind==='obtain' && this.ticks>=this.nextDirectCheck) {
        this.nextDirectCheck=this.ticks+45;
        const drop=this.nearbyDrop(this.item);
        const material=this.item===WOOD ? this.nearestTree(x,y) : this.findMaterial(this.item,x,y);
        const usable=material && bestTool(b.inv,this.item===WOOD?'axe':'pick');
        const hunt=canHuntItem(this.item) && !this.rejectedMethods.has('hunt:'+this.item) ?
          this.knownHunt(this.item) : undefined;
        this.learnedHunt=!!hunt && this.sourceConfidence(hunt)>0 &&
          (!usable || this.sourceConfidence(hunt)>this.sourceConfidence(this.sourceAttempt(this.item,'mine'))+0.25);
        this.directItem=this.learnedHunt || (drop && !this.rejectedMethods.has('drop:'+this.item)) ||
          (usable && !this.rejectedMethods.has('mine:'+this.item)) ? this.item : undefined;
        this.looseDrop=drop;
      }
      if (this.directItem===this.item && kind==='obtain') { this.acquire(this.item,this.learnedHunt); return; }
      if (!this.craftStep || this.ticks>=this.nextCraft) {
        this.scanStations(x,y);
        const reserveContext=this.preparation?.reserved && this.recoveryPotionContext();
        this.craftStep=stepCompanionCraft(g,b,this.preparation?.id ?? milestone?.itemId ?? this.item,this.preparation?.quantity ?? (milestone ? 1 : needed),s=>this.stationDistance(s),!!this.preparation || kind==='craft',
          reserveContext?id=>recoveryPotionReserve(b,id,reserveContext):undefined);
        if(this.craftStep.reservedConflict){this.deferPreparation();return;}
        if (milestone && this.craftStep.kind==='done') {
          this.craftStep={kind:'place',itemId:milestone.itemId,tile:milestone.tile,message:'放置准备好的'+itemName(milestone.itemId)};
        }
        const key=this.craftStep.kind+'|'+this.craftStep.message;
        if(key!==this.lastPlan || this.craftStep.kind==='progress') {
          this.lastPlan=key;this.reason=this.craftStep.message;
          this.trace.write('local','世界观测','配方规划器','核验本次配方决策的条件',{
            目标:itemName(milestone?.itemId??this.item),需求数量:milestone?1:this.targetWood,坐标:{x,y},背包:[...this.bagCounts].map(([id,quantity])=>({物品:itemName(id),数量:quantity})),
            附近记录的地块类型:[...this.stations.keys()].slice(0,40),模式:kind});
          this.trace.write('decision','配方规划器','执行器',this.craftStep.message,this.craftStep);
        }
        this.nextCraft=this.ticks+30;
        if (this.craftStep.kind==='progress') this.syncBag();
      }
      const d=this.craftStep; this.status=milestone?'为'+itemName(this.item)+'准备工位：'+d.message:d.message;
      if (d.kind==='done') {
        if(this.action==='place'){this.craftStep=undefined;this.nextCraft=0;return;}
        if (this.idleJob?.purpose==='arm') {
          const ok=equipFromBag(b,this.item);
          if (ok) this.preferredWeapon=this.item;
          this.syncBag(); this.finish(ok?'已给自己装备'+itemName(this.item):'暂时无法装备',!ok);
        } else this.deliver(this.item,this.targetWood,p);
        return;
      }
      if (d.kind==='blocked') {
        if(d.message==='背包装不下成品'){
          const optional=this.canDeferPreparation();
          if(!this.manageFieldPack(undefined,!optional) && optional){this.deferPreparation();return;}
          this.status='正在整理随身物资，为成品留出空间';return;
        }
        this.finish(d.message,true); return;
      }
      if (d.kind==='acquire') {
        if(!this.idleJob && this.checkSupplyChest(x,y,new Map(d.wanted??[[d.itemId,d.quantity]])))return;
        this.acquire(d.itemId); return;
      }
      if (d.kind==='searchStation') {
        if(d.tile===77){this.seekHellforge(x,y);return;}
        if(d.tile===26){
          const step=surveyEvilAltars(g,b,this.ticks);this.status=step.status;
          if(step.surface && Math.abs(step.goal.x-x)>3)this.travelSurface(x,y,Math.sign(step.goal.x-x));
          else this.expeditionTravel(step.goal);
          return;
        }
        const known=knownResourceSite(g,d.habitat,x,y,this.body);
        if(known && Math.abs(x-known.x)+Math.abs(y-known.y)>30) this.expeditionTravel(known);
        else this.fieldSearch(-d.tile,d.tile===77?g.world.h-120:g.world.spawnY+24,x,y);
        return;
      }
      if (d.kind==='station') {
        const goal=this.stations.get(d.tile);
        if (goal){
          this.observeStationApproach(goal,d.tile,x,y);
          this.approachStation(goal,d.tile);
        }
        else this.nextCraft=0;
      }
      if (d.kind==='place') {
        if (this.placementSheet!==d.tile) {
          this.placementSheet=d.tile;this.stationSite=undefined;this.placementRetries=0;this.rejectedSites.clear();
        }
        if (this.nextCraft===this.ticks+30) {
          if (g.placeCompanionStation(b,d.itemId,d.tile)) {
            this.trace.write('local','放置动作','本地规划器','工作站放置成功',{物品:itemName(d.itemId),工作站:d.tile,队友坐标:{x,y}});
            this.syncBag();this.stationSite=undefined;this.placementSheet=-1;
            this.nextCraft=this.stationScanAfter=this.nextArtifactReview=0;return;
          }
          if (!this.stationSite || this.ticks-this.stationSiteSince>480) {
            if (this.stationSite) this.rejectedSites.add(g.world.store.idx(this.stationSite.origin.x,this.stationSite.origin.y));
            const radius=Math.min(70,20+this.placementRetries*10);
            this.stationSite=findStationSite(g.world.store,b,d.tile,ITEM_DEFS[d.itemId]?.placeStyle??0,radius,this.rejectedSites);
            this.stationSiteSince=this.ticks;
            if (++this.placementRetries>=12) {this.finish('已经检查附近地形，未找到可达并有足够支撑的工作站位置',true);return;}
          }
        }
        if(!this.stationSite || !this.stationSite.inReach){
          if(this.workshop.step(g,b,d.tile,ITEM_DEFS[d.itemId]?.placeStyle??0,this.ticks)){
            this.status='正在平整'+itemName(d.itemId)+'所需的地面';return;
          }
        }
        if(!this.stationSite){
          this.status='沿矿道寻找能安放工作站的空间';this.expeditionTravel({x:x+this.direction*8,y});
        }
        if (this.stationSite) {this.status='正在前往放置'+itemName(d.itemId)+'的地面';this.expeditionTravel(this.stationSite.stand);}
      }
      return;
    }
    if (kind==='equip') {
      const ok=this.item!==undefined && equipFromBag(b,this.item);
      if (ok && this.item!==undefined && b.inv.heldItem()?.id===this.item) this.preferredWeapon=this.item;
      this.syncBag(); this.finish(ok?'已装备'+itemName(this.item!):'背包中没有可装备的指定物品',!ok); return;
    }
    if (kind==='heal') {
      const n=this.heal(this.item);
      this.finish(n?'已恢复 '+n+' 点生命':b.hp===b.maxHp?'生命已满':'现在无法使用治疗物品',!n && b.hp<b.maxHp); return;
    }
    if (kind==='wait') { this.status='在原地等你'; return; }
    if (kind==='gather' || kind==='mine' || kind==='hunt' || kind==='pickup') {
      const id=this.item ?? WOOD;
      if (b.inv.countOf(id)>=(this.action==='auto'?8:this.targetWood)) {this.finish(itemName(id)+'已收好'); return;}
      if (kind==='pickup') {
        let nearest:ItemDrop|undefined, best=480;
        for (const e of g.entities.drops) if (e instanceof ItemDrop && !e.dead && e.itemId===id) {
          const d=Math.abs(e.cx-b.cx)+Math.abs(e.cy-b.cy); if (d<best) {best=d;nearest=e;}
        }
        if (!nearest) {this.finish('附近没有目标掉落物',true);return;}
        this.status='前往拾取'+itemName(id);
        this.navigate({x:Math.floor(nearest.cx/16),y:Math.floor(nearest.cy/16)}); return;
      }
      this.acquire(id,kind==='hunt'); return;
    }
    if (kind==='deliver') {
      const id=this.item ?? WOOD;
      // With no specified item this order gives the player all carried wood.
      // The remaining stack has already been debited for any earlier handoff.
      const requested=this.item===undefined ? this.delivered+b.inv.countOf(id) : this.targetWood;
      this.deliver(id,requested,p);
      return;
    }
    if (kind==='explore') {
      this.status='正在探索附近地形';
      if (Math.abs(x-this.patrolX)<=1) this.finish('已到达探索地点'); else this.navigate({x:this.patrolX,y});
      return;
    }
    this.status='正在向你靠近';
    if (Math.abs(x-p.x)<=2 && Math.abs(y-p.y)<=3) {
      this.status='已到你身边'; this.outcome=this.action==='follow'?'done':'running'; this.waypoint=null;
    } else {this.outcome='running';this.navigate(p);}
  }
}
