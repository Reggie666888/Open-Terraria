// Credentials belong to the local game server. Public responses contain only
// the profile fields used to render the settings dialog.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const openAI = 'https://api.openai.com/v1';
const inheritedId = 'inherited-openai';
const profileSuffix = '.profile.json';
const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const catalogs = new Map();
const catalogLifetime = 15 * 60 * 1000;

// Bind a discovered list and any persisted manual pick to the exact profile,
// including legacy keys which can change outside the settings window.
function catalogRef(profile) {
  return createHash('sha256').update(JSON.stringify([configDirectory(),profile.id,profile.baseUrl,profile.apiKey])).digest('hex');
}

function offeredModels(profile) {
  const catalog=catalogs.get(catalogRef(profile));
  return [...new Set([...profile.models,...(catalog?.models??[])])];
}

class SettingsInputError extends Error {}
class DiscoveryError extends Error {}
function invalid(message) { throw new SettingsInputError(message); }
const validModel = model => typeof model === 'string' && /^[!-~]{1,160}$/.test(model.trim());
const containsKey = (text, key) => text === key || key.length >= 8 && text.includes(key);

function configDirectory() {
  if (process.env.SW_COMPANION_CONFIG_DIR) return process.env.SW_COMPANION_CONFIG_DIR;
  const home = homedir();
  const userData = process.platform === 'darwin' ? join(home, 'Library', 'Application Support')
    : process.platform === 'win32' ? process.env.APPDATA || join(home, 'AppData', 'Roaming')
    : process.env.XDG_CONFIG_HOME || join(home, '.config');
  return join(userData, 'SandboxWorld', 'companion');
}

