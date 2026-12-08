// The web mod owns the actor. Its saved inventory and command remain in the
// world header when the mod is disabled, as they did before extraction.
import { expect, it, vi } from 'vitest';
import { Game } from '../src/core/Game';
import { World } from '../src/world/World';
import { Player } from '../src/entities/Player';
import { Inventory } from '../src/items/Inventory';
import { VI_ID } from '../src/data/itemKeys';
import { companionDriver } from '../mods/ai_companion/scripts/runtime';
import main from '../mods/ai_companion/scripts/main';
import * as modelSettings from '../mods/ai_companion/scripts/modelSettings';
import { registerSystem, runModOnWorldUnload } from '../src/mods/hooks';
import { unloadModsForHotReload } from '../src/mods/teardown';
import type { ModContext } from '../src/mods/api';

it('loads an existing actor only when its mod is attached and restores it after disabling', () => {
  const game = Object.create(Game.prototype) as Game;
  game.world = new World(120, 160, 136);
  game.player = new Player(800, 400, new Inventory());
  expect(game.companion).toBeUndefined();

  game.companionDriver = companionDriver;
  const actor = game.companion!;
  actor.body.inv.add(VI_ID(9), 4);
  actor.syncBag();
  const saved = game.world.companionSave;
  game.detachCompanion(companionDriver);
  expect(game.companion).toBeUndefined();
  expect(game.world.companionSave).toBe(saved);

  game.companionDriver = companionDriver;
  expect(game.companion).not.toBe(actor);
  expect(game.companion!.body).toBeInstanceOf(Player);
  expect(game.companion!.body.inv.countOf(VI_ID(9))).toBe(4);
});

// main.ts creates a settings window at mod load, before any world exists.
// teardown.ts must release it on menu hot reload, even after leaving a world.
it('releases one settings window per installation, including after returning to the title', () => {
  const windows = Array.from({length:2}, () => ({
    open:vi.fn(), setInWorld:vi.fn(), dispose:vi.fn(),
  }));
  const create = vi.spyOn(modelSettings, 'createModelSettings')
    .mockReturnValueOnce(windows[0]!).mockReturnValueOnce(windows[1]!);
  const sw = { system:registerSystem } as ModContext;
  try {
    main(sw);
    runModOnWorldUnload({} as Game);
    expect(windows[0]!.setInWorld).toHaveBeenCalledWith(false);
    expect(windows[0]!.dispose).not.toHaveBeenCalled();
    unloadModsForHotReload();
    unloadModsForHotReload();
    expect(windows[0]!.dispose).toHaveBeenCalledTimes(1);
    main(sw);
    unloadModsForHotReload();
    expect(windows[1]!.dispose).toHaveBeenCalledTimes(1);
    expect(windows[0]!.dispose).toHaveBeenCalledTimes(1);
  } finally {
    unloadModsForHotReload();
    create.mockRestore();
  }
});
