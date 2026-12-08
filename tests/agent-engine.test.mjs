import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bindInterface } from '../packages/agent-engine/interface.mjs';
import { connectGame } from '../packages/agent-engine/adapter.mjs';
import { createAgentServer, interpreterFromEnvironment, modelFromEnvironment } from '../packages/agent-engine/server.mjs';

const target = {key: 'gate', op: 'eq', value: 'open'};
const spec = {game: 'canal', version: '1', rules: 'The gate controls a canal.',
  actions: [{id: 'ring', description: 'Ring the bell'}, {id: 'pump', description: 'Run the pump'},
    {id: 'lift', description: 'Lift the gate', when: [{key: 'pressure', op: 'eq', value: true}]}]};

function canal(game = 'canal') {
  let gate = 'closed', pressure = false, reads = 0;
  return {
    describe() { reads++; return {...spec, game}; },
    observe: () => ({gate, pressure}),
    available: () => pressure ? ['ring', 'lift'] : ['ring', 'pump'],
    execute(id) {
      if (id === 'pump') pressure = true;
      if (id === 'lift' && pressure) gate = 'open';
      return true; // Bell completes normally but changes none of the measured facts.
    },
    get reads() { return reads; },
  };
}
function storage() {
  const values = new Map();
  return {getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v)};
}
const servers = [], directories = [];
async function start(directory, propose, interpret) {
  const server = createAgentServer({directory, propose, interpret});
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  servers.push(server);
  return async (path, body, headers = {}) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/v1/' + path, {
      method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)});
    return {status: res.status, ...await res.json()};
  };
}
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise(resolve => s.close(resolve));
  }
  for (const d of directories.splice(0)) await rm(d, {recursive: true, force: true});
});

