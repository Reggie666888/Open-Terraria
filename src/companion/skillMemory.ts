import { SkillMemory as EngineMemory } from '../../packages/agent-engine/memory.mjs';
import type { Effect, MemoryStore } from '../../packages/agent-engine/memory.mjs';
export { satisfies } from '../../packages/agent-engine/memory.mjs';
export type { Fact, Facts, Atom, Effect, Producer } from '../../packages/agent-engine/memory.mjs';

import type {Player} from '../entities/Player';
import {memberId} from './memberState';

function migrateEffect(old:string):Effect[] {
  const match=/^(?:ingredients-debited:)?output:(\d+)x(\d+)(?:;consumed:(.*))?$/.exec(old);
  if (match) {
    const out:Effect[]=[{key:'item:'+match[1],op:'delta',value:Number(match[2])}];
    for (const text of (match[3]??'').split(',')) {
      const pair=/^(\d+)x(\d+)$/.exec(text);
      if (pair) out.push({key:'item:'+pair[1],op:'delta',value:-Number(pair[2])});
    }
    return out;
  }
  // Older pickup observations did not retain quantities. Preserve that observation
  // without inventing an inventory delta.
  return [{key:'outcome',op:'set',value:old}];
}

/** The web mod owns the storage keys and the migration from its original save format. */
export class SkillMemory extends EngineMemory {
  constructor(storage?: MemoryStore, id='primary') {
    const suffix=id==='primary'?'':'.'+id;
    super(storage, { key: 'companion.skills.atoms.v2'+suffix, legacyKey: 'companion.skills.atoms.v1'+suffix, migrateEffect });
  }
}

let current:SkillMemory|undefined;
const memories=new WeakMap<Player,SkillMemory>();
export function skillMemory(body?:Player) {
  const id=memberId(body);
  const previous=body && id!=='primary' ? memories.get(body) : current;
  if(previous)return previous;
  let storage:Storage|undefined;
  try {storage=globalThis.localStorage;} catch { /* disabled */ }
  const memory=new SkillMemory(storage,id);
  if(body && id!=='primary')memories.set(body,memory);
  else current=memory;
  return memory;
}
