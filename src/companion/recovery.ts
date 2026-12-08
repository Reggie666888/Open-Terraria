// The provider chooses a temporary intervention. Only the simulation measures
// its effect. A recovered route is useful when the interrupted work advances.
import { SkillMemory, type Atom } from './skillMemory';
import { planFromExperience } from '../../packages/agent-engine/engine.mjs';

export interface RecoverySample {
  phase:string;
  focus:number;
  stock:number;
  product:number;
  delivered:number;
  losses:number;
  area:string;
  hazard:string;
  x:number;
  y:number;
}
export interface RecoveryOption {id:string; description:string; scope?:'actor'}
export interface RecoveryIncident {
  goal:string; obstacle:string; observation:Record<string,unknown>;
  options:RecoveryOption[]; attempts:{id:string;result:string}[];
}
export interface RecoveryChoice {choice:string;reason:string;then?:string[]}
export type RecoveryConsult=(incident:RecoveryIncident,signal:AbortSignal)=>Promise<RecoveryChoice>;
type Report=(title:string,data:unknown)=>void;
type WorkState={kind:'running';stage:string;remaining:number}|{kind:'complete';evidence:string}|{kind:'failed'};
type TravelProgress={stage:string;remaining:number;arrived?:()=>boolean};
interface NativeWork {inspect:()=>WorkState;cancel?:()=>void}
export type RecoveryExecution='acting'|'done'|'unavailable'|NativeWork|TravelProgress;
type Obstacle='stalled'|'repeated-defeat'|'execution-failed'|'repeated-cycle';
export interface RecoveryLesson {
  id:string; context:string; obstacle:string; description:string; scene?:string; reason?:string; evidence:string; ok:boolean;
  site?:{itemId:number;x:number;y:number};
}
type Watch={start:RecoverySample; since:number; maxStock:number; maxProduct:number};
type Trial={steps:string[]; descriptions:string[]; index:number; used:number; bindNext?:boolean; actionFrom:number; pausedAt?:number; before:RecoverySample; baseline:Pick<RecoverySample,'stock'|'product'|'delivered'>; started:boolean; released?:boolean; work?:NativeWork & {best:Map<string,number>;at:number}; verifyFrom?:number; travel?:{best:Map<string,number>;at:number;last:TravelProgress}; context:string; obstacle:string; detail:string; scene:string; guards:Atom[]; source:'模型'|'经验'};
const effect='recovery:work-advanced';
const action=(id:string)=>'recovery:'+id;
const actionWindow=1200, verificationWindow=4200;
export class RecoveryDirector {
  consult?:RecoveryConsult;
  resurvey?:()=>void;
  private watch?:Watch;
  private trial?:Trial;
  private pending?:AbortController;
  private pendingCycle=false;
  private attempts:{id:string;result:string;ok:boolean}[]=[];
  private lastSample?:RecoverySample;
  private explicitFailure?:string;
  private nextTick=0;
  private nextCall=0;
  private serviceFailures=0;
  private lessons:RecoveryLesson[]=[];
  get history():readonly RecoveryLesson[]{return this.lessons;}
  get waiting(){return !!this.pending;}
  get intervention(){
    const t=this.trial;
    return t && {source:t.source,reason:t.detail,action:t.descriptions.join('；随后')};
  }
  restore(records:unknown){
    if(!Array.isArray(records))return;
    this.lessons=records.slice(-32).filter(r=>r && typeof r.ok==='boolean' &&
      ['id','context','obstacle','description','evidence'].every(k=>typeof r[k]==='string' && r[k].length<=640))
      .map(({id,context,obstacle,description,reason,scene,site,evidence,ok})=>({id,context,obstacle,description,evidence,ok,
        ...(site && [site.itemId,site.x,site.y].every(n=>Number.isSafeInteger(n)&&n>=0)?{site:{itemId:site.itemId,x:site.x,y:site.y}}:{}),
        ...(typeof reason==='string'?{reason:reason.slice(0,240)}:{}),...(typeof scene==='string'?{scene:scene.slice(0,240)}:{})}));
  }
  observedSites(itemId:number){
    return this.lessons.flatMap(row=>{
      if(row.site)return row.site.itemId===itemId?[{...row.site,ok:row.ok}]:[];
      // Old saves retain the incident's observed six-by-five tile cell.
      const parts=row.scene?.split('|',5).map(Number);
      return parts?.length===5 && parts[0]===itemId && parts.every(Number.isFinite)
        ?[{itemId,x:parts[3]*6+3,y:parts[4]*5+2,ok:row.ok}]:[];
    });
  }
  private currentTick=0;
  private stockOf?:(id:number)=>number;
  private frontier=new Map<string,number>();
  private lastGain=0;
  constructor(private memory:SkillMemory,private report:Report,private now=()=>Date.now(),
    private persist?:(history:RecoveryLesson[])=>void) {}
  reset() {
    this.trial?.work?.cancel?.();
    this.pending?.abort();this.pending=undefined;this.frontier.clear();this.lastGain=0;
    this.watch=this.trial=this.lastSample=undefined;this.explicitFailure=undefined;this.attempts=[];this.nextTick=0;
  }
  failure(message:string){this.explicitFailure=message;}
  private settle(ok:boolean,why:string) {
    const t=this.trial!;
    t.work?.cancel?.();
    const attempted=t.steps.slice(0,ok?t.used:t.index+1);
    const learned=attempted.join('>');
    if(t.started){
      this.memory.record(action(learned),t.guards,[{key:effect,op:'set',value:ok}],ok);
      this.memory.flush();
      const {x,y}=this.lastSample??t.before;
      this.lessons=[...this.lessons,{id:learned,context:t.context,scene:t.scene,site:{itemId:t.before.focus,x,y},obstacle:t.obstacle,description:t.descriptions.slice(0,attempted.length).join('；随后'),reason:t.detail,evidence:why,ok}];
      if(this.lessons.length>32){
        // A run of fruitless retries must not crowd the only demonstrated
        // solution out of the portable world save. Retain later corrections.
        const repeated=this.lessons.findIndex((r,i)=>this.lessons.slice(i+1).some(next=>
          next.id===r.id && next.context===r.context && next.ok===r.ok));
        const positives=this.lessons.filter(r=>r.ok).length;
        const excess=this.lessons.findIndex(r=>r.ok===(positives>16));
        this.lessons.splice(repeated>=0?repeated:excess,1);
      }
      this.persist?.(this.lessons);
    }
    this.attempts.push({id:learned,result:why,ok});this.attempts=this.attempts.slice(-6);
    this.report(ok?'已验证并记住解困方法':'解困尝试未通过验证',{choice:learned,source:t.source,before:t.before,after:this.lastSample,why});
    this.trial=undefined;this.explicitFailure=undefined;this.watch=undefined;this.nextTick=this.currentTick+600;
  }
  /** A receipt refers to the old focus even if the planner has since selected the next material. */
  observe(s:RecoverySample,tick:number,stockOf:(id:number)=>number,describe:(reason:string)=>RecoveryIncident,
    eligible:(id:string)=>boolean) {
    this.currentTick=tick;this.lastSample=s;this.stockOf=stockOf;
    const t=this.trial;
    if(t){
      const stock=stockOf(t.before.focus);
      const gain=stock>t.baseline.stock || s.product>t.baseline.product || s.delivered>t.baseline.delivered;
      if(s.losses>t.before.losses)this.settle(false,'执行期间倒地，终止本次试行');
      else if(t.work){
        const work=t.work, progress=work.inspect();
        if(progress.kind==='failed')this.settle(false,'原生子任务结束，未观察到预期结果');
        else if(progress.kind==='complete'){
          this.report('解困子任务完成',{choice:t.steps[t.index],evidence:progress.evidence});
          t.baseline={stock,product:s.product,delivered:s.delivered};
          t.work=undefined;this.advance(t,tick);
          return;
        }else{
          const best=work.best.get(progress.stage);
          if(best===undefined || progress.remaining<best){
            if(work.best.size>=32 && best===undefined)work.best.delete(work.best.keys().next().value!);
            work.best.set(progress.stage,progress.remaining);work.at=tick;
          }
          if(tick-work.at<verificationWindow)return;
          this.settle(false,'子任务持续没有接近工位或取得所需材料');
        }
      }else if(t.started && gain && !t.travel?.last.arrived)this.settle(true,'引擎测得所需物资或交付数量增加');
      else if(tick-(t.pausedAt??t.verifyFrom??t.travel?.at??t.actionFrom)>=verificationWindow)this.settle(false,'验证时间内没有任务进展');
      else return;
      this.watch=undefined;this.nextTick=tick+600;
    }
    const phase=s.phase+'|'+s.focus, prior=this.frontier.get(phase);
    if(prior===undefined || s.stock>prior){
      if(this.frontier.size>=128 && prior===undefined)this.frontier.delete(this.frontier.keys().next().value!);
      this.frontier.set(phase,s.stock);this.lastGain=tick;
    }
    const cycling=this.frontier.size>1 && tick-this.lastGain>=10800;
    const w=this.watch;
    if(!w || w.start.phase!==s.phase || w.start.focus!==s.focus || s.stock>w.maxStock || s.product>w.maxProduct || s.delivered>w.start.delivered){
      if(!cycling || !this.pendingCycle){this.pending?.abort();this.pending=undefined;}
      this.watch={start:{...s},since:tick,maxStock:s.stock,maxProduct:s.product};
      if(w && (w.start.phase!==s.phase || w.start.focus!==s.focus || s.stock>w.maxStock || s.product>w.maxProduct))this.attempts=[];
      if(!this.explicitFailure && !cycling)return;
    }
    const current=this.watch!;
    const reason:Obstacle|undefined=this.explicitFailure?'execution-failed':s.losses-current.start.losses>=2?'repeated-defeat':
      tick-current.since>=5400?'stalled':cycling?'repeated-cycle':undefined;
    if(!reason || this.pending || tick<this.nextTick || !this.consult)return;
    const why=this.explicitFailure??(reason==='repeated-defeat'?'同一工作阶段反复倒地':reason==='repeated-cycle'?'在已尝试的阶段之间循环，所需物资始终未增加':'同一工作阶段长期没有所需物资或交付进展');
    const incident=describe(why);
    if(!incident.options.length){this.nextTick=tick+600;return;}
    const guards:Atom[]=Object.entries({reason,area:s.area,hazard:s.hazard,phase:s.phase}).map(([key,value])=>({key:'recovery:'+key,op:'eq',value}));
    const facts=Object.fromEntries(guards.map(a=>[a.key,a.value]));
    const context=[reason,s.area,s.hazard,s.phase].join('|');
    const recent=this.lessons.filter(row=>row.context===context);
    const scene=[s.focus,s.stock,s.product,Math.floor(s.x/6),Math.floor(s.y/5),incident.observation.terrain,
      incident.options.map(o=>o.id).join(',')].join('|').slice(0,240);
    const triedHere=new Map(recent.filter(r=>r.scene===scene).map(r=>[r.id,r.ok]));
    const available=incident.options.filter(o=>triedHere.get(o.id)!==false);
    if(!available.length){
      this.report('现场未变，重新勘察后再求助',{context,options:incident.options.map(o=>o.id)});
      this.nextTick=tick+1800;this.resurvey?.();return;
    }
    incident.options=available;
    // Give an untried method a turn while it is available. When the
    // situation has no alternative, the provider still sees the failed trials.
    const outcomes=new Map(recent.map(row=>[row.id,row.ok]));
    for(const attempt of this.attempts)outcomes.set(attempt.id,attempt.ok);
    const failures=new Set([...outcomes].filter(([,ok])=>!ok).map(([id])=>id));
    const fresh=incident.options.filter(o=>!failures.has(o.id));
    if(fresh.length)incident.options=fresh;
    const offered=new Set(incident.options.map(o=>o.id));
    const admissible=(id:string)=>id.split('>').every(step=>offered.has(step)) && !this.attempts.some(a=>!a.ok && a.id===id) && recent.filter(r=>r.id===id).pop()?.ok!==false;
    const methods=this.memory.producers(effect,facts).filter(p=>p.score>0 && admissible(p.action.slice(9)));
    const ids=[...new Set(methods.map(method=>method.action))];
    const plan=planFromExperience(this.memory,ids.map(id=>({id,when:[]})),facts,ids,{key:effect,op:'eq',value:true});
    const remembered=plan?.[0].slice(9) ?? recent.slice().reverse().find(row=>row.ok && admissible(row.id))?.id;
    const start=(id:string,source:Trial['source'],detail:string)=>{
      const steps=id.split('>');
      if(steps.length>3 || new Set(steps).size!==steps.length || steps.some(step=>!offered.has(step)) ||
         triedHere.get(id)===false || !eligible(steps[0]))return false;
      const descriptions=steps.map(step=>incident.options.find(o=>o.id===step)!.description);
      const before={...this.lastSample!};
      this.trial={steps,descriptions,index:0,used:0,actionFrom:this.currentTick,source,before,baseline:before,
        context,scene,obstacle:why,detail,guards,started:false};
      this.explicitFailure=undefined;
      this.report(source==='模型'?'采用模型解困方案':'复用已验证解困经验',{choice:id,detail,obstacle:why,phase:s.phase});
      return true;
    };
    if(remembered && start(remembered,'经验','相同现场条件下已有正向实测'))return;
    if(this.now()<this.nextCall){this.nextTick=tick+180;return;}
    incident.attempts=[...recent.map(r=>({id:r.id,result:r.evidence})),...this.attempts.map(({id,result})=>({id,result}))].slice(-6);
    const request=new AbortController();this.pending=request;this.pendingCycle=reason==='repeated-cycle';
    this.report('卡住后自主请求模型',{...incident,tick,framesWithoutProgress:tick-(cycling?this.lastGain:current.since)});
    this.nextTick=tick+900;
    this.nextCall=this.now()+30000;
    void this.consult(incident,request.signal).then(reply=>{
      if(request.signal.aborted || this.pending!==request)return;
      const live=this.lastSample;
      const portable=incident.options.find(o=>o.id===reply.choice)?.scope==='actor';
      const spatial=reason==='repeated-cycle' && ['survey-left','survey-right','cut-left','cut-right','backtrack','resurvey'].includes(reply.choice);
      if(!live || (!spatial && (live.phase!==s.phase || live.focus!==s.focus)) || live.losses!==s.losses ||
         (!portable && (live.area!==s.area || live.hazard!==s.hazard || Math.abs(live.x-s.x)+Math.abs(live.y-s.y)>24)) ||
         stockOf(s.focus)>s.stock ||
         !start([reply.choice,...(reply.then??[])].join('>'),'模型',reply.reason)){
        this.report('现场已变化，丢弃解困建议',{choice:reply.choice});return;
      }
      this.serviceFailures=0;
    }).catch((e:unknown)=>{
      if(request.signal.aborted || this.pending!==request)return;
      this.serviceFailures++;
      this.nextCall=this.now()+Math.min(300000,15000*2**Math.min(5,this.serviceFailures));
      this.report('解困模型暂不可用，继续现场行动',{reason:e instanceof Error?e.message:'请求失败'});
    }).finally(()=>{if(this.pending===request)this.pending=undefined;});
  }
  private advance(t:Trial,tick:number){
    if(t.travel?.last.arrived && this.lastSample){
      t.baseline={stock:this.stockOf!(t.before.focus),product:this.lastSample.product,delivered:this.lastSample.delivered};
      t.travel=undefined;
    }
    if(t.index+1<t.steps.length){
      t.index++;t.bindNext=true;t.released=false;t.actionFrom=tick;t.travel=undefined;t.verifyFrom=undefined;
    }else {t.released=true;t.verifyFrom=tick;}
  }
  /** The override is bounded. Afterwards the original plan runs while its real inventory outcome is checked. */
  perform(tick:number,execute:(id:string)=>RecoveryExecution,canAct?:(id:string)=>boolean,rebind?:(id:string)=>boolean){
    const t=this.trial;
    if(!t || t.released)return false;
    const id=t.steps[t.index];
    if(t.bindNext){
      if(!rebind?.(id)){this.settle(false,'现场没有满足后续行动的前提');return false;}
      t.bindNext=false;
      this.report('重新核验后执行下一项解困行动',{choice:id,index:t.index+1,steps:t.steps});
    }
    if(canAct && !canAct(id)){
      t.pausedAt??=tick;return false;
    }
    if(t.pausedAt!==undefined){
      const held=tick-t.pausedAt;
      t.actionFrom+=held;if(t.travel)t.travel.at+=held;
      t.pausedAt=undefined;
    }
    if(tick-(t.travel?.at??t.actionFrom)>=actionWindow){
      const position=t.travel?.last;
      this.settle(false,'预定时间内没有完成所选行动'+(position?'，停在 '+position.stage+'，与该段目标相距 '+position.remaining+' 格':''));
      return false;
    }
    const result=execute(id);
    if(result==='unavailable'){
      this.settle(false,'行动前提已消失');this.nextTick=tick+300;
      return false;
    }
    t.started=true;t.used=t.index+1;
    if(typeof result==='object'){
      if('inspect' in result){t.released=true;t.work={...result,best:new Map(),at:tick};return false;}
      const travel=t.travel??={best:new Map(),at:tick,last:result};
      travel.last=result;
      const previous=travel.best.get(result.stage);
      if((previous===undefined && travel.best.size<32) || previous!==undefined && result.remaining<previous){
        travel.best.set(result.stage,result.remaining);travel.at=tick;
      }
      return true;
    }
    if(result==='done')this.advance(t,tick);
    return result==='acting';
  }
  defeated(){
    if(this.trial)this.settle(false,'执行期间倒地，终止本次试行');
    this.pending?.abort();this.pending=undefined;
  }
  collected(id:number,quantity:number){
    const t=this.trial;
    if(t?.travel?.last.arrived && !t.travel.last.arrived())return;
    if(!t?.started || t.work || !this.lastSample || quantity<=0 || this.lastSample.losses!==t.before.losses ||
       (id!==t.before.focus && !t.steps.slice(0,t.used).includes('ingredient:'+id)))return;
    this.lastSample={...this.lastSample,stock:id===t.before.focus?t.baseline.stock+quantity:this.lastSample.stock};
    this.settle(true,'实际世界掉落物进入队友背包，物品 '+id+'，数量 '+quantity);
  }
  delivered(quantity:number){
    if(!this.trial?.started || !this.lastSample || quantity<=0)return;
    if(this.trial.work || this.trial.travel?.last.arrived && !this.trial.travel.last.arrived()){
      this.trial.work?.cancel?.();this.trial=undefined;
      this.report('原委托已交付，结束尚未完成的解困子任务',{quantity});
      return;
    }
    this.lastSample={...this.lastSample,delivered:this.lastSample.delivered+quantity};
    this.settle(true,'玩家背包收到原委托物品');
  }
}
