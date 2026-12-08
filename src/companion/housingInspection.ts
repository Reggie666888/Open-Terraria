import type {Game} from '../core/Game';
import {housingCheckAt,lastRoomCheckFail,type HousingFailReason} from '../world/Housing';
import type {Footing} from './navigation';

export interface HousingInspection {
  at:Footing;
  habitable:boolean;
  reason:HousingFailReason|'unsafeWalls';
  missing:string[];
  score:number;
}

const explanations: Record<HousingInspection['reason'],string>={
  ok:'原生住房检查通过，可以入住',edge:'距世界边缘太近',solid:'取样点是实心方块',
  tooBig:'房间超出面积或跨度上限',tooSmall:'房间面积太小',hole:'房间未围合或缺少安全背景墙',
  unsafeWalls:'存在不适合作为住房的背景墙',occupied:'房间已被占用',evil:'周围腐化影响住房评分',
  needs:'住房设施未满足要求',standing:'缺少适合居民站立的位置',
  stinkbug:'臭虫封锁块阻止入住',echoStinkbug:'幽灵臭虫封锁块阻止入住',
};

export function inspectHousingAt(g:Game,at:Footing):HousingInspection {
  const q=housingCheckAt(g.world.store,g.housingOccupied(),at.x,at.y);
  let reason:HousingInspection['reason']=q.reason;
  let checkedFurniture=false;
  // queryRoom returns a coarse hole/needs result for a failed flood. Read the
  // detailed cause synchronously, before another native scan can replace it.
  if(!q.room && (reason==='hole' || reason==='needs')){
    if(lastRoomCheckFail==='notValid'){
      checkedFurniture=true;
      reason='needs';
    }else reason=lastRoomCheckFail;
  }
  const missing:string[]=[];
  if(checkedFurniture){
    if(!q.flags.light)missing.push('光源');
    if(!q.flags.door)missing.push('门或平台');
    if(!q.flags.table)missing.push('桌或工作台');
    if(!q.flags.chair)missing.push('椅子');
  }
  return {at:{...at},habitable:q.reason==='ok',reason,missing,score:q.score};
}

export function describeHousing(result:HousingInspection) {
  const {at,reason,missing}=result;
  return '已检查（'+at.x+'，'+at.y+'）的住房。'+explanations[reason]+
    (missing.length?'，缺少'+missing.join('、'):'')+'。';
}
