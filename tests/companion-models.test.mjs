// The local service owns credentials and the provider selection. All fixtures
// have their own temporary user-data directory and use disposable keys.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { getModelCandidates, getModelRouting, modelSettingsHandler } from '../tools/companion-models.mjs';
import { checkPublicCredentials } from '../scripts/check-public-credentials.mjs';

let directory;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'sandboxworld-model-settings-'));
  vi.stubEnv('SW_COMPANION_CONFIG_DIR', directory);
  vi.stubEnv('OPENAI_API_KEY', 'disposable-legacy-secret');
  vi.stubEnv('SW_COMPANION_MODEL', 'legacy-model');
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(directory, {recursive:true, force:true});
});

async function post(input, headers={}) {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(input))]), {
    method:'POST', socket:{remoteAddress:'192.0.2.20'}, headers:{'content-type':'application/json',...headers},
  });
  const result = {};
  await modelSettingsHandler(req, {
    writeHead(status, headers) { result.status = status; result.headers = headers; },
    end(body) { result.body = JSON.parse(body); },
  });
  return result;
}

const first = {action:'add', name:'工作室', baseUrl:'https://models.example/v1/chat/completions',
  models:['quick', 'deep', 'quick'], apiKey:'disposable-model-secret'};

it('keeps a saved provider profile outside public assets, including when linked under another name',async()=>{
  const pub=join(directory,'public'),assets=join(pub,'assets');
  await mkdir(assets,{recursive:true});
  const result=await post(first);
  expect(result.status).toBe(200);
  expect(()=>checkPublicCredentials(pub)).not.toThrow();
  const profile=result.body.profiles[0].id+'.profile.json';
  await symlink(join(directory,profile),join(assets,'data.json'));
  expect(()=>checkPublicCredentials(pub)).toThrow(/密钥配置/);
  await rm(join(assets,'data.json'));
  for(const name of ['.env.production','openai.key',profile]){
    await writeFile(join(assets,name),'fixture');
    expect(()=>checkPublicCredentials(pub)).toThrow(/密钥配置/);
    await rm(join(assets,name));
  }
});

it('loads the game configuration on a shared host and with private browser or proxy headers',async()=>{
  await post(first);
  for(const headers of [
    {host:'game.example.test',origin:'https://game.example.test'},
    {host:'internal:5272',origin:'https://game.example.test','sec-fetch-site':'same-origin'},
    {host:'game.example.test',origin:'null'}, {host:'game.example.test'},
  ]){
    const result=await post({action:'list'},headers);
    expect(result.status).toBe(200);
    expect(result.body.profiles[0].name).toBe(first.name);
    expect(JSON.stringify(result.body)).not.toContain(first.apiKey);
  }
});

it('keeps saved keys private, routes manual and automatic choices, and rereads the selection after restart',async () => {
  const added = await post(first);
  expect(added.status).toBe(200);
  expect(added.headers['Cache-Control']).toBe('no-store');
  expect(JSON.stringify(added.body)).not.toContain('secret');
  const saved = added.body.profiles[0];
  expect(saved).toEqual({id:expect.any(String),source:'saved',name:first.name,baseUrl:'https://models.example/v1',models:['quick','deep']});
  expect(added.body.profiles[1]).toMatchObject({source:'inherited',models:['legacy-model']});
  expect((await getModelCandidates()).map(candidate=>candidate.model)).toEqual(['quick','deep','legacy-model']);
  const selection={mode:'manual',profileId:saved.id,model:'deep'};
  expect((await post({action:'select',...selection})).body.selection).toEqual(selection);
  expect((await getModelRouting()).redactKeys.sort()).toEqual([first.apiKey,'disposable-legacy-secret'].sort());
  vi.resetModules();
  const reopened=await import('../tools/companion-models.mjs');
  expect(await reopened.getModelCandidates()).toEqual([{profileId:saved.id,name:first.name,baseUrl:saved.baseUrl,
    model:'deep',apiKey:first.apiKey}]);
  for(const file of await readdir(directory)){
    expect((await stat(join(directory,file))).mode & 0o777).toBe(0o600);
  }
  expect((await post({action:'select',mode:'manual',profileId:saved.id,model:'missing'})).status).toBe(400);
  expect((await post({action:'remove',id:saved.id})).body.selection).toEqual({mode:'auto'});
  expect((await reopened.getModelCandidates()).map(c=>c.model)).toEqual(['legacy-model']);
  const removed=await post({action:'remove',id:'inherited-openai'});
  expect(removed.body.profiles).toEqual([]);
  expect(await reopened.getModelCandidates()).toEqual([]);
  expect(process.env.OPENAI_API_KEY).toBe('disposable-legacy-secret');
});

it('discovers unique model IDs with the form key and leaves the local settings unchanged',async()=>{
  const data=['quick', first.apiKey, 'deep', 'quick', 'bad id', ...Array.from({length:550},(_,i)=>'model-'+i)].map(id=>({id}));
  const fetchModels=vi.fn(async()=>Response.json({data}));
  vi.stubGlobal('fetch',fetchModels);
  const result=await post({action:'discover',baseUrl:first.baseUrl,apiKey:first.apiKey});
  expect(result.status).toBe(200);
  expect(result.body.models.slice(0,3)).toEqual(['quick','deep','model-0']);
  expect(result.body.models).toHaveLength(512);
  expect(JSON.stringify(result.body)).not.toContain(first.apiKey);
  expect(fetchModels).toHaveBeenCalledWith('https://models.example/v1/models',expect.objectContaining(
    {method:'GET',redirect:'error',headers:{Authorization:'Bearer '+first.apiKey,Accept:'application/json'}}));
  expect(await readdir(directory)).toEqual([]);
  expect((await post({action:'discover',baseUrl:first.baseUrl})).status).toBe(400);
  expect((await post({action:'discover',baseUrl:first.baseUrl,apiKey:first.apiKey},{'sec-fetch-site':'cross-site'})).status).toBe(403);
  expect(fetchModels).toHaveBeenCalledTimes(1);
});

