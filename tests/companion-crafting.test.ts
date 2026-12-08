// Source anchors: Recipe.cs:229-325 selection/environment; CraftingRequests.cs:88-133 debit/result.
// Raw values are verified against the extracted src/data/vanilla-recipes.json (wooden sword, torch, furnace).
import { describe, expect, it, vi } from 'vitest';
import * as memoryModule from '../src/companion/skillMemory';
import { SkillMemory, skillMemory } from '../src/companion/skillMemory';
import type { Game } from '../src/core/Game';
import type { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import { LIQUID_TYPE, TileStore } from '../src/world/TileStore';
import { TILE_DEFS } from '../src/data/tiles';
import { stepCompanionCraft, chooseCompanionSword, describeCompanionRecipe } from '../src/companion/crafting';

function fixture() {
  const store=new TileStore(100,100);
  const game={world:{store,flags:{},seedFlags:{},difficulty:0}} as unknown as Game;
  const body={inv:new Inventory(),x:160,y:160,w:20,h:40,cx:170,cy:180} as Player;
  const station=(sheet:number)=>store.setTile(12,10,TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===sheet));
  return {store,game,body,station,step:(id:number,n:number)=>stepCompanionCraft(game,body,id,n)};
}

describe('companion crafting',()=>{
  it('builds a workbench, requests its placement, then consumes seven more wood for a sword',()=>{
    const {body,step,station}=fixture();
    body.inv.add(9,17);
    expect(step(24,1).kind).toBe('progress');
    expect(body.inv.countOf(36)).toBe(1);
    expect(body.inv.countOf(9)).toBe(7);
    expect(step(24,1)).toMatchObject({kind:'place',itemId:36,tile:18});
    body.inv.remove(36,1); station(18);
    expect(step(24,1).kind).toBe('progress');
    expect(body.inv.countOf(24)).toBe(1);
    expect(body.inv.countOf(9)).toBe(0);
    expect(step(24,1).kind).toBe('done');
  });
  it('walks to a known station and rechecks a changed inventory on arrival',()=>{
    const {game,body,step,station}=fixture();
    body.inv.add(9,7);
    expect(stepCompanionCraft(game,body,24,1,t=>t===18)).toMatchObject({kind:'station',tile:18});
    body.inv.remove(9,2); station(18);
    expect(step(24,1)).toMatchObject({kind:'acquire',itemId:9,quantity:2});
    expect(body.inv.countOf(24)).toBe(0);
  });
  it('rechecks the original order immediately before debiting materials for an optional subtask',()=>{
    const {game,body,station}=fixture();
    station(18);body.inv.add(9,10);
    const craft=()=>stepCompanionCraft(game,body,24,1,()=>false,true,id=>id===9?4:0);
    expect(craft()).toMatchObject({kind:'blocked',reservedConflict:true});
    expect([body.inv.countOf(9),body.inv.countOf(24)]).toEqual([10,0]);
    body.inv.add(9,1);
    expect(craft().kind).toBe('progress');
    expect([body.inv.countOf(9),body.inv.countOf(24)]).toEqual([4,1]);
  });
  it('stays at the resource until ingredients are ready before a distant station trip',()=>{
    const {game,body}=fixture();
    for (let wood=0;wood<7;wood++) {
      expect(stepCompanionCraft(game,body,24,1,t=>t===18)).toMatchObject({kind:'acquire',itemId:9,quantity:7-wood});
      body.inv.add(9,1);
    }
    expect(stepCompanionCraft(game,body,24,1,t=>t===18)).toMatchObject({kind:'station',tile:18});
  });
  it('resolves recipe-group wood and hunts for missing gel',()=>{
    const {body,step}=fixture(); body.inv.add(619,1);
    expect(step(8,3)).toMatchObject({kind:'acquire',itemId:23,quantity:1});
    body.inv.add(23,1);
    expect(step(8,3).kind).toBe('progress');
    expect(body.inv.countOf(8)).toBe(3);
    expect(body.inv.countOf(619)).toBe(0);
  });
  it('gathers daytime prey before leaving an open surface to prospect, then resumes the furnace recipe',()=>{
    // Furnace (33) / Torch (8) in vanilla-recipes; surface daytime gel sources in vanilla-bestiary-spawn.
    const {game,body,station,store,step}=fixture();
    Object.assign(game.world,{groundLevel:20,clock:{isDay:true}});
    body.inv.add(9,20); station(18);
    expect(step(33,1)).toMatchObject({kind:'acquire',itemId:23});
    store.setTile(10,6,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===1));
    expect(step(33,1)).toMatchObject({kind:'acquire',itemId:3});
    store.setTile(10,6,0); body.inv.add(23,1);
    expect(step(33,1)).toMatchObject({kind:'acquire',itemId:3});
  });
  it('selects the locally generated anvil ore and still uses available imported bars',()=>{
    // ShiniesPass.ts:62-64 uses GenState.oreTiers.iron for every iron/lead frequency band.
    const {game,body,station,store}=fixture();
    station(18); store.setTile(13,10,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===17));
    Object.assign(game.world,{oreTiersPH:{iron:167}});
    const bow=()=>stepCompanionCraft(game,body,120,1,()=>false,false);
    expect(bow()).toMatchObject({kind:'acquire',itemId:700,quantity:15});
    body.inv.add(22,5);
    expect(bow().kind).toBe('progress');
    expect(body.inv.countOf(35)).toBe(1);
  });
  it('uses local lead and then platinum to reach the native obsidian pick gate',()=>{
    // Game.tileHitDamage also applies TILE_DEFS.pick: gold/platinum require 40, obsidian 55.
    const {game,body,station,store}=fixture();
    station(16); store.setTile(13,10,TILE_DEFS.findIndex(t=>t?.vanilla?.sheet===17));
    Object.assign(game.world,{oreTiersPH:{iron:167,gold:169}});
    body.inv.add(3509,1);body.inv.add(9,12);
    const plan=()=>stepCompanionCraft(game,body,173,1,()=>false,false);
    expect(plan()).toMatchObject({kind:'acquire',itemId:700});
    body.inv.add(3497,1); // Lead Pickaxe
    expect(plan()).toMatchObject({kind:'acquire',itemId:702});
  });
  it('smelts actual ore into the missing metal using an inherited furnace station',()=>{
    const {body,step,station}=fixture();
    station(77);
    expect(step(22,1)).toMatchObject({kind:'acquire',itemId:11,quantity:3});
    body.inv.add(11,3);
    expect(step(22,1).kind).toBe('progress');
    expect(body.inv.countOf(11)).toBe(0); expect(body.inv.countOf(22)).toBe(1);
  });
  it('requires water at the companion and reacts to a newly arriving water source',()=>{
    const {store,body,step}=fixture();
    body.inv.add(31,1);
    const far=store.idx(70,70);
    store.liquid[far]=255; store.liquidType[far]=LIQUID_TYPE.WATER;
    expect(step(126,1).kind).toBe('blocked');
    expect(body.inv.countOf(31)).toBe(1);
    const near=store.idx(11,11);
    store.liquid[near]=255; store.liquidType[near]=LIQUID_TYPE.WATER;
    expect(step(126,1).kind).toBe('progress');
    expect(body.inv.countOf(31)).toBe(0);
    expect(body.inv.countOf(126)).toBe(1);
  });
  it('uses an alternative recipe that is immediately available',()=>{
    const {body,step}=fixture();
    body.inv.add(8,3); body.inv.add(3274,1);
    expect(step(4385,3).kind).toBe('progress');
    expect(body.inv.countOf(4385)).toBe(3);
    expect(body.inv.countOf(3274)).toBe(0);
  });
  it('walks to or places a substitute station using its actual tile ID',()=>{
    const {body,game}=fixture();
    const act=(known:(t:number)=>boolean)=>stepCompanionCraft(game,body,22,1,known);
    body.inv.add(11,3);
    expect(act(t=>t===77)).toMatchObject({kind:'station',tile:77});
    body.inv.add(221,1); // Hellforge
    expect(act(()=>false)).toMatchObject({kind:'place',tile:77,itemId:221});
  });
  it('preserves the live bag on overflow and when advising on recipes',()=>{
    const {game,body,step}=fixture();
    body.inv.slots.fill(null); for (let i=0;i<50;i++) body.inv.slots[i]={id:2,stack:9999};
    body.inv.slots[0]={id:9,stack:3}; body.inv.slots[1]={id:23,stack:4};
    const before=structuredClone(body.inv.slots);
    expect(step(8,3).kind).toBe('blocked');
    expect(describeCompanionRecipe(game,body,190)).toContain('15');
    expect(body.inv.slots).toEqual(before);
  });
  it('learns only recipe predicates and actual debit, including recipe-group substitutions',()=>{
    const {body,step}=fixture();
    body.inv.add(2,500); body.inv.add(619,1); body.inv.add(23,1);
    const record=vi.spyOn(skillMemory(),'record');
    try {
      expect(step(8,3).kind).toBe('progress');
      const [action,guards,effect,success]=record.mock.calls[record.mock.calls.length-1]!;
      expect(action).toMatch(/^craft:8:/);
      expect(guards).toEqual([{key:'item:23',op:'gte',value:1},{key:'group:25',op:'gte',value:1},{key:'fits:8x3',op:'eq',value:true}]);
      expect(effect).toEqual(expect.arrayContaining([
        {key:'item:8',op:'delta',value:3},{key:'item:619',op:'delta',value:-1},{key:'item:23',op:'delta',value:-1},
      ]));
      expect(success).toBe(true);
    } finally { record.mockRestore(); }
  });
  it('ranks feasible alternatives by experience and never spends missing ingredients',()=>{
    // Fresh direct evidence for the third of the three corrupt torch recipes.
    const {body,step}=fixture();
    body.inv.add(8,6); body.inv.add(3274,2);
    expect(step(4385,3).kind).toBe('progress');
    body.inv.add(61,1);
    expect(step(4385,6).kind).toBe('progress');
    expect(body.inv.countOf(3274)).toBe(0);
    expect(body.inv.countOf(61)).toBe(1);
    body.inv.add(8,3);
    expect(step(4385,9).kind).toBe('progress');
    expect(body.inv.countOf(61)).toBe(0);
  });
  it('reuses the same persisted gel-producing action for torches and sticky glowsticks',()=>{
    const map=new Map<string,string>();
    const store={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);}};
    const learned=new SkillMemory(store);
    learned.record('hunt:23:1',[{key:'npc',op:'eq',value:1}], [{key:'item:23',op:'delta',value:2}],true);
    learned.flush();
    const restored=new SkillMemory(store);
    const use=vi.spyOn(memoryModule,'skillMemory').mockReturnValue(restored);
    try {
      const {body,step}=fixture();
      body.inv.add(9,1); body.inv.add(282,5);
      const expected={kind:'acquire',itemId:23,quantity:1,methods:['hunt:23:1']};
      expect(step(8,3)).toMatchObject(expected);
      expect(step(286,5)).toMatchObject(expected);
      expect(restored.producers('item:23',{npc:2})).toEqual([]);
      expect(restored.producers('item:23',{npc:1})).toMatchObject([{action:'hunt:23:1',ready:true}]);
      expect(restored.size).toBe(1);
      expect(body.inv.countOf(23)).toBe(0);
    } finally {use.mockRestore();}
  });
  it('obtains raw goods while issuing a ready recipe for makeable goods',()=>{
    const {game,body}=fixture();
    const obtain=(id:number,n:number)=>stepCompanionCraft(game,body,id,n,()=>false,false);
    expect(obtain(23,2)).toMatchObject({kind:'acquire',itemId:23,quantity:2});
    body.inv.add(9,1);body.inv.add(23,1);
    expect(obtain(8,3).kind).toBe('progress');
    expect(body.inv.countOf(8)).toBe(3);
  });
  it('keeps a multi-batch ingredient goal across station range and ignores absent, previously picked-up products',()=>{
    // Recipe.cs:229-325; extracted rows 120 (15 bars, tile 16) and 175 (3 ore + 1 obsidian, tile 77).
    const {game,body,store,station}=fixture();
    const experience=new SkillMemory();
    for (const id of [120,175]) experience.record('obtain:'+id+':drop',[
      {key:'item',op:'eq',value:id},{key:'visibleDrop',op:'eq',value:true},
    ],[{key:'item:'+id,op:'delta',value:1}],true);
    const use=vi.spyOn(memoryModule,'skillMemory').mockReturnValue(experience);
    try {
      station(16);
      body.inv.add(103,1); body.inv.add(174,3);
      const obtain=()=>stepCompanionCraft(game,body,120,1,t=>t===77,false);
      expect(obtain()).toMatchObject({kind:'acquire',itemId:174,quantity:42});
      store.setTile(11,10,TILE_DEFS.findIndex(d=>d?.vanilla?.sheet===77));
      expect(obtain()).toMatchObject({kind:'acquire',itemId:174,quantity:42});
      body.inv.add(173,1);
      expect(obtain().kind).toBe('progress');
      expect(body.inv.countOf(175)).toBe(1);
    } finally {use.mockRestore();}
  });
  it('selects a craftable sword when only wood and a workbench are available',()=>{
    const {body,game,station}=fixture();
    body.inv.add(9,7); station(18);
    expect(chooseCompanionSword(game,body)).toBe(24);
  });
});