describe('a new game provides one interface and real execution receipts', () => {
  it('discovers a sequence, replays it on a fresh host without model calls, and isolates games', async () => {
    const store = storage(), first = canal();
    const agent = await connectGame(first, {storage: store});
    const report = await agent.run('Open the gate', target);
    expect(report.status).toBe('complete');
    expect(report.steps.map(s => s.action)).toEqual(['ring', 'pump', 'ring', 'lift']);
    expect(report.steps[0].advanced).toBe(false);
    expect(first.reads).toBe(1);
    const replay = await connectGame(canal(), {storage: store, propose: () => {throw Error('unexpected model call');}});
    const repeat = await replay.run('Let the boat through', target);
    expect(repeat.steps.map(s => [s.action, s.source])).toEqual([['pump', 'experience'], ['lift', 'experience']]);
    const unrelated = await connectGame(canal('separate-game'), {storage: store});
    expect(unrelated.memory.size).toBe(0);
  });
  it('reads a game API manifest once, binds methods to their host and respects the advertised arguments', async () => {
    const api = {level:0, read(){return this.level;}, fill(amount){this.level += amount; return true;}};
    const manifest = {game:'cistern', version:'1', facts:{level:'read'},
      actions:[{id:'fill', description:'Fill cistern', call:'fill', args:[2]}]};
    const host = bindInterface(api, manifest);
    manifest.actions[0].args[0] = 99;
    const agent = await connectGame(host);
    expect((await agent.run('Fill', {key:'level',op:'gte',value:4})).status).toBe('complete');
    expect(api.level).toBe(4);
    expect(() => bindInterface(api, {...manifest, facts:{level:'missing'}})).toThrow();
  });
  it('checks the live game again after a slow planner', async () => {
    let active = true, executed = 0;
    const adapter = {describe: () => spec, observe: () => ({gate: 'closed', power: active}),
      available: () => active ? ['pump'] : [], execute: () => { executed++; return true; }};
    const agent = await connectGame(adapter, {propose: async () => { active = false; return 'pump'; }});
    expect((await agent.run('Open', target)).status).toBe('blocked');
    expect(executed).toBe(0);
  });
  it('stays usable when browser storage denies reads', async () => {
    const agent = await connectGame(canal(), {storage: {getItem() {throw Error();}, setItem() {throw Error();}}});
    expect((await agent.run('Open', target)).status).toBe('complete');
  });
  it('handles exhausted actions and ignores an invented model action', async () => {
    const world = canal();
    const agent = await connectGame(world, {propose: () => 'not-registered'});
    expect((await agent.run('Open', target)).status).toBe('complete');
    world.available = () => [];
    expect((await agent.run('Open', target)).steps).toEqual([]);
  });
  it('uses no provider without a key and falls back when the provider fails', async () => {
    expect(modelFromEnvironment({})).toBeUndefined();
    const planner = modelFromEnvironment({OPENAI_API_KEY:'test'}, async () => {throw Error();});
    const agent = await connectGame(canal(), {propose: planner});
    expect((await agent.run('Open', target)).status).toBe('complete');
  });
  it('requires a registered intent and current instruction before accepting a model command', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agent-language-test-'));
    directories.push(dir);
    let answer;
    const api = await start(dir, undefined, () => answer);
    const {session} = await api('register', {...spec, intents:[{id:'ship', description:'Ship crates', fields:{count:'integer'}}]});
    const ask = message => api('interpret', {session, message, facts:{crates:5}});
    answer = {reply:'Dispatching two crates', intent:'ship', args:{count:2}, instruction:'ship two'};
    expect(await ask('Please ship two')).toMatchObject({status:200, intent:'ship', args:{count:2}});
    expect((await ask('How is that going?')).status).toBe(502);
    answer = {...answer, intent:'invented', instruction:'invented'};
    expect((await ask('invented')).status).toBe(502);
    answer = {reply:'Hello!', intent:null, args:{count:100}};
    expect(await ask('Hello')).toMatchObject({intent:null, args:{}});
  });
  it('teaches a novel native goal through its registered operations and uses host feedback to repair only the remainder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agent-native-teacher-'));
    directories.push(dir);
    const goal = 'Ready the canal for our visitor';
    const fill = {intent:'fill', args:{litres:2}}, open = {intent:'open',args:{}}, unlatch = {intent:'latch',args:{released:true}};
    const sent = [];
    const interpret = interpreterFromEnvironment({OPENAI_API_KEY:'synthetic-test-key'}, async (_url, request) => {
      const {messages,response_format} = JSON.parse(request.body);
      expect(response_format).toEqual({type:'json_object'});
      expect(messages[0].content).toContain('JSON');
      const data = JSON.parse(messages[1].content);
      sent.push({data, prompt:messages[0].content});
      const answer = data.steps ? {coversGoal:true,reason:'The steps fill and open the lock.'} :
        data.message === 'Hello' ? {reply:'Hi!',intent:null,args:{},steps:[]} :
        {reply:'I will try this sequence.',instruction:goal,intent:null,args:{},steps:data.failure ? [unlatch,open] : [fill,open]};
      return {ok:true,json:async () => ({choices:[{message:{content:JSON.stringify(answer)}}]})};
    });
    const api = await start(dir, undefined, interpret);
    const {session} = await api('register', {...spec, intents:[
      {id:'fill',description:'Fill the lock',fields:{litres:'integer'}},
      {id:'open',description:'Open the lock doors',fields:{}},
      {id:'latch',description:'Use the latch',fields:{released:'boolean'}}]});
    const ask = (message, extras={}) => api('interpret', {session, message, facts:{water:0}, multiStep:true, ...extras});
    const first = await ask(goal);
    expect(first).toMatchObject({status:200,intent:null,instruction:goal,steps:[fill,open]});
    const failure={instruction:goal,completed:[fill],step:open,observation:'The doors stayed shut because of the latch.'};
    const repaired = await ask(goal, {facts:{water:2,latched:true}, failure});
    expect(repaired).toMatchObject({status:200,instruction:goal,steps:[unlatch,open]});
    expect(sent[2].data).toMatchObject({facts:{water:2,latched:true},failure,history:[{message:goal,reply:first.reply}]});
    expect(sent[2].prompt).toContain('only the remaining steps');
    expect(sent[3].data).toMatchObject({originalGoal:goal,facts:{water:2,latched:true},completed:[fill],
      observation:failure.observation,failedStep:open,steps:[unlatch,open],intents:sent[2].data.intents});
    expect(await ask('Hello')).toEqual({status:200,reply:'Hi!',intent:null,args:{},steps:[]});
    expect(sent).toHaveLength(5);
  });
  it('independently rejects valid but irrelevant movement and binds an approved continuation to the original player goal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agent-native-review-'));
    directories.push(dir);
    const goal='请把两块石头放到我的背包里', followup='学一下，再试试';
    const jump={intent:'jump',args:{}}, give={intent:'give',args:{item:'stone',count:2}};
    const sent=[];
    let proposed=jump, resume=goal, serviceDown=false;
    const interpret=interpreterFromEnvironment({OPENAI_API_KEY:'synthetic-test-key'},async (_url,request)=>{
      const {messages}=JSON.parse(request.body), data=JSON.parse(messages[1].content);
      expect(messages[0].content).toContain('JSON');
      sent.push(data);
      let answer;
      if(data.steps){
        if(serviceDown)return {ok:false};
        const meets=data.steps[0].intent==='give' && data.originalGoal===goal;
        answer={coversGoal:meets,reason:meets?'会向玩家交付指定数量的石头。':'跳跃不会把石头交给你。'};
      }else if(!data.multiStep)answer={reply:'我跳一下。',instruction:data.message,...jump};
      else answer={reply:'我来试试。',instruction:data.message,intent:null,args:{},steps:[proposed],resumeInstruction:resume};
      return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(answer)}}]})};
    });
    const api=await start(dir,undefined,interpret);
    const {session}=await api('register',{...spec,intents:[
      {id:'jump',description:'Jump and land',fields:{}},
      {id:'give',description:'Transfer an item from companion inventory to player inventory',fields:{item:'text',count:'integer'}}]});
    const ask=(extras={})=>api('interpret',{session,message:followup,multiStep:true,facts:{unresolvedRequest:goal,stone:2},...extras});
    expect(await ask()).toEqual({status:200,reply:'跳跃不会把石头交给你。',intent:null,args:{},steps:[]});
    expect(sent[1]).toMatchObject({originalGoal:goal,message:followup,resumeInstruction:goal,steps:[jump],facts:{stone:2}});
    expect(sent[1]).not.toHaveProperty('reply');
    proposed=give;
    expect(await ask()).toMatchObject({status:200,instruction:followup,resumeInstruction:goal,steps:[give]});
    serviceDown=true;
    expect(await ask()).toMatchObject({status:200,intent:null,steps:[]});
    resume='一条不同的原始命令';
    expect((await ask()).status).toBe(502);
    expect(sent).toHaveLength(7);
    expect(await ask({message:'跳一下',multiStep:false})).toMatchObject({status:200,...jump});
    expect(sent).toHaveLength(8);
  });
  it('validates the entire native procedure, typed failure reports and current instruction before returning any executable steps', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agent-native-validation-'));
    directories.push(dir);
    let answer, calls=0;
    const api = await start(dir, undefined, () => {calls++; return answer;});
    const {session} = await api('register', {...spec, intents:[{id:'load',description:'Load a crate',fields:{size:'integer'}}]});
    const goal='Prepare two shipments', step={intent:'load',args:{size:2}};
    const ask=(extras={})=>api('interpret',{session,message:goal,facts:{crates:3},multiStep:true,...extras});
    const plan={reply:'I will prepare them.',instruction:goal,intent:null,args:{},steps:[step]};
    for (const extra of [{steps:[step,{intent:'invented',args:{}}]}, {steps:[step,{intent:'load',args:{size:'2'}}]},
      {steps:[{intent:'load',args:{size:2,ignored:true}}]}, {steps:Array(13).fill(step)}, {intent:'load'}, {instruction:'past command'}]) {
      answer = {...plan,...extra};
      expect(await ask()).toEqual({status:502,error:'The model did not return a supported reply'});
    }
    answer=plan;
    expect((await ask({multiStep:false})).status).toBe(502);
    const count=calls;
    const failure={instruction:goal,completed:[step],step,observation:{door:'closed'}};
    for (const bad of [{completed:['load']},{step:{intent:'other',args:{}}},{observation:[]},{instruction:''}])
      expect((await ask({failure:{...failure,...bad}})).status).toBe(400);
    expect(calls).toBe(count);
    expect((await ask({failure:{...failure,completed:Array(12).fill(step)}})).status).toBe(502);
    answer={reply:'Starting.',instruction:goal,...step};
    expect(await ask()).toEqual({status:200,...answer,steps:[step]});
    expect(await ask({multiStep:false})).toEqual({status:200,reply:'Starting.',...step});
  });
  it('binds native receipts to the chosen action, supports retries and restores after restart', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agent-engine-test-'));
    directories.push(dir);
    const api = await start(dir, () => 'pump');
    expect((await api('register', spec, {origin:'http://example.invalid'})).status).toBe(403);
    const {session} = await api('register', spec);
    const facts = {pressure: false, gate: 'closed'};
    const input = {session, goal: 'Raise pressure', facts, actions: ['ring', 'pump'],
      target: {key: 'pressure', op: 'eq', value: true}};
    const plan = await api('decide', input);
    expect(plan).toMatchObject({status:200, action:'pump', source:'model'});
    expect((await api('decide', input)).decision).toBe(plan.decision);
    expect((await api('learn', {session, decision:'unknown', success:true, after:facts})).status).toBe(409);
    const receipt = {session, decision:plan.decision, success:true, after:{...facts, pressure:true}};
    expect(await api('learn', receipt)).toEqual({status:200, recorded:true, advanced:true});
    expect(await api('learn', receipt)).toEqual({status:200, recorded:true, advanced:true});
    expect((await api('decide', {...input, actions:['lift']})).source).toBe('blocked');
    expect((await api('decide', {...input, actions:[], facts:receipt.after})).source).toBe('complete');
    // A separate process can reconstruct knowledge using only the persisted evidence.
    const other = await start(dir);
    const restored = await other('register', spec);
    expect(await other('decide', {...input, session:restored.session})).toMatchObject({source:'experience', action:'pump'});
    const upgraded = await other('register', {...spec, version:'2'});
    expect(await other('decide', {...input, session:upgraded.session})).toMatchObject({source:'explore', action:'ring'});
  });
});
