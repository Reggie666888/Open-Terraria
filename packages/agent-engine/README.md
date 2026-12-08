# 通用游戏行动与学习引擎

游戏负责观察现场、执行动作和报告结果。引擎读取一次游戏接口，依据目标试行动作，记录执行前后可观测的变化，再用已验证的动作推算达到目标的路径。每走一步都会重新核对游戏现场。网页队友在自己的模组里直接使用这套记忆和经验规划，原生 Terraria 的 tModLoader 适配器可以通过本机服务接入。

## 接入一个游戏

已有 JavaScript 游戏 API 的项目可以用一份 JSON 文件把观察项和动作映射到已有函数。每个动作通过 `call` 指向执行函数，`available` 可指向检查现场是否可执行的函数。用 `bindInterface(gameApi, manifest)` 一次绑定后，后续游戏步骤直接调用这些接口。可运行的例子见 [包裹室接口清单](examples/parcel-room.json) 和 [对应的游戏 API](examples/parcel-room.mjs)。

需要组合多个调用、读取异步事件或动态枚举动作时，也可以直接实现四个方法，然后调用 `connectGame(host, {storage, propose})`。引擎仅依赖这些接口，可以在浏览器或 Node.js 20 及以上版本运行。

| 方法 | 由游戏提供的内容 |
| --- | --- |
| `describe()` | 返回唯一的 `game`、接口 `version`、可选的文字 `rules`，以及 `actions`。每次连接调用一次。 |
| `observe()` | 返回有实际含义的状态，例如门是否打开、背包里的材料数量。值可以是字符串、布尔值或有限数字。 |
| `available(facts)` | 列出当前实际可执行的动作 ID。由适配器核实动作权限和游戏约束。 |
| `execute(id, signal)` | 让宿主执行动作，等待实际结果后返回是否执行成功。引擎随后重新采样状态。 |

每个动作需要 `id` 和 `description`。可选的 `when` 是已知的执行条件，支持 `eq`、`gte`、`lte`。可选的 `context` 指定哪些观察项构成该动作的适用条件，`observes` 指定检查哪些变化。持续变化的时间、屏幕坐标等与该动作无关的量应在适配器中排除。没有指定这些字段时，引擎按完整观察条件匹配经验。

```js
import {connectGame} from './adapter.mjs';

const agent = await connectGame(host, {storage: localStorage});
const run = await agent.run('打开闸门', {key: 'gate', op: 'eq', value: 'open'});
console.log(run.status, run.steps);
```

`storage` 和用于提出下一步动作的 `propose` 都是可选的。首次遇到目标时，引擎可以在当前允许的动作中探索。成功的方法会连同前提和观察结果保存，失败和无变化的尝试也参与下次选择。经验按游戏接口的指纹隔离。新接入的游戏只需提供它自己的观察和执行接口，项目中的泰拉瑞亚角色、配方和地图代码均在游戏一侧。

当前经验规划最多向前推演 6 步，单次最多访问 256 个状态。宿主可以持续执行新一轮规划。游戏中尚未开放的操作需要由适配器补充；任意游戏源码的自动解析和接口生成属于另一项能力。进入引擎目录运行 `node examples/parcel-room.mjs` 可以直接看到第一次探索和第二局复用之间的区别。单独分发包也包含这个示例。同类回归覆盖另一个闸门环境和原生 HTTP 连接。

## 从模型学习新的做法

从 0.2.0 起，`connectGame` 支持整套方法的教学。游戏先提供玩家目标及可观察的验收条件。缺少可用经验时，引擎调用 `teach`，发送游戏规则、已注册的基础操作、当前可执行的操作和现场观察。模型可以把基础操作组合成游戏接口中没有预定义名称的做法。服务端 JavaScript 适配器可以直接使用已有的 OpenAI 配置。

```js
import {connectGame} from './adapter.mjs';
import {teacherFromEnvironment} from './server.mjs';

const agent = await connectGame(host, {storage, teach: teacherFromEnvironment()});
const result = await agent.run('让渡船通过', {key:'valve', op:'eq', value:'open'});
```

浏览器模组可将 `teach(request, signal)` 接到自己的服务端模型接口。返回的 JSON 形如 `{"steps":["prime","turn"]}`。每步执行前会核对现场，执行后读取动作回执以及新的观察。执行不通或目标未满足时，教师会得到已完成的步骤和失败反馈，并有一次补教机会。整套步骤取得回执且世界达到原始验收条件后，引擎才会登记经验。补教接在已经奏效的前缀后面。下次遇到同一委托，适配器会逐步复用整个过程。执行记录的 `source` 分别用 `teaching` 和 `routine` 标识试行和复用。

