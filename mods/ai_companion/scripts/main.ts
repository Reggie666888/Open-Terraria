import type { ModContext } from '../../../src/mods/api';
import { CompanionInspector } from '../../../src/ui/CompanionInspector';
import { companionDriver } from './runtime';
import { createModelSettings } from './modelSettings';
import type { RecoveryChoice } from '../../../src/companion/recovery';
import type { Game } from '../../../src/core/Game';
import type { CompanionOrderStep as Step, CompanionOrderCheckpoint } from '../../../src/companion/orderQueue';

import { actionCatalog } from '../../../src/companion/actionCatalog.mjs';
import { lessonBook, learningFollowup, previousUnfinishedGoal, passedStep, persistentMode, type LessonCheck, type LessonTrial } from './teaching';

type Kind = Step['kind'];
type ActionStep = Step & {kind:Exclude<Kind,'unresolved'>};
type Plan<S extends Step=Step> = {reply: string, steps: S[], returnAtDusk?: boolean, inspect?:string[],check?:LessonCheck,teaching?:'answer'|'blocked'};
type Turn = {role: 'user' | 'assistant', content: string};
const names:Record<string,string>={...Object.fromEntries(Object.entries(actionCatalog).map(([id,action])=>[id,action.label])),unresolved:'待识别动作'};

/** A read-only reply can finish while an older instruction is still being understood.
 * Only admitting new work supersedes earlier pending requests. */
export class ChatRequests {
  private pending=new Set<AbortController>();
  get waiting(){return this.pending.size>0;}
  begin(){
    const request=new AbortController();
    this.pending.add(request);
    return request;
  }
  admit(request:AbortController){
    if(request.signal.aborted || !this.pending.has(request))return false;
    for(const earlier of this.pending){
      if(earlier===request)break;
      earlier.abort();
    }
    return true;
  }
  finish(request:AbortController){this.pending.delete(request);}
  close(){for(const request of this.pending)request.abort();this.pending.clear();}
}

/** Executes one admitted skill at a time. An actor owns movement and reports
 * its outcome from the game simulation. New plans replace the remaining work. */
export class TaskExecutor<T> {
  private steps: T[] = [];
  active = false;
  current?: T;

  constructor(private readonly start: (step:T) => void) {}

  replace(steps: readonly T[]) {
    this.steps = [...steps];
    this.current = this.steps.shift();
    this.active = this.current !== undefined;
    if (this.current !== undefined) this.start(this.current);
  }

  advance(outcome:'running'|'failed'|'done') {
    if (!this.active || outcome === 'running') return 'pending';
    if (outcome === 'done' && this.steps.length) {
      this.current=this.steps.shift()!;
      this.start(this.current);
      return 'pending';
    }
    this.active = false;
    this.current = undefined;
    this.steps = [];
    return outcome;
  }

  resume(remaining:readonly T[],current?:T) { this.steps=[...remaining]; this.current=current; this.active=true; }

  repair(replacement:readonly T[]) {
    if(this.active && replacement.length) this.replace([...replacement,...this.steps]);
  }

  get remaining(): readonly T[] { return this.steps; }
}

function quantityOf(value?:string) {
  if (!value) return 1;
  if (/^\d+$/.test(value)) return Number(value);
  const digits='零一二三四五六七八九';
  const count=(s:string)=>s==='两'?2:digits.indexOf(s);
  const [tens,ones]=value.split('十');
  return ones===undefined?count(tens):(tens?count(tens):1)*10+(ones?count(ones):0);
}
type StackSize=(item:string)=>number|undefined;
const countPattern='(?:[0-9]{1,5}|[一二两三四五六七八九十]{1,3})';
const units='把个块根枚份瓶组件支颗条';
const itemArgs=new RegExp('^(?:('+countPattern+')\\s*(['+units+'])?)?\\s*(.{1,64}?)$');
const weaponCategory=/^(?:神器|神兵|(?:最强(?:的)?|强力|厉害(?:的)?|高阶|顶级|终极|传说级)?武器)$/;
const currentMaterials=/(?:用|拿)(?:我[们的]*|你[的]?|身上|背包里)?(?:现有|已有|手头|手上|现成|现在有的)(?:的)?材料/;
const currentCraft=/^(?:(?:我|你|我们)?(?:当前|现在|目前|眼下|当下|现阶段|当场|马上|立刻)(?:就)?(?:能|可以|能够)(?:直接)?(?:制作|合成|打造|做|造)(?:出来|出)?的)/;
const simpleTask=/[，,。?？；;！!、]|然后|再去|不要|如果|并且|之前|之后|还是|或者|吗$/;
function countItems(raw:string|undefined,unit:string|undefined,item:string,stackSize?:StackSize) {
  const qty=quantityOf(raw);
  return qty*(unit==='组' ? stackSize?.(item) ?? NaN : 1);
}
function invalidCount():Plan<ActionStep> {
  return {reply:'请告诉我具体件数，单次可以安排 1 到 9999 件。',steps:[]};
}
function goal(kind:ActionStep['kind'],text:string,stackSize?:StackSize,useStock=false):Plan<ActionStep>|null {
  const match=itemArgs.exec(text.trim());
  if (!match || simpleTask.test(match[3])) return null;
  const name=match[3].replace(/(?:交给我|带回来|给我)$/,'').trim();
  if (!name) return null;
  const category=kind==='craft' || kind==='obtain';
  const subject=name.replace(/^[把个件]/,'');
  const qualifiedName=subject.replace(currentCraft,'');
  if(category && weaponCategory.test(qualifiedName) && (useStock || qualifiedName!==subject)){
    const quantity=countItems(match[1],match[2],'@readyWeapon',stackSize);
    if(!Number.isSafeInteger(quantity)||quantity<1||quantity>9999)return invalidCount();
    return {reply:'我看一下手里的材料和附近的制作站。',steps:[{kind:'craft',item:'@readyWeapon',quantity}]};
  }
  const item=category && name==='剑'?'@sword':category && /^(?:神器|神兵|强力武器|高阶武器|顶级武器|终极武器|传说级武器)$/.test(name)?'@artifact':name;
  const quantity=countItems(match[1],match[2],item,stackSize);
  if (!Number.isSafeInteger(quantity)||quantity<1||quantity>9999) return invalidCount();
  return {reply:kind==='craft'?'我先核对背包、配方和材料来源，再给你送来。':'好，我去'+names[kind]+'。',steps:[{kind,item,quantity}]};
}

