// Mod behavior. The dispatch boundary is the member captured before the first
// model await. Each actor's real checkpoint and history must keep that identity.
import {expect,it,vi} from 'vitest';
import {Game} from './fixtures/companionGame';
import {Player} from '../src/entities/Player';
import {World} from '../src/world/World';
import {Inventory} from '../src/items/Inventory';
import type {ModContext} from '../src/mods/api';
import {createConversation} from '../mods/ai_companion/scripts/main';

it('routes a late model reply to its author while another member receives an order, then restores both histories',async()=>{
  const game=Object.create(Game.prototype) as Game;
  game.world=new World(100,100,136);
  game.player=new Player(500,400,new Inventory());
  const sw={storage:{get:async()=>null}} as unknown as ModContext;
  const first=game.companionMembers()[0];
  const second=game.addCompanion('小雨');
  const open=(member:typeof first)=>createConversation(game,sw,member,()=>{});
  const a=open(first),b=open(second);
  let reply!:(response:Response)=>void;
  const fetchPlan=vi.fn((_url:string,_init:RequestInit)=>new Promise<Response>(resolve=>{reply=resolve;}));
  vi.stubGlobal('fetch',fetchPlan);
  try {
    game.selectCompanion(first.id);
    await a.send('帮我砍 30 个木头，天黑前回来。');
    const pending=a.send('给我讲个故事');
    await vi.waitFor(()=>expect(fetchPlan).toHaveBeenCalledTimes(1));
    const sent=JSON.parse(String(fetchPlan.mock.calls[0][1].body));
    expect(sent.state.companion).toEqual({id:first.id,name:first.name});
    expect(sent.history[0].content).toContain('30');
    game.selectCompanion(second.id);
    await b.send('等我');
    expect(b.actor.action).toBe('wait');
    expect(a.actor.action).toBe('gather');
    const checkpoint=structuredClone(first.actor.save.queue);
    expect(checkpoint?.goal).toContain('30');
    reply(Response.json({reply:'森林里的那棵树记得你。',steps:[]}));
    await pending;
    expect(a.history[a.history.length-1]?.content).toContain('那棵树');
    expect(b.history.map(t=>t.content).join(' ')).not.toMatch(/那棵树|30|故事/);
    expect(a.actor.save.queue).toEqual(checkpoint);
    expect(b.actor.save.queue?.goal).toBe('等我');
    const oldHistories=[a.history.slice(),b.history.slice()];
    a.close();b.close();
    const reopened=[open(first),open(second)];
    try { expect(reopened.map(s=>s.history)).toEqual(oldHistories); }
    finally { for(const session of reopened)session.close(); }
  } finally { a.close();b.close();vi.unstubAllGlobals(); }
});
