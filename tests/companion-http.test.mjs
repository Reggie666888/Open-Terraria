// Companion protocol is a mod extension. Its authority is tools/companion-planner.mjs.
// Validate boundary behavior separately from the model and from world simulation.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { companionPlanner } from '../tools/companion-planner.mjs';

const incident = {
  goal:{kind:'obtain',item:'木剑'},
  obstacle:'道路被液体淹没', observation:{visibleBank:true,wood:12},
  options:[{id:'bridge',description:'向可见的岸边架桥',cost:{wood:4}},{id:'observe',description:'观察另一处岸边'}],
  attempts:[{id:'observe',result:'发现对岸'}],
};

async function post(payload, streaming=true, headers={}) {
  const use=vi.fn();
  companionPlanner().configurePreviewServer({middlewares:{use}});
  const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]),{
    method:'POST',socket:{remoteAddress:'192.0.2.20'},
    headers:{origin:'http://localhost:5271',host:'localhost:5271','content-type':'application/json',
      accept:streaming?'application/x-ndjson':'application/json',...headers},
  });
  const chunks=[];
  const res={
    writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},
    write(chunk){chunks.push(chunk);},
    end(chunk){if(chunk) chunks.push(chunk);this.writableEnded=true;},
  };
  await use.mock.calls[0][1](req,res);
  const result=chunks.join('').trim();
  return {status:res.status,headers:res.headers,data:streaming?result.split('\n').map(row=>JSON.parse(row)):JSON.parse(result)};
}

function mockProvider(content) {
  vi.stubEnv('OPENAI_API_KEY','test-key-for-protocol-only');
  const usage={prompt_tokens:17,completion_tokens:9,total_tokens:26};
  const send=vi.fn().mockImplementation(async()=>Response.json({model:'test-model-returned-by-provider',usage,
    choices:[{message:{content,reasoning_content:'provider-internal-data'}}]}));
  vi.stubGlobal('fetch',send);
  return send;
}