const learnableKinds=new Set<Kind>(['craft','obtain','hunt','mine','pickup','deliver']);
type Frame='我'|'帮我'|'请你'|'';
type Expression={ frame:Frame; cue:string; kind:Kind };
const expressionArgs=new RegExp('^([\\u4e00-\\u9fff]{1,9}?)\\s*('+countPattern+')\\s*(['+units+'])\\s*(.{1,64}?)$');
const unsafeCue=/不|别|没|无|莫|勿|免|如果|假|要是|除|除非|等到|先|再|然后|还要|同时|和|以及|并|或|才|之后|之前|一边|另外|只要|能否|能不能|是否|怎么|为何|为啥|什么|觉得|知道|听|说|问|据|以为|朋友|昨天|他|她|有人|曾|以前|请勿|也许|可能|大概|例如|比如|已经|今年|刚刚|收到|上次|为何/;
function safeCue(cue:string) {
  return /^[\u4e00-\u9fff]{1,6}$/.test(cue) && !unsafeCue.test(cue) &&
    /用|需|缺|想|弄|要|来|备|造|做|收|找|搜|拾|捡|挖|采|送|带|求|拿|取|攒|凑|搓|搞|整|刷|给/.test(cue);
}
function binding(message:string,known:(item:string)=>boolean,stackSize?:StackSize) {
  const parts=expressionArgs.exec(message.trim().replace(/[。！!]+$/,''));
  if (!parts) return;
  const phrase=parts[1],frame:Frame=phrase.startsWith('帮我')?'帮我':phrase.startsWith('请你')?'请你':phrase.startsWith('我')?'我':'';
  const cue=phrase.slice(frame.length), item=parts[4].trim();
  if (!safeCue(cue) || simpleTask.test(item) || /[@，；:：\d]/.test(item) || !known(item)) return;
  const quantity=countItems(parts[2],parts[3],item,stackSize);
  if (Number.isSafeInteger(quantity) && quantity>0 && quantity<=9999) return {frame,cue,item,quantity};
}
export class ExpressionMemory {
  private entries:Expression[]=[];
  private pending:Expression|undefined;
  constructor(rows:unknown=null) {
    if (!Array.isArray(rows)) return;
    this.entries=rows.slice(-64).filter(r=>r && ['', '我','帮我','请你'].includes(r.frame) &&
      typeof r.cue==='string' && safeCue(r.cue) && learnableKinds.has(r.kind))
      .map(({frame,cue,kind})=>({frame,cue,kind}));
  }
  snapshot() {return this.entries.map(r=>({...r}));}
  start(message:string,plan:Plan,fromModel:boolean,known:(item:string)=>boolean,stackSize?:StackSize) {
    // A replacement cancels the previous candidate even when the new command is local.
    this.pending=undefined;
    if (!fromModel || plan.steps.length!==1 || plan.returnAtDusk || plan.inspect?.length) return;
    const step=plan.steps[0], b=binding(message,known,stackSize);
    if (!b || !learnableKinds.has(step.kind) || b.item!==step.item || b.quantity!==step.quantity) return;
    this.pending={frame:b.frame,cue:b.cue,kind:step.kind};
  }
  finish(outcome:'done'|'failed'|'cancelled') {
    const p=this.pending;
    this.pending=undefined;
    if (!p || outcome!=='done') return false;
    this.entries=this.entries.filter(r=>r.frame!==p.frame || r.cue!==p.cue);
    this.entries.push(p);
    if (this.entries.length>64) this.entries.shift();
    return true;
  }
  understand(message:string,known:(item:string)=>boolean,stackSize?:StackSize):Plan|null {
    const b=binding(message,known,stackSize);
    if (!b) return null;
    const r=this.entries.find(row=>row.frame===b.frame && row.cue===b.cue);
    return r ? {reply:'好，我去'+names[r.kind]+'。',steps:[{kind:r.kind,item:b.item,quantity:b.quantity}]} : null;
  }
}
export function duskReturn(action:Kind):ActionStep {
  return action==='gather'?{kind:'deliver'}:{kind:'follow'};
}

export function wellbeingReply(message:string,stats:{hp:number;maxHp:number;risk:string}):string|undefined {
  if(!/^(?:队友[，, ]*)?你(?:现在|最近)?(?:还好(?:吗|么|嘛|不)|怎么样(?:了)?|没事(?:吧|吗)|受伤了(?:吗|么))[？?。！!]*$/.test(message.trim()))return;
  if(stats.hp<=0)return '刚才倒下了，等我缓过来。';
  if(stats.hp<stats.maxHp)return '我受了点伤，现在还有 '+stats.hp+'/'+stats.maxHp+' 点生命。';
  return stats.risk==='平静'?'我挺好的，身上没受伤。你呢？':'我没受伤，正在留意附近的敌怪。';
}

// These turns have a conversational answer even when the preceding turns contained orders.
// Mixed requests still go to the normal planner.
export function isConversation(message:string) {
  const value=message.trim().replace(/[？?！!。]+$/,'');
  if(/然后|顺便|并且|[，,；;]/.test(value))return false;
  return /^(?:你好|您好|嗨|哈[喽啰]|早上好|早安|晚上好|晚安|谢谢(?:你)?|辛苦了|好久不见|在吗|在么|hello|hi|thanks)[呀啊哦啦嘛~～ ]*$/i.test(value) ||
    /^(?:(?:(?:我们?|陪我|跟我|和我)(?:来|想|想和你|想跟你)?)?聊(?:聊|天)|(?:给我|请你|能不能|可以)?(?:讲|说)个(?:笑话|故事)|你(?:是谁|叫什么(?:名字)?|开心吗|心情怎么样|还好吗|还好么)|今天(?:过得|心情)怎么样|我(?:好累|有点累|好开心|有点难过))[呀啊哦吧~～ ]*$/.test(value) ||
    /^你(?:觉得|喜欢|怎么看)[^，,。；;！!？?]{0,40}(?:怎么样|如何|吗|么|呢)$/.test(value);
}