async function readOptional(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function writeSetting(directory, filename, value) {
  await mkdir(directory, {recursive:true, mode:0o700});
  const temporary = join(directory, '.' + randomUUID() + '.tmp');
  try {
    await writeFile(temporary, JSON.stringify(value), {mode:0o600, flag:'wx'});
    await rename(temporary, join(directory, filename));
  } finally {
    await rm(temporary, {force:true});
  }
}

function credentials(input) {
  const rawUrl = (input.baseUrl ?? openAI);
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048 || /[?#\\\s]/.test(rawUrl.trim()))
    invalid('请填写有效的 API 基础地址。');
  let url;
  try { url = new URL(rawUrl.trim()); } catch { invalid('请填写有效的 API 基础地址。'); }
  if (url.username || url.password || !['https:', 'http:'].includes(url.protocol) ||
      url.protocol === 'http:' && !loopback.has(url.hostname))
    invalid('API 地址须使用 HTTPS，本机接口也可使用 HTTP。');
  const baseUrl = url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  if (typeof input.apiKey !== 'string' || !/^[!-~]{1,4096}$/.test(input.apiKey.trim()))
    invalid('请填写有效的 API Key。');
  const apiKey = input.apiKey.trim();
  if (containsKey(baseUrl, apiKey)) invalid('API Key 只能填写在密钥输入框。');
  return {apiKey, baseUrl};
}

function normalizeProfile(input) {
  const {baseUrl, apiKey} = credentials(input);
  if (input.name != null && (typeof input.name !== 'string' || input.name.trim().length > 80 || /[\u0000-\u001f]/.test(input.name)))
    invalid('请填写 80 个字以内的配置名称。');
  const name = input.name?.trim() || new URL(baseUrl).hostname;
  if (!Array.isArray(input.models) || !input.models.length || input.models.length > 32 ||
      !input.models.every(validModel))
    invalid('请填写 1 至 32 个有效的模型 ID。');
  const models = [...new Set(input.models.map(model => model.trim()))];
  if ([name, ...models].some(field => containsKey(field, apiKey)))
    invalid('API Key 只能填写在密钥输入框。');
  return {name, baseUrl, models, apiKey};
}

async function inheritedProfile() {
  const apiKey = (process.env.OPENAI_API_KEY?.trim() ||
    (await readOptional(join(tmpdir(), 'sandboxworld-companion', 'openai.key')))?.trim());
  if (!apiKey) return;
  return {id:inheritedId, source:'inherited', name:'默认 OpenAI', baseUrl:openAI,
    models:[process.env.SW_COMPANION_MODEL?.trim() || 'gpt-4.1-mini'], apiKey};
}

async function readState(directory) {
  let files;
  try { files = await readdir(directory); }
  catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
  // Independent files let two local game servers add profiles concurrently.
  // Each rename publishes a complete entry. A concurrent delete can win a read.
  const rows = await Promise.all(files.filter(file => file.endsWith(profileSuffix)).map(async file => {
    const id = file.slice(0, -profileSuffix.length);
    if (!uuidPattern.test(id)) return;
    const raw = await readOptional(join(directory, file));
    if (raw === undefined) return;
    const stored = JSON.parse(raw);
    return {id, source:'saved', created:stored.created, ...normalizeProfile(stored)};
  }));
  const profiles = rows.filter(Boolean).sort((a, b) => a.created-b.created || a.id.localeCompare(b.id));
  if (!files.includes('inherited-disabled.json')) {
    const legacy = await inheritedProfile();
    if (legacy) profiles.push(legacy);
  }
  const rawSelection = await readOptional(join(directory, 'selection.json'));
  const saved = rawSelection === undefined ? null : JSON.parse(rawSelection);
  const selected = saved?.mode === 'manual' && validModel(saved.model) && profiles.find(p =>
    p.id === saved.profileId && (p.models.includes(saved.model) || saved.catalogRef === catalogRef(p)));
  return {profiles, selection:selected ? {mode:'manual', profileId:selected.id, model:saved.model} : {mode:'auto'}};
}

const publicState = ({profiles, selection}) => ({
  profiles:profiles.map(p=>{
    const {id,name,baseUrl,models,source}=p;
    const available=offeredModels(p);
    if(selection.profileId===id && !available.includes(selection.model))available.push(selection.model);
    return {id,name,baseUrl,models,source,...(catalogs.get(catalogRef(p))?.models || available.length>models.length
      ? {availableModels:available} : {})};
  }), selection,
});

export async function getModelRouting() {
  const {profiles, selection} = await readState(configDirectory());
  const candidates = [];
  const seen = new Set();
  for (const profile of profiles) {
    if (selection.mode==='manual' && profile.id!==selection.profileId)continue;
    for (const model of selection.mode==='manual'?[selection.model]:profile.models) {
      const {id:profileId, name, baseUrl, apiKey} = profile;
      const identity = JSON.stringify([baseUrl, model, apiKey]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      candidates.push({profileId, name, baseUrl, model, apiKey});
    }
  }
  return {candidates, redactKeys:[...new Set(profiles.map(profile => profile.apiKey))]};
}

export async function getModelCandidates() {
  return (await getModelRouting()).candidates;
}

async function discoverModels(input) {
  const {apiKey, baseUrl} = credentials(input);
  const timeout = AbortSignal.timeout(10000);
  const limit = 512 * 1024;
  try {
    const response = await fetch(baseUrl + '/models', {method:'GET', redirect:'error', signal:timeout,
      headers:{Authorization:'Bearer ' + apiKey, Accept:'application/json'}});
    if (!response.ok || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403)
        throw new DiscoveryError('模型服务拒绝了这个 Key，请检查密钥和访问权限。');
      throw new DiscoveryError('服务未返回可用的模型列表，可以手动填写模型 ID。');
    }
    // Some servers use a chunked or compressed response without a useful length.
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > limit) throw new DiscoveryError('模型列表过大，可以手动填写模型 ID。');
      chunks.push(chunk);
    }
    const {data} = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!Array.isArray(data)) throw new DiscoveryError('服务未返回兼容的模型列表，可以手动填写模型 ID。');
    const models = new Set();
    for (const item of data) {
      if (validModel(item?.id) && !containsKey(item.id.trim(), apiKey)) models.add(item.id.trim());
      if (models.size >= 512) break;
    }
    if (!models.size) throw new DiscoveryError('这个 Key 没有列出模型，可以手动填写模型 ID。');
    return {models:[...models]};
  } catch (error) {
    if (error instanceof DiscoveryError) throw error;
    throw new DiscoveryError(timeout.aborted ? '获取模型列表超时，可以重试或手动填写模型 ID。'
      : '无法获取模型列表，请检查 API 地址，或手动填写模型 ID。');
  }
}

