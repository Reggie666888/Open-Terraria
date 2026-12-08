# 同行 · Terraria AI 队友 Mod

[English](README_EN.md)

在 Terraria 单人世界里，你可以给队友起名，然后在聊天里说「给我做三个火把」。队友会查看自己的背包，寻找缺少的材料，合成后走回来把火把交给你。你也可以让一名队友跟随，派另一名去探索；每个人的背包、任务和对话都随世界保存。

## 在 Terraria 里试玩

1. 下载原生版 [TrailCompanion.tmod](integrations/tmodloader/dist/TrailCompanion.tmod?raw=1)。
2. 启动 tModLoader，在模组管理中打开本地 Mods 文件夹，把文件放进去。启用 **Trail Companion · 同行**，重新加载。当前包使用 tModLoader v2026.10.3.1（Terraria 1.4.4.9）构建。
3. 进入单人世界，打开聊天，依次输入下面两条指令。按 **K** 可以查看队友的背包和行动记录。

```text
/companion 添加 小林
/companion 给我做三个火把
```

跟随、采集和合成等基础指令可以离线执行。要让模型教队友新做法，可用 Node.js 20 或更高版本运行 `node packages/agent-engine/server.mjs`，并为该进程设置 `OPENAI_API_KEY`。[原生版指令与模型配置](integrations/tmodloader/README.md)

## 网页版

网页版在本仓库的 Terraria Web 游戏中运行。打开「队友对话 → 添加队友」后，可以分别派工，在「决策依据」里看队友为什么改变计划，在「模型设置」里选用模型。网页版已在两个自然生成的世界中完成「给我一把熔火之怒」：队友从铜工具起步，最后把做好的弓交到了玩家背包。[交付记录](docs/evidence/companion-molten-fury-browser-2026-12-08.json)

本地试玩入口是 `npm install` 后运行 `npm run companion`。当前源码的网页打包会卡在住房检查：宿主 SDK 缺少 `housingCheckAt` 和 `lastRoomCheckFail` 两个导出。

## 队友怎样学会新做法

合成时，队友按游戏配方倒推材料，并检查身边有没有所需工位。遇到陌生指令时，模型可以把游戏已有的动作组合成步骤，由队友在现场执行和验证。例如在一次网页版测试中，队友用背包里的 5 个木材搭起五格高的墙，逐格检查碰撞。读档换地点后，同一名队友再次接到建墙指令，直接复用了做法，全程没有调用模型。[建墙与读档复现实录](docs/evidence/companion-teaching-2026-12-08.md)

开发者可以复用独立的学习引擎。新游戏负责提供现场状态、可执行动作和执行结果，引擎根据回执保存经验并选择下一步。[引擎接口与接入示例](packages/agent-engine/README.md)

工程代码采用 MIT 许可。Terraria 游戏素材与数据的权利说明见仓库声明。[代码许可](LICENSE) · [资产说明](ASSETS.md)