export function localPlan(message: string,stackSize?:StackSize): Plan<ActionStep> | null {
  const value = message.trim().replace(/[。！!]+$/, '');
  const jump=/^(?:(?:请你|请|帮我|你)\s*)?(?:原地)?(?:跳起来|起跳|跳一下|跳一跳|跳|jump)[呀吧啊]?$/i.test(value);
  if(jump)return {reply:'我现在跳一下。',steps:[{kind:'jump',quantity:1}]};
  const commands: Array<[RegExp,ActionStep['kind']]> = [
    [/^(跟随|跟着我|跟我走|回来|过来|follow me)$/i, 'follow'],
    [/^(等等|等我|停下|原地等候|别动|wait|stop)$/i, 'wait'],
    [/^(探索|出去探索|去附近看看|explore)$/i, 'explore'],
    [/^(交付木材|把木头给我|deliver)$/i, 'deliver'],
    [/^(自主行动|你自己找事做|自由行动|auto)$/i, 'auto'],
  ];
  for (const [pattern,kind] of commands) {
    if (pattern.test(value)) return {reply:'好，' + names[kind] + '。', steps:[{kind}]};
  }
  const deadline = /[，, ]*(?:在)?(?:天黑|日落)前(?:回来|返回|回家)$/.exec(value);
  if (deadline) {
    const base = localPlan(value.slice(0,deadline.index),stackSize);
    if (base?.steps.length) {
      const fallback=duskReturn(base.steps[0].kind);
      const steps=base.steps[base.steps.length-1].kind===fallback.kind ? base.steps : [...base.steps,fallback];
      return {reply:base.reply+'我会在黄昏前开始返程。',steps,returnAtDusk:true};
    }
  }
  const near='(?:在|到)?(?:我|玩家)?(?:的)?(?:身边|旁边|附近|周围|脚边|这里|这儿)';
  const place='(?:放置|放上|放下|放|插上|插|摆上|摆放|摆)';
  const amount='(?:('+countPattern+'|几)\\s*(?:个|根|支|把|盏)?)?';
  const torch='([\\u4e00-\\u9fff]{0,6}火把)';
  const placeMatch=new RegExp('^(?:(?:请你|请|帮我|给我)\\s*){0,2}(?:'+near+')?'+place+'\\s*'+amount+'\\s*'+torch+'(?:'+near+')?$').exec(value);
  if (placeMatch && !simpleTask.test(value)) {
    const quantity=placeMatch[1]==='几'?3:quantityOf(placeMatch[1]);
    if (!Number.isSafeInteger(quantity) || quantity<1 || quantity>9999) return invalidCount();
    return {reply:'我在你身边放 '+quantity+' 个'+placeMatch[2]+'。',steps:[{kind:'place',item:placeMatch[2],quantity}]};
  }
  const gather = new RegExp('^(?:帮我|请|去)?(?:砍|采集|收集)\\s*('+countPattern+')?\\s*([个块份组])?(木头|木材|树)(?:[，, ]*(然后带回来|带回来|交给我))?$').exec(value);
  if (gather) {
    const quantity = gather[1] || gather[2] ? countItems(gather[1],gather[2],'木材',stackSize) : 10;
    if (!Number.isSafeInteger(quantity) || quantity<1 || quantity>9999) return invalidCount();
    const steps: ActionStep[] = [{kind:'gather',quantity}];
    if (gather[4]) steps.push({kind:'deliver'});
    return {reply:'我去收集 ' + quantity + ' 个木材' + (gather[4] ? '，然后给你送来。' : '。'), steps};
  }
  const forms:Array<[RegExp,ActionStep['kind']]>=[
    [/^(?:(?:给我|帮我|请你|请)\s*)?(?:制作|合成|做出|做|造|打造|准备)\s*(.+)$/,'craft'],
    [/^(?:(?:帮我|给我|请你|请)?获取|我(?:需要|想要|要)|给我)\s*(.+)$/,'obtain'],
    [/^(?:帮我|去)?(?:狩猎收集|刷|打怪收集)\s*(.+)$/,'hunt'],
    [/^(?:帮我|去)?(?:开采|挖)\s*(.+)$/,'mine'],
    [/^(?:拾取|捡起|捡)\s*(.+)$/,'pickup'],
    [/^(?:装备|穿上|换上)\s*(.+)$/,'equip'],
  ];
  if (/^(?:治疗|回血|喝药)$/.test(value)) return {reply:'我检查一下药品。',steps:[{kind:'heal'}]};
  const stockRequest=value.replace(currentMaterials,'');
  for (const [pattern,kind] of forms) {
    const m=pattern.exec(value);
    if(stockRequest!==value){
      const scoped=pattern.exec(stockRequest);
      const plan=scoped && goal(kind,scoped[1],stackSize,true);
      if(plan?.steps[0]?.item==='@readyWeapon')return plan;
    }
    if(m) return goal(kind,m[1],stackSize);
  }
  return null;
}

type Exchange = { direction:'request'|'response'; at:number; data:{status?:string;model?:string;httpStatus?:number;elapsedMs?:number} };
async function readPlannerReply<T>(response:Response,onExchange:(event:Exchange)=>void):Promise<T> {
  if(!response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const body=await response.json().catch(()=>({}));
    if(!response.ok) throw Error(body.error || '模型请求失败（HTTP '+response.status+'）');
    return body as T;
  }
  if(!response.body) throw Error('队友服务没有返回数据');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer='',plan:T|undefined;
  function line(text:string) {
    if(!text.trim()) return;
    const row=JSON.parse(text);
    if(row.type==='exchange' && ['request','response'].includes(row.direction) && row.data && Number.isFinite(row.at)) onExchange(row);
    else if(row.type==='error') throw Error(typeof row.error==='string'?row.error:'模型请求失败');
    else if(row.type==='plan') plan=row.plan;
  }
  try {
    while(true) {
      const chunk=await reader.read();
      buffer+=decoder.decode(chunk.value,{stream:!chunk.done});
      let end=buffer.indexOf('\n');
      while(end!==-1){line(buffer.slice(0,end));buffer=buffer.slice(end+1);end=buffer.indexOf('\n');}
      if(chunk.done) break;
    }
    if(buffer) line(buffer);
    if(!plan) throw Error('连接已结束，未收到可执行计划');
    return plan;
  } finally {reader.releaseLock();}
}

function describeStep(step:Step) {
  const items:Record<string,string>={'@readyWeapon':'当前能做的武器','@artifact':'强力武器','@sword':'剑'};
  const action=step.requestedKind??names[step.kind]??step.kind;
  const item=step.item?' · '+(items[step.item]??step.item):'';
  if(step.kind==='buildStructure')return action+item+'（'+(step.pattern?.length??0)+' 格）';
  return action+item+(step.quantity?' × '+step.quantity:'');
}

type Member=ReturnType<Game['companionMembers']>[number];