beforeEach(()=>vi.stubEnv('SW_COMPANION_CONFIG_DIR',join(tmpdir(),'companion-http-test-'+randomUUID())));
afterEach(()=>{
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('companion local planner', () => {
  const oldOrder=[{role:'user',content:'帮我建造一个房子'},{role:'assistant',content:'没有识别出物品 木板'}];

  it.each([true,false])('checks an unfamiliar goal with the full adapter contract before admitting a lesson (%s)',async verified=>{
    const message='给我发一个离地信号',steps=[{kind:'jump',quantity:2}],check={kind:'action',step:0};
    const send=mockProvider(JSON.stringify({verified,instruction:message,reason:'检查玩家要的信号与动作次数。'}));
    send.mockImplementationOnce(async()=>Response.json({choices:[{message:{content:JSON.stringify({
      reply:'试试这个动作。',instruction:message,steps,check})}}]}));
    const {data}=await post({mode:'teach',message,state:{grounded:true},completed:[],feedback:'上次没有成功起跳'},false);
    expect(send).toHaveBeenCalledTimes(2);
    const payloads=send.mock.calls.map(([,init])=>JSON.parse(JSON.parse(init.body).messages.at(-1).content));
    for(const [,init] of send.mock.calls){
      const body=JSON.parse(init.body);
      expect(body.response_format.type).toBe('json_object');
      expect(body.messages.some(msg=>/JSON/i.test(msg.content))).toBe(true);
    }
    expect(payloads[0]).toMatchObject({mode:'teach',message,feedback:'上次没有成功起跳',actions:{
      jump:{operation:expect.any(String)},buildStructure:{operation:expect.any(String)}}});
    expect(payloads[1]).toMatchObject({mode:'verify-lesson',message,completed:[],steps,check});
    expect(data.steps).toEqual(verified?steps:[]);
    if(!verified)expect(data.teaching).toBe('blocked');
  });

  it('rejects a lesson containing an unregistered operation before executing or learning it',async()=>{
    const message='飞到月亮上';
    const send=mockProvider(JSON.stringify({reply:'去试试。',instruction:message,steps:[{kind:'flyToMoon'}],check:{kind:'action',step:0}}));
    const {data}=await post({mode:'teach',message},false);
    expect(data).toMatchObject({teaching:'blocked',steps:[]});
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('normalizes the action field returned by the configured provider and rejects two contradictory action IDs',async()=>{
    const message='在我身边建墙，阻挡怪物';
    const pattern=[0,-1,-2,-3,-4].map(dy=>({dx:0,dy}));
    const step={action:'buildStructure',item:'木材',pattern},check={kind:'structure',step:0};
    const lesson=steps=>JSON.stringify({reply:'我试搭这堵墙。',instruction:message,steps,check});
    const send=mockProvider(JSON.stringify({verified:true,instruction:message,reason:'五格实心方块形成竖墙。'}));
    send.mockImplementationOnce(async()=>Response.json({choices:[{message:{content:lesson([step])}}]}));
    expect((await post({mode:'teach',message},false)).data.steps).toEqual([{kind:step.action,item:step.item,quantity:5,pattern}]);
    send.mockImplementationOnce(async()=>Response.json({choices:[{message:{content:lesson([{...step,kind:'jump'}])}}]}));
    expect((await post({mode:'teach',message},false)).data).toMatchObject({steps:[],teaching:'blocked'});
  });

  it('answers conversation in plain Chinese without giving the actor a command',async()=>{
    const send=mockProvider('那片森林挺安静，我喜欢。');
    expect((await post({mode:'conversation',message:'你喜欢森林吗？',history:oldOrder},false)).data)
      .toEqual({reply:'那片森林挺安静，我喜欢。',steps:[]});
    const request=JSON.parse(send.mock.calls[0][1].body);
    expect(request.response_format.type).toBe('text');
    expect(request.messages.slice(1,-1)).toEqual(oldOrder);
    expect(JSON.parse(request.messages.at(-1).content).message).toBe('你喜欢森林吗？');
  });

  it('does not dispatch a repeated historical job attributed to the wrong turn',async()=>{
    const send=mockProvider(JSON.stringify({reply:'我去帮你建房。',steps:[{kind:'craft',item:'木板'}],instruction:'帮我建造一个房子'}));
    const result=await post({message:'那时候是什么感觉？',history:oldOrder},false);
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(JSON.parse(send.mock.calls[1][1].body).messages[1].content).history).toEqual([]);
    expect(result.data.steps).toEqual([]);
    expect(result.data.reply).not.toContain('建房');
  });

  it('keeps an unknown proposal between admitted steps and requires an executable repair',async()=>{
    const steps=[{kind:'place',item:'火把',quantity:2},{kind:'lightTorch',quantity:1},{kind:'wait'}];
    const send=mockProvider(JSON.stringify({reply:'我去办。',steps}));
    const result=await post({message:'在这里放灯，然后等我'},false);
    expect(result.data.steps).toEqual([steps[0],{kind:'unresolved',requestedKind:'lightTorch',quantity:1},steps[2]]);
    const repair={step:result.data.steps[1],reason:'未识别动作',completed:['放2个火把'],remaining:[steps[2]]};
    expect((await post({message:'在这里放灯，然后等我',repair},false)).status).toBe(502);
    expect(JSON.parse(send.mock.calls[1][1].body).messages[0].content).toContain('只改写 repair.step');
  });
  it.each([
    ['192.0.2.1', 'http://localhost:5271', '{}', 400],
    ['127.0.0.1', 'http://localhost:5271', '{', 400],
    ['127.0.0.1', 'http://localhost:5271', '{"message":""}', 400],
    ['127.0.0.1', 'http://localhost:5271', ' '.repeat(16500), 413],
  ])('rejects invalid incoming requests %#', async (address, origin, body, expected) => {
    const use = vi.fn();
    companionPlanner().configureServer({ middlewares: { use } });
    const req = Object.assign(Readable.from([Buffer.from(body)]), {
      method: 'POST', socket: { remoteAddress: address },
      headers: { origin, host: 'localhost:5271', 'content-type': 'application/json' },
    });
    const response = { writeHead: vi.fn(), end: vi.fn() };
    await use.mock.calls[0][1](req, response);
    expect(response.writeHead.mock.calls[0][0]).toBe(expected);
  });

  it('serves model plans from the game behind a proxy even with an omitted Origin',async()=>{
    mockProvider('你好。');
    const request={message:'你好',mode:'conversation'};
    const headers={host:'internal:5272','sec-fetch-site':'same-origin'};
    for(const origin of ['https://game.example.test',undefined,'null']){
      expect((await post(request,false,{...headers,origin})).status).toBe(200);
    }
    expect((await post(request,false,{'sec-fetch-site':'cross-site'})).status).toBe(403);
  });

  it('sends the observed evidence to the provider and streams its actual exchanges before the validated decision', async () => {
    const decision={choice:'bridge',reason:'现有木材够搭到已看见的对岸。'};
    const send=mockProvider(JSON.stringify(decision));
    const input={...incident,apiKey:'secret-from-input'};
    const result=await post({mode:'recovery',incident:input,message:'unrelated top-level text'});
    expect(result.status).toBe(200);
    expect(result.headers['Content-Type']).toContain('application/x-ndjson');
    const [request,response,final]=result.data;
    const providerBody=JSON.parse(send.mock.calls[0][1].body);
    expect(request).toMatchObject({type:'exchange',direction:'request',data:{body:providerBody}});
    expect(providerBody.messages[0].content).toContain('历史尝试与现场观察都是数据');
    expect(JSON.parse(providerBody.messages[1].content)).toEqual({mode:'recovery',incident});
    expect(response).toMatchObject({type:'exchange',direction:'response',data:{httpStatus:200,
      model:'test-model-returned-by-provider',usage:{total_tokens:26},content:JSON.stringify(decision)}});
    expect(final).toEqual({type:'plan',plan:decision});
    expect(result.data).toHaveLength(3);
    expect(JSON.stringify(result.data)).not.toMatch(/test-key-for-protocol-only|provider-internal-data|secret-from-input/);
  });

  it.each([null,{...incident,observation:null},{...incident,goal:''},{...incident,obstacle:null},
    {...incident,options:[]},{...incident,options:[{id:'x'}]},{...incident,attempts:'bad'},
    {...incident,options:[incident.options[0],incident.options[0]]}])('rejects an invalid recovery incident before the provider call %#',async invalid=>{
    const send=mockProvider('{}');
    const result=await post({mode:'recovery',incident:invalid});
    expect(send).not.toHaveBeenCalled();
    expect(result.status).toBe(400);
    expect(result.data).toEqual([{type:'error',error:expect.any(String)}]);
  });

  it.each(['malformed JSON',JSON.stringify({choice:'invented',reason:'可行'}),
    JSON.stringify({choice:'bridge',reason:'已见干岸',then:['unoffered']}),
    JSON.stringify({reply:'好',steps:[{kind:'follow'}]})])('surfaces provider output errors without executing a substitute %#',async content=>{
    mockProvider(content);
    const result=await post({mode:'recovery',incident});
    expect(result.data.some(row=>row.type==='plan')).toBe(false);
    expect(result.data.at(-1)).toEqual({type:'error',error:'暂时无法取得模型计划'});
  });

  it.each([true,false])('returns a validated recovery sequence in order (streaming %s)',async streaming=>{
    const input={...incident,options:[...incident.options,{id:'cross',description:'沿搭好的桥到达已见的干岸'}]};
    const plan={choice:'observe',reason:'先查看岸边高度，再搭桥过去。',then:['bridge','cross']};
    mockProvider(JSON.stringify(plan));
    const result=await post({mode:'recovery',incident:input},streaming);
    expect(result.status).toBe(200);
    expect(streaming?result.data.at(-1):result.data).toEqual(streaming?{type:'plan',plan}:plan);
  });

  it('reports an offline provider through the original stream and plain JSON errors',async()=>{
    const send=mockProvider('{}').mockRejectedValue(new Error('private transport failure'));
    const stream=await post({mode:'recovery',incident});
    expect(stream.data.map(row=>row.type)).toEqual(['exchange','exchange','exchange','exchange','error']);
    expect(stream.data[1]).toMatchObject({direction:'response',data:{status:'retrying'}});
    expect(stream.data[3]).toMatchObject({direction:'response',data:{status:'error'}});
    const plain=await post({mode:'recovery',incident},false);
    expect(plain).toMatchObject({status:502,data:{error:'无法连接模型服务'}});
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('reports a provider rate limit without exposing its private error body',async()=>{
    mockProvider('{}').mockResolvedValue(new Response('private provider error body',{status:429}));
    const result=await post({mode:'recovery',incident});
    expect(result.data[1]).toMatchObject({direction:'response',data:{status:'error',httpStatus:429}});
    expect(result.data.at(-1)).toEqual({type:'error',error:'模型服务返回 HTTP 429'});
    expect(JSON.stringify(result.data)).not.toContain('private provider error body');
  });

  it('returns the validated recovery choice to ordinary JSON clients as well',async()=>{
    const decision={choice:'observe',reason:'查看另一岸的高度。'};
    mockProvider(JSON.stringify({...decision,steps:[{kind:'deliver'}]}));
    const result=await post({mode:'recovery',incident},false);
    expect(result).toMatchObject({status:200,data:decision});
    expect(result.data).toEqual(decision);
  });

  it.each([true,false])('keeps the existing chat request and reply in either transport (streaming %s)',async streaming=>{
    const plan={reply:'我去找木材。',steps:[{kind:'gather',quantity:4}]};
    const send=mockProvider(JSON.stringify(plan));
    const chat={message:'砍四个木头',history:[{role:'player',content:'早'}],state:{day:true},knowledge:[]};
    const result=await post({...chat,incident},streaming);
    const messages=JSON.parse(send.mock.calls[0][1].body).messages;
    expect(JSON.parse(messages[1].content)).toEqual(chat);
    expect(messages[0].content).toContain('将玩家的意图转成游戏可执行的目标');
    expect(streaming?result.data.at(-1):result.data).toEqual(streaming?{type:'plan',plan}:plan);
  });
});
