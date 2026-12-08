// Recipe.cs:229-325 & the 1457 extracted recipe rows: 36 costs 10 wood; 24 costs 7 beside tile 18.
// Loot oracle: vanilla-npcdrops.json entries 535 and 606 (blue slime gel, difficulty-split hornet stingers).
import { expect, it } from 'vitest';
import type { Game } from '../src/core/Game';
import { Inventory } from '../src/items/Inventory';
import { Player } from '../src/entities/Player';
import { TileStore } from '../src/world/TileStore';
import { TILE_BY_KEY,TILE_INTERNAL_BY_SHEET } from '../src/data/tiles';
import { VI_ID } from '../src/data/itemKeys';
import { affordableFieldArmor,affordableOreBow,affordableWoodBow,canProvideFieldStation,fieldArmorOptions,stepCompanionCraft } from '../src/companion/crafting';
import { equipFromBag,strongestFieldBow } from '../src/companion/supplies';
import { findDropSources, availableDifficulty } from '../src/companion/acquisition';

function fixture() {
  const store = new TileStore(32, 32);
  const body = new Player(16 * 10, 16 * 10, new Inventory());
  const game = { world: { store, flags: {}, seedFlags: {} } } as Game;
  return { game,store, body, act: (vid: number, qty = 1, knowsStation:(sheet:number)=>boolean = () => false) => stepCompanionCraft(game, body, VI_ID(vid), qty, knowsStation) };
}

it('provisions metal armour only with sufficient own ore, local stations and a free material budget',()=>{
  const {game,store,body}=fixture(),ore=VI_ID(11),order=VI_ID(120);
  body.inv.add(ore,140);
  store.setTileSilent(11,11,TILE_INTERNAL_BY_SHEET.get(16)!);
  expect(affordableFieldArmor(game,body,order,true)).toBeUndefined();
  store.setTileSilent(12,12,TILE_INTERNAL_BY_SHEET.get(17)!);
  expect(affordableFieldArmor(game,body,order,true)).toBeDefined();
  expect(affordableFieldArmor(game,body,order,true,new Set([ore]))).toBeUndefined();
});

// Extracted Recipe.cs rows for both world evils' helmets: 15 bars plus
// 10 boss drops, with each bar smelted from three units of the relevant ore.
it.each([[880,1257,1329,792],[56,57,86,102]])('quotes and delivers a multi-input armor upgrade from actual ore %i', (ore,bar,drop,head)=>{
  const {game,body,store,act}=fixture(),owned=(vid:number)=>body.inv.countOf(VI_ID(vid));
  body.inv.add(VI_ID(ore),39);body.inv.add(VI_ID(bar),2);body.inv.add(VI_ID(drop),10);
  const options=(reserved:number[]=[],known:number[]=[])=>fieldArmorOptions(game,body,VI_ID(120),new Set(reserved.map(VI_ID)),n=>known.includes(n));
  const headFrom=(rs:ReturnType<typeof options>)=>rs.find(r=>r.itemId===VI_ID(head));
  expect(headFrom(options([], [16]))).toBeUndefined();
  for(const protectedVid of [ore,bar,drop])expect(headFrom(options([protectedVid],[16,17]))).toBeUndefined();
  const option=headFrom(options([], [16,17]))!;
  expect(option.gain).toBeGreaterThan(0);expect(option.crafts).toBe(14);expect(option.stations).toEqual([17,16]);
  expect(option.distantStations).toEqual([17,16]);
  expect(option.materials).toEqual(expect.arrayContaining([[ore,39],[bar,2],[drop,10]].map(([vid,quantity])=>({itemId:VI_ID(vid),quantity}))));
  expect([owned(ore),owned(bar),owned(drop),owned(head)]).toEqual([39,2,10,0]);
  store.setTileSilent(11,11,TILE_INTERNAL_BY_SHEET.get(16)!);
  store.setTileSilent(12,12,TILE_INTERNAL_BY_SHEET.get(17)!);
  expect(headFrom(options())!.distantStations).toEqual([]);
  for(let i=0;i<option.crafts;i++)expect(act(head).kind).toBe('progress');
  expect([owned(ore),owned(bar),owned(drop),owned(head)]).toEqual([0,0,0,1]);
  const oldDefense=body.defense;
  expect(equipFromBag(body,VI_ID(head))).toBe(true);
  expect(body.defense-oldDefense).toBe(option.gain);
  expect(owned(head)).toBe(0);
  expect(headFrom(options())).toBeUndefined();
});

it('uses recipe yields and owned platinum to choose an attainable bow upgrade',()=>{
  const {body}=fixture(),order=VI_ID(120),bow=VI_ID(3480);
  body.inv.add(VI_ID(39),1);
  expect(affordableOreBow(body,order)).toBeUndefined();
  body.inv.add(VI_ID(702),80);
  expect(affordableOreBow(body,order)).toBe(bow);
  body.inv.add(bow,1);
  expect(affordableOreBow(body,order)).toBeUndefined();
});