export function createConversation(g:Game,sw:ModContext,member:Member,notify:()=>void) {
  const {actor}=member;
  const identity={id:member.id,name:member.name};
  let alive = true;
  const requests=new ChatRequests();
  let orderGoal='',completed:string[]=[],blocked:string|undefined;
  let executed:Step[]=[];
  let modeStart:{tick:number;x:number}|undefined;
  let repairRequest:AbortController|undefined;
  const issue=(step:Step)=>{
    if(step.item==='@readyWeapon' && step.kind!=='craft' && step.kind!=='obtain')return '当前可做的武器需要使用制作动作';
    if(step.kind==='unresolved' || !Object.prototype.hasOwnProperty.call(names,step.kind))
      return '未识别动作「'+(step.requestedKind??step.kind)+'」';
    if(!step.item && ['craft','obtain','mine','hunt','pickup','equip','place'].includes(step.kind))
      return names[step.kind]+'这一步缺少物品名称';
    if(step.kind==='place' && (!step.item || !actor.acceptsPlacement(step.item)))
      return '暂时无法放置「'+(step.item??'未指定物品')+'」';
    if(step.item && !actor.acceptsItem(step.item)) return '未识别物品「'+step.item+'」';
  };
  const executor = new TaskExecutor<Step>(step => {
    blocked=issue(step);
    if(blocked || step.kind==='unresolved') {
      actor.command('wait');
      saveQueue();
      void repairCurrent();
      return;
    }
    actor.trace.write('local','指令队列','队友','下发执行步骤',step,activeRequest);
    modeStart=persistentMode(step.kind)?{tick:actor.simulationTicks,x:actor.body.x}:undefined;
    actor.command(step.kind,step.quantity,step.item,undefined,step.pattern);
  });
  let activeRequest:string|undefined,activeSource='队友自主选择',lastResult:string|undefined,turn=0;
  const book=lessonBook(actor,issue);
  let practice:{goal:string;trial:LessonTrial;count:number;revisions:number}|undefined;
  let generation=0, consulting:{goal:string;request:AbortController}|undefined;
  let returnAtDusk = false;
  const history = (Array.isArray(actor.save.chatHistory) ? actor.save.chatHistory : [])
    .filter(t=>t && (t.role==='user' || t.role==='assistant') && typeof t.content==='string').slice(-24);
  let revision=0;
  const cacheKey='successful-request-expressions-v1'+(member.id==='primary'?'':':'+member.id);
  const ready=sw.storage.get<unknown>(cacheKey).then(rows=>new ExpressionMemory(rows),()=>new ExpressionMemory());
  let expressions:ExpressionMemory|undefined;
  void ready.then(value=>{expressions=value;});
  const known=(name:string)=>actor.acceptsItem(name);
  const stackSize=(name:string)=>actor.itemStackSize(name);

  const queue=()=>({
    origin:executor.active?activeSource:'队友自主选择', waiting:requests.waiting || !!repairRequest,
    remaining:[...(blocked?[blocked]:[]),...executor.remaining.map(describeStep)], lastResult,
    deadline:returnAtDusk?'天黑前返程':undefined,
  });
  function add(role:Turn['role'],content:string) {
    history.push({role,content});
    if(history.length>24) history.shift();
    actor.save.chatHistory=history.slice();
    revision++;
    notify();
  }
  async function contactPlanner<T>(payload:unknown,signal:AbortSignal,exchangeId:string):Promise<T> {
    actor.trace.write('local','游戏客户端','本地引擎','发送规划请求',payload,exchangeId);
    notify();
    const res=await fetch('/api/companion/plan',{method:'POST',
      headers:{'Content-Type':'application/json','Accept':'application/x-ndjson'},
      body:JSON.stringify(payload),signal});
    let sent=false,received=false;
    return readPlannerReply<T>(res,event=>{
      if(!alive) return;
      const outgoing=event.direction==='request',data=event.data;
      if(outgoing){sent=true;received=false;}
      const from=outgoing || !sent || received ? '本地引擎' : '模型接口';
      const to=outgoing ? '模型接口' : from==='本地引擎' ? '游戏客户端' : '本地引擎';
      const label=outgoing?'模型请求已发出':data.status==='received'?'收到模型回复':
        data.status==='cancelled'?'模型请求已取消':data.status==='retrying'?'连接未成功，正在重试':'模型请求失败';
      actor.trace.write(sent && !received?'model':'local',from,to,label,data,exchangeId,event.at);
      if(data.status==='received') received=true;
      notify();
    });
  }
  let recoveryCalls=0;
  actor.recovery.consult=(incident,signal)=>contactPlanner<RecoveryChoice>({mode:'recovery',incident},signal,'R'+(++recoveryCalls));
  let source = '本地决策';
  async function requestRepair(goal:string,step:Step,reason:string,done:readonly string[],remaining:readonly Step[],
      signal:AbortSignal,clarification?:string) {
    const repair={step,reason,completed:done,remaining,clarification};
    const state={companion:identity,observation:actor.observation(),bag:actor.bag().map(i=>[i.name,i.quantity])};
    const plan=await contactPlanner<Plan>({message:goal,state,repair},signal,'S'+(++recoveryCalls));
    if (!Array.isArray(plan.steps) || plan.inspect?.length || plan.returnAtDusk || plan.steps.some(issue))
      throw Error('仍然没能识别这一步');
    if (plan.steps.length && step.kind!=='unresolved' && (plan.steps.length!==1 ||
      plan.steps[0].kind!==step.kind || (plan.steps[0].quantity??1)!==(step.quantity??1)))
      throw Error('重新规划的动作或数量与这一步要求不符');
    return plan;
  }
  async function repairCurrent(clarification?:string) {
    const step=executor.current;
    if(!step || !blocked) return;
    repairRequest?.abort();
    const request=new AbortController();
    repairRequest=request;
    const reason=blocked;
    actor.trace.write('decision','指令队列','对话规划','保留进度，重新识别当前步骤',{step,completed,reason},activeRequest);
    try {
      const plan=await requestRepair(orderGoal,step,reason,completed,executor.remaining,request.signal,clarification);
      if(!alive || request.signal.aborted || executor.current!==step) return;
      if(!plan.steps.length) throw Error(plan.reply || reason);
      blocked=undefined;
      expressions?.finish('cancelled');
      add('assistant',plan.reply);
      executor.repair(plan.steps);
      saveQueue();
    } catch(e) {
      if(!alive || request.signal.aborted || executor.current!==step) return;
      const why=e instanceof Error?e.message:reason;
      add('assistant',why.replace(/[。！？]+$/,'')+'。我保留了任务进度。可以发“继续”，也可以用“继续，……”补充这一步。');
    } finally {
      if(repairRequest===request)repairRequest=undefined;
      if(alive)notify();
    }
  }
  type Retry={generation:number;prefix:readonly Step[];feedback:string;revisions:number};
  async function send(raw:string,retry?:Retry) {
    const text=raw.trim();
    if(!text)return;
    const followup=!retry && learningFollowup(text);
    const message=followup?(consulting?.goal || practice?.goal || actor.save.pendingLesson || previousUnfinishedGoal(history) || ''):text;
    if(!retry && followup && (!message || consulting?.goal===message || practice?.goal===message)) {
      add('user',text);
      add('assistant',!message?'你想让我学做什么？告诉我目标，我会去向模型请教。':consulting?'我正在向模型请教这个目标。':'我正在按教案试做，会根据实际结果再调整。');
      return;
    }
    const request=requests.begin();
    const requestId='T'+(++turn);
    const prior = history.slice(-6);
    if(!retry)add('user',text);
    const priorPending=actor.save.pendingLesson;
    let nextTrial:LessonTrial|undefined,teacherCall=false;
    try {
      const resume=/^(?:继续|重试)(?:[，,：:]\s*(.+))?[！!。]?$/.exec(message);
      const clarification=blocked && /^(?:我是说|我指的是|我说的是|把这一步改成)(.+)$/.exec(message);
      if(blocked && (resume || clarification)) {await repairCurrent(clarification?.[1]??resume?.[1]);return;}
      const obs=actor.observation(), bag=actor.bag(), stats=actor.stats();
      const bagText=bag.map(s=>s.name+' × '+s.quantity).join('、') || '空';
      const state = {companion:identity,terrain:obs.terrain,nearbyTrees:obs.nearbyTrees,grounded:obs.grounded,light:obs.light,
        nextStep:obs.nextStep,status:actor.status,stats,bag:bag.map(s=>[s.name,s.quantity])};
      actor.trace.write('local','队友','本地引擎','提交对话与周边观察',{message,state},requestId);
      notify();
      const learned=await ready;
      if (!alive || request.signal.aborted) return;
      const wellbeing=wellbeingReply(message,stats), conversation=!retry && !followup && isConversation(message);
      let plan:Plan|null=wellbeing?{reply:wellbeing,steps:[]}:conversation?null:localPlan(message,stackSize);
      let origin='本地决策';
      if(!wellbeing && !conversation && plan && !plan.steps.length)plan=null;
      if(retry || followup)plan=null;
      if (plan?.steps.some(s=>issue(s)))plan=null;
      const experience=/^(?:关于)?(.+?)(?:的经验|有哪些经验)[？?]?$/.exec(message);
      if(experience) {
        const routine=book.recall(experience[1]);
        if(routine || known(experience[1]))plan={reply:routine?'我在现场验证过：'+routine.steps.map(describeStep).join(' → ')+'。':actor.describeExperience(experience[1]),steps:[]};
      }
      if (/^(你在做什么|状态|进度|属性|你的属性)[？?]?$/.test(message))
        plan={reply:(blocked??actor.status)+'。生命 '+stats.hp+'/'+stats.maxHp+'，攻击 '+stats.attack+'，防御 '+stats.defense+'。',steps:[]};
      if (/^(?:你的)?(?:背包|背包里有什么|背包里有什么东西|物品)[？?]?$/.test(message)) plan={reply:'随身携带：'+bagText,steps:[]};
      const info=/^(.+?)(?:怎么做|怎么合成|怎么获得|哪里刷|哪里掉落)[？?]?$/.exec(message);
      if (info && known(info[1])) plan={reply:actor.describeItem(info[1]),steps:[]};
      if(!conversation && !retry && (!plan || plan.steps.length)) {
        const recalled=book.recall(message);
        if(recalled) {
          nextTrial=book.start(message,recalled);
          if(nextTrial){
            plan={reply:'我记得上次验证过的方法，先核对现场再做。',steps:[...nextTrial.steps],check:nextTrial.check};
            origin='已学方法 · 本地复用';
          }
        }
        if(!plan && !followup){
          plan=learned.understand(message,known,stackSize);
          if(plan)origin='已学表达 · 本地理解';
        }
      }
      if(retry){plan=null;}
      if(!plan && conversation){
        plan=await contactPlanner<Plan>({message,state,history:prior,mode:'conversation'},request.signal,requestId+'.1');
        if(plan.steps.length)throw Error('没有收到本轮聊天回复。');
        origin='队友聊天';
      }
      const firstLocal=plan?.steps[0];
      let admissionFeedback=retry?.feedback;
      if(firstLocal?.item==='@readyWeapon'){
        const offer=actor.readyWeaponOffer(firstLocal.quantity??1);
        if(!offer.recipe){admissionFeedback=offer.message;plan=null;nextTrial=undefined;}
      }
      if(!plan){
        consulting={goal:message,request};teacherCall=true;
        actor.save.pendingLesson=message;
        source='正在向模型请教';
        actor.trace.write('decision','本地引擎','模型教学','请教新目标的操作方法',{goal:message,feedback:retry?.feedback},requestId);
        notify();
        const prefix=retry?.prefix??[];
        let feedback=admissionFeedback;
        let knowledge:string[]|undefined;
        for(let attempt=0;attempt<3;attempt++){
          const lesson=await contactPlanner<Plan>({mode:'teach',message,state,history:prior,knowledge,feedback,completed:prefix,
            followup:followup?text:undefined},request.signal,requestId+'.'+(attempt+1));
          if(!alive || request.signal.aborted || retry && generation!==retry.generation)return;
          if(lesson.inspect?.length && !knowledge){
            knowledge=lesson.inspect.slice(0,4).map(name=>actor.describeItem(name));continue;
          }
          const refusal=/(不能|不会|没法|无法|不支持|自己[来搭造])/u.test(lesson.reply);
          if(lesson.teaching==='answer' && !followup && !retry && !refusal){
            plan=lesson;
            if(actor.save.pendingLesson===message)actor.save.pendingLesson=priorPending;
            break;
          }
          if(lesson.check && lesson.steps.length){
            const steps=[...prefix,...lesson.steps],check={...lesson.check,step:prefix.length+lesson.check.step};
            nextTrial=book.start(message,{steps,check});
            if(nextTrial){
              for(let i=0;i<prefix.length;i++)nextTrial.record(i,true);
              plan={steps:nextTrial.steps.slice(prefix.length),check,reply:'我会先试这个方法：'+lesson.steps.map(describeStep).join(' → ')+'。做完再核对结果。'};
              break;
            }
          }
          const reason=lesson.steps.map(issue).find(Boolean) || (lesson.steps.length?'现场无法验收这组操作，或方案与目标不符。':lesson.reply);
          feedback=[admissionFeedback,reason,'请检查能否组合已提供的原子。若仍缺能力，请说明具体缺口。'].filter(Boolean).join(' ');
          if(attempt>=1){plan={steps:[],reply:'我向模型请教后，还没有得到能在现场验证的办法。'+(reason||'需要补充目标或操作。')};break;}
        }
        if(!plan)throw Error('没有取得可验证的教案，已保留学习目标。');
        origin=plan.steps.length?'模型教学 · 现场试验':plan.teaching==='answer'?'模型回复':'教学待补充';
      }
      if (!alive || request.signal.aborted || retry && generation!==retry.generation) return;
      if (typeof plan.reply !== 'string' || !Array.isArray(plan.steps) || plan.steps.some(s => !Object.prototype.hasOwnProperty.call(names,s.kind))) throw Error('队友收到的计划无效。');
      // An unrecognized replacement must earn admission before cancelling live work.
      const first=plan.steps[0], reason=first && issue(first);
      if(executor.active && reason) {
        const fixed=await requestRepair(message,first,reason,[],plan.steps.slice(1),request.signal);
        if(!alive || request.signal.aborted)return;
        if(!fixed.steps.length){add('assistant',fixed.reply+'。原任务继续保留。');return;}
        plan={...plan,reply:fixed.reply,steps:[...fixed.steps,...plan.steps.slice(1)]};
      }
      const next=plan.steps[0];
      if(next?.item==='@readyWeapon' && (next.kind==='craft' || next.kind==='obtain')){
        const offer=actor.readyWeaponOffer(next.quantity??1);
        if(!offer.recipe)plan={reply:offer.message,steps:[]};
      }
      if(plan.steps.length && !retry && !requests.admit(request))return;
      actor.trace.write('local','本地引擎','队友','返回对话与指令',{source:origin,plan},requestId);
      actor.trace.write('decision','本地引擎','队友',origin,{reply:plan.reply,steps:plan.steps,modelUsed:teacherCall || origin==='队友聊天'},requestId);
      add('assistant',plan.reply);
      source = origin;
      if (plan.steps.length) {
        repairRequest?.abort();repairRequest=undefined;
        generation++;
        practice=nextTrial?{goal:message,trial:nextTrial,count:retry?.prefix.length??0,revisions:retry?.revisions??0}:undefined;
        if(!practice)delete actor.save.pendingLesson;
        orderGoal=message;executed=[...(retry?.prefix??[])];completed=executed.map(describeStep);blocked=undefined;
        returnAtDusk = plan.returnAtDusk === true;
        learned.start(message,plan,teacherCall,known,stackSize);
        if(executor.active) {
          actor.trace.write('local','指令队列','队友','新指令替换原有任务',{current:actor.status,removed:executor.remaining},requestId);
        }
        activeSource=origin;activeRequest=requestId;
        executor.replace(plan.steps);
        if (executor.current?.item==='@readyWeapon' && actor.outcome==='running')add('assistant',actor.status);
        else if (actor.artifactExplanation) add('assistant',actor.artifactExplanation);
        saveQueue();
      }
    } catch (e) {
      if(alive) {
        const reason=request.signal.aborted?'请求被新的对话取消':e instanceof Error?e.message:'请求失败';
        actor.trace.write('local','本地引擎','游戏客户端',request.signal.aborted?'取消本次规划':'规划异常',{reason},requestId);
        if(!request.signal.aborted && (!retry || generation===retry.generation)) {
          if(teacherCall)source='教学待重试';
          add('assistant',teacherCall?'请教模型时遇到问题：'+reason+'。目标已经保留，可以说“继续学习”。':reason);
        }
      }
    } finally {
      if(consulting?.request===request)consulting=undefined;
      requests.finish(request);
      if(alive) notify();
    }
  }
  function saveQueue() {
    const save=actor.save;
    if(practice && executor.active){
      const {goal,trial,count,revisions}=practice;
      save.lessonProgress={goal,steps:trial.steps,check:trial.check,count,revisions};
    }else delete save.lessonProgress;
    save.remaining=executor.remaining.map(s=>({...s}));save.returnAtDusk=returnAtDusk;
    if(executor.active && executor.current)
      save.queue={goal:orderGoal,current:{...executor.current},completed:[...completed],executed:[...executed],blocked};
    else delete save.queue;
  }
  actor.active = true;
  const saved=actor.save, checkpoint:CompanionOrderCheckpoint|undefined=saved?.queue;
  if(checkpoint || actor.hasResumedCommand) {
    activeSource='从存档恢复';
    const current=checkpoint?.current??saved?.command;
    executor.resume(saved?.remaining??[],current);
    if(current && persistentMode(current.kind))modeStart={tick:actor.simulationTicks,x:actor.body.x};
    const progress=saved?.lessonProgress;
    if(progress && checkpoint?.goal===progress.goal && Number.isInteger(progress.count) &&
        progress.count>=0 && progress.count<progress.steps?.length && progress.steps.length-progress.count===1+executor.remaining.length){
      const trial=book.start(progress.goal,progress);
      if(trial && JSON.stringify(trial.steps.slice(progress.count))===JSON.stringify([current,...executor.remaining])){
        for(let i=0;i<progress.count;i++)trial.record(i,true);
        practice={goal:progress.goal,trial,count:progress.count,revisions:progress.revisions??0};
      }
    }
    orderGoal=checkpoint?.goal??(current?describeStep(current):'继续上次的委托');
    completed=checkpoint?.completed??[];
    executed=practice?[...practice.trial.steps.slice(0,practice.count)]:checkpoint?.executed??[];
    blocked=checkpoint?.blocked??(current && issue(current));
    returnAtDusk=!!saved?.returnAtDusk;
    if(blocked) {
      actor.command('wait');saveQueue();void repairCurrent();
    } else if(checkpoint?.receipt) {
      actor.outcome=checkpoint.receipt.outcome;actor.status=checkpoint.receipt.status;
    }
  } else actor.command('auto');
  function update() {
    if (executor.active && returnAtDusk && actor.action !== 'deliver' &&
        actor.action !== 'follow' && (!g.world.clock.isDay || g.world.clock.hourFloat >= 18.5)) {
      returnAtDusk = false;
      repairRequest?.abort();repairRequest=undefined;blocked=undefined;
      const step=duskReturn(actor.action);
      expressions?.finish('cancelled');
      actor.trace.write('decision','世界时钟','队友','达到约定的返程时间',{hour:g.world.clock.hourFloat,step},activeRequest);
      add('assistant',step.kind==='deliver'?'得动身回去了，我把已经收好的木材带回来。':'到约定的返程时间了，我现在回你身边。');
      practice=undefined;generation++;executor.replace([step]);
      saveQueue();
    }
    const step=executor.current;
    const elapsed=modeStart?actor.simulationTicks-modeStart.tick:0;
    const modeReceipt=!!(practice && modeStart && step && elapsed>2 && actor.body.hp>0 && actor.outcome==='running' &&
      (step.kind==='wait' && actor.action==='wait' && actor.body.onGround && Math.abs(actor.body.vx)<0.1 ||
       step.kind==='explore' && actor.action==='explore' && Math.abs(actor.body.x-modeStart.x)>=8 ||
       step.kind==='auto' && (actor.action==='auto' || actor.save.command?.kind==='auto')));
    const advanced=executor.active && !blocked && (actor.outcome!=='running' || modeReceipt);
    let result=actor.outcome;
    if(modeReceipt)result='done';
    if(advanced && executor.current){
      if(practice){
        const valid=modeReceipt || passedStep(actor,executor.current);
        if(valid && practice.trial.record(practice.count,true))practice.count++;
        else {result='failed';if(actor.outcome==='done')actor.status='世界中的实际结果和教案要求不一致';}
      }
      lastResult=actor.status;
      if(result==='done'){completed.push(describeStep(executor.current));executed.push(executor.current);}
      actor.trace.write('local','队友','指令队列','返回步骤结果',{outcome:result,status:actor.status},activeRequest);
    }
    const outcome=blocked?'pending':executor.advance(result);
    if (advanced && outcome==='pending') saveQueue();
    if (outcome !== 'pending') {
      const course=practice;
      practice=undefined;
      let revision:Retry|undefined;
      if(course){
        const {trial,goal,count,revisions}=course;
        const target=trial.steps[trial.check.step];
        const verified=outcome==='done' && !!target && (modeReceipt || passedStep(actor,target));
        if(book.finish(trial,verified)){
          actor.save.learnedRoutines=book.snapshot();
          if(actor.save.pendingLesson===goal)delete actor.save.pendingLesson;
          actor.trace.write('decision','世界验收','技能记忆','验证并记住新方法',{goal,steps:trial.steps,check:trial.check,evidence:actor.status},activeRequest);
          add('assistant','现场验证通过，我记住了“'+goal+'”的做法。');
        }else if(!verified && revisions<1){
          const prefix=trial.steps.slice(0,count);
          revision={generation,prefix,revisions:revisions+1,
            feedback:'上次教案 '+JSON.stringify(trial.steps)+'。已完成 '+JSON.stringify(prefix)+'。失败现场：'+actor.status};
          actor.trace.write('decision','执行器','模型教学','把未通过的试验交回模型调整',{goal,feedback:revision.feedback},activeRequest);
        }
      }else if(outcome==='failed' && orderGoal && step){
        revision={generation,prefix:[...executed],revisions:0,feedback:'本地执行没有完成玩家的目标。已完成 '+JSON.stringify(completed)+
          '。失败步骤 '+JSON.stringify(step)+'。失败现场：'+actor.status+'。请根据最新观察给出剩余操作。'};
      }
      if (expressions?.finish(outcome)) {
        source='模型规划 · 已记住这种说法';
        void sw.storage.set(cacheKey,expressions.snapshot()).catch(()=>false);
      }
      returnAtDusk=false;
      saveQueue();
      if (outcome === 'failed') {
        add('assistant',actor.status);
        actor.command('auto');
      } else {
        add('assistant',actor.status);
        if (!modeReceipt && actor.action !== 'follow' && actor.action !== 'wait') actor.command('auto');
      }
      if(revision)void send(course?.goal??orderGoal,revision);
    }
  }

  function give(slot:number,quantity:number) {
    const name=actor.playerBag().find(i=>i.slot===slot)?.name;
    const moved=actor.give(slot,quantity);
    const reply=moved?'收到了'+name+' × '+moved+'。我会按现在的背包调整计划。':'暂未收到物资，请确认数量、背包容量，并走到我身边。';
    add('assistant',reply);
    return reply;
  }
  return {...member,history,queue,send,update,give,
    get revision(){return revision;},
    get status(){return (blocked??actor.status)+'　·　木材 '+actor.wood+(executor.remaining.length?'　→　'+executor.remaining.map(describeStep).join('、'):'');},
    get source(){return requests.waiting || repairRequest?'思考中':source;},
    close(){
      alive=false;requests.close();repairRequest?.abort();
      actor.recovery.reset();actor.recovery.consult=undefined;actor.watching=false;actor.active=false;
    },
  };
}

