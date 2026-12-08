// Only a completed game action may teach a request template. The shipped pack uses
// mods/ai_companion/scripts/main.ts both for model dispatch and subsequent local reuse.
import { expect,it } from 'vitest';
import { ExpressionMemory, duskReturn, localPlan } from '../mods/ai_companion/scripts/main';
const known=(s:string)=>['火把','黏性荧光棒','凝胶'].includes(s);
const sizes=(s:string)=>known(s)?9999:undefined;
const request='我急用 2 个火把';
const plan={reply:'我去找火把。',steps:[{kind:'obtain' as const,item:'火把',quantity:2}]};

it('requires game success, saves only a cue/intent, and binds a new concrete item and amount after restore',()=>{
  const m=new ExpressionMemory();
  expect(localPlan(request)).toBeNull();
  m.start(request,plan,true,known);
  expect(m.understand(request,known)).toBeNull();
  expect(m.finish('done')).toBe(true);
  expect(m.snapshot()).toEqual([{frame:'我',cue:'急用',kind:'obtain'}]);
  const restored=new ExpressionMemory(JSON.parse(JSON.stringify(m.snapshot())));
  expect(restored.understand('我急用 三 根黏性荧光棒',known)?.steps).toEqual([{kind:'obtain',item:'黏性荧光棒',quantity:3}]);
  expect(restored.understand('我急用 2 组火把',known,sizes)).toBeNull();
  expect(restored.understand('我急用 1 组火把',known,sizes)?.steps[0].quantity).toBe(9999);
  for(const notOfTemplate of ['你急用3个凝胶','我不急用3个凝胶','我急用3个不存在的东西','我急用3个火把，然后跟我','我急用3个火把吗？','假如我急用3个火把']) {
    expect(restored.understand(notOfTemplate,known)).toBeNull();
  }
});

it('drops failed, cancelled and superseded model interpretations',()=>{
  for(const outcome of ['failed','cancelled'] as const) {
    const m=new ExpressionMemory();
    m.start(request,plan,true,known); expect(m.finish(outcome)).toBe(false);
    expect(m.snapshot()).toEqual([]);
  }
  const m=new ExpressionMemory();
  m.start(request,plan,true,known);
  m.start('停下',{reply:'好',steps:[{kind:'wait'}]},false,known);
  expect(m.finish('done')).toBe(false);
});

it('requires a single unambiguous and correctly bound model task',()=>{
  for(const [text,modelPlan,fromModel] of [
    [request,plan,false],
    [request,{...plan,returnAtDusk:true},true],
    [request,{...plan,steps:[]},true],
    [request,{...plan,steps:[...plan.steps,{kind:'follow' as const}]},true],
    ['我急用 3 个火把',plan,true],
    ['我急用 2 个凝胶',plan,true],
    ['我急用 2 个新奇货物',{...plan,steps:[{...plan.steps[0],item:'新奇货物'}]},true],
    ['我不急用 2 个火把',plan,true],
    ['帮我先挖再做 2 个火把',plan,true],
    ['如果我急用 2 个火把',plan,true],
    ['你觉得我急用 2 个火把？',plan,true],
  ] as const) {
    const m=new ExpressionMemory();
    m.start(text,{...modelPlan,steps:[...modelPlan.steps]},fromModel,known);
    expect(m.finish('done')).toBe(false);
  }
});
it('keeps a count of stacks separate from individual units and returns according to the current activity',()=>{
  expect(localPlan('做一组火把',sizes)?.steps).toEqual([{kind:'craft',item:'火把',quantity:9999}]);
  expect(localPlan('做两组火把',sizes)?.steps).toEqual([]);
  expect(localPlan('做一组火把')?.steps).toEqual([]);
  expect(localPlan('帮我砍一组木头',()=>9999)?.steps).toEqual([{kind:'gather',quantity:9999}]);
  expect(duskReturn('gather')).toEqual({kind:'deliver'});
  for(const activity of ['craft','mine','hunt','pickup','obtain','explore'] as const)
    expect(duskReturn(activity)).toEqual({kind:'follow'});
  expect(localPlan('做3个火把，天黑前回来',sizes)).toMatchObject({returnAtDusk:true,
    steps:[{kind:'craft',item:'火把',quantity:3},{kind:'follow'}]});
});
