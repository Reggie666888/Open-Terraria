// Authority: simulated game API receipts and post-action facts. A teacher's answer alone never finishes a goal.
import {describe, expect, it, vi} from 'vitest';
import {connectGame} from '../packages/agent-engine/adapter.mjs';
import {RoutineBook} from '../packages/agent-engine/routines.mjs';
import {teacherFromEnvironment} from '../packages/agent-engine/server.mjs';

function storage() {
  const rows = new Map();
  return {rows, getItem: k => rows.get(k) ?? null, setItem: (k,v) => rows.set(k,v)};
}

function pumpStation() {
  const state = {primed:false, valve:'closed'};
  return {
    describe: () => ({game:'valley-canal',version:'1',rules:'An old gate controls the canal.',
      actions:[{id:'prime',description:'Prime the pump'}, {id:'signal',description:'Ring the bell'},
        {id:'turn',description:'Turn valve',when:[{key:'primed',op:'eq',value:true}]}]}),
    observe: () => ({...state}),
    available: () => state.primed ? ['signal','turn'] : ['prime','signal'],
    execute(id) {
      if (id === 'prime') state.primed = true;
      if (id === 'turn' && state.primed) state.valve = 'open';
      return true;
    },
  };
}

function observatory() {
  const state = {lens:'empty', exposure:0};
  return {
    describe: () => ({game:'observatory',version:'1',rules:'The camera accepts an interchangeable lens.',
      actions:[{id:'mount',description:'Fit lens'}, {id:'shutter',description:'Take exposure'}]}),
    observe: () => ({...state}),
    available: () => ['mount','shutter'],
    execute(id) {
      if (id === 'mount') state.lens = 'glass';
      if (id === 'shutter' && state.lens === 'glass') state.exposure++;
      return true;
    },
  };
}

