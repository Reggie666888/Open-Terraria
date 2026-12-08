// Companion extension, not a vanilla mechanic. Authority: real pickup and
// transfer receipts from CompanionActor, and the guarded SkillMemory store.
import {describe,expect,it,vi} from 'vitest';
import {RecoveryDirector,type RecoveryChoice,type RecoveryIncident,type RecoverySample} from '../src/companion/recovery';
import {SkillMemory} from '../src/companion/skillMemory';

const base:RecoverySample={phase:'pickup',focus:8,stock:0,product:0,delivered:0,losses:0,area:'surface',hazard:'clear',x:10,y:12};
const incident=(obstacle:string):RecoveryIncident=>({goal:'拾取火把',obstacle,observation:{grounded:true},
  options:[{id:'survey-right',description:'向右勘察可站立的干地'}],attempts:[]});
const advance=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
function harness(memory=new SkillMemory()){
  const log=vi.fn(),persist=vi.fn(),clock={time:100000};
  const d=new RecoveryDirector(memory,log,()=>clock.time,persist);
  const consult=vi.fn(async ():Promise<RecoveryChoice>=>({choice:'survey-right',reason:'右侧有可走过的干地'}));
  d.consult=consult;
  const observe=(tick:number,state=base,allowed=true)=>d.observe({...state},tick,id=>id===state.focus?state.stock:0,incident,()=>allowed);
  return {d,consult,log,memory,observe,persist,clock};
}

