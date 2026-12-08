# Trail Companion · Terraria AI Companion Mod

[简体中文](README.md)

Add a named companion to a single-player Terraria world and ask them to bring you three torches. They check their own backpack, gather missing materials, craft the torches and walk back to hand them over. You can have one companion follow you while another explores. Each companion's inventory, orders and conversations are saved with the world.

## Play in Terraria

1. Download [TrailCompanion.tmod](integrations/tmodloader/dist/TrailCompanion.tmod?raw=1).
2. Open the local Mods folder from tModLoader's mod manager and copy the file there. Enable **Trail Companion · 同行** and reload. The package was built with tModLoader v2026.10.3.1 for Terraria 1.4.4.9.
3. Enter a single-player world and type these commands in chat. Press **K** to inspect your companion's backpack and recent actions.

```text
/companion add Rowan
/companion fetch 3 Torch
```

Basic orders such as following, gathering and crafting work offline. To let a model teach new procedures, set `OPENAI_API_KEY` for the service process and run `node packages/agent-engine/server.mjs` with Node.js 20 or later. [Native commands and model setup](integrations/tmodloader/README.md)

## Web mod

The web mod runs in this repository's browser edition of Terraria. Open **队友对话 → 添加队友** to add a companion, **决策依据** to see why a plan changed, and **模型设置** to choose a model. In two naturally generated worlds, a companion started with copper tools, crafted a Molten Fury and delivered the bow to the player's inventory. [Delivery records](docs/evidence/companion-molten-fury-browser-2026-12-08.json)

The local launcher is `npm run companion` after `npm install`. The current web build stops at the housing check because the host SDK is missing two exports, `housingCheckAt` and `lastRoomCheckFail`.

## How companions learn

For crafting, the companion works backward from the game's recipe and checks for a suitable station nearby. For an unfamiliar request, a model can combine the game's available actions into a procedure that the companion tries in the world. In one web test, a companion used five wood from its backpack to build a five-block wall and checked each block for solid collision. After reloading the save, the same companion built the wall at a new location without another model call. [Wall-building and save-reload test](docs/evidence/companion-teaching-2026-12-08.md)

Developers can reuse the learning engine in another game. The host exposes observations, available actions and their outcomes. The engine uses those outcomes to remember what worked and choose its next action. [Engine interface and integration example](packages/agent-engine/README.md)

The project code uses the MIT license. The repository's asset notice covers Terraria assets and data. [Code license](LICENSE) · [Asset notice](ASSETS.md)
