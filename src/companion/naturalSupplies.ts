import { TILE } from '../core/constants';
import { TILE_DEFS } from '../data/tiles';
import { VI_ID } from '../data/itemKeys';
import type { Player } from '../entities/Player';
import { isLockedChestFrame } from '../items/FunItems';
import { canHitLinePoint } from '../physics/LineOfSight';
import type { TileStore } from '../world/TileStore';
import type { ChestData, World } from '../world/World';
import type { Footing } from './navigation';
import { transferSlot } from './supplies';

function safeChestTile(st: TileStore, x: number, y: number) {
  if (!st.hasTile(x,y)) return false;
  const sheet = TILE_DEFS[st.get(x,y)]?.vanilla?.sheet;
  if (sheet !== 21 && sheet !== 467) return false;
  const i = st.idx(x,y), fx = st.frameX[i];
  // Player.cs:33495-33519. Opening this style trips the wiring at its origin.
  return fx % 36 === 0 && st.frameY[i] === 0 && !isLockedChestFrame(sheet,fx)
    && !(sheet === 467 && Math.floor(fx/36) === 4);
}

function seesChest(st: TileStore, actor: Player, x: number, y: number, inReach: boolean) {
  // Player.cs:32264 / TileReachCheckSettings.cs:53. The companion uses normal reach.
  const left = Math.floor(actor.x/TILE)-5, right = Math.ceil((actor.x+actor.w)/TILE)-1+5;
  const top = Math.floor(actor.y/TILE)-3, bottom = Math.ceil((actor.y+actor.h)/TILE)-1+3;
  for (let ty=y; ty<=y+1; ty++) for (let tx=x; tx<=x+1; tx++) {
    if (inReach && (tx<left || tx>right || ty<top || ty>bottom)) continue;
    if (canHitLinePoint(st,actor.cx,actor.cy,(tx+0.5)*TILE,(ty+0.5)*TILE)) return true;
  }
  return false;
}

/** Observe local chest tiles. Contents stay unknown until the actor can open the chest. */
export function observeNaturalChests(world: World, actor: Player): Footing[] {
  const st=world.store, cx=Math.floor(actor.cx/TILE), cy=Math.floor(actor.cy/TILE);
  const result: Footing[]=[];
  for (let y=Math.max(0,cy-14);y<=Math.min(st.h-2,cy+14);y++) {
    for (let x=Math.max(0,cx-30);x<=Math.min(st.w-2,cx+30);x++) {
      if (!safeChestTile(st,x,y) || !seesChest(st,actor,x,y,false)) continue;
      const chest=world.chests.find(c=>c.x===x && c.y===y);
      if (chest?.naturalSupply && !chest.locked) result.push({x,y});
    }
  }
  return result.sort((a,b)=>Math.abs(a.x-cx)+Math.abs(a.y-cy)-Math.abs(b.x-cx)-Math.abs(b.y-cy));
}

/** Only an unlocked, unclaimed container within ordinary reach is available
 * for field storage. Opening a container as the player revokes naturalSupply. */
export function reachableFieldChest(world:World,actor:Player,x:number,y:number,open?:ChestData|null){
  if(open?.x===x && open.y===y || !safeChestTile(world.store,x,y) || !seesChest(world.store,actor,x,y,true))return;
  const chest=world.chests.find(c=>c.x===x && c.y===y);
  if((chest?.naturalSupply || chest?.companionStorage) && !chest.locked && !chest.items.some(s=>s?.id===VI_ID(5346)))return chest;
}

export function takeNaturalSupplies(world: World, actor: Player, x: number, y: number,
  wanted: ReadonlyMap<number,number>, multiplayer: boolean, open?: ChestData|null) {
  const taken: {id:number;quantity:number}[]=[];
  if (multiplayer || (open?.x===x && open.y===y) || !Number.isInteger(x) || !Number.isInteger(y)
      || !seesChest(world.store,actor,x,y,true) || !safeChestTile(world.store,x,y)) return {reached:false,taken};
  const chest=world.chests.find(c=>c.x===x && c.y===y);
  if (!chest?.naturalSupply || chest.locked) return {reached:false,taken};
  // FinishNoTrapsPass.ts:343 can put a Gas Trap inside an ordinary-looking chest.
  if (chest.items.some(item=>item?.id===VI_ID(5346))) return {reached:true,taken};
  // The planner orders deficits from finished product toward raw ingredients.
  // Replan after the first useful stack family so its ingredients are not taken twice.
  for (const [id,needed] of wanted) {
    if (!Number.isSafeInteger(needed) || needed<1) continue;
    let moved=0;
    for (let slot=0;slot<chest.items.length && moved<needed;slot++) {
      if (chest.items[slot]?.id===id) moved+=transferSlot({slots:chest.items},slot,actor.inv,needed-moved);
    }
    if (moved) { taken.push({id,quantity:moved}); break; }
  }
  return {reached:true,taken};
}