async function refreshCatalog(profile,force) {
  const ref=catalogRef(profile);
  const entry=catalogs.get(ref)??{};
  if(entry.pending)return entry.pending;
  if(!force && entry.updatedAt+catalogLifetime>Date.now())return;
  catalogs.set(ref,entry);
  entry.pending=discoverModels(profile).then(({models})=>{
    entry.models=models.sort((a,b)=>a.localeCompare(b));
    entry.updatedAt=Date.now();
  }).finally(()=>{delete entry.pending;});
  return entry.pending;
}

async function applySettings(input) {
  const directory = configDirectory();
  switch (input?.action) {
    case 'list': break;
    case 'catalog': {
      const {profiles}=await readState(directory);
      const refs=new Set(profiles.map(catalogRef));
      for(const ref of catalogs.keys())if(!refs.has(ref))catalogs.delete(ref);
      const results=await Promise.allSettled(profiles.map(p=>refreshCatalog(p,input.refresh===true)));
      const warnings=results.flatMap((result,i)=>result.status==='rejected'
        ? [profiles[i].name+'：'+(result.reason instanceof DiscoveryError?result.reason.message:'获取模型列表失败。')] : []);
      return {...publicState(await readState(directory)),warnings};
    }
    case 'discover': return discoverModels(input);
    case 'add': {
      const profile = normalizeProfile(input);
      await writeSetting(directory, randomUUID() + profileSuffix, {...profile, created:Date.now()});
      break;
    }
    case 'remove':
      if (input.id === inheritedId) await writeSetting(directory, 'inherited-disabled.json', true);
      else if (typeof input.id === 'string' && uuidPattern.test(input.id))
        await rm(join(directory, input.id + profileSuffix), {force:true});
      else invalid('请选择要删除的模型配置。');
      break;
    case 'select': {
      let selection = {mode:'auto'};
      if (input.mode === 'manual') {
        const {profiles,selection:current} = await readState(directory);
        const profile=profiles.find(p=>p.id===input.profileId);
        if (!profile || !offeredModels(profile).includes(input.model) &&
          !(current.profileId===profile.id && current.model===input.model))
          invalid('请选择列表中的模型。');
        selection = {mode:'manual', profileId:input.profileId, model:input.model};
        if(!profile.models.includes(input.model))selection.catalogRef=catalogRef(profile);
      } else if (input.mode !== 'auto') invalid('请选择自动或手动模式。');
      await writeSetting(directory, 'selection.json', selection);
      break;
    }
    default: invalid('无法识别该设置操作。');
  }
  return publicState(await readState(directory));
}

// Fetch Metadata describes the browser page even behind a reverse proxy or with Origin omitted.
export function isForeignPage(req) {
  const site=req.headers['sec-fetch-site'];
  return site==='cross-site' || site==='same-site';
}

export async function modelSettingsHandler(req, res) {
  function reply(status, value) {
    res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify(value));
  }
  if (isForeignPage(req)) return reply(403, {error:'请从游戏页面打开模型设置。'});
  if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json')
    return reply(400, {error:'请求格式有误。'});
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += Buffer.byteLength(chunk);
      if (size > 16384) return reply(413, {error:'模型配置太长。'});
      chunks.push(Buffer.from(chunk));
    }
    let input;
    try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { invalid('请求格式有误。'); }
    reply(200, await applySettings(input));
  } catch (error) {
    if (error instanceof SettingsInputError) reply(400, {error:error.message});
    else if (error instanceof DiscoveryError) reply(502, {error:error.message});
    else reply(500, {error:'无法读写本机模型设置。'});
  }
}
