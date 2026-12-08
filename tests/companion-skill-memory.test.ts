// The AI companion adds a local cache above the game's authoritative actions. The
// contract is guarded inputs and measured effects, including after save/load.
import { expect, it } from 'vitest';
import { SkillMemory, type Atom } from '../src/companion/skillMemory';

function storage() {
  const values=new Map<string,string>();
  return {values,getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
}
it('interns shared input and output predicates once, and never offers negative, failed or zero effects as producers',()=>{
  const cache=storage(), m=new SkillMemory(cache);
  const conditions:Atom[]=[{key:'npc',op:'eq',value:1}];
  for (const action of ['hunt-a','hunt-b']) m.record(action,conditions,[{key:'item:23',op:'delta',value:1}],true);
  m.record('craft',[],[{key:'item:23',op:'delta',value:-1},{key:'item:8',op:'delta',value:3}],true);
  m.record('miss',conditions,[{key:'item:23',op:'delta',value:0}],false);
  m.record('failed',conditions,[{key:'item:23',op:'delta',value:1}],false);
  m.flush();
  const data=JSON.parse(cache.getItem('companion.skills.atoms.v2')!);
  expect(data.atoms.filter((t:{key:string;value:number})=>t.key==='item:23' && t.value===1)).toHaveLength(1);
  expect(data.atoms.filter((t:{key:string})=>t.key==='npc')).toHaveLength(1);
  const restored=new SkillMemory(cache);
  expect(restored.producers('item:23',{npc:1}).map(r=>r.action)).toEqual(['hunt-a','hunt-b']);
  expect(restored.producers('item:23',{npc:2})).toEqual([]);
  expect(restored.producers('item:8')).toMatchObject([{action:'craft',effects:expect.arrayContaining([{key:'item:23',op:'delta',value:-1}])}]);
});
it('keeps failed full-bag trials from penalizing the same action with free capacity',()=>{
  const m=new SkillMemory();
  m.record('craft',[{key:'fits:8x3',op:'eq',value:false}],[{key:'outcome',op:'set',value:'bag-full'}],false);
  expect(m.rank('craft',{'fits:8x3':true})).toBe(0);
  expect(m.rank('craft',{'fits:8x3':false})).toBeLessThan(0);
});
it('migrates quantified legacy craft evidence and keeps unknown pickup amounts out of numeric outputs',()=>{
  const cache=storage();
  cache.setItem('companion.skills.atoms.v1',JSON.stringify({
    atoms:[{key:'item:23',op:'gte',value:1}],
    rules:[{action:'craft',guards:[0],effect:'output:8x3;consumed:23x1,9x1',ok:1,fail:0},
      {action:'hunt',guards:[0],effect:'pickup:23',ok:2,fail:0}],
  }));
  const m=new SkillMemory(cache);
  expect(m.producers('item:8',{'item:23':1})).toMatchObject([{action:'craft',effects:expect.arrayContaining([
    {key:'item:8',op:'delta',value:3},{key:'item:23',op:'delta',value:-1},
  ])}]);
  expect(m.producers('item:23')).toEqual([]);
  m.flush();
  expect(new SkillMemory(cache).producers('item:8')).toHaveLength(1);
});
