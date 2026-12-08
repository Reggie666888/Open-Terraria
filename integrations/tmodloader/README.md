# 同行 · Terraria 单人队友

[下载 TrailCompanion.tmod](dist/TrailCompanion.tmod)。此包使用 tModLoader 稳定版 v2026.10.3.1（Terraria 1.4.4.9）构建。网页复刻有独立的 `.swmod`。

## 安装和游玩

通过 Steam 安装并启动 tModLoader，在模组管理页面打开本地 Mods 文件夹，把 `TrailCompanion.tmod` 放入该文件夹，启用 **Trail Companion · 同行** 并重新加载。进入单人世界后按 Enter 打开聊天。添加队友后按 **K** 打开队友观察面板，也可在聊天中输入 `/companion 面板`。K 可在 tModLoader 的按键设置里更改。

面板顶部的左右箭头切换观察对象，姓名和编号随选择更新。点 **状态、背包、行动、对话** 可分别查看这位队友的任务和生命、随身物品、最近四十条委托与执行结果、最近十二轮模型对话。底部箭头翻页，右上角 × 或再次按 K 关闭。窗口会随游戏刷新，聊天和派工仍指向原先选中的队友。

| 输入 | 行为 |
| --- | --- |
| `/companion 添加 小林`、`/companion 添加 小青` | 让两名队友同时加入世界。新队友成为聊天对象，并沿用上一位队友的引擎开关。 |
| `/companion 队友` | 列出名字、编号、当前聊天对象及观察对象。后续指令可用名字或 `#2` 这样的编号。 |
| `/companion 选择 小林` | 与小林聊天，接下来的委托也交给小林。在世界中右键点队友同样可选择他。 |
| `/companion 对 小青 在我身边放3个火把` | 单独给小青发消息或委托，之后仍可继续与小林对话。 |
| `/companion 查看 小青` | 将状态、背包、记录及已开启的队友视角切到小青，原聊天对象继续接收指令。 |
| `/companion 给我做三个火把` | 召出队友，寻找可用材料，做出火把后走回玩家并交付三个。 |
| `/companion fetch 5 Wood` | 取得五份木材。物品可使用当前游戏语言的物品名、原版英文内部名或原版数字 ID。 |
| `/companion follow`、`/companion wait` | 跟随或就地待命。对队友 NPC 交谈也能选择这两项。 |
| `/companion 在我身边放3个火把` | 从背包取出火把在玩家附近寻找可放置的图格，材料不够时尝试采集与制作。 |
| `/companion equip WoodenSword`、`/companion 装备 木剑` | 从背包装上近战武器或护甲，缺少时尝试取得。更换装备会将旧装备放回背包；武器影响近战，护甲影响防御。 |
| `/companion heal` | 使用随身或附近掉落的普通治疗药水，实际生命值增加，并进入药水冷却。 |
| `/companion explore`、`/companion hunt` | 步行探索或近战狩猎。 |
| `/companion 状态`、`/companion 背包`、`/companion 记录` | 显示观察对象的委托、装备与生命、背包或最近十二轮模型对话。末尾加名字可临时查看指定队友，如 `/companion 背包 小林`。 |
| `/companion 观察 小青`、`/companion 观察` | 将镜头与观察对象切到小青，再输入不带名字的命令返回玩家视角。 |
| `/companion dismiss` | 解散队友并保留随身物品，下次委托可重新召出。 |

每位队友的背包、装备、生命、药水冷却、进行中的委托、最近对话与离线行动经验随世界分别保存。打开旧世界时，已有队友以“同行”的名字保留原委托、背包和经验。队友从地面拾取实际掉落，用自己的材料制作。包内的原生适配器可采伐普通树木、采集石块和早期矿物，按当前游戏注册的无附加条件配方推算半成品，并在可用地点放置已有的工作台、熔炉、铁砧或地狱熔炉。制作范围取决于携带物品、可到达的资源和支持的工位。角色使用陆地步行、跳跃和近战。如果资源较远，可以把材料丢在队友身旁，或带队友到工位旁再下达委托。

## 使队友使用通用学习引擎

直接安装模组即可离线游玩。要让模型教队友新动作，在 PC 上解压 [独立引擎 0.2.0](../../packages/dist/sandboxworld-agent-engine-0.2.0.tgz)，使用 Node.js 20 或更高版本，在解压出的 `package` 目录执行以下命令并保持服务运行。开发者也可以在项目的 `packages/agent-engine` 目录启动同一个服务。

