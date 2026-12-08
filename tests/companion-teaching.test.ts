// Adapter behavior is anchored in the active mod's chat dispatcher and the same
// Game.tickCompanions physics path as Player.cs JumpMovement (20384–20396).
import {afterEach,expect,it,vi} from 'vitest';
import {Game} from './fixtures/companionGame';
import {Player} from '../src/entities/Player';
import {World} from '../src/world/World';
import {Inventory} from '../src/items/Inventory';
import {T} from '../src/data/tiles';
import type {ModContext} from '../src/mods/api';
import {createConversation} from '../mods/ai_companion/scripts/main';

afterEach(()=>vi.unstubAllGlobals());

function room(){
  const game=Object.create(Game.prototype) as Game;
  game.world=new World(120,100,40);
  game.player=new Player(32*16,42*16,new Inventory());
  Object.assign(game,{entities:{enemies:[],drops:[],npcs:[]},cb:{onInventoryChanged(){}},remotePlayerProxies:[],tickCount:0});
  const member=game.companionMembers()[0],actor=member.actor;
  const storage={get:async()=>null,set:async()=>true};
  const open=()=>createConversation(game,{storage} as unknown as ModContext,member,()=>{});
  const chat=open();
  const host=game as unknown as {tickCompanions():void;tickCount:number};
  const tick=()=>{host.tickCount++;host.tickCompanions();chat.update();};
  for(let x=1;x<119;x++)game.world.store.setTileSilent(x,48,T.DIRT);
  actor.command('wait');
  for(let i=0;i<80;i++)tick();
  expect(actor.body.onGround).toBe(true);
  return {game,actor,chat,open,tick};
}

it('asks for an unfamiliar signal and stores its steps only after two landings and an observed wait',async()=>{
  const {actor,chat,open,tick}=room(),goal='用两下起落报个平安，然后在原地等我';
  const steps=[{kind:'jump',quantity:2},{kind:'wait'}];
  const planner=vi.fn(async()=>Response.json({reply:'试一试。',steps,check:{kind:'action',step:1}}));
  vi.stubGlobal('fetch',planner);
  try{
    await chat.send(goal);
    expect(actor.save.learnedRoutines).toBeUndefined();
    expect(actor.action).toBe('jump');
    let landings=0;
    for(let i=0;i<180 && !actor.save.learnedRoutines;i++){
      const onFloor=actor.body.onGround;
      tick();
      if(!onFloor && actor.body.onGround)landings++;
      if(landings<2)expect(actor.save.learnedRoutines).toBeUndefined();
    }
    expect(landings).toBe(2);
    expect(actor.save.learnedRoutines).toMatchObject({routines:[{goal:goal.normalize('NFKC'),steps}]});
    expect(actor.action).toBe('wait');
    chat.close();
    const next=open();
    try{await next.send(goal);expect(actor.action).toBe('jump');expect(planner).toHaveBeenCalledTimes(1);}
    finally{next.close();}
  }finally{chat.close();}
});

it('sends a locally recognized order to teaching with real failure evidence when the ceiling stops the jump',async()=>{
  const {actor,chat,tick,game}=room();
  const x=Math.floor(actor.body.cx/16);
  for(let dx=-2;dx<=2;dx++)game.world.store.setTileSilent(x+dx,44,T.STONE);
  const planner=vi.fn(async(_url:string,_init:RequestInit)=>Response.json({
    teaching:'blocked',steps:[],reply:'起跳空间不足，需要能移开头顶方块的操作。'}));
  vi.stubGlobal('fetch',planner);
  try{
    await chat.send('跳起来');
    expect(planner).not.toHaveBeenCalled();
    for(let i=0;i<40 && actor.action==='jump';i++)tick();
    await vi.waitFor(()=>expect(planner).toHaveBeenCalled());
    const request=JSON.parse(String(planner.mock.calls[0][1].body));
    expect(request).toMatchObject({mode:'teach',message:'跳起来',completed:[],state:{companion:{id:'primary'}}});
    expect(request.feedback).toContain('已完成 0/1');
    expect(actor.save.learnedRoutines).toBeUndefined();
    expect(actor.save.pendingLesson).toBe('跳起来');
  }finally{chat.close();}
});