it.each([
  [401, first.apiKey], [404, first.apiKey], [200, first.apiKey], [200, ' '.repeat(512*1024+1)], [200,'{"data":[]}'],
].map(([status,body])=>({status,body})))('handles unsupported, oversized and failed model lists without reflecting their body',async({status,body})=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(body,{status})));
  const result=await post({action:'discover',baseUrl:first.baseUrl,apiKey:first.apiKey});
  expect(result.status).toBe(502);
  expect(result.body.error).toMatch(/权限|手动填写/);
  expect(result.body.error).not.toContain(first.apiKey);
  expect(await readdir(directory)).toEqual([]);
});

it('preserves concurrent profiles, deduplicates identical endpoints in auto, and rejects cross-site mutations',async () => {
  const [a,b]=await Promise.all([post(first),post({...first,name:'备用',models:['quick','extra']})]);
  expect([a.status,b.status]).toEqual([200,200]);
  expect((await post({action:'list'})).body.profiles).toHaveLength(3);
  expect((await getModelCandidates()).map(c=>c.model).sort()).toEqual(['deep','extra','legacy-model','quick']);
  expect((await post({action:'remove',id:a.body.profiles[0].id},{'sec-fetch-site':'cross-site'})).status).toBe(403);
  expect((await post({action:'list'})).body.profiles).toHaveLength(3);
});

it.each(['http://remote.example/v1', 'https://user:pass@models.example/v1',
  'https://models.example/v1?key=secret', 'https://models.example/v1#secret',
  'file:///tmp/example', 'https://models.example\\secret'])('rejects invalid base URLs without storing a profile (%s)',async baseUrl=>{
  expect((await post({...first,baseUrl})).status).toBe(400);
  expect(await readdir(directory)).toEqual([]);
});

it.each(['http://127.0.0.1:11434/v1','http://localhost:8080/v1','http://[::1]:8080/v1'])('accepts an explicit local endpoint (%s)',async baseUrl=>{
  expect((await post({...first,baseUrl})).body.profiles[0].baseUrl).toBe(baseUrl);
});

it('rejects accidental secret placement in the public fields',async()=>{
  for(const input of [{...first,name:first.apiKey},{...first,models:[first.apiKey]}, {...first,baseUrl:'https://models.example/'+first.apiKey}]){
    const result=await post(input);
    expect(result.status).toBe(400);
    expect(JSON.stringify(result.body)).not.toContain(first.apiKey);
  }
});

it('lists other models for an existing key and pins a discovered model across process restart',async()=>{
  const send=vi.fn(async()=>Response.json({data:[{id:'chat-plus'},{id:'chat-fast'},{id:'chat-fast'}]}));
  vi.stubGlobal('fetch',send);
  const inherited='inherited-openai';
  const {body}=await post({action:'catalog',baseUrl:'https://unused.example/v1',apiKey:'unrelated'});
  expect(body.profiles[0].availableModels).toEqual(['legacy-model','chat-fast','chat-plus']);
  expect(send).toHaveBeenCalledWith('https://api.openai.com/v1/models',expect.objectContaining({
    headers:{Authorization:'Bearer disposable-legacy-secret',Accept:'application/json'},redirect:'error'}));
  expect(JSON.stringify(body)).not.toContain('disposable-legacy-secret');
  await post({action:'catalog'});
  expect(send).toHaveBeenCalledTimes(1);
  const selection={mode:'manual',profileId:inherited,model:'chat-plus'};
  expect((await post({action:'select',...selection})).body.selection).toEqual(selection);
  vi.resetModules();
  const reopened=await import('../tools/companion-models.mjs');
  expect((await reopened.getModelCandidates()).map(c=>c.model)).toEqual(['chat-plus']);
  expect(send).toHaveBeenCalledTimes(1);
  vi.stubEnv('OPENAI_API_KEY','replacement-local-test-key');
  expect((await reopened.getModelCandidates()).map(c=>c.model)).toEqual(['legacy-model']);
  expect((await post({action:'list'})).body.profiles[0].availableModels).toBeUndefined();
});

it('refreshes each stored endpoint independently and preserves working choices if a provider is offline',async()=>{
  const added=await post(first);
  const id=added.body.profiles[0].id;
  const send=vi.fn(async url=>Response.json({data:[{id:url.includes('models.example')?'studio-chat':'other-chat'}]}));
  vi.stubGlobal('fetch',send);
  const loaded=await post({action:'catalog'});
  expect(loaded.body.profiles[0].availableModels).toEqual(['quick','deep','studio-chat']);
  expect((await post({action:'select',mode:'manual',profileId:id,model:'other-chat'})).status).toBe(400);
  send.mockImplementation(async url=>url.includes('models.example')?new Response('unavailable',{status:503}):Response.json({data:[{id:'new-chat'}]}));
  const refresh=await post({action:'catalog',refresh:true});
  expect(refresh.body.warnings).toHaveLength(1);
  expect(refresh.body.profiles[0].availableModels).toContain('studio-chat');
  expect(refresh.body.profiles[1].availableModels).toContain('new-chat');
  expect((await post({action:'select',mode:'manual',profileId:id,model:'studio-chat'})).status).toBe(200);
});
