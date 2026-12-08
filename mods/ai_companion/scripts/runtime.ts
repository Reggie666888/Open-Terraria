import type { CompanionDriver } from '../../../src/companion/driver';
import { CompanionActor } from '../../../src/companion/CompanionActor';
import { companionRegion } from '../../../src/companion/HuntTask';
import { noteExcavation } from '../../../src/companion/fieldPack';
import { liquidInSight } from '../../../src/companion/liquidWork';
import { recoveryPotionReserve } from '../../../src/companion/recoveryConsumables';
import { observeNaturalChests, takeNaturalSupplies } from '../../../src/companion/naturalSupplies';
import { findStationSite } from '../../../src/companion/stationSiting';

// The SW package owns these decisions. The simulation calls into them only
// while this mod is attached to the current world.
export const companionDriver = {
  CompanionActor, companionRegion, noteExcavation, liquidInSight,
  recoveryPotionReserve, observeNaturalChests, takeNaturalSupplies, findStationSite,
} satisfies CompanionDriver;
