# Open Terraria

**[简体中文](README.md) | [English](README_EN.md)**

> [!NOTE]
> 当前代码仍在积极迭代更新，可能仍存在一些尚未解决的Bug与待优化的性能项，如果您发现游戏中与原版不一致的情况，欢迎在issue中提出问题

一个完全开放的 **Terraria 1.4.5.8** ，历经70天，总消耗1238亿Tokens，其中GLM-5.3贡献477亿，GLM-5.3-Flash贡献761亿，使用Claude Code作为Vibe Coding工具。

未基于任何游戏引擎，完全基于Web平台原生实现，采用 Canvas 2D + WebGL2 混合渲染管线，部分模块采用Web Worker并行化处理或编译为WebAssembly以提升性能，当前最高帧率上限可支持120fps。

支持移植mod、材质包、原版世界/角色存档导入导出。

人类不写代码只发指令，我发送了7827条指令，会话数达到124个，使用1484个子代理

Agent侧产生了112338条消息，工具调用数量达36815次

150 万行 TypeScript（引擎 47 万手写 + 数据定义 2 万 + 测试 45 万 + 探针工具 46 万 + mod 参考实现 5.5 万），2600+ 测试用例，全部开发过程有逐日开发日志（[docs/devlog/DAILY_DEVLOG.md](docs/devlog/DAILY_DEVLOG.md)）存档。这个仓库本身，就是这场人机协作实验的完整记录。

多人模式服务端仍在开发中，后续可能支持大型公共房间。

## 在线地址