自有逐帧任务队列可以直接导入 `./routines.mjs` 的 `RoutineBook`。每个角色用独立的书和存档，在 `scope` 中标明适配接口版本。`readStep` 验证动作与参数，`readCheck` 验证方案确实能检验玩家目标。`start(玩家原话, {steps, check})` 返回一次试行；按顺序交给它 `record(步骤下标, 游戏结果)`。全部结束时，用实际世界状态验收并调用 `finish(试行, 是否通过, 玩家指定的可选别名)`。成功的委托或明确命名的别名可以通过 `recall` 找回。把 `snapshot()` 保存为 JSON 并在重建时传回构造器。每份存档保留最近 32 套方法，每套最多 12 步。测试见 `tests/agent-engine-teaching.test.mjs` 的运河及天文台场景。

## 原生游戏通过本机连接

从仓库根目录启动服务。Node.js 20 及以上即可，无第三方运行依赖。

```sh
node packages/agent-engine/server.mjs
```

服务监听 `127.0.0.1:5274`，默认在用户目录的 `.game-agent/experience` 保存经验。可以用 `AGENT_DATA_DIR` 选择目录。默认使用本地探索和经验。若希望调用模型，可在启动服务的环境设置 `OPENAI_API_KEY`，可选 `AGENT_MODEL`。启用后，服务可把游戏规则、目标、现场观察、候选动作和尝试记录发给 OpenAI；密钥只从服务进程读取。

| 本机 JSON 接口 | 请求与回执 |
| --- | --- |
| `POST /v1/register` | 提交 `describe()` 的结果，获得游戏会话 `session`。 |
| `POST /v1/decide` | 提交 `session, goal, facts, actions` 与可选的可测量目标 `target`。返回动作 `action`、回执编号 `decision` 和来源 `source`。已达目标或无可用动作时返回空动作。 |
| `POST /v1/interpret` | 可选的自然语言接口。注册时用 `intents` 声明可接收的委托和参数类型，提交 `session, message, facts`，返回 `reply, intent, args`。闲聊返回空委托。执行前，宿主需核实物品名、数量和动作在游戏中有效。此接口需要配置模型。 |
| `POST /v1/learn` | 在动作实际执行结束后提交 `session, decision, after, success`。服务把经验写入本机文件后应答。相同回执可安全重试。 |
| `POST /v1/close` | 提交 `session`，释放会话。已保存的经验供下次注册同一接口时使用。 |

原生宿主可以在 `/v1/interpret` 请求中设置 `multiStep: true`。模型会尝试把新目标分解成注册的操作。比如某个运河游戏注册了注水、开闸和操作门闩，玩家可以直接说“让客船通过”。服务按注册时声明的字段逐步校验方案，一处无效会拒绝整组步骤。下面是一次有效回复。

```json
{
  "reply": "我先注水，再试着开闸。",
  "instruction": "让客船通过",
  "intent": null,
  "args": {},
  "steps": [
    {"intent": "fill", "args": {"litres": 2}},
    {"intent": "open", "args": {}}
  ]
}
```

`instruction` 引用当前玩家消息中的原文。启用多步的宿主统一读取 `steps`，单操作回复也会返回一步，聊天返回空数组。正式模型服务会再发起一次独立核对，把原指令、当前现场、已完成步骤、剩余步骤以及已注册操作的实际用途交给模型。若步骤与玩家目的无关，或者核对失败，回复会说明原因，并返回空步骤。游戏仍需逐步执行并核实最终效果。

玩家接着说“学一下，再试试”时，宿主可以在 `facts.unresolvedRequest` 中携带该成员尚未完成的原始请求。模型认定玩家正在要求继续且教案通过核对时，回复可附上与这一事实完全一致的 `resumeInstruction`。宿主可用它关联原任务和已验证的配方。

若第二步被门闩卡住，重新发送目标和最新 `facts`，并附上游戏实际记录的失败信息。

```json
{
  "instruction": "让客船通过",
  "completed": [{"intent": "fill", "args": {"litres": 2}}],
  "step": {"intent": "open", "args": {}},
  "observation": "水位已齐平，但门闩仍然扣着。"
}
```

上面的对象放在请求的 `failure` 字段。观察可以是文字或一组游戏事实。模型返回从当前现场继续的步骤，如“松开门闩、开闸”。宿主保留已经通过的前缀，将新步骤接在其后，整个过程最多 12 步。确认最终目标后，宿主可用 `RoutineBook` 的试验回执保存这套做法。会话历史由服务维护。

一个会话同时挂起一个决策。新现场发起的决策会替代旧现场未执行的决策。原生客户端退出世界前应等待已完成动作的回执，并关闭会话。网页游戏直接导入模块。运行 `npx vitest run tests/agent-engine.test.mjs` 可复验本地探索、跨任务复用、接口隔离和 HTTP 回执。