describe('procedures taught through the game adapter', () => {
  it('asks a teacher about an unfamiliar goal, reports a failed experiment, and retains the verified prefix after repair', async () => {
    const target = {key:'valve',op:'eq',value:'open'}, goal = '让搁浅的渡船通行', store = storage();
    const requests=[];
    const send=vi.fn(async(_url, options)=>{
      const body=JSON.parse(options.body);
      expect(body.model).toBe('test-teacher');
      const input=JSON.parse(body.messages[1].content);
      requests.push(input);
      const lesson={steps:input.feedback?['turn']:['prime','signal']};
      return Response.json({choices:[{message:{content:JSON.stringify(lesson)}}]});
    });
    const teach=teacherFromEnvironment({OPENAI_API_KEY:'disposable-test-only',AGENT_MODEL:'test-teacher'},send);
    const agent = await connectGame(pumpStation(), {storage:store, teach});
    const first = await agent.run(goal, target);
    expect(first).toMatchObject({status:'complete',steps:[
      {action:'prime',source:'teaching',advanced:true},
      {action:'signal',source:'teaching',advanced:false},
      {action:'turn',source:'teaching',advanced:true},
    ]});
    expect(requests[0]).toMatchObject({goal,target,game:'valley-canal',available:['prime','signal']});
    expect(requests[1]).toMatchObject({completed:['prime'],available:['signal','turn'],
      feedback:{reason:'no-verified-effect',action:'signal',before:{primed:true},after:{valve:'closed'}}});
    const next = await connectGame(pumpStation(), {storage:store});
    expect((await next.run(goal,target)).steps.map(s=>[s.action,s.source]))
      .toEqual([['prime','routine'],['turn','routine']]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('teaches another game a two-exposure procedure without importing a goal or actions from the first game', async () => {
    const target = {key:'exposure',op:'gte',value:2}, goal='给望远镜留下两张底片', store=storage();
    const teach=vi.fn().mockResolvedValueOnce({steps:['invented-action'],check:{key:'lens',op:'eq',value:'empty'}})
      .mockResolvedValueOnce({steps:['mount','shutter','shutter']});
    const agent=await connectGame(observatory(),{storage:store,teach});
    expect((await agent.run(goal,target)).steps.map(s=>s.action)).toEqual(['mount','shutter','shutter']);
    expect(teach.mock.calls[1][0].feedback.reason).toBe('different-target');
    const offline=await connectGame(observatory(),{storage:store});
    expect((await offline.run(goal,target)).steps.map(s=>s.source)).toEqual(['routine','routine','routine']);
    const foreign=await connectGame(pumpStation(),{storage:store,teach:vi.fn().mockResolvedValue({steps:['prime','turn']})});
    expect((await foreign.run(goal,{key:'valve',op:'eq',value:'open'})).steps.map(s=>s.source)).toEqual(['teaching','teaching']);
  });

  it('returns to the teacher when a previously reliable action no longer works in the live scene',async()=>{
    const target={key:'valve',op:'eq',value:'open'}, store=storage();
    const original=await connectGame(pumpStation(),{storage:store});
    expect((await original.run('通航',target)).status).toBe('complete');
    const host=pumpStation(), observe=host.observe, execute=host.execute;
    let backup=false;
    host.observe=()=>({...observe(),backup});
    host.execute=id=>{
      if(id==='signal')backup=true;
      if(id==='turn' && !backup)return false;
      return execute(id);
    };
    const teach=vi.fn().mockResolvedValue({steps:['signal','turn']});
    const agent=await connectGame(host,{storage:store,teach});
    expect((await agent.run('通航',target)).steps.map(s=>[s.action,s.success,s.source])).toEqual([
      ['prime',true,'experience'],['turn',false,'experience'],['signal',true,'teaching'],['turn',true,'teaching'],
    ]);
    expect(teach.mock.calls[0][0]).toMatchObject({completed:['prime'],feedback:{action:'turn',reason:'no-verified-effect'}});
  });

  it('does not save a model suggestion with unexecuted steps, an unobserved goal, or a late cancellation', async () => {
    const target={key:'exposure',op:'gte',value:1}, store=storage();
    let host=observatory(), agent=await connectGame(host,{storage:store,teach:()=>({steps:['mount','shutter','shutter']})});
    expect((await agent.run('one',target)).status).toBe('complete');
    host=observatory(); agent=await connectGame(host,{storage:store,teach:()=>({steps:['mount']})});
    expect((await agent.run('one',{...target,value:100},{limit:1})).status).toBe('limit');
    host=observatory(); const abort=new AbortController(),fresh=storage();
    agent=await connectGame(host,{storage:fresh,teach:()=>{abort.abort();return {steps:['mount','shutter']};}});
    await expect(agent.run('one',target,{signal:abort.signal})).rejects.toThrow();
    expect([...store.rows.keys()].some(k=>k.startsWith('agent.routines.'))).toBe(false);
    expect([...fresh.rows.keys()].some(k=>k.startsWith('agent.routines.'))).toBe(false);
  });
});

const contract = {
  scope: 'grid-v2',
  readStep: raw => raw?.kind === 'place' && Array.isArray(raw.cells) && raw.cells.every(Number.isInteger)
    ? {kind:'place',cells:[...raw.cells]} : undefined,
  readCheck: raw => raw?.key==='supported' ? {key:raw.key} : undefined,
};
const layout={steps:[{kind:'place',cells:[0,1]},{kind:'place',cells:[2]}],check:{key:'supported'}};

it('certifies only complete receipts owned by that book and isolates failed replacements and restored characters', () => {
  const book=new RoutineBook(contract), other=new RoutineBook(contract);
  const prove=()=>{
    const trial=book.start('垫高入口',layout);
    expect(trial.record(1,true)).toBe(false);
    expect(trial.record(0,true)).toBe(true);
    expect(trial.record(0,true)).toBe(true);
    return trial;
  };
  let trial=prove();
  expect(book.finish(trial,true)).toBe(false);
  expect(book.recall('垫高入口')).toBeUndefined();
  trial=prove(); trial.record(1,true);
  expect(other.finish(trial,true)).toBe(false);
  expect(book.finish(trial,true,'入口台阶')).toBe(true);
  expect(book.finish(trial,true)).toBe(false);
  for(const verified of [false,true]) {
    const failed=book.start('垫高入口',{steps:[{kind:'place',cells:[7]}],check:layout.check});
    failed.record(0,!verified);
    expect(book.finish(failed,verified)).toBe(false);
  }
  const saved=JSON.parse(JSON.stringify(book.snapshot()));
  expect(new RoutineBook(contract,saved).recall('入口台阶')).toEqual(layout);
  expect(new RoutineBook({...contract,scope:'grid-v3'},saved).recall('垫高入口')).toBeUndefined();
  expect(other.recall('垫高入口')).toBeUndefined();
  expect(book.recall('你觉得入口台阶怎么样？')).toBeUndefined();
  expect(book.start('arbitrary',{steps:[{kind:'unregistered'}],check:layout.check})).toBeUndefined();
  expect(book.start('arbitrary',{steps:layout.steps,check:{key:'always'}})).toBeUndefined();
  const poisoned=JSON.parse('{"kind":"place","cells":[0],"__proto__":{"accepted":true}}');
  expect(book.start('arbitrary',{steps:[poisoned],check:layout.check})).toBeUndefined();
  expect({}.accepted).toBeUndefined();
});
