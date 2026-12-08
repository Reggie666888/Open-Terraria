// Faults reported in companion chat. Exercise the planner with no live credentials.
import { it,expect,vi } from 'vitest';
import { requestPlan } from '../tools/companion-planner.mjs';

function route(tag,models) {
  const candidates=models.map((model,i)=>({profileId:tag+i,baseUrl:'https://'+tag+i+'.example/v1',model,apiKey:tag+'-test-key-'+i}));
  return {candidates,redactKeys:candidates.map(c=>c.apiKey)};
}
const ok=model=>Response.json({model,choices:[{message:{content:'OK'}}]});

it.each([401,404,429,503])('fails over on HTTP %s, prefers a working route and never forwards another key',async status=>{
  const routing=route('case'+status,['first','second']),events=[];
  const send=vi.fn().mockResolvedValueOnce(new Response('private error',{status})).mockImplementation(async()=>ok('second'));
  const test=()=>requestPlan({mode:'test'},send,{routing,exchange:e=>events.push(e)});
  expect(await test()).toMatchObject({model:'second'});
  expect(events.find(e=>e.data.status==='retrying')?.data.httpStatus).toBe(status);
  expect(await test()).toMatchObject({model:'second'});
  expect(send.mock.calls.map(call=>call[1].headers.Authorization)).toEqual([
    'Bearer '+routing.redactKeys[0],'Bearer '+routing.redactKeys[1],'Bearer '+routing.redactKeys[1]]);
  expect(JSON.stringify(events)).not.toContain('private error');
  for(const key of routing.redactKeys)expect(JSON.stringify(events)).not.toContain(key);
});

it('recovers from a timed-out provider and scrubs every configured key from responses and traces',async()=>{
  const routing=route('slow',['slow','backup']);const events=[];
  const send=vi.fn().mockImplementationOnce((_url,{signal})=>new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>reject(Error('timeout')),{once:true});
  })).mockResolvedValueOnce(Response.json({model:'backup',choices:[{message:{content:routing.redactKeys.join(' ')}}]}));
  const reply=await requestPlan({mode:'conversation',message:'你好'},send,{routing,attemptMs:12,exchange:e=>events.push(e)});
  expect(reply.steps).toEqual([]);expect(send).toHaveBeenCalledTimes(2);
  for(const key of routing.redactKeys)expect(JSON.stringify([events,reply])).not.toContain(key);
});

it('does not retry a user-cancelled turn or substitute another provider for a fixed selection',async()=>{
  const routing=route('cancel',['a','b']),ctl=new AbortController();
  const send=vi.fn().mockImplementation(async()=>{ctl.abort();throw Error('cancelled');});
  await expect(requestPlan({mode:'test'},send,{routing,signal:ctl.signal})).rejects.toThrow('请求已取消');
  expect(send).toHaveBeenCalledTimes(1);
  const manual={...routing,candidates:routing.candidates.slice(0,1)};
  const offline=vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(ok('a'));
  expect(await requestPlan({mode:'test'},offline,{routing:manual})).toMatchObject({model:'a'});
  expect(offline.mock.calls.map(call=>call[0])).toEqual(Array(2).fill(manual.candidates[0].baseUrl+'/chat/completions'));
});

it('preserves a structured order when another local service uses a one-letter placeholder',async()=>{
  const routing=route('local',['first']);routing.redactKeys.push('e');
  const content=JSON.stringify({reply:'去探索',steps:[{kind:'explore'}]});
  const send=vi.fn().mockResolvedValue(Response.json({choices:[{message:{content}}]}));
  expect(await requestPlan({message:'出去探索'},send,{routing})).toEqual({reply:'去探索',steps:[{kind:'explore'}]});
});