it.each([[619,655],[911,923],[620,658],[2503,2747],[2504,2515],[5215,5282],[621,661]])(
  'upgrades at a real bench using the matching wood %i and registers bow %i for combat',(material,vid)=>{
    const {game,body,store}=fixture(), wood=VI_ID(material),bow=VI_ID(vid);
    body.inv.add(VI_ID(39),1);body.inv.add(wood,10);
    const available=(reserved:number[]=[],spare=0)=>affordableWoodBow(game,body,new Set(reserved),spare);
    expect(available()).toBeUndefined();
    store.setTileSilent(12,12,TILE_BY_KEY.workbench);
    expect(available([wood])).toBeUndefined();
    expect(available([],1)).toBeUndefined();
    expect(available()).toBe(bow);
    expect(stepCompanionCraft(game,body,bow,1,()=>false,true).kind).toBe('progress');
    expect(body.inv.countOf(wood)).toBe(0);
    expect(strongestFieldBow(body.inv)).toBe(vid);
    expect(available()).toBeUndefined();
  });

it('replans after supplies arrive and charges 17 wood across bench and sword', () => {
  const { body, store, act } = fixture();
  const wood = VI_ID(9), bench = VI_ID(36), sword = VI_ID(24);
  expect(act(24)).toMatchObject({ kind: 'acquire', itemId: wood });
  body.inv.add(wood, 17);
  expect(act(24).kind).toBe('progress');
  expect([body.inv.countOf(wood), body.inv.countOf(bench)]).toEqual([7, 1]);
  expect(act(24)).toMatchObject({ kind: 'place', itemId: bench, tile: 18 });
  expect(body.inv.countOf(sword)).toBe(0);
  body.inv.remove(bench, 1);
  store.setTileSilent(12, 12, TILE_BY_KEY.workbench);
  expect(act(24).kind).toBe('progress');
  expect([body.inv.countOf(wood), body.inv.countOf(sword)]).toEqual([0, 1]);
  expect(act(24).kind).toBe('done');
});

it('discovers a real source of missing gel and consumes the correct batch for three torches', () => {
  const { body, act } = fixture();
  body.inv.add(VI_ID(9), 1);
  expect(act(8, 3)).toMatchObject({ kind: 'acquire', itemId: VI_ID(23), quantity: 1 });
  expect(findDropSources(VI_ID(23)).some(s => s.npc === 1 && s.habitats.length > 0)).toBe(true);
  body.inv.add(VI_ID(23), 1);
  expect(act(8, 3).kind).toBe('progress');
  expect([8, 9, 23].map(v => body.inv.countOf(VI_ID(v)))).toEqual([3, 0, 0]);
});

it('keeps the original difficulty split for hornet stingers', () => {
  const hornet = findDropSources(VI_ID(209)).filter(s => s.npc === 42);
  expect(hornet.filter(s => availableDifficulty(s, 0)).map(s => s.yieldPerKill)).toEqual([2 / 3]);
  expect(hornet.filter(s => availableDifficulty(s, 1)).map(s => s.yieldPerKill)).toEqual([1]);
});

it('collects missing wood before returning to a known distant workbench', () => {
  const { body, act } = fixture();
  expect(act(24, 1, () => true)).toMatchObject({ kind: 'acquire', itemId: VI_ID(9) });
  body.inv.add(VI_ID(9), 7);
  expect(act(24, 1, () => true)).toMatchObject({ kind: 'station', tile: 18 });
});

it('makes and places a local variant bench for arrows when carrying enough ebonwood',()=>{
  const {game,body,act}=fixture(), ebony=VI_ID(619);
  body.inv.add(ebony,9);
  body.inv.add(VI_ID(3),8);
  const remote=(sheet:number)=>sheet===18 && !canProvideFieldStation(game,body,sheet);
  expect(remote(18)).toBe(true);
  body.inv.add(ebony,3);
  expect(remote(18)).toBe(false);
  expect(act(40,25,remote)).toMatchObject({kind:'progress'});
  expect(body.inv.countOf(ebony)).toBe(2);
  expect(remote(18)).toBe(false);
  expect(act(40,25,remote)).toMatchObject({kind:'place',tile:18});
});

it('includes usable intermediate supplies before raw iron when prospecting for an anvil', () => {
  const {body,store,act}=fixture();
  body.inv.add(VI_ID(3509),1);
  body.inv.add(VI_ID(22),2);
  store.setTileSilent(12,12,TILE_BY_KEY.furnace);
  store.setTileSilent(11,12,TILE_BY_KEY.workbench);
  const d=act(35);
  expect(d).toMatchObject({kind:'acquire',itemId:VI_ID(11),quantity:9});
  const wanted=d.wanted!;
  expect(wanted).toContainEqual([VI_ID(22),3]);
  expect(wanted.indexOf(wanted.find(([id])=>id===VI_ID(22))!)).toBeLessThan(wanted.length-1);
});

it('gathers fresh wood after spending the available arrow batches instead of cycling platforms',()=>{
  const {body,act}=fixture();
  body.inv.add(VI_ID(9),1);
  body.inv.add(VI_ID(619),1);
  body.inv.add(VI_ID(3),20);
  for(let i=0;i<8;i++){
    const decision=act(40,100);
    if(decision.kind==='acquire'){
      expect(decision.itemId).toBe(VI_ID(9));return;
    }
    expect(decision.kind).toBe('progress');
  }
  throw new Error('The planner kept converting partial supplies');
});
