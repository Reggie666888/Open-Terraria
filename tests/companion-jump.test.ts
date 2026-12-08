// JumpMovement in Player.cs:20384-20396. Drive the actual companion frame and
// collision path in Game.tickCompanions/stepRemoteProxy, including save reload.
import {expect,it} from 'vitest';
import {Game} from '../src/core/Game';
import {Player} from '../src/entities/Player';
import {Inventory} from '../src/items/Inventory';
import {World} from '../src/world/World';
import {T} from '../src/data/tiles';
import {companionDriver} from '../mods/ai_companion/scripts/runtime';
import {loadSave,saveGame} from '../src/save/SaveFile';

const floor=48;
function scene(saved?:World){
  const game=Object.create(Game.prototype) as Game;
  game.world=saved??new World(120,100,40);
  game.player=new Player(32*16,42*16,new Inventory());
  game.companionDriver=companionDriver;
  Object.assign(game,{entities:{enemies:[],drops:[],npcs:[]},cb:{onInventoryChanged(){}},remotePlayerProxies:[],tickCount:0});
  const actor=game.companion!;
  actor.active=true;
  const host=game as unknown as {tickCompanions():void;tickCount:number};
  function tick(){host.tickCount++;host.tickCompanions();}
  if(!saved){
    for(let x=1;x<119;x++)game.world.store.setTileSilent(x,floor,T.DIRT);
    actor.command('wait');
    for(let i=0;i<75;i++)tick();
    expect(actor.body.onGround).toBe(true);
  }
  return {game,actor,tick};
}

it('observes each real takeoff and landing before issuing success, including the default single jump',()=>{
  const {actor,tick}=scene();
  for(const count of [1,3,20]){
    if(count===1)actor.command('jump');else actor.command('jump',count);
    const groundY=actor.body.y;
    let presses=0,landings=0,highest=groundY;
    for(let i=0;i<2000 && actor.outcome==='running';i++){
      const grounded=actor.body.onGround;
      tick();
      if(actor.body.inputJump){presses++;expect(grounded).toBe(true);}
      highest=Math.min(highest,actor.body.y);
      if(!grounded && actor.body.onGround)landings++;
      if(landings<count || !actor.body.onGround)expect(actor.outcome).toBe('running');
    }
    expect(actor.outcome).toBe('done');
    expect(actor.status).toBe('已跳跃并落地 '+count+' 次');
    expect(highest).toBeLessThan(groundY-8);
    expect([presses,landings]).toEqual([count,count]);
    tick();
    expect(actor.body.inputJump).toBe(false);
  }
});

it('restores proven landings and an in-flight jump through the actual world save',()=>{
  const {game,actor,tick}=scene();
  actor.command('jump',3);
  for(let i=0;i<160;i++){
    tick();
    const work=actor.save.command?.jump;
    if(work?.landed===1 && work.phase==='airborne')break;
  }
  expect(actor.save.command?.jump).toMatchObject({landed:1,phase:'airborne'});
  const resumed=scene(loadSave(saveGame(game.world,game.player,0)).world);
  expect(resumed.actor.save.command?.jump).toMatchObject({landed:1,phase:'airborne'});
  let presses=0;
  for(let i=0;i<160 && resumed.actor.outcome==='running';i++){
    resumed.tick();
    if(resumed.actor.body.inputJump)presses++;
    if(!resumed.actor.body.onGround)expect(resumed.actor.outcome).toBe('running');
  }
  expect(presses).toBe(1);
  expect(resumed.actor.status).toBe('已跳跃并落地 3 次');
});

it('requires fresh physical evidence after a save at the input edge and fails an interrupted queue step',()=>{
  const {game,actor,tick}=scene();
  actor.command('jump');
  tick();
  expect(actor.save.command?.jump).toMatchObject({phase:'pressed',landed:0});
  const resumed=scene(loadSave(saveGame(game.world,game.player,0)).world);
  resumed.actor.save.queue={goal:'跳起来',current:{kind:'jump'},completed:[]};
  for(let i=0;i<30 && resumed.actor.save.command?.jump?.phase!=='airborne';i++){
    resumed.tick();
    expect(resumed.actor.save.queue.receipt).toBeUndefined();
  }
  expect(resumed.actor.save.command?.jump).toMatchObject({phase:'airborne',landed:0});
  resumed.actor.body.hp=0;
  resumed.tick();
  expect(resumed.actor.outcome).toBe('failed');
  expect(resumed.actor.save.queue.receipt).toMatchObject({outcome:'failed'});
  expect(resumed.actor.save.command).toBeUndefined();
});

it('waits for footing when an order arrives mid-fall and rejects a jump without headroom',()=>{
  const {game,actor,tick}=scene();
  const groundY=actor.body.y;
  actor.body.y-=45;
  actor.body.onGround=false;
  actor.command('jump');
  let fallingFrames=0;
  while(!actor.body.onGround && fallingFrames++<90){
    tick();
    expect(actor.body.inputJump).toBe(false);
    expect(actor.save.command?.jump?.landed).toBe(0);
  }
  expect(actor.outcome).toBe('running');
  expect(actor.body.y).toBeCloseTo(groundY);
  // Three tiles (48px) of corridor height leave 6px above the 42px body.
  const roof=floor-4;
  const cx=Math.floor(actor.body.cx/16);
  for(let x=cx-2;x<=cx+2;x++)game.world.store.setTileSilent(x,roof,T.STONE);
  for(let i=0;i<320 && actor.outcome==='running';i++)tick();
  expect(actor.outcome).toBe('failed');
  expect(actor.status).toContain('已完成 0/1');
  for(const count of [0,21,1.5,NaN]){
    actor.command('jump',count);
    expect(actor.outcome).toBe('failed');
  }
});
