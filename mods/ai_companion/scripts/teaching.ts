import { RoutineBook, type RoutineTrial } from '../../../packages/agent-engine/routines.mjs';
import type { CompanionActor } from '../../../src/companion/CompanionActor';
import type { CompanionOrderStep as Step, LessonCheck } from '../../../src/companion/orderQueue';
import { validStructurePattern } from '../../../src/companion/structure';
import { actionCatalog } from '../../../src/companion/actionCatalog.mjs';

export type LessonTrial=RoutineTrial<Step,LessonCheck>;
type Turn={role:'assistant'|'user';content:string};
export function persistentMode(kind:Step['kind']) {return kind==='wait' || kind==='explore' || kind==='auto';}

export function lessonBook(actor:CompanionActor,issue:(s:Step)=>string|undefined) {
  return new RoutineBook<Step,LessonCheck>({
    scope:'terraria-web-orders-v1',
    readStep(raw) {
      if(!raw || typeof raw!=='object')return;
      const step=raw as Step;
      if(!Object.prototype.hasOwnProperty.call(actionCatalog,step.kind) || (step.item!==undefined && (typeof step.item!=='string' || !step.item || step.item.length>80)))return;
      if(step.quantity!==undefined && (!Number.isInteger(step.quantity) || step.quantity<1 || step.quantity>9999))return;
      if(step.kind==='jump' && (step.quantity??1)>20)return;
      const clean:Step={kind:step.kind};
      if(step.item)clean.item=step.item;
      if(step.quantity!==undefined)clean.quantity=step.quantity;
      if(step.kind==='buildStructure' || step.kind==='surveySite' && step.pattern!==undefined) {
        if(!validStructurePattern(step.pattern))return;
        clean.pattern=step.pattern.map(({dx,dy})=>({dx,dy}));
        if(step.kind==='buildStructure')clean.quantity=clean.pattern.length;
      }
      if(!issue(clean))return clean;
    },
    readCheck(raw,steps,goal) {
      if(!raw || typeof raw!=='object')return;
      const check=raw as LessonCheck, last=steps.length-1;
      if(check.step!==last || check.kind!==(steps[last].kind==='buildStructure'?'structure':'action'))return;
      if(check.condition!==undefined && (check.condition!=='habitable' || steps[last].kind!=='inspectHousing'))return;
      if(observationOnly(goal) && steps.some(s=>!isInspection(s)))return;
      if(steps.slice(0,last).some(step=>persistentMode(step.kind)))return;
      // A delivery or a torch cannot be a receipt for an explicitly requested solid barrier.
      if(/墙|屏障|路障|围栏/.test(goal) && /挡|拦|防|阻隔/.test(goal)) {
        const pattern=steps.filter(s=>s.kind==='buildStructure').pop()?.pattern;
        if(!pattern?.some(base=>base.dy===0 && [-1,-2].every(dy=>pattern.some(p=>p.dx===base.dx && p.dy===dy))))return;
      }
      return {step:last,kind:check.kind,...(check.condition?{condition:check.condition}:{})};
    },
  },actor.save.learnedRoutines);
}

export function isInspection(step:Step) {return step.kind==='surveySite' || step.kind==='inspectHousing';}
export function observationOnly(message:string) {
  return /只(?:要|需|用)?(?:问|看|查|检查|勘察|验房|确认|检测)|(?:不要|别|不用|不许|先不)(?:实际)?(?:建|搭|施工|动工|放置|动手)/.test(message);
}

export function learningFollowup(message:string) {
  const text=message.trim().replace(/[。！!？?~～]+$/,'');
  if(/不(?:要|用|必|想)学|别学|什么是|为什么|学过|学会了[吗么]/.test(text))return false;
  if(/^(?:(?:好[的啊]?|可以|那就|那|请|你|再|先|去|动手)[\s，,。]*)*(?:试(?:一?试|一下|试看|着做)|试试看|尝试(?:一下)?|按刚才(?:的)?(?:方案|办法)?(?:做|办)|开始(?:吧|做吧|动工)|动手吧)(?:看|一下|吧|呀|啊)?$/u.test(text))return true;
  return /^(?:(?:你可以的|你能行|别放弃|你(?:还)?不会就|不会就|那就|那你|你|请你|请|去|再|试着|试试|跟(?:大)?模型|向(?:大)?模型|找(?:大)?模型|问问(?:大)?模型)[\s，,！!。]*)*(?:先|再|继续)?(?:学习|学一学|学|请教)(?:习)?(?:一下|一回|一遍|一学|下)?(?:怎么做|看看|试试|吧|呀|啊|嘛)?$/.test(text);
}

export function previousUnfinishedGoal(history:readonly Turn[]) {
  // Old saves may contain multiple assistant updates and several attempts to say yes.
  let replies:string[]=[];
  for(let i=history.length-1;i>=0;i--){
    const turn=history[i];
    if(turn.role==='assistant'){replies.push(turn.content);continue;}
    if(learningFollowup(turn.content))continue;
    if(replies.some(t=>/验证通过，我记住了|取消了|任务已取消/.test(t)))return;
    if(replies.some(t=>/不会|不能|没法|无法|做不了|不支持|自己(?:搭|做)|未能|还没.*办法|你是(?:要|想)|可以(?:先|试)|要我|要不要|还是只|试搭/.test(t)))
      return turn.content;
    return;
  }
}

export function passedStep(actor:CompanionActor,step:Step) {
  const saved=actor.save.queue;
  const receipt=actor.action===step.kind || saved?.current.kind===step.kind && saved.receipt?.outcome==='done';
  return actor.outcome==='done' && receipt &&
    (step.kind!=='buildStructure' || !!step.pattern && actor.verifyStructure(step.pattern));
}