function mount(g: Game, sw: ModContext, openSettings:()=>void) {
  if (g.net?.active) return;
  if(typeof g.companionMembers!=='function')throw Error('请更新网页游戏以使用多队友模组');
  g.companionDriver = companionDriver;
  const host = document.createElement('aside');
  host.id = 'sw-companion';
  // Mouse and touch events leave the shadow tree retargeted to this host.
  host.dataset.swUi = '';
  document.body.append(host);
  const dom = host.attachShadow({mode:'open'});
  dom.innerHTML = `<style>
    :host{position:fixed;right:14px;bottom:64px;z-index:450;font:14px/1.5 system-ui,sans-serif;color:#f1f4eb}
    *{box-sizing:border-box} [hidden]{display:none!important}
    button,input{font:inherit;color:inherit}button{cursor:pointer;border:1px solid #566877;border-radius:7px;background:#2a3748;padding:6px 10px}
    button:hover,button:focus-visible{background:#40546a}
    .dock{display:flex;gap:5px;justify-content:flex-end;flex-wrap:wrap;max-width:min(540px,calc(100vw - 28px))}.dock button[aria-expanded=true]{border-color:#a1cbb4;background:#384d49}.dock button[data-inspector]{font-size:12px;padding:5px 8px}
    .panel{width:min(340px,calc(100vw - 28px));margin:0 0 8px auto;padding:14px;background:#18212df5;border:1px solid #718291;border-radius:12px;box-shadow:0 6px 25px #0007}
    header,form{display:flex;align-items:center;gap:7px}header{justify-content:space-between}h2{font-size:16px;margin:0}
    output,small{display:block;color:#bfceb9;margin:6px 0}ol{list-style:none;padding:0;height:min(170px,24vh);overflow:auto;margin:8px 0;border-block:1px solid #485568}li{padding:5px 1px;overflow-wrap:anywhere;white-space:pre-wrap}
    .panel{max-height:calc(100dvh - 145px);overflow:auto}select{min-width:0;max-width:175px;color:inherit;background:#253348;border:1px solid #586673}.supplies{display:flex;gap:5px;align-items:center}.supplies input{max-width:52px}.actions{display:flex;gap:5px;flex-wrap:wrap;margin:8px 0}details{margin:7px 0}summary{cursor:pointer;color:#c9dac6}figure{margin:5px 0;display:flex;gap:10px;align-items:center}canvas{width:99px;height:77px;image-rendering:pixelated;border:1px solid #485568}figcaption{font-size:12px;color:#b7c0c9;max-width:175px}.actions button{font-size:12px;padding:4px 8px}
    input{min-width:0;flex:1;background:#0e1722;border:1px solid #637483;border-radius:6px;padding:7px}form button,.dock button:first-child{background:#395842}
    .targets,.new-member{display:flex;align-items:center;gap:6px;margin:7px 0}.targets label{flex:1;display:flex;align-items:center;gap:6px}.targets select{flex:1;min-width:0;font:inherit;padding:4px}.targets button,.new-member button{padding:4px 7px}.error{color:#ffc4b9}
    </style><section class="panel" hidden><header><h2>同行 · AI 队友</h2><button data-close aria-label="收起对话">收起</button></header>
    <div class="targets"><label>对话对象<select data-chat-target></select></label><button data-add type="button" aria-expanded="false">添加队友</button></div>
    <div class="new-member" data-add-row hidden><input data-member-name aria-label="新队友名称" placeholder="队友名字" autocomplete="off"><button data-confirm-add type="button">添加</button><button data-cancel-add type="button">取消</button></div><div class="error" data-add-error role="alert" hidden></div>
    <div class="targets"><label>状态观察<select data-observe-target></select></label></div>
    <output></output><small></small><details data-goal hidden><summary>装备目标</summary><div></div></details><details data-bag><summary>背包与属性</summary><div data-stats></div><div data-items></div>
    <div class="supplies"><select aria-label="物资" data-slot></select><input type="number" value="1" min="1" max="9999" aria-label="给予数量" data-count><button data-give>给予</button></div><small data-receipt role="status" hidden></small></details><details data-map><summary>队友看到的地形</summary><figure><canvas width="90" height="70" aria-label="以队友脚下为中心的周围地形"></canvas><figcaption>白点是队友，黄框是下一处落脚点。绿色是树，灰色是地块，棕色是平台，蓝色是水，橙色是其他液体。</figcaption></figure><small data-route></small><small>自由对话和遇阻求助使用你配置的模型。队友会发送当前任务与现场观察，并在行动奏效后记住办法。</small></details><ol role="log" aria-live="polite"></ol><div class="actions"></div>
    <form><input aria-label="给队友发消息" placeholder="例如：给我做一把剑" maxlength="500" autocomplete="off"><button>发送</button></form></section>
    <div class="dock"><button data-open>队友对话</button><button data-watch>看队友</button><button data-models>模型设置</button></div>`;
  const get = <T extends HTMLElement>(selector:string) => dom.querySelector<T>(selector)!;
  const panel = get('.panel'), log = get('ol'), input = get<HTMLInputElement>('form input');
  const watch = get<HTMLButtonElement>('[data-watch]');
  const inspector=new CompanionInspector(dom);
  const sessions=new Map<string,ReturnType<typeof createConversation>>();
  const drafts=new Map<string,string>();
  const chatSelect=get<HTMLSelectElement>('[data-chat-target]'), observeSelect=get<HTMLSelectElement>('[data-observe-target]');
  const memberName=get<HTMLInputElement>('[data-member-name]'), error=get('[data-add-error]');
  const current=()=>sessions.get(g.selectedCompanionId)!;
  const observed=()=>sessions.get(observeSelect.value)??current();
  let visibleSlots='', drawnTerrain='',renderedChat='',renderedRevision=-1,lastObserved='',pendingFrame=0;
  let closed=false;
  function notify() {
    if(closed || pendingFrame)return;
    pendingFrame=requestAnimationFrame(()=>{pendingFrame=0;render();});
  }
  function syncRoster() {
    const members=g.companionMembers();
    for(const member of members) {
      if(!sessions.has(member.id)) sessions.set(member.id,createConversation(g,sw,member,notify));
    }
    const choice=observeSelect.value;
    const options=()=>members.map(m=>new Option(m.name,m.id));
    chatSelect.replaceChildren(...options());chatSelect.value=g.selectedCompanionId;
    observeSelect.replaceChildren(new Option('随对话 · '+current().name,''),...options());
    observeSelect.value=sessions.has(choice)?choice:'';
    inspector.setSubjects([...sessions.values()],g.selectedCompanionId);
    input.value=drafts.get(g.selectedCompanionId)??'';
    input.placeholder='发给'+current().name+'，例如：给我做一把剑';
    render();
  }
  function updateCamera(enabled:boolean) {
    const target=observed();
    for(const {id,actor} of sessions.values()) actor.watching=enabled && id===target.id;
  }
  function watched(){return [...sessions.values()].some(s=>s.actor.watching);}
  function selectChat(select:()=>void) {
    const wasWatching=watched();
    drafts.set(g.selectedCompanionId,input.value);
    select();syncRoster();
    if(wasWatching && !observeSelect.value) updateCamera(true);
    render();
  }
  chatSelect.onchange=()=>selectChat(()=>g.selectCompanion(chatSelect.value));
  observeSelect.onchange=()=>{if(watched())updateCamera(true);render();};
  function addRow(show:boolean) {
    get('[data-add-row]').hidden=!show;
    get('[data-add]').setAttribute('aria-expanded',String(show));
    error.hidden=true;memberName.value='';
    if(show)memberName.focus();else get('[data-add]').focus();
  }
  get('[data-add]').onclick=()=>addRow(get('[data-add-row]').hidden);
  get('[data-cancel-add]').onclick=()=>addRow(false);
  function addMember() {
    try {
      selectChat(()=>g.addCompanion(memberName.value));
      addRow(false);input.focus();
    } catch(e) {error.textContent=e instanceof Error?e.message:'无法添加队友';error.hidden=false;memberName.focus();}
  }
  get('[data-confirm-add]').onclick=addMember;
  memberName.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Enter'){e.preventDefault();addMember();}
    if(e.key==='Escape'){e.preventDefault();addRow(false);}
  };
  function toggle(open:boolean) {
    panel.hidden=!open;
    if(open){render();input.focus();}else input.blur();
  }
  get('[data-open]').onclick=()=>toggle(panel.hidden);
  get('[data-close]').onclick=()=>toggle(false);
  watch.onclick=()=>{updateCamera(!watched());render();};
  get('[data-models]').onclick=openSettings;
  host.addEventListener('keydown',event=>{
    if(event.composedPath().includes(panel))event.stopPropagation();
    if(event.key==='Escape' && !event.defaultPrevented){event.preventDefault();toggle(false);}
  });
  get('form').onsubmit=e=>{e.preventDefault();void current().send(input.value);input.value='';};
  for (const label of ['给我做一把剑','做3个火把','跟着我','等我','自主行动']) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => void current().send(label);
    get('.actions').append(b);
  }
  get('[data-give]').onclick=()=>{
    const select=get<HTMLSelectElement>('[data-slot]');
    if(!select.value)return;
    const target=observed(),receipt=get('[data-receipt]');
    receipt.textContent=target.name+'　'+target.give(Number(select.value),Number(get<HTMLInputElement>('[data-count]').value));
    receipt.hidden=false;
  };
  for(const details of dom.querySelectorAll('details'))details.addEventListener('toggle',notify);
  const map = get<HTMLCanvasElement>('canvas').getContext('2d');
  function drawObservation(obs:ReturnType<Member['actor']['observation']>) {
    if (!map || !get<HTMLDetailsElement>('[data-map]').open) return;
    const {terrain,nextStep,routeSource} = obs;
    const frame = [terrain,nextStep?.dx,nextStep?.dy,routeSource].join('/');
    if (drawnTerrain === frame) return;
    drawnTerrain = frame;
    get('[data-route]').textContent = !nextStep ? '正在原地观察' :
      routeSource === 'memory' ? '地形吻合，沿用已走通的落脚点' : '根据眼前地形选择落脚点';
    for (let i = 0; i < terrain.length; i++) {
      const cell = terrain[i];
      map.fillStyle = cell === 'T' ? '#63ae70' : cell === '#' ? '#859096' : cell === '=' ? '#be9764' :
        cell === '1' ? '#659ed0' : cell === '.' ? '#172333' : '#ed9755';
      map.fillRect(i%9*10,Math.floor(i/9)*10,9,9);
    }
    map.fillStyle = '#fff';
    map.fillRect(42,32,5,5);
    if (nextStep) {
      map.strokeStyle = '#ffca56';
      map.lineWidth = 2;
      map.strokeRect(41+nextStep.dx*10,31+nextStep.dy*10,7,7);
    }
  }
  function render() {
    inspector.refresh();
    const target=observed(),chat=current();
    if(!target || !chat)return;
    const actor=target.actor;
    watch.textContent=watched()?'回到自己':'看队友';
    watch.title=watched()?'将镜头移回玩家':'观察'+target.name+'的视角';
    if(panel.hidden)return;
    if(lastObserved!==target.id) {
      lastObserved=target.id;visibleSlots='';drawnTerrain='';
      get<HTMLSelectElement>('[data-slot]').replaceChildren();
      get('[data-receipt]').hidden=true;
      get('[data-give]').textContent='给予'+target.name;
    }
    if(renderedChat!==chat.id || renderedRevision!==chat.revision) {
      const switchChat=renderedChat!==chat.id;
      const atEnd=log.scrollHeight-log.scrollTop-log.clientHeight<12;
      renderedChat=chat.id;renderedRevision=chat.revision;
      log.replaceChildren(...chat.history.map(t=>{
        const li=document.createElement('li');
        li.textContent=(t.role==='user'?'你':chat.name)+'　'+t.content;
        return li;
      }));
      if(switchChat || atEnd) log.scrollTop=log.scrollHeight;
    }
    const obs = actor.observation();
    drawObservation(obs);
    const equipmentGoal=get<HTMLDetailsElement>('[data-goal]');
    equipmentGoal.hidden=!actor.artifactExplanation;
    if (equipmentGoal.open && !equipmentGoal.hidden) get('[data-goal] div').textContent=actor.artifactExplanation!;
    if(get<HTMLDetailsElement>('[data-bag]').open) {
      const stats=actor.stats(), bag=actor.bag(), supplies=actor.playerBag();
      get('[data-stats]').textContent='生命 '+stats.hp+'/'+stats.maxHp+'　攻击 '+stats.attack+'　防御 '+stats.defense+'　'+stats.risk;
      get('[data-items]').textContent=[...stats.equipped, ...bag.map(i=>i.name+' × '+i.quantity)].join('、') || '空';
      const signature=supplies.map(i=>i.slot+'/'+i.id+'/'+i.quantity).join(',');
      if(signature!==visibleSlots) {
        visibleSlots=signature;
        const select=get<HTMLSelectElement>('[data-slot]'), original=select.value;
        select.replaceChildren(...supplies.map(i=>new Option(i.name+' × '+i.quantity,String(i.slot))));
        if ([...select.options].some(o=>o.value===original)) select.value=original;
      }
    }
    get('output').textContent=target.status;
    get('small').textContent=target.source+'　·　'+(obs.light==='day'?'白天':'夜晚')+'　·　附近树木 '+obs.nearbyTrees;
  }
  syncRoster();
  return {
    update(){for(const session of sessions.values())session.update();render();},
    close(){
      closed=true;
      if(pendingFrame)cancelAnimationFrame(pendingFrame);
      for(const session of sessions.values())session.close();
      inspector.dispose();host.remove();g.detachCompanion(companionDriver);
    },
  };
}

export default function main(sw:ModContext) {
  const settings=createModelSettings();
  let session: ReturnType<typeof mount>;
  let frames = 0;
  sw.system({
    onWorldLoad(game) {session?.close();session = mount(game as Game,sw,settings.open);settings.setInWorld(true);},
    postUpdate() {if (++frames % 12 === 0) session?.update();},
    onWorldUnload() {session?.close();session = undefined;settings.setInWorld(false);},
    onModUnload() {
      try { session?.close(); }
      finally { session=undefined; settings.dispose(); }
    },
  });
}
