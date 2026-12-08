// Companion plans are model output. Only skills the world adapter implements may execute.
import { expect, it, vi } from 'vitest';
import { validatePlan, validateRecoveryChoice, companionPlanner } from '../tools/companion-planner.mjs';

const choices = [{id:'observe',description:'观察水岸'},{id:'bridge',description:'向对岸铺路'}];

it('returns only the recovery decision that belongs to this incident', () => {
  const decision = {choice:'bridge',reason:' 对岸有落脚处。 ',steps:[{kind:'deliver'}]};
  expect(validateRecoveryChoice(decision,choices)).toEqual({choice:'bridge',reason:'对岸有落脚处。'});
  expect(() => validateRecoveryChoice(decision,[choices[0]])).toThrow();
});

it('preserves the requested order of up to two follow-ups and omits an empty sequence',()=>{
  const moves=[...choices,{id:'cross',description:'走到岸边'}],first={choice:'observe',reason:'观察已发现的对岸。'};
  expect(validateRecoveryChoice({...first,then:[]},moves)).toEqual(first);
  for(const then of [['bridge'],['bridge','cross'],['cross','bridge']]){
    expect(validateRecoveryChoice({...first,then},moves)).toEqual({...first,then});
  }
});

it.each([
  {then:'bridge'}, {then:null}, {then:[null]}, {then:['unknown']}, {then:['observe']},
  {then:['bridge','bridge']}, {then:['bridge','observe']}, {then:['bridge','cross','gather']},
])('rejects the entire recovery sequence for invalid follow-ups %#',({then})=>{
  const moves=[...choices,{id:'cross',description:'上岸'},{id:'gather',description:'取物'}];
  expect(()=>validateRecoveryChoice({choice:'observe',reason:'观察。',then},moves)).toThrow();
});

it.each([null,{choice:'follow',reason:'绕路'},{choice:'observe',reason:''},
  {choice:'observe',reason:'很长'.repeat(150)},{reply:'绕路',steps:[]}])('rejects malformed or invented recovery decisions %#', value => {
  expect(() => validateRecoveryChoice(value,choices)).toThrow();
});

it('keeps the order of gathering and delivery, including quantity', () => {
  const steps = [{ kind: 'gather', quantity: 5 }, { kind: 'deliver' }];
  expect(validatePlan({ reply: ' 好 ', steps })).toEqual({ reply: '好', steps });
  expect(validatePlan({reply: '你好', steps: []}).steps).toEqual([]);
});

it.each([
  [{kind: 'unknown'}],
  [{kind: 'gather', quantity: 0}],
  [{kind: 'gather', quantity: 1.5}],
  Array(7).fill({kind: 'wait'}),
].map(steps => ({steps})))('rejects invalid plans atomically', ({steps}) => {
  expect(() => validatePlan({reply:'好', steps})).toThrow();
});

it('blocks browser cross-site calls to both routes before reading the request or calling the model', async () => {
  const routes=new Map();
  companionPlanner().configurePreviewServer({middlewares:{use:(path,handler)=>routes.set(path,handler)}});
  for(const path of ['/api/companion/plan','/api/companion/models']){
    const res={writeHead:vi.fn(),end:vi.fn()};
    await routes.get(path)({headers:{'sec-fetch-site':'cross-site',origin:'https://foreign.example',host:'game.example.test'}},res);
    expect(res.writeHead.mock.calls[0][0]).toBe(403);
  }
});

it('preserves the requested dusk condition and rejects malformed conditions', () => {
  const plan = {reply: '天黑前回来', steps: [{kind: 'gather', quantity: 10}, {kind: 'deliver'}]};
  expect(validatePlan({...plan, returnAtDusk: true})).toEqual({...plan, returnAtDusk: true});
  expect(validatePlan({...plan, returnAtDusk: false})).toEqual({...plan, returnAtDusk: false});
  expect(() => validatePlan({...plan, returnAtDusk: 'yes'})).toThrow();
});

it('accepts a single grounded item goal and keeps recipe inspection read-only', () => {
  const steps = [{kind:'obtain',item:'@artifact',quantity:1}];
  expect(validatePlan({reply:'装备',steps}).steps).toEqual(steps);
  expect(validatePlan({reply:'查询',steps:[],inspect:['草剑','毒刺']})).toMatchObject({steps:[],inspect:['草剑','毒刺']});
  expect(() => validatePlan({reply:'查询',steps:[],inspect:['']})).toThrow();
  expect(() => validatePlan({reply:'数量',steps:[{kind:'craft',item:'火把',quantity:10000}]})).toThrow();
});
