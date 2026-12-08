import { Game as BaseGame } from '../../src/core/Game';
import { companionDriver } from '../../mods/ai_companion/scripts/runtime';

/** Lightweight Game.prototype fixtures use the same driver as an enabled mod. */
export class Game extends BaseGame {
  override get companion() { return super.companion!; }
}
Game.prototype.companionDriver = companionDriver;