describe('现场遇阻、模型试行和游戏实证',()=>{
  it('detects a long fruitless loop even when the actor keeps moving; mere progress towards a waypoint teaches nothing',async()=>{
    const {d,observe,consult,memory}=harness();
    observe(0);observe(5399,{...base,x:250});expect(consult).not.toHaveBeenCalled();
    observe(5400,{...base,x:10});observe(5401);await advance();
    expect(consult).toHaveBeenCalledOnce();
    expect(memory.producers('recovery:work-advanced')).toEqual([]);
    expect(d.perform(5402,()=> 'acting')).toBe(true);
    observe(6000,{...base,x:60});d.collected(999,10);
    expect(memory.producers('recovery:work-advanced')).toEqual([]);
    d.collected(8,1);
    expect(memory.producers('recovery:work-advanced')[0].action).toBe('recovery:survey-right');
    expect(d.history[0]).toMatchObject({ok:true,id:'survey-right',evidence:expect.stringContaining('数量 1')});
  });
  it('resets the stalled clock only on real work gains, triggers on repeated losses, and ignores displaced model replies',async()=>{
    const {d,observe,consult,memory}=harness();
    let resolve!:(v:RecoveryChoice)=>void;
    consult.mockImplementation(()=>new Promise(r=>{resolve=r;}));
    observe(0);observe(5000,{...base,stock:1,product:1});observe(6000,{...base,stock:1,product:1});
    expect(consult).not.toHaveBeenCalled();
    observe(6001,{...base,stock:1,product:1,losses:2});expect(consult).toHaveBeenCalledOnce();
    d.reset();resolve({choice:'survey-right',reason:'旧委托'});await advance();
    const step=vi.fn();expect(d.perform(6003,step)).toBe(false);expect(step).not.toHaveBeenCalled();expect(memory.size).toBe(0);
  });
  it('reuses a verified solution in another world and for a different item without another model call',async()=>{
    const one=harness();
    one.d.failure('附近无掉落');one.observe(1);await advance();
    one.d.perform(2,()=>'done');one.d.collected(8,1);
    const other=harness();
    other.d.restore(JSON.parse(JSON.stringify(one.persist.mock.calls[0][0])));
    other.d.failure('附近无掉落');other.observe(1,{...base,focus:3,x:800});
    expect(other.consult).not.toHaveBeenCalled();
    expect(other.log).toHaveBeenCalledWith('复用已验证解困经验',expect.objectContaining({choice:'survey-right'}));
    expect(other.d.perform(3,()=>'acting')).toBe(true);
    other.observe(100,{...base,focus:3,x:810,losses:1});
    expect(other.d.history.map(row=>row.ok)).toEqual([true,false]);
    const after=harness();after.d.restore(other.d.history);after.d.failure('附近无掉落');after.observe(2);
    expect(after.consult).toHaveBeenCalledOnce();
    expect(after.consult.mock.calls[0]).toEqual([expect.objectContaining({attempts:expect.arrayContaining([
      expect.objectContaining({result:expect.stringContaining('倒地')})])}),expect.any(AbortSignal)]);
  });
  it('requires current conditions and real execution, and does not treat provider or transport errors as experience',async()=>{
    const h=harness();h.consult.mockRejectedValueOnce(new Error('模型服务返回 HTTP 429'));
    h.d.failure('没有找到');h.observe(0);await advance();h.observe(1200);expect(h.consult).toHaveBeenCalledOnce();
    expect(h.d.history).toEqual([]);expect(h.memory.size).toBe(0);
    h.clock.time+=32000;h.observe(2500,base,false);await advance();
    expect(h.log).toHaveBeenCalledWith('现场已变化，丢弃解困建议',expect.anything());
    h.clock.time+=35000;h.observe(4000);await advance();
    h.d.collected(8,1);expect(h.d.history).toEqual([]);
    h.d.perform(4001,()=>'unavailable');expect(h.memory.size).toBe(0);
  });
  it('spots oscillating prerequisite loops even while the actor keeps changing work phases',async()=>{
    const h=harness();
    const states=[base,{...base,phase:'station',focus:3}];
    for(let tick=0;tick<=12000;tick+=600)h.observe(tick,states[(tick/600)%2]);
    await advance();
    expect(h.consult).toHaveBeenCalledOnce();
    expect(h.log).toHaveBeenCalledWith('卡住后自主请求模型',expect.objectContaining({obstacle:expect.stringContaining('循环')}));
  });
  it('releases a one-shot action, resumes the original order and credits the real transfer',async()=>{
    const h=harness();h.d.failure('无法返回');h.observe(10);await advance();
    const perform=vi.fn(()=> 'done' as const);
    expect(h.d.perform(12,perform)).toBe(false);expect(h.d.perform(13,perform)).toBe(false);
    expect(perform).toHaveBeenCalledOnce();
    h.d.delivered(0);expect(h.d.history).toEqual([]);
    h.d.delivered(1);expect(h.d.history[0].evidence).toContain('玩家背包');
  });
  it.each([false,true])('attributes district harvests to arrival, not inventory gained in transit (receipt while moving %s)',async receipt=>{
    const h=harness();let stock=0,atDistrict=false;
    const sample=(tick:number)=>h.d.observe({...base,stock},tick,()=>stock,incident,()=>true);
    h.d.failure('换采区');sample(1);await advance();
    h.d.perform(2,()=>({stage:'descend',remaining:24,arrived:()=>atDistrict}));
    stock++;h.d.collected(base.focus,1);sample(30);
    expect(h.d.history).toEqual([]);
    atDistrict=true;sample(60);
    expect(h.d.history).toEqual([]);
    if(!receipt){h.d.perform(61,()=>'done');sample(90);expect(h.d.history).toEqual([]);}
    stock++;h.d.collected(base.focus,1);
    expect(h.d.history).toContainEqual(expect.objectContaining({ok:true}));
  });

  it('does not repeat a failed sole proposal at the same site until new field evidence appears',async()=>{
    const h=harness();
    h.d.failure('附近无掉落');h.observe(1);await advance();
    h.d.perform(2,()=>'acting');h.d.perform(3,()=>'unavailable');
    const fresh=harness();fresh.d.restore(h.d.history);fresh.d.resurvey=vi.fn();
    fresh.d.failure('附近无掉落');fresh.observe(1);
    expect(fresh.consult).not.toHaveBeenCalled();expect(fresh.d.resurvey).toHaveBeenCalledOnce();
    fresh.observe(1900,{...base,x:45});await advance();expect(fresh.consult).toHaveBeenCalledOnce();
  });
  it('rechecks a carried option at the current location after a delayed response',async()=>{
    const h=harness();
    let resolve!:(r:RecoveryChoice)=>void;
    h.consult.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    const describe=(why:string)=>({...incident(why),options:[{id:'equip-armor:792',description:'制作背包材料可做的防具',scope:'actor' as const}]});
    h.d.failure('多次遇险');h.d.observe(base,1,()=>0,describe,()=>true);
    h.d.observe({...base,hazard:'hostile',x:100},90,()=>0,describe,()=>true);
    resolve({choice:'equip-armor:792',reason:'材料与工位均已核实'});await advance();
    const step=vi.fn(()=> 'done' as const);
    h.d.perform(91,step);expect(step).toHaveBeenCalledWith('equip-armor:792');
  });
  it('follows observed progress in a long native subtask and verifies the original work after the subtask completes',async()=>{
    const h=harness();h.d.failure('多次遇险');h.observe(1);await advance();
    let distance=900,finished=false;
    h.d.perform(2,()=>({inspect:()=>finished?{kind:'complete',evidence:'护甲已穿戴'}:{kind:'running',stage:'forge',remaining:distance}}));
    for(let tick=3000;tick<=18000;tick+=3000){
      h.observe(tick);distance-=130;
    }
    h.d.collected(base.focus,1);expect(h.d.history).toEqual([]);
    finished=true;h.observe(18100,{...base,stock:1});h.observe(18200,{...base,stock:1});expect(h.d.history).toEqual([]);
    h.d.collected(base.focus,1);expect(h.d.history[0].ok).toBe(true);
  });
  it('does not credit an abandoned intervention when the original task later finds an item',async()=>{
    const h=harness();h.d.failure('头顶被堵住');h.observe(1);await advance();
    h.d.perform(2,()=>'acting');
    h.d.perform(3,()=>'unavailable');
    h.d.collected(8,1);
    expect(h.d.history.some(r=>r.ok)).toBe(false);
    expect(h.memory.producers('recovery:work-advanced')).toEqual([]);
  });

  const twoMoves=(why:string)=>({...incident(why),options:[...incident(why).options,
    {id:'descend-opening',description:'进入看见的下方通道'}]});
  async function proposeTwo(){
    const h=harness();
    h.consult.mockResolvedValueOnce({choice:'survey-right',then:['descend-opening'],reason:'右边可以继续下探'});
    h.d.failure('无法取得物品');h.d.observe(base,1,()=>0,twoMoves,()=>true);await advance();
    return h;
  }
  it('rebinds the next action from live evidence, then learns and reuses the executed sequence',async()=>{
    const h=await proposeTwo(), execute=vi.fn(()=> 'done' as const), verify=vi.fn(()=>true);
    h.d.perform(2,execute);h.d.perform(3,execute,undefined,verify);
    expect(verify.mock.calls).toEqual([['descend-opening']]);
    expect(execute.mock.calls).toEqual([['survey-right'],['descend-opening']]);
    expect(h.d.history).toEqual([]);h.d.collected(base.focus,1);
    const next=harness();next.d.restore(h.d.history);
    next.d.failure('无法取得另一种物品');next.d.observe({...base,focus:17},0,()=>0,twoMoves,()=>true);
    expect(next.consult).not.toHaveBeenCalled();
    const replay=vi.fn(()=> 'done' as const);next.d.perform(1,replay);next.d.perform(2,replay,undefined,()=>true);
    next.d.collected(17,1);
    expect(replay.mock.calls).toEqual(execute.mock.calls);
    expect(next.d.history.map(r=>[r.id,r.ok])).toEqual(Array(2).fill(['survey-right>descend-opening',true]));
  });
  it('credits only the executed prefix and never replays a continuation whose conditions disappeared',async()=>{
    const early=await proposeTwo();early.d.perform(2,()=>'done');early.d.collected(base.focus,1);
    expect(early.d.history[0]).toMatchObject({id:'survey-right',description:twoMoves('').options[0].description,ok:true});
    const invalid=await proposeTwo(), execute=vi.fn(()=> 'done' as const);
    invalid.d.perform(2,execute);invalid.d.perform(3,execute,undefined,()=>false);invalid.d.collected(base.focus,1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(invalid.d.history[0]).toMatchObject({id:'survey-right>descend-opening',ok:false});
  });
  it('keeps a demonstrated method through repeated unrelated failures in a bounded world save',async()=>{
    const h=harness();
    const row={id:'survey-left',context:'stalled|cavern|clear|mine',description:'左边干岸',obstacle:'石墙',evidence:'库存增加',ok:true};
    h.d.restore([row,...Array.from({length:31},()=>({...row,id:'backtrack',ok:false,evidence:'倒地'}))]);
    h.d.failure('物品无法拾取');h.observe(1);await advance();h.d.perform(2,()=>'acting');h.d.defeated();
    expect(h.d.history).toHaveLength(32);expect(h.d.history).toContainEqual(row);
    expect(h.d.history[h.d.history.length-1]).toMatchObject({ok:false,site:{itemId:8,x:10,y:12}});
    const restored=harness();restored.d.restore(h.d.history);
    expect(restored.d.observedSites(8)).toContainEqual({itemId:8,x:10,y:12,ok:false});
  });
  it('allows a real detour after resting but refuses endless alternation between two already visited stages',async()=>{
    const h=harness();h.d.failure('矿道被挡');h.observe(1);await advance();
    const leg=(stage:string)=>()=>({stage,remaining:20});
    expect(h.d.perform(2,leg('shaft-A'))).toBe(true);
    h.d.perform(90,leg('shaft-A'),()=>false);h.observe(1700);
    expect(h.d.perform(1800,leg('shaft-B'))).toBe(true);
    expect(h.d.perform(2300,leg('shaft-A'))).toBe(true);
    expect(h.d.perform(2800,leg('shaft-B'))).toBe(true);
    expect(h.d.perform(3001,leg('shaft-A'))).toBe(false);
    expect(h.d.history[0]).toMatchObject({ok:false,evidence:expect.stringContaining('预定时间')});
  });

  it.each([{area:'cavern',hazard:'clear'},{area:'surface',hazard:'lava'}])('declines a delayed answer and does not reuse a dry-surface success in %j',async context=>{
    const h=harness();let resolve!:(r:RecoveryChoice)=>void;
    h.consult.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    h.d.failure('没有掉落');h.observe(1);h.observe(2,{...base,...context});
    resolve({choice:'survey-right',reason:'先前地面干燥'});await advance();
    expect(h.d.perform(3,()=>'acting')).toBe(false);
    expect(h.log).toHaveBeenCalledWith('现场已变化，丢弃解困建议',expect.anything());
    const clear=harness();clear.d.failure('没有掉落');clear.observe(1);await advance();
    clear.d.perform(2,()=>'done');clear.d.collected(8,1);
    const changed=harness(clear.memory);changed.d.restore(clear.d.history);
    changed.d.failure('没有掉落');changed.observe(1,{...base,...context});
    expect(changed.consult).toHaveBeenCalledOnce();
    expect(changed.log.mock.calls.some(([title])=>title==='复用已验证解困经验')).toBe(false);
  });
});
