import { expect, it } from 'vitest';
import { SkillMemory } from '../src/companion/skillMemory';
import { ChatRequests, TaskExecutor, isConversation, localPlan, wellbeingReply } from '../mods/ai_companion/scripts/main';

it('将采集、交付和返程时间留在本地计划中', () => {
  const plan = localPlan('帮我砍 30 个木头，天黑前回来。');
  expect(plan?.steps).toEqual([{kind:'gather',quantity:30},{kind:'deliver'}]);
  expect(plan?.returnAtDusk).toBe(true);
});
it('开放式意图不被关键词截断', () => {
  expect(localPlan('别砍树了，你觉得我们该去哪？')).toBeNull();
  expect(localPlan('把木头给我')?.steps).toEqual([{kind:'deliver'}]);
});
it('根据相关条件复用动作经验，忽略当前位置与无关背包物品', () => {
  const memory = new SkillMemory();
  memory.record('craft:sword', [
    {key:'wood', op:'gte', value:7},
    {key:'workbench', op:'eq', value:true},
  ], [{key:'item:24', op:'delta', value:1}, {key:'wood', op:'delta', value:-7}], true);
  expect(memory.rank('craft:sword', {wood:8, workbench:true, tileX:42, gel:12})).toBeGreaterThan(0);
  expect(memory.rank('craft:sword', {wood:6, workbench:true})).toBe(0);
  expect(memory.rank('craft:sword', {wood:14, workbench:false})).toBe(0);
});
it.each([
  ['给我做一把剑', 'craft', '@sword', 1],
  ['给我做一把木剑', 'craft', '木剑', 1],
  ['做3个火把', 'craft', '火把', 3],
  ['我想要十二个火把', 'obtain', '火把', 12],
  ['获取熔火之怒', 'obtain', '熔火之怒', 1],
  ['帮我获取两把熔火之怒', 'obtain', '熔火之怒', 2],
  ['帮我在身边放几个火把', 'place', '火把', 3],
  ['在我旁边插两根冰雪火把', 'place', '冰雪火把', 2],
  ['放1个火把在我身边', 'place', '火把', 1],
])('本地解析面板指令 %s', (text, kind, item, quantity) => {
  expect(localPlan(String(text))?.steps).toEqual([{kind, item, quantity}]);
});

it('answers a player checking on their teammate after a building request',()=>{
  expect(localPlan('帮我建造一个房子')).toBeNull();
  expect(wellbeingReply('你还好么',{hp:77,maxHp:100,risk:'平静'})).toContain('77/100');
  expect(wellbeingReply('你还好么',{hp:100,maxHp:100,risk:'平静'})).toContain('没受伤');
  expect(isConversation('你觉得我们这次探险怎么样？')).toBe(true);
  expect(isConversation('给我讲个故事')).toBe(true);
  expect(isConversation('你好，帮我放两个火把')).toBe(false);
  expect(isConversation('你喜欢的武器给我做一把')).toBe(false);
  expect(isConversation('聊完天跳起来')).toBe(false);
  expect(localPlan('别在我身边放几个火把')).toBeNull();
});

it('keeps a pending order across a greeting but rejects late replies after a replacement or world unload',()=>{
  const requests=new ChatRequests();
  const pending=requests.begin();
  requests.finish(requests.begin());
  expect(requests.admit(pending)).toBe(true);
  const next=requests.begin();
  expect(requests.admit(next)).toBe(true);
  expect(pending.signal.aborted).toBe(true);
  expect(requests.admit(pending)).toBe(false);
  requests.close();
  expect(requests.admit(next)).toBe(false);
  expect(requests.waiting).toBe(false);
});

it('repairs the saved current step and runs the original tail exactly once',()=>{
  const ran:string[]=[];
  const queue=new TaskExecutor<string>(s=>ran.push(s));
  queue.replace(['砍木头','未知动作','回家']);
  queue.advance('done');
  const saved=JSON.parse(JSON.stringify({current:queue.current,remaining:queue.remaining}));
  const restored=new TaskExecutor<string>(s=>ran.push(s));
  restored.resume(saved.remaining,saved.current);
  restored.repair([]);
  expect(restored.current).toBe('未知动作');
  restored.repair(['放置火把']);
  expect(restored.advance('done')).toBe('pending');
  expect(restored.advance('done')).toBe('done');
  expect(ran).toEqual(['砍木头','未知动作','放置火把','回家']);
});

it('按真实结果推进，打断或失败时丢弃旧计划的剩余步骤', () => {
  const actions:string[] = [];
  const queue = new TaskExecutor<string>(s => actions.push(s));
  queue.replace(['采集','交付']);
  queue.advance('running');
  expect(actions).toEqual(['采集']);
  queue.replace(['探索','返回']);
  expect(queue.advance('failed')).toBe('failed');
  queue.advance('done');
  expect(actions).toEqual(['采集','探索']);
  queue.replace(['采集','交付']);
  expect(queue.advance('done')).toBe('pending');
  expect(queue.advance('done')).toBe('done');
  expect(actions.slice(-2)).toEqual(['采集','交付']);
});