```sh
node server.mjs
```

新队友默认在本地执行已有指令。遇到陌生的 `/companion <一句话>` 时会尝试询问本机 `127.0.0.1:5274`。在服务进程中设置 `OPENAI_API_KEY` 和可选的 `AGENT_MODEL` 后，模型能看到玩家的请求、队友的近期对话、携带物品、附近掉落和地形。服务未运行或未配置模型时，队友会提示这次请求未执行。正式版通过服务进程配置模型，网页端的 API 设置仅作用于网页队友。[引擎配置](../../packages/agent-engine/README.md)

选择队友后输入 `/companion engine on`，还能让本机学习引擎参与普通委托中每一步的选择与经验记录。`/companion engine off` 关闭这位队友的新模型询问及后台决策连接，已学会的指令仍可离线使用。

例如输入 `/companion 跳起来`，游戏会在队友离地上升并落稳后记住方案。输入 `/companion 在我身边建墙，阻挡怪物` 时，模型可以根据现场，组合拾取材料与逐格放置实体块；如果上一轮没给出方法，也可以接着说 `/companion 你可以的，学一下`。放置消耗队友背包里的物块，受距离、支撑、视线和占用限制。模型收到实际失败原因后最多修订两次。整套步骤通过游戏核验后，该队友会把原指令和操作方法存进世界，可在观察面板的「状态」页查看。输入相同指令时会在新地点重新检验。每位队友最多保存 32 条指令，每条最多 12 步。

目前可组合的操作包括跳跃、水平步行、拾取、采集、制作、交付、装备、治疗、放火把和放普通实体块。建出来的墙参与地形碰撞，实际防御效果取决于地形、墙的尺寸和怪物的移动方式。

## 从源码构建

将本目录里的 `TrailCompanion` 源码文件夹复制到 tModLoader 的 `ModSources`，打开 Workshop → Develop Mods，选择 Build + Reload。项目也提供命令行构建，使用本机官方 tModLoader 的编译器，在临时存档中完成构建与官方装载测试，成功后将产物写至本目录的 `dist`。

```sh
TML_DIR="/path/to/tModLoader" DOTNET_EXE="/path/to/dotnet" node integrations/tmodloader/build.mjs
```

`TML_DIR` 指向包含 `tModLoader.dll` 的安装目录。已在 PATH 中设置 .NET 8 时可省略 `DOTNET_EXE`。[官方命令行说明](https://github.com/tModLoader/tModLoader/wiki/Command-Line)

## 版本和发布范围

Steam 上可执行代码模组的发布入口是 **tModLoader 创意工坊**。用拥有发布权限的 Steam 账号在客户端完成单人试玩后，通过 Workshop → Develop Mods → Publish 选择可见性及标签。包内已有中英文说明、80×80 游戏图标与 480×480 工坊图标。[官方工坊指南](https://github.com/tModLoader/tModLoader/wiki/Workshop)

原生适配器目前面向单人游戏。网页版的特定 Boss 进度、深层探矿、复杂液体作业及完整的“熔火之怒”长程任务仍需要单独移植和原版客户端验收。


可用同一套构建环境运行 `node integrations/tmodloader/tests/run-crafting.mjs`。它在临时世界检查制作、物品交付、放火把、装备和治疗，同时验证两位队友的任务、观察目标、相机、死亡重生及读档。面板检查通过按键事件和鼠标坐标切换观察对象、页签和页码，检查实时内容刷新、缩窄窗口和关闭。要连同模型回复的路由一起验证，可运行 `node integrations/tmodloader/tests/run-roster-model.mjs`。这条命令在本机临时端口启动测试引擎，向两位队友返回不同延迟的模拟回复，并在重载后检查各自的对话历史。

`node integrations/tmodloader/tests/run-teaching.mjs` 用官方 tModLoader 的无界面装载器、原版物理和一个返回确定步骤的本机教师，检查跳跃、建墙、失败纠正、材料扣减、拒绝无关修订和读档后离线复用，并测试服务未配置模型时的行为。设置 `TRAIL_TEST_TMOD` 为现成 `.tmod` 的路径，可直接复验该发行包。该测试不调用付费模型。图形客户端游玩及实际怪物突破不同墙体的表现需要另行验证。