[https://sandboxworld.online](https://sandboxworld.online)

建议使用 Google Chrome 浏览器访问，以获得最佳游戏性能，如使用国内网络首次访问可能遇到网络延迟，请多加等待。

如多次刷新无法访问，可尝试强制刷新以刷新Service Worker缓存状态。

## 效果预览

#### 世界生成（含9个彩蛋种子+37个秘密种子）

同时支持导入原版*.wld格式存档和*.plr格式角色

![shot-worldgen](docs/screenshots/shot-worldgen.png)

![shot-worldgen-2](docs/screenshots/shot-worldgen-2.png)

![shot-worldgen-3](docs/screenshots/shot-worldgen-3.png)

#### 游玩演示

![shot-gameplay-1](docs/screenshots/shot-gameplay-1.png)

![shot-gameplay-2](docs/screenshots/shot-gameplay-2.png)

![shot-gameplay-3](docs/screenshots/shot-gameplay-3.png)

![shot-gameplay-4](docs/screenshots/shot-gameplay-4.png)

![shot-gameplay-5](docs/screenshots/shot-gameplay-5.png)

#### 移植mod演示

![shot-mod-list](docs/screenshots/shot-mod-list.png)

![shot-mod-view](docs/screenshots/shot-mod-view.png)

#### 材质包导入演示

![shot-respack-list](docs/screenshots/shot-respack-list.png)

![shot-respack-view](docs/screenshots/shot-respack-view.png)

## 快速开始

```bash
npm install
npm run dev          # http://localhost:5199
npm test             # vitest 全量(2600+ 用例)
npm run build        # 产物 dist/
```

## AI Agent 工程迭代

**→ [AGENTS.md](AGENTS.md)**

本项目的全部开发均由 AI Agent 完成协作迭代。如果你想让 AI Agent（Claude Code / Codex / Cursor 等）
参与本项目的开发，它可以通过 [AGENTS.md](AGENTS.md) 快速上手——其中包含：项目真值层级（反编译源码 → 数据表 → wiki）、
测试三层结构与金标闸门纪律、诊断探针方法（F5 调试报告 / 性能 trace 拆解）、迭代方法论（先定谳再动刀 / 红蓝对抗），
以及仓内 70 天逐日开发日志等全部判例档案的路由表。AI Agent 无需任何会话记忆，即可按本项目已验证的工作流进行工程迭代。

## 同行 AI 队友

网页游戏使用独立的队友模组。运行 `npm run build:companion` 生成 `mods/dist/ai_companion.swmod`，在游戏的模组管理中导入并启用。已有旧版队友的玩家导入新包即可沿用同一模组 ID 和世界记录。本机可运行 `npm run companion` 直接试玩。

进入单人世界后，在「队友对话 → 添加队友」里输入名字。用「对话对象」选择收信人，聊天、快捷指令和任务反馈各自保存在该队友的记录中。「状态观察」选择背包、属性、装备目标、地形和镜头的对象。「决策依据」「待执行任务」「数据传输」三个窗口也各有选择器，可以分别固定给不同队友，或选「随对话」跟着收信人切换。

网页版的「模型设置」随队友 Mod 加载。模型配置由本机游戏服务管理，所有队友共用当前模型选择。真实 API Key 保存在本机用户目录中。

遇到本地无法处理的指令，队友会向配置的模型发送目标、现场观察和这款游戏开放的操作，请模型组合步骤。操作由游戏执行，结果保存在该队友的世界记录里。比如模型可以为「在我身边建墙，阻挡怪物」设计图样，队友逐格搭建并检查实际方块。验证过的做法可以在读档后再次使用。在「数据传输」可以查看模型收到的信息，在「决策依据」可以查看执行和验收结果。

通用引擎提供 [独立分发包](packages/dist/sandboxworld-agent-engine-0.2.0.tgz)，解压后运行 `node examples/parcel-room.mjs` 即可复现跨局学习。其他游戏的接入方式见 [接口说明](packages/agent-engine/README.md)。正式版 Terraria 使用独立的 [tModLoader 工程](integrations/tmodloader)，通过 tModLoader 创意工坊分发。

## Mod 开发

**→ 完整指南:[docs/mod-dev-guide.md](docs/mod-dev-guide.md)**

由于跨语言与平台的原因，无法支持tmod载入，建议通过AI精准转译到swmod（目前我们正在尝试全量转译灾厄mod）

10 分钟从零做出第一个 mod(脚手架/L1 声明式内容 16 域/L2 脚本 API 总表/
浏览器独有六接口/实战示例/发布):

```bash
node scripts/mod-cli.mjs init mods/my_mod --ts   # TypeScript 入口(缺省=JavaScript)
node scripts/mod-cli.mjs validate mods/my_mod    # 校验
node scripts/mod-cli.mjs build mods/my_mod       # → mods/dist/my_mod.swmod
```

- 接口类型签名(IDE):[templates/mod-api.d.ts](templates/mod-api.d.ts)
- Boss mod 工作流:[docs/howto-boss-mod.md](docs/howto-boss-mod.md)
- 城镇 NPC mod 工作流:[docs/howto-town-npc-mod.md](docs/howto-town-npc-mod.md)
- 平台设计定谳:[docs/mod-loader-design.md](docs/mod-loader-design.md)

## 文档

| 域 | 文档 |
|---|---|
| Mod 开发(入口) | [docs/mod-dev-guide.md](docs/mod-dev-guide.md) |
| 迭代方法论 | [docs/methodology/campaign-playbook.md](docs/methodology/campaign-playbook.md) |
| 架构定谳史 | [docs/](docs/)(按域归档;战役实录见各 recon/wave 文档) |

## 许可证

**工程代码以 [MIT](LICENSE) 授权**;仓库内的游戏资产(贴图/音效/BGM)与
反编译数据表属 © Re-Logic,不在 MIT 范围内,仅供个人学习与研究——
边界详见 [ASSETS.md](ASSETS.md)。

## 技术栈

TypeScript · Canvas 2D · WebGL2 · Vite · vitest · Web Assembly · Web Worker

## 致谢

- 感谢 [c.c.c.](https://linux.do/u/12311/summary) 对项目提供持续测试和验证
- 感谢 [Linux.do](https://linux.do) 社区对项目的推广与反馈
