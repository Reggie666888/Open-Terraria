import type { Player } from '../entities/Player';
import type { Game } from '../core/Game';
import type { CompanionSave } from './CompanionActor';

const members = new WeakMap<Player, {id:string; save:CompanionSave}>();

export function bindMember(body:Player, id:string, save:CompanionSave) {
  // The original companion occupies the legacy world-header slot. Standalone
  // world operations can replace that slot when loading a different world.
  if(id!=='primary')members.set(body,{id,save});
}

export function memberSave(game:Game, body?:Player) {
  return (body && members.get(body)?.save) ?? game.world.companionSave;
}

export function memberId(body?:Player) {
  return (body && members.get(body)?.id) ?? 'primary';
}
