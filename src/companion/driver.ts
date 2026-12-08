// Compile-time boundary between the world and an installed actor mod.
// The game never imports an implementation from the optional mod package.
export interface CompanionDriver {
  CompanionActor: typeof import('./CompanionActor').CompanionActor;
  companionRegion: typeof import('./HuntTask').companionRegion;
  noteExcavation: typeof import('./fieldPack').noteExcavation;
  liquidInSight: typeof import('./liquidWork').liquidInSight;
  recoveryPotionReserve: typeof import('./recoveryConsumables').recoveryPotionReserve;
  observeNaturalChests: typeof import('./naturalSupplies').observeNaturalChests;
  takeNaturalSupplies: typeof import('./naturalSupplies').takeNaturalSupplies;
  findStationSite: typeof import('./stationSiting').findStationSite;
}
