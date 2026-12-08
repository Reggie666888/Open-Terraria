import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createAgentServer} from '../../../packages/agent-engine/server.mjs';

if (!process.env.TML_DIR || !existsSync(join(process.env.TML_DIR,'tModLoader.dll'))) {
  console.warn('Set TML_DIR to a tModLoader installation to run native teaching scenarios.'); process.exit(0);
}
const directory=mkdtempSync(join(tmpdir(),'trail-teach-'));
const ids=(intent,args={})=>({intent,args});
const wall=[0,1].map(height=>ids('atom-place-solid',{item:'StoneBlock',x:2,height}));
const seen=[];
const server=createAgentServer({directory,interpret:async event=>{
  const {message,failure,multiStep,intents,facts}=event;
  seen.push({message,failure});
  assert.equal(multiStep,true);
  assert(intents.some(i=>i.id==='atom-jump') && intents.some(i=>i.id==='atom-place-solid'));
  if (message==='在我身边建墙，阻挡怪物' && !failure) return {intent:null,args:{},reply:'我还没有验证这个方法。',steps:[]};
  if (message==='尝试在我脚下放块') {
    const steps=failure ? [ids('atom-jump')] : [ids('atom-place-solid',{item:'StoneBlock',x:0,height:0})];
    return {intent:null,args:{},instruction:message,steps,reply:'我来试验。'};
  }
  if (message==='你可以的，学一下') assert.equal(facts.unresolvedRequest,'在我身边建墙，阻挡怪物');
  const steps=message==='跳起来' ? [ids('atom-jump')] : failure ? [ids('atom-pickup',{item:'StoneBlock'}),...wall] : wall;
  if(failure) {
    assert.equal(failure.step.intent,'atom-place-solid'); assert.equal(failure.completed.length,0);
    assert.match(failure.observation,/缺少携带/); assert.match(facts.visibleDrops,/StoneBlock/);
  }
  return {intent:null,args:{},reply:'我会在现场试这些动作。',instruction:message,steps,
    ...(message==='你可以的，学一下' && {resumeInstruction:facts.unresolvedRequest})};
}});
async function scenario(engine,mode) {
  engine.listen(0,'127.0.0.1'); await once(engine,'listening');
  try {
    const child=spawn(process.execPath,[fileURLToPath(new URL('./run-crafting.mjs',import.meta.url))],{stdio:'inherit',
      env:{...process.env,TRAIL_TEACHING_TEST:mode,TRAIL_AGENT_PORT:String(engine.address().port)}});
    const [code]=await once(child,'exit'); assert.equal(code,0);
  } finally { await new Promise(resolve=>engine.close(resolve)); }
}
try {
  await scenario(server,'1');
  assert.deepEqual(seen.map(r=>r.message),['跳起来','在我身边建墙，阻挡怪物','你可以的，学一下','在我身边建墙，阻挡怪物','尝试在我脚下放块','尝试在我脚下放块']);
  await scenario(createAgentServer({directory}),'unavailable');
} finally {rmSync(directory,{recursive:true,force:true});}
