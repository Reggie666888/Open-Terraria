// 程序化世界生成管线：地形 → 洞穴 → 矿石 → 液体 → 表面 → 结构
// 分帧执行以显示进度。纯函数式 pass，每个 pass 直接写 TileStore（生成期用 silent 写入）。
//
// ★进度对齐（2026-08-31）：管线级进度面移植 Terraria.WorldBuilding.GenerationProgress +
// PassLegacy._weightMap（见 ./GenProgress 头注）——每槽按声明表（SLOT_VANILLA_PASSES）
// 开"原版 pass 权重窗"，重型实现体内可选 Set(report) 对齐反编译锚点，长条=加权
// TotalProgress、短条=当前窗 Value（UIWorldLoad.DrawSelf 语义）；此前只在槽边界报
// i/passCount ⇒ 长 pass 内冻结、跨槽瞬跳（用户实报"中间态被跳过"）。
// ★零 RNG 面：进度注入全是旁路观察（不掷骰不写 store），金标链不受扰。
import { RNG, translateSeed } from '../../core/rng';
import { resetKillTileGuard } from './vanilla/HalfBrickPass';
import { GenProgress, makeThrottledSink } from './GenProgress';

/** 进度回调签名：overall=加权总进度(0..1)；local=当前原版 pass 内部 Value(0..1)，
 *  缺省表示"无短条语义来源"（读档/settle 等兼容路径）。label=undefined 表示沿用上一条文案 */
export type OnGenProgress = (label: string | undefined, p: number, local?: number) => void;

/** 槽名 → 有序原版 GenPass 名（RunPass 每 pass 重播种子即本仓 wrapper 内 rng.reseed 边界）。
 *  - 单成员槽包装零改动即得窗口（enterSlot 直开）；
 *  - 多成员槽由各 wrapper 在 reseed 边界逐个 beginVan 消费，遗漏者 leaveSlot 自愈补账；
 *  - 空数组 = 本仓纯空壳槽（如「液体」，原版成员已并入相邻槽）——主循环整槽跳过不计权；
 *  - 未声明的槽 = 本仓自加兜底（默认权重 1、显示键=槽名直传）。 */
export const SLOT_VANILLA_PASSES: Readonly<Record<string, readonly string[]>> = {
  '原版地形': ['Reset', 'Terrain'],
  // '空岛' 未声明 → 默认自窗（skyblock 加型槽，仅该种子非空）
  '沙丘': ['Dunes'],
  '洞穴': ['Ocean Sand', 'Sand Patches', 'Tunnels', 'Mount Caves', 'Dirt Wall Backgrounds',
    'Rocks In Dirt', 'Dirt In Rocks', 'Clay', 'Small Holes',
    'Dirt Layer Caves', 'Rock Layer Caves', 'Surface Caves', 'Wavy Caves'],
  '生物群系': ['Generate Ice Biome', 'Grass', 'Jungle', 'Mud Caves To Grass', 'Full Desert',
    'Mushroom Patches', 'Marble', 'Granite', 'Floating Islands', 'Dirt To Mud', 'Silt',
    'Shinies', 'Webs', 'Underworld', 'Corruption', 'Lakes', 'Slush', 'Dungeon',
    'Mountain Caves', 'Beaches', 'Gems'],
  '液体': [],                       // 空壳：Lakes/Slush 并入「生物群系」（vanillaLakes 注释）
  '引力沙': ['Gravitating Sand', 'Ocean Caves'],
  '微光': ['Shimmer'],
  '清理': ['Clean Up Dirt'],
  '结构': ['Pyramids', 'Dirt Rock Wall Runner', 'Living Trees', 'Wood Tree Walls', 'Altars',
    'Wet Jungle', 'Jungle Temple', 'Hives'],
  '水体沉降': ['Settle Liquids'],
  '沙上清水': ['Remove Water From Sand'],
  '绿洲': ['Oasis'],
  '海滩装饰': ['Shell Piles'],
  '半砖平滑': ['Smooth World'],
  '瀑布唇缘': ['Waterfalls'],
  '薄冰': ['Ice'],
  '洞穴墙变体': ['Wall Variety'],
  '生命水晶': ['Life Crystals'],
  '雕像宝箱': ['Statues', 'Buried Chests', 'Surface Chests', 'Water Chests', 'Spider Caves'],
  '宝石洞': ['Gem Caves'],
  '苔藓': ['Moss'],
  '神庙陈设': ['Temple'],           // LihzahrdTemplePart2（表内小权重'Temple'条目）
  '洞穴墙': ['Ice Walls'],          // CaveWallsInEnclosedSpaces（权重条目同名异实注记见 GenProgress）
  '地下丛林树': ['Underground Jungle Trees'],
  '浮空岛屋': ['Floating Island Houses'],
  '快清理': ['Quick Cleanup'],
  '瓦罐': ['Pots'],
  '地狱熔炉': ['Hellforge'],
  '表面': ['Spreading Grass'],
  '地表矿石': ['Surface Ore And Stone'],       // 无权重表条目 → GetWeight 回退 1（下同各族借位）
  '倒木水景': ['Place Fallen Log'],
  '地表装饰': ['Traps'],
  '矿骨堆': ['Piles'],
  '出生点': ['Spawn Point'],
  '草墙': ['Grass Wall'],
  '起始镇民': ['Guide'],
  '向日葵': ['Sunflowers'],
  '栽树': ['Planting Trees'],
  '炼金草药': ['Herbs'],
  '染料植物': ['Dye Plants'],
  '蛛网蜂巢': ['Webs And Honey'],
  '地表植物': ['Weeds'],
  '丛林植物P2': ['Jungle Plants'],
  '藤蔓': ['Vines'],
  '地表花': ['Flowers'],
  '地表蘑菇': ['Mushrooms'],
  '宝石系统': ['Gems In Ice Biome', 'Random Gems'],
  '长苔藓': ['Moss Grass'],
  '丛林墙': ['Muds Walls In Jungle'],
  '蜂巢幼虫': ['Larva'],
  '二次沉降': ['Settle Liquids Again'],
  '仙人掌珊瑚': ['Cactus & Coral'],
  '瓦片清理': ['Tile Cleanup'],
  '蜥蜴祭坛': ['Lihzahrd Altars'],
  '微群系': ['Micro Biomes'],
  '水生植物': ['Lilypads Cattails Bamboo Seaweed'],
  '钟乳石宝石树': ['Speleothems And Gem Trees'],
  '断线陷阱清理': ['Remove Broken Traps'],
  '终清理': ['Final Cleanup'],
};
import type { TileStore } from '../TileStore';
import { T, TILE_DEFS, TILE_BY_KEY, TILE_DUNGEON_SHEETS, ORE_SHEETS } from '../../data/tiles';
import { ITEM_BY_KEY } from '../../data/items';   // ★一百一十三刀:mod 箱 loot 键解析
import { World, worldSizeFor, type WorldSize } from '../World';
import { Lang } from '../../i18n/Lang';   // ★IIIII214 墓园碑文 IndexedFromCategory（cs:25161 掷流面见 spawnGraveyardBiome）

/** 尺寸档 → 原版 maxTilesX/Y（UIWorldCreation 三档 ↔ WorldGen.cs:11163 的 W/H 表）。
 *  尺寸敏感分支索引：RandomizeTreeStyle(:8082)/RandomizeCaveBackgrounds(:8157)
 *  三段分支 + TerrainPass num10 仅小世界 +0.02（cs:131）。 */
export const SIZE_DIMS: Readonly<Record<WorldSize, { width: number; height: number }>> = {
  0: { width: 4200, height: 1200 },
  1: { width: 6400, height: 1800 },
  2: { width: 8400, height: 2400 },
};

export interface GenConfig {
  /** 世界尺寸档（原版 UI 三档，GetWorldSize 语义）：给出时 width/height 由 size 派生
   *  （对齐原版 UIWorldCreation——UI 只选尺寸档，W/H 是派生量）。缺省用显式 width/height。 */
  size?: WorldSize;
  width: number;
  height: number;
  seedText: string;
  name?: string;
  /** 邪恶群系：-1 随机（默认） 0 腐化 1 猩红（UIWorldCreation 对应原版 WorldGenParam_Evil） */
  evil?: -1 | 0 | 1;
  /** 彩蛋种子旗标直注位（S0-1 seed/flags 解耦，对齐原版 WorldFileData 与
   *  WorldGenerationOptions 解耦语义）：显式传入时**覆盖** parseSeed(seedText) 派生——
   *  使「数字种子+任意旗标组合」可表达（原版 serverconfig `seed_<name>=1` + 普通
   *  -seed 的等价通道，彩蛋种子金标对拍的唯一确定性入口）。缺省（不传）= 现行为
   *  （从 seedText 单源派生）。旗标语义见 SeedEasterEggs.ts。 */
  seedFlags?: SeedFlags;
  /** 每 pass 完成后回调部分世界（生成期实时地图预览用；无需等 finalize） */
  onWorldPartial?: (world: World, passIndex: number, passName: string) => void;
}

export interface Pass {
  name: string;
  /** 允许 async（如中途水体沉降带 yield），generateWorld 会 await */
  run: (ctx: GenCtx, report: (p: number) => void) => void | Promise<void>;
}

export interface GenCtx {
  world: World;
  store: World['store'];
  rng: RNG;
  surface: Float32Array;   // 每列地表高度（tile y）
  cfg: GenConfig;
  /** 进度泵（generateWorld 装配；探针/重放直调场景为 undefined——全部挂钩须可缺省） */
  prog?: import('./GenProgress').GenProgress;
}

/** WorldFileData.TryApplyingCopiedSeed（cs:232-289）dotted 配方路由 1:1：
 *  `<size>.<gameMode+1>.<evil+1>.<optionBits>.<secrets>|<base>`——前四段为
 *  尺寸/模式/邪恶/生成选项位掩码，明文秘种子段在前、数字底种在后；
 *  **世界 RNG = TranslateSeed(明文段+底种)**（不含 dotted 前缀!）。
 *  optionBits 位序 seedOptionsInOrder（:71-82）：bit0=Drunk、1=NTB、2=FTW、
 *  3=Anniv、4=DontStarve、5=Remix、6=NoTraps、7=Everything、8=Skyblock。
 *  非 dotted 输入原样返回 null（零扰动）。 */
export function tryApplyingCopiedSeed(input: string): {
  effectiveSeedText: string; size?: 0 | 1 | 2; evil?: -1 | 0 | 1; flags: SeedFlags;
} | null {
  const m = /^([1-3])\.([1-4])\.([12])\.(\d+)\.(.+)$/.exec(String(input ?? '').trim());
  if (!m) return null;
  const FLAG_BITS = ['drunkWorld', 'notTheBees', 'getGoodWorld', 'tenthAnniversary',
    'dontStarve', 'remix', 'noTraps', 'everything', 'skyblock'] as const;
  const flags: SeedFlags = {};
  const bits = Number(m[4]);
  for (let i = 0; i < FLAG_BITS.length; i++) {
    if ((bits >> i) & 1) (flags as Record<string, boolean>)[FLAG_BITS[i]!] = true;
  }
  Object.assign(flags, parseSeedChain(m[5]!).flags);
  return {
    effectiveSeedText: m[5]!,
    size: (Number(m[1]) - 1) as 0 | 1 | 2,
    evil: (Number(m[3]) - 1) as -1 | 0 | 1,
    flags,
  };
}

/** 管线附属尾段（finalize 帧净化+幻影活性清扫、墓园时钟、vampire/randomSpawn 终段、
 *  多格残片兜底扫）——非原版 GenPass，给一个小权重自尾窗供长条走完。 */
const GEN_TAIL_WEIGHT = 4;

// ═══ ★IIIII229 ① Esc 中止链 gen 侧钩（最小挂面,pass 本体零触碰）═══
// vanilla：UIWorldLoad.cs:54-58 Esc(Inventory 触发器)→`WorldGenerator.CurrentController.
// QueuedAbort = true`+PlaySound(11)=MenuClose;生成器在 **pass 边界**消费
// （WorldBuilding/WorldGenerator.cs:435-439 `if (_controller.QueuedAbort) { flag = true;
// break; }`,快照门 :146-149）→ 停止派发后续 pass,世界不落库。
// JS 镜像：UI/mainFlow 经 Game.abortWorldGen()（worker 路径=protocol 'abortGen' 消息
// → worker 调 requestWorldGenAbort;主线程 fallback=直接调本 API）置位;generateWorld
// pass 环逐槽头检查（与 vanilla 同位）→ 抛 WorldGenAbortedError,调用方按中止收场。
let genAbortRequested = false;
/** Esc 中止请求置位（vanilla QueuedAbort=true 的 API 面;生成 pass 环边界消费）。 */
export function requestWorldGenAbort(): void { genAbortRequested = true; }
/** 中止位观测面（探针/UI 断言用;生成环内部消费不经过此函数）。 */
export function worldGenAbortRequested(): boolean { return genAbortRequested; }
/** 中止专用错误类型：调用方（worker/mainFlow/Game）按此判别中止收场,不与
 *  真实生成错误（OOM/栈溢出）混淆——照 WorldGenUnavailable 判例不触发 fallback。 */
export class WorldGenAbortedError extends Error {
  constructor() {
    super('[worldgen] aborted (Esc/QueuedAbort)');
    this.name = 'WorldGenAbortedError';
  }
}

/** 生成一个世界。passes 按序执行，每帧尽量做完一个 pass 后让出主线程。 */
/** ★mod 生成 pass 通用注册面(mod 装载期注册,Beaches 后依序执行;引擎零 mod 知识) */
export interface ModGenPass {
  name: string;
  fn: (store: unknown, rng: unknown, gs: unknown) => void;
  /** ★642:C# vanilla pass 名锚——本 pass 在该 vanilla pass 完成后执行
   *  (WorldgenManagementSystem.cs 的 tasks.FindIndex+Insert 1:1 语义);
   *  缺省=Beaches 后(旧行为)。同锚多 pass 按注册序。 */
  after?: string;
  /** 同锚分序(终清理区段链:Gem=1/Forsaken=2/Crag=3/Shrines=4/Aerialite=5/
   *  Labs=6/Abyss=7/AbyssDecor=8/SulphurSea2=9/Planetoids=10,真链 probe 定谳) */
  order?: number;
  /** 替换语义(C# tasks[i]=new PassLegacy 同名替换):引擎跳过本 vanilla 槽改跑本 fn */
  replace?: string;
  /** ★终清理区段族用:C# Insert(finalIndex-1)=Final Cleanup【前】——本仓锚消费在
   *  槽前执行。与 after 互斥使用。 */
  before?: string;
}
const genPasses: ModGenPass[] = [];
let _regSeq = 0;
/** ★642:C# vanilla pass 名→本仓槽名(SLOT_VANILLA_PASSES 定谳) */
const C_ANCHOR_SLOT: Readonly<Record<string, string>> = {
  'Smooth World': '半砖平滑',
  'Floating Island Houses': '浮空岛屋',
  'Dungeon': '生物群系',
  'Living Trees': '结构',
  'Hives': '生物群系',
  'Sunflowers': '向日葵',
  'Muds Walls In Jungle': '丛林墙',
  'Settle Liquids Again': '二次沉降',
  'Micro Biomes': '微群系',
  'Final Cleanup': '终清理',
  'Lihzahrd Altars': '蜥蜴祭坛',
  'Temple': '神庙陈设',
  'Jungle Temple': '生物群系',
};

export function registerGenPass(p: ModGenPass | string, fn?: ModGenPass['fn'], opts?: Omit<ModGenPass, 'name' | 'fn'>): void {
  const pass: ModGenPass = typeof p === 'string' ? { name: p, fn: fn!, ...opts } : p;
  if (genPasses.some((x) => x.name === pass.name)) throw new Error(`[gen] genPass 重复注册: ${pass.name}`);
  (pass as ModGenPass & { _reg?: number })._reg = _regSeq++;
  genPasses.push(pass);
}

/** ★642:锚解析——after/before 的 C# pass 名→本仓槽名;缺省=Beaches 后(旧行为) */
function modAnchorSlot(p: ModGenPass): { slot: string; phase: 'after' | 'before' } {
  if (p.before) return { slot: C_ANCHOR_SLOT[p.before] ?? '终清理', phase: 'before' };
  return { slot: p.after ? (C_ANCHOR_SLOT[p.after] ?? '生物群系') : '生物群系', phase: 'after' };
}

/** ★622:mod genPasses 快照+独立执行面(worker 路径补跑——Worker 模块实例独立=
 *  主线程注册的 genPasses 对 Worker 不可见;Worker 返回后主线程对本 store 补跑) */
export function getModGenPasses(): readonly ModGenPass[] { return genPasses; }

/** 独立执行 mod gen passes(★626 勘误:生产路径已全部内联消费——worker 经 applyGenSrc
 *  在 worker 域注册+generateWorld:1517 内联跑;主线程 fallback 同款内联。本面降级为
 *  探针/验证专用,gs 只含最小三件(seed/worldSurface/rockLevel),勿再接生产调用点——
 *  旧「主线程补跑」曾因 gs 缺 dungeonX/jungleX 致 pass 拒绝采样 NaN 恒不命中=主线程冻结) */
export function runModGenPasses(world: { store: unknown; groundLevel: number; rockLevel: number; seed: number }): void {
  const store = world.store as Record<string, unknown> & { setTile: (...a: unknown[]) => void; setTileSilent: (...a: unknown[]) => void };
  // ★622:主线程 setTile 有 Game listeners(→breakTile→spawnDrop→this.player 未就绪
  //  =crash);gen 期用 setTileSilent(生成期绕过=TileStore :323 注释原文)
  const origSetTile = store.setTile;
  store.setTile = store.setTileSilent.bind(store);
  const gsMods: { tileIdByKey: Record<string, number>; itemIdByKey: Record<string, number>; wallIdByKey: Record<string, number>; chests: Array<{ x: number; y: number; items: Array<{ id: number; stack: number } | null>; locked?: boolean }> } = {
    tileIdByKey: Object.fromEntries(
      Object.entries(TILE_BY_KEY).filter(([k]) => k.startsWith('mod_'))
        .map(([k, v]) => [k.replace(/^mod_[a-z0-9]+_/, ''), v])),
    // ★刀3-墙(2026-10-13):mod 墙键→wall id(pass 解析;裸键口径=tileIdByKey 同构)
    wallIdByKey: Object.fromEntries(
      modWallKeyEntries().map(({ fullKey, id }) => [fullKey.replace(/^mod_[a-z0-9]+_/, ''), id])),
    itemIdByKey: Object.fromEntries(
      Object.entries(ITEM_BY_KEY).filter(([k]) => k.startsWith('mod_'))),
    chests: [],
  };
  const gs: Record<string, unknown> = {
    seed: world.seed,
    worldSurface: world.groundLevel,
    rockLevel: world.rockLevel,
    mods: gsMods,
  };
  for (const pass of genPasses) {
    try {
      const rng = new RNG(world.seed);
      pass.fn(store, rng, gs);
    } catch (err) {
      console.error(`[gen] mod pass "${pass.name}" 异常:`, err);
    }
  }
  store.setTile = origSetTile;   // 恢复(后续世界正常 listener 派发)
  (store as { __modChests?: typeof gsMods.chests }).__modChests = gsMods.chests;
}


export async function generateWorld(cfg: GenConfig, onProgress?: OnGenProgress): Promise<World> {
  genAbortRequested = false;   // ★IIIII229 ①：陈旧请求清零（vanilla 每次生成新建 Controller 同效）
  // ★IIIII88：dotted 秘种子配方路由先行（TryApplyingCopiedSeed cs:232-289）——
  //   命中时 size/evil 由配方段派生、旗标=配方位掩码+明文秘种子、世界种子按
  //   「明文|底种」翻译。缺省路径全部保持现行为。
  const copied = tryApplyingCopiedSeed(cfg.seedText);
  const effSeedText = copied ? copied.effectiveSeedText : (cfg.seedText || String(Date.now()));
  // 种子解析 1:1 原版 WorldFileData.TranslateSeed（数字→Abs；非数字→Crc32），
  // 生成入口构造 Main.rand = new UnifiedRandom(seed)（WorldGen.cs:11159）。
  // 位级金标见 tests/unified-random.test.ts。
  const seed = translateSeed(effSeedText);
  // size 档派生 W/H（UI 语义）；显式 width/height 仍可用（探针/测试直给）；
  // ★dotted 配方命中且调用方未显式给 size 时按配方段派生
  const effSize = cfg.size !== undefined ? cfg.size : copied?.size;
  const effEvil = cfg.evil !== undefined && cfg.evil !== -1 ? cfg.evil : (copied ? copied.evil : cfg.evil);
  const { width, height } = effSize !== undefined ? SIZE_DIMS[effSize] : cfg;
  const world = new World(width, height, seed, cfg.name ?? '新世界');
  // ★IIIII221：引擎 CheckSign 状态复位 + 签字牌存档钩（graveyard #76 幽灵掷主刀；
  //   vanilla Sign.KillSign 的 JS 存档面=world.signs 同步移除）
  engineResetSignState(world.signs);
  engineRegisterWallHouse(WALL_HOUSE);   // ★IIIII101d：SpawnOnPlayer 落点搜索 wallHouse 支（表体注册,避引擎反 import 环）
  // 旗标解析：cfg.seedFlags 直注优先（S0-1 解耦），次选 dotted 配方位，缺省回退 seedText 派生。
  // 运行时消费（血月 1/6 十周年 / drunk 黎明翻转等）
  world.seedFlags = cfg.seedFlags ?? copied?.flags ?? parseSeedChain(effSeedText).flags;
  const rng = new RNG(seed);
  // 注：曾在此 createNoise2D(() => rng.next())——simplex 构造即消耗 RNG 流
  //（建置换表 256+ 次），而全管线无消费者。种子等价必须零预耗，已删除。
  const ctx: GenCtx = {
    world, store: world.store, rng,
    surface: new Float32Array(width),
    // ★IIIII88：把 routed 结果回灌 ctx.cfg——下游（vanillaTerrain 的 GenState/Reset 等）
    //   一律消费 effectiveSeedText/有效 evil；seedFlags 单源化（copied 或调用方直注）。
    cfg: {
      ...cfg, width, height, evil: effEvil,
      seedText: effSeedText,
      ...(copied && !cfg.seedFlags ? { seedFlags: copied.flags } : {}),
    },
  };

  // 单一 vanilla 管线。原 lgcTerrain=false 的 fbm 回退（terrainPass/cavePass/
  // floatCleanupPass 分支）是无 UI 入口的死代码且 hellPass 处会空指针崩溃，已删除。
  // pass 顺序对齐原版 AddGenerationPass 注册序（WorldGen.cs:11525-22660，
  // 权威对照表见 docs/worldgen/vanilla-pass-alignment.md）：
  //   地形1 洞穴(3/7-14e) 海滩(33/34) 生物群系(15-64,含地狱屋=Underworld 尾 13893)
  //   矿石(27) 液体(31) 清理(37) 结构(15426-16059,止于丛林神龛) 半砖平滑(57) 瀑布(58)
  //   生命水晶(55) 雕像宝箱(16947-17455 块) 宝石洞 苔藓 神庙陈设(17809) 洞穴墙(63)
  //   浮空岛屋(17971) 瓦罐(75) 矿骨堆(81) 表面(77/86/90)
  //   地表装饰(76 traps/85) 出生点(19605) 海滩装饰(56)
  const passes: Pass[] = [
    { name: '原版地形', run: vanillaTerrain },
    // 原版注册序 Dunes(cs:11540) < Ocean Sand(cs:11603):沙丘先于海洋沙/海滩塑造,
    // 并同时掷金字塔候选(cs:11591-11599 → gs.pyramidSpots)
    { name: '沙丘', run: vanillaDunes },
    { name: '洞穴', run: vanillaCaves },
    // 海滩(33 MountainCaveOpenings+34 Beaches)与矿石(26 OresAndShinies)原在此处
    // 各占一槽——已按 1456 注册序并入 vanillaBiomes（分别在 Dungeon(32) 后与 Silt(25) 后）。
    { name: '生物群系', run: vanillaBiomes },
    // 原版 1456 注册序:OresAndShinies(13233) → Lakes(14613) → DirtWallCleanup(15310)
    // → SettleLiquids(16215) → SmoothWorld(16507) → Waterfalls(16697) → LifeCrystals(16847)。
    // 生命水晶曾排在湖泊之前——湖泊 pass 挖湖盆会掏空已放水晶的脚下 → 凭空悬浮
    // （唯一硬约束:水晶在 Lakes 之后;平滑/瀑布在其前的原版序可完整对齐）
    { name: '液体', run: vanillaLakes },
    // 引力沙（原版 GravitatingSandCleanup cs:15198，注册位 Lakes(14613) < 本 pass <
    // OceanCaves(15228) < Shimmer(15256)）：地表内悬空 Falling 系方块空腔落定。
    // 纯扫描零掷骰。2026-08-12 前整 pass 缺失——海岸/沙滩带生成残留的浮空沙无人回收。
    // 海洋洞窟（OceanCaves cs:15228）2026-08-16 前在 vanillaBiomes 尾执行（早于引力沙
    // =清点表偏差①）：引力沙自底向上扫描会作用于已被 oceanCave 削过的海岸剖面——
    // 本批归位到引力沙之后（每 pass 重播种子,RNG 流无移位,仅状态先后修正）
    { name: '引力沙', run: gravitatingSandSlot },
    // 原版注册序 Lakes(14613) < Shimmer(15256) < DirtWallCleanup(15310)：
    // 微光以太在此挖洞灌液，清理/沉降在其后（Slush 31 已随 Lakes 入"液体"槽）
    { name: '微光', run: vanillaShimmer },
    { name: '清理', run: vanillaCleanup },
    // 结构段（原版注册序 DirtWallCleanup(15310) < Pyramids(15426) < DirtRockWallRunner(15536)
    // < LivingTrees(15551) < ... < JungleShrines(16059)）——2026-08-13 前结构尾内嵌
    // vanillaBiomes（微光/清理之前执行）= 顺序偏差，拆出为独立槽插在「清理」之后；
    // DirtRockWallRunner 同批补缺。R 批(2026-08-16) 起止于 JungleShrines：雕像+箱族块
    // 后移「生命水晶」后、神庙陈设/浮空岛屋各归原版注册位。清单见 vanillaStructures
    { name: '结构', run: vanillaStructures },
    // 原版 SettleLiquids（cs:16215）：Lakes 之后、SmoothWorld/Waterfalls 之前的中途
    // 沉降——瀑布唇缘/半砖平滑直接读 st.liquid 判定，必须在静止水面数据上跑
    // （此前沉降只在管线末尾 → 唇缘基于未沉降水体漂移）。
    // 原版 SettleLiquidsPart2（cs:21051，管线尾二次沉降）由 generateWorld 之后
    // worker/Game 的 settleWorldLiquids('gen') 承担。
    { name: '水体沉降', run: (ctx) => liquidSettlePass(ctx, true) },
    // 沙上清水（原版 RemoveSurfaceWaterAboveSand cs:16295-16326，注册序
    // SettleLiquids(16215) < 本 pass < Oasis(16327) < ShellPiles(16385)）：
    // 地表沙柱上方的悬空水清除——零掷骰纯扫描（2026-08-12 前整 pass 缺失）
    { name: '沙上清水', run: surfaceWaterAboveSandPass },
    // 绿洲（原版 Oasis cs:16327，注册序 RemoveSurfaceWaterAboveSand(16295) < 本 pass
    // < ShellPiles(16385)）：PlaceOasis 挖塘+岸线，登记 gs.oasisX/Y/W（pass 98 头部
    // 的绿洲棕榈/燕麦/植物 530 消费段已落地——StructuresPass cs:21129-21163 段）
    { name: '绿洲', run: oasisPass },
    // 海滩装饰（原版 ShellPiles cs:16393-16501）：贝壳堆。原版注册序
    // SettleLiquids(16215) < ShellPiles(16385) < SmoothWorld(16507)——必须在半砖平滑
    // 之前，否则堆出的散沙/孤立单格无人回收（2026-08-12 前排管线末尾=海里单体沙来源之一）
    { name: '海滩装饰', run: vanillaBeachDecor },
    // 原版 "Smooth World"(cs:16507)+"Waterfalls"(cs:16697)：地表凸起与水边唇缘砸半砖
    // （半砖 = 原版水浸润/瀑布触发的核心，见 HalfBrickPass.ts）
    { name: '半砖平滑', run: halfBrickSmoothPass },
    { name: '瀑布唇缘', run: waterfallLipPass },
    // 薄冰（原版 FragileIceOverIceBiomeWater cs:16756-16785 + MakeWateryIceThing
    // cs:80206，注册序 Waterfalls(16697) < 本 pass < CaveWallVariety(16786)）：
    // 冰原水面上铺 BreakableIce 162——零掷骰（2026-08-12 前整 pass 缺失）
    { name: '薄冰', run: fragileIcePass },
    // 洞穴墙变体斑（原版 CaveWallVariety cs:16786，注册序 Waterfalls(16697) <
    // 本 pass < LifeCrystals(16847)）：泥土墙 196-199/丛林 204-207/石墙 208-215
    // —— CaveWalls 主 pass（苔藓槽后）的前置墙基之一
    { name: '洞穴墙变体', run: caveWallVarietyPass },
    { name: '生命水晶', run: vanillaLifeCrystals },
    // 雕像+箱族块（Statues 16947 → #58 四循环合一 → SurfaceChests 17226 →
    // JungleChests 17308 → UnderwaterChests+WaterChests 17343 → SpiderCaves 17455）
    // ——R 批(2026-08-16) 前内嵌「结构」槽尾（提前约 900 行）,整体后移至
    // LifeCrystals(16847) 之后归位;#58 头尾 226/162/225/190 四翻接线,原「地狱箱」
    // 槽并入循环②（地狱屋已前移「生物群系」槽 Underworld 尾 cs:13893）
    { name: '雕像宝箱', run: statuesChestsPass },
    // 苔藓（原版 MossAndMossCaves cs:17573，注册序 BuriedChests 17066 < 本 pass <
    // LihzahrdTemplePart2(17809)）：霓虹苔藓洞 + 苔藓斑/散点/地狱氦苔藓——洞穴系
    // 全部定型后只做石→苔藓点状替换；长苔藓 pass（20915）的上游，缺它则全图 0 长苔藓
    // 宝石洞（原版 GemCaves cs:17528，注册序 SpiderCaves(17455) < 本 pass <
    // Moss(17573) < CaveWalls(17819)）：必须先于 CaveWalls——Spread.Gem 遇墙不扩散，
    // 先刷墙会压制宝石洞；此前挤在"宝石系统"槽（Moss 后近 30 槽）= 顺序偏差，已归位
    { name: '宝石洞', run: gemCavesPass },
    { name: '苔藓', run: vanillaMoss },
    // 神庙陈设（原版 LihzahrdTemplePart2 cs:17809，注册序 Moss(17573) < 本 pass <
    // CaveWalls(17819)）：templePart2 五段（陷阱→箱→雕像→家具→挂饰）——曾内嵌
    // runTemplePass（执行位≈15911,提前约 1900 行）,R 批(2026-08-16) 拆出归位;
    // 采样域经 gs.tLeft/tRight/tTop/tBottom/tRooms 跨槽传递
    { name: '神庙陈设', run: templePart2Slot },
    // 洞穴自然墙（原版 CaveWallsInEnclosedSpaces cs:17819，注册序 Moss(17573) <
    // 本 pass < UndergroundJungleTrees(17952)）：封闭腔刷洞穴背景墙 + 丛林泥墙段。
    // 地下自然墙唯二来源之一（另一=DirtWallBackgrounds 近地表）——缺它全洞穴无墙,
    // 暴露晶簇(178,贴墙装饰)悬空(2026-08-12 用户标注)
    { name: '洞穴墙', run: caveWallsPass },
    // 地下丛林树（原版 UndergroundJungleTrees cs:17952-17970，注册序 CaveWalls(17819)
    // < 本 pass < FloatingIslandHouses(17971)）：全列×[worldSurface-1,h-350) 每格
    // Next(10)==0 门 → GrowUndergroundTree（cs:31007,丛林草基座的地下树）。2026-08-16
    // 前整 pass 缺失（清点表 #68 ❌）；pass 头 tileSolid[379]=true（cs:17956,
    // SpiderCaves cs:17459 翻 false 的还原位）
    { name: '地下丛林树', run: undergroundJungleTreesSlot },
    // 浮空岛屋（原版 FloatingIslandHouses cs:17971，注册序 UndergroundJungleTrees
    // (17952) < 本 pass < QuickCleanup(17987)）：日光板房屋
    // (Skyware 门+箱+桌椅)——曾内嵌「结构」槽尾（提前约 2000 行）,R 批归位
    { name: '浮空岛屋', run: islandHouseSlot },
    // 快清理（原版 QuickCleanup cs:17987-18107，注册序 FloatingIslandHouses(17971) <
    // 本 pass < Pots(18108)）：五子段常态全跑——海洋液体转水/海洋表面沙下填土
    // （Next(4,7) 在 for 条件内逐判定掷）/沙岩墙187·硬化沙墙216 杂块转硬化沙+
    // 液体二分/表面悬空沙墙补齐（内层 break bug-for-bug）/SaveSlopes 坡面归一。
    // 2026-08-16 前整 pass 缺失（清点表 #70 ❌）；头尾 tileSolid 137/130 翻转接线
    { name: '快清理', run: quickCleanupSlot },
    // 瓦罐（原版 PotsGraveyardsAndBoulderPiles cs:18108,注册序 QuickCleanup(17987) <
    // 本 pass < Hellforges(18298)）——曾排在熔炉后=与原版对调,2026-08-13 归位
    { name: '瓦罐', run: potPass },
    // 地狱熔炉(原版 Hellforges,cs:18298:w/200 个,墙 13/14 门禁)
    { name: '地狱熔炉', run: hellforgesPass },
    // 表面（legacy 外壳：铺草=原版 pass 77 SpreadingGrass；内嵌 vanilla TreePass
    // =原版 pass 82 Trees；AlchemyHerbs(20109)+GrassPlants(20209)）
    { name: '表面', run: surfacePass },
    // 地表矿石（原版 SurfaceOreAndStone cs:18559）：OrePatch/StonePatch 需先有草面
    //（SpreadingGrass 18349 < 本 pass）——放在"表面"之后、"地表装饰"(内含 Traps 18769)之前
    { name: '地表矿石', run: vanillaSurfaceOre },
    // 倒木（原版 FallenLogsAndWaterFeatures cs:18625，仅倒木段）：登记 gs.logX/logY
    // 给 Flowers(20592) 消费
    { name: '倒木水景', run: vanillaFallenLogs },
    { name: '地表装饰', run: vanillaSurfaceDecor },
    // 矿骨堆（原版 Piles cs:18900-19599 七子段，注册序 Traps(18769) < 本 pass <
    // SpawnPoint(19605)）——2026-08-16 前位于「地狱熔炉」后（提前 4 个注册位，
    // 清点表偏差②：Piles 的地面门禁会作用于 SpreadingGrass 段①群系转换**之前**，
    // 与原版相反），本批归位到 Traps 槽（「地表装饰」）之后
    { name: '矿骨堆', run: pilesPass },
    // 出生点（原版 SpawnPoint cs:19605，实现 cs:19605-19724）：中心随机扩张采样自然
    // 地表 + 上空清理盒——注册序 Piles(18900) 之后的本 pass < 草墙(19734)。曾内嵌
    // finalize 尾（全部 pass 之后执行）,2026-08-13 归位（清零批）
    { name: '出生点', run: spawnPointPass },
    // 草墙（原版 SurfaceDirtWallsToGrassWalls cs:19734，注册序 Piles 18900 之后的
    // SpawnPoint 19605 < 本 pass < DyePlants 20126）：地表泥土墙洞 → 草墙 63/花墙 65——
    // Vines pass 花藤 382 的上游（藤头墙 ∈ {63,65,66,68} 才出花藤）
    { name: '草墙', run: vanillaGrassWall },
    // ★IIIIIII6：起始镇民（原版 SpawnStarterNPCs cs:19848-20068，注册序 GrassWalls(19734) <
    //  本 pass < SunflowersPart2(20043)）：十周年世界播 5 名初始镇民（Andrew/Whitney/
    //  Yorai/Amanda/白兔掷名）+ GenuineParty 开局派对基态（Reset 域 cs:11156-11163 在 Game
    //  消费端落地）。非十周年零副作用早退；决定链与掷流宽度考证见 StarterNPCsPass.ts 头。
    //  此前整 pass 缺失、备案跳过（2026-08-13 口径）
    { name: '起始镇民', run: starterNpcsSlot },
    // 向日葵（原版 SunflowersPart2 cs:20043-20084）：w*0.002 次带状扫描，草 2 上方
    // 空气处放 2×4 向日葵——普通种子向日葵唯一生成来源（SpreadingGrass 名义上的
    // Sunflowers 段实为 remix 专属 18460-18559）。注册序：GrassWalls(19734) →
    // SpawnStarterNPCs(19830，★IIIIIII6 已实现=「起始镇民」槽，见上) → 本 pass →
    // Trees(20085)。2026-08-13 前整 pass 缺失
    { name: '向日葵', run: sunflowersSlot },
    // 栽树（原版 Planting Trees cs:20085，注册序 GrassWall(19734) < 本 pass <
    // AlchemyHerbs(20109)）——曾内嵌"表面"槽（地表矿石/倒木/陷阱/矿骨堆/草墙之前）,
    // 2026-08-13 归位（Batch D）
    { name: '栽树', run: treesPass },
    // 炼金草药（原版 AlchemyHerbs cs:20109，Trees 之后、DyePlants(20126) 之前）
    { name: '炼金草药', run: alchemyHerbsSlot },
    // 染料植物（原版 DyePlants cs:20126）：plantDye + MatureTheHerbPlants +
    // GrowGlowTulips(656) + PlaceChilletEggs(752)，位于 AlchemyHerbs(20109) 之后
    { name: '染料植物', run: vanillaDyePlants },
    // 蛛网蜂巢（原版 WebsInSpiderCavesAndHoney cs:20140，注册序 DyePlants(20126) <
    // 本 pass < GrassPlants(20232)）——曾内嵌 vanillaBiomes 尾（提前约 40 槽）,归位
    { name: '蛛网蜂巢', run: websInSpiderCavesSlot },
    // 地表植物（原版 GrassPlants cs:20232 + GlowingMushroomPlants cs:20278，注册序
    // Webs(20140) < 两者 < Vines(20338)）——曾内嵌"表面"槽,归位
    { name: '地表植物', run: grassPlantsSlot },
    // 丛林植物P2（原版 JunglePlantsPart2 cs:20310-20337）：w*100 次尝试在丛林侧
    // 地表丛林草上放大株植物 233（3×2 款式 Next(8)，失败回退 2×2 款式 Next(12)）。
    // 注册序：GlowingMushroomPlants…(20267) → 本 pass → Vines(20338)。
    // 2026-08-13 前整段缺失 = 丛林地表无大株植物
    { name: '丛林植物P2', run: junglePlantsSlot },
    // 藤蔓（原版 Vines cs:20338）：六类藤蔓逐列生长 + 丛林蜂巢凹龛
    { name: '藤蔓', run: vanillaVines },
    // 地表花（原版 Flowers cs:20592）：花圃重帧，消费 gs.logX/logY
    { name: '地表花', run: vanillaFlowers },
    // 地表蘑菇（原版 Mushrooms cs:20744）：蘑菇斑帧重刷
    { name: '地表蘑菇', run: vanillaMushrooms },
    // 宝石系统（原版 ExposedGems(20842/20874) < SpeleothemsAndGemTrees(22196)：
    // 装饰之后、海滩装饰之前；GemCaves 已前移"宝石洞"槽）
    { name: '宝石系统', run: vanillaGems },
    // 长苔藓（原版 LongMoss cs:20915）：苔藓块四向冒芽，位于 ExposedGems 之后
    { name: '长苔藓', run: vanillaLongMoss },
    // 丛林墙（原版 DirtWallsIntoMudWallsInJungleAndJungleMinMax cs:20963-21017）：
    // 丛林水平界扫描 + 界内表层带泥土墙 2/泥墙 59 → 丛林泥墙 15（边缘 Next(2)/
    // Next(3) 抖动）。注册序：LongMoss(20915) → 本 pass → BeeLarva(21018)。
    // 2026-08-13 前整 pass 缺失 = 丛林地表背景墙全是泥土墙
    { name: '丛林墙', run: jungleMudWallsSlot },
    // 蜂巢幼虫（原版 BeeLarvaInBeehives cs:21018-21050，注册序 LongMoss(20915) <
    // 本 pass < SettleLiquidsPart2(21051)）：蜂巢 pass 只登记坐标，托台清空+幼虫
    // 放置推迟到这里——过早放置会被中途宝箱/装饰 pass 破坏
    { name: '蜂巢幼虫', run: beeLarvaPass },
    // 二次沉降（原版 SettleLiquidsPart2AndNotTheBees cs:21051-21113，注册序
    // BeeLarva(21018) < 本 pass < CactusPalmTreesAndCoral(21115)）：管线尾二次
    // 沉降 + 尾部 tileSolid[484]=false。★2026-08-17 前由 worker/Game 的
    // settleWorldLiquids('gen') 在 generateWorld 之后承担 = 时点晚 8 个 pass：
    // vanilla #97 在 #98 之前已二次沉降（x86 实证：dump096→097 浮空岛云格水
    // 255→0），而 JS #98 珊瑚 81/贝壳 324/水盒棕榈/燕麦水检全部读到未沉液体
    // ——尾批 2-A rig #98 newLiq 16,534 的根因。与 #49 中途沉降复用同一实现
    //（liquidSettlePass：settle('gen') + 484 翻转;getGoodWorld tileSolid[56]
    // 与 notTheBees 分支为种子旗标,普通种子 no-op）。
    { name: '二次沉降', run: (ctx) => liquidSettlePass(ctx, false) },
    // 仙人掌/棕榈/珊瑚（原版 CactusPalmTreesAndCoral cs:21115-21325，注册序
    // SettleLiquidsPart2(21051) < 本 pass < TileCleanup(21327)）：GrowCactus 全量
    //（PlantCactus 150 次邻域成簇）+两端海滩珊瑚 81/贝壳 324+中段水盒棕榈
    //（此前为 12% 直柱简化,2026-08-13 全量重写）
    { name: '仙人掌珊瑚', run: cactusCoralPass },
    // 瓦片清理（原版 TileCleanup cs:21327-21751 必补子项：全图清坡/坡接半砖修复/
    // 液体中草本 KillTile/滴水石笋 373-375/墙 13·14·87 液体清零/祭坛下 232→226；
    // 帧规范化族由放置端保证,备案）——注册序本 pass(21327) < MicroBiomes(21785)
    { name: '瓦片清理', run: tileCleanupPass },
    // 蜥蜴祭坛终保（原版 LihzahrdAltar cs:21753-21791）：重放祭坛 6 格+底行 226
    // ——注册序 TileCleanup(21327) → 本 pass → MicroBiomes(21785)，对中途
    // Pots/Traps/TileCleanup 的祭坛扰动做最终回滚（2026-08-13 前内嵌 TemplePass
    // 末尾=执行位≈15911，Pots/Traps/TileCleanup 的扰动无人回滚，已外提归位）
    { name: '蜥蜴祭坛', run: lihzahrdAltarSlot },
    // 原版 Micro Biomes(cs:21785:Campsites 21915 + MiningExplosives 21951),
    // 位于 Traps/Piles/Trees 之后、Lilypads/海藻(22131,=海滩装饰)之前
    { name: '微群系', run: vanillaMicroBiomes },
    // 水生植物（原版 LilypadsCattailsBambooAndSeaweed cs:22131）：睡莲/香蒲/竹/海藻
    // （注册序 Lilypads(22131) 在 ShellPiles(16385) 之后——贝壳堆已前移"水体沉降"后）
    { name: '水生植物', run: vanillaLilypads },
    // 钟乳石宝石树（原版 SpeleothemsAndGemTrees cs:22196-22282）：先钟乳石扫描
    // （蓝绿宝石洞 147/161 天花板）后宝石树（TryGrowingTreeByType 583-589）。
    // 注册序 Lilypads(22131) → 本 pass → BrokenTrapCleanup(22283)——2026-08-13
    // 前捆绑在"宝石系统"槽（≈20842 位执行）= 顺序偏差：早于 LongMoss(20915)/
    // TileCleanup(21327)/MicroBiomes(21785)，错失长苔藓后的苔藓基座且受后置
    // 清理 pass 扰动，已外提归位
    { name: '钟乳石宝石树', run: speleothemSlot },
    // 断线陷阱清理（原版 BrokenTrapCleanup cs:22283：电线 BFS 连通网无陷阱/触发器
    // 对→整网拆除,含巨石回滚/孤儿陷阱击杀/矿轨压板复位）——注册序 Lilypads(22131)
    // < 本 pass < FinalCleanup(22304)。零掷骰
    { name: '断线陷阱清理', run: brokenTrapCleanupPass },
    // 终清理（原版 FinalCleanup cs:22304-22670 必补子项：悬空落体柱生长+封底/
    // 沙岩硬沙墙灌满岩浆/巨石重帧补支撑/液体中棕榈杀/地牢墙液体转水/矿轨清液/
    // 金币堆补底/地表散水清除/画作继承邻墙；FillWallHoles 与彩蛋备案）。零掷骰
    { name: '终清理', run: finalCleanupPass },
    // 多格残片清扫(本仓补,原版由 KillTile 整块语义天然保证):破损的可放置
    // 多格物体(陶罐/雕像/碗/起爆器/生命水晶)整体移除;祭坛/装饰组/海燕麦
    // 为原版保留形态,不在清扫列(集成 FRAGMENTS 白名单在案)。零掷骰
    { name: '多格残片清扫', run: multitileSweepPass },
  ];

  // ★OOOOOOO（2026-08-25）1457 执行序迁移：1.4.5.7 把 MicroBiomes 从
  //   LihzahrdAltar 之后（1456 cs:21785，JS 原位=「蜥蜴祭坛」与「水生植物」之间）
  //   前移到 SettleLiquidsPart2 **之前**（1457 rig WorldGen.cs:21078 <
  //   SettleLiquidsPart2 :21433 < Cactus :21497 < TileCleanup :21709 <
  //   LihzahrdAltar :22140）。SW_MB_1457=1 时把「微群系」槽搬到「二次沉降」前，
  //   mile8 尾段槽表 [49,97]..[53,101] 随之逐槽对齐（此前 JS 槽 49..53 跑的是
  //   {settle2,cactus,tclean,altar} 对 x86 {micro,settle2,cactus,tclean} ——
  //   整体错一位，#97 起大残差（删液 20k=JS 已沉降而 x86 未沉）的主因）。
  //   五段 pass 体 1456↔1457 diff 仅 micro 头尾 tileSolid[56](getGood 门) 与
  //   tclean 162 双邻门（后者 JS R12-19 已按 1457 形落地）；1456 缺省线零改动。
  if (hfIs1457()) {
    const mi = passes.findIndex((p) => p.name === '微群系');
    const si = passes.findIndex((p) => p.name === '二次沉降');
    if (mi >= 0 && si >= 0 && mi > si) {
      const [mb] = passes.splice(mi, 1);
      passes.splice(si, 0, mb!);
    }
  }

  // ★IIIII44：skyblock 加型 pass——原版仅在 skyblockWorldGen 时注册（WorldGen.cs
  //   :11539-11550：TerrainPass → GenPassNameID.Skyblock(GenerateSkyBlockWorld)）。
  //   非天空盒世界【零位移】（七满绿链槽序/工具表不受扰）；天空盒世界于「原版地形」
  //   后插一槽，后续对拍以槽名锚定。
  if (world.seedFlags?.skyblock) {
    passes.splice(1, 0, { name: '空岛', run: skyblockSlot });
  }

  // ★进度泵装配（GenerationProgress 移植；纯旁路观察零 RNG）：
  //   TotalWeight=Σ 槽声明表的权重 + 尾段权重（vanilla disabled-pass 剔除语义不移植——
  //   dual-dungeons/skyblock 被门跳过的成员在 leaveSlot 补账，显示仅极微欠走）
  const prog = new GenProgress(
    onProgress ? makeThrottledSink((label, p, local) => onProgress(label, p, local)) : null,
    { weight: GEN_TAIL_WEIGHT },
  );
  for (const slot of passes) {
    const decl = SLOT_VANILLA_PASSES[slot.name];
    if (!decl) prog.totalWeight += prog.weightOf(slot.name);   // 未声明=自窗兜底权 1
    else for (const n of decl) prog.totalWeight += prog.weightOf(n); // 声明空壳=[]则零贡献
  }
  prog.totalWeight += GEN_TAIL_WEIGHT;
  ctx.prog = prog;

  for (let i = 0; i < passes.length; i++) {
    await nextFrame();
    // ★IIIII229 ①：pass 边界中止消费（WorldGenerator.cs:435-439 `_controller.QueuedAbort
    //   → flag=true; break` 同位同语义）——已开跑的 pass 会做完（vanilla 同:中断只在
    //   pass 之间生效）,后续 pass 不再派发,以专用错误上抛收场（finalize 不执行,世界
    //   不落库;调用方捕获 WorldGenAbortedError 判别）。
    if (genAbortRequested) throw new WorldGenAbortedError();
    // ★IIIII87 反演重放窗口仪·通用槽头捕获（缺省零开销；i87Cap 七带版的全槽推广）：
    //   槽末态=(store 八通道+帧 / gs / chests) 在 reseed 前直递 —— probe 端按目标
    //   槽名捕快照后以 .swAbort 停管。真值基座=dump N-1（同 slot-end 口径）。
    {
      const cap91 = (globalThis as { __swI91Cap?: (st: unknown, g: unknown, ch: unknown, name: string) => void }).__swI91Cap;
      if (cap91) cap91(ctx.store, ctxGs[0], ctx.world.chests, passes[i].name);
    }
    // ★进度窗开槽：单成员槽立即开窗；多成员槽由 wrapper 在内部 reseed 边界逐个
    // beginVan（RunPass 每 pass 头 Start(pass.Weight) 的对应位）；空壳槽整槽跳过。
    const subsNow = SLOT_VANILLA_PASSES[passes[i].name];
    if (subsNow === undefined) prog.enterSlot(passes[i].name, [passes[i].name]);
    else if (subsNow.length > 0) prog.enterSlot(passes[i].name, subsNow);
    // ★RunPass 种子重播（1456 WorldGenerator.cs:497：每个 GenPass 执行前
    //   Main.rand = new UnifiedRandom(_seed)，IL 实证）——槽头重播保证"每槽
    //   至少以新流开始"；槽内含多个原版 pass 的包装（vanillaCaves/vanillaBiomes/
    //   vanillaStructures/statuesChestsPass 等）另有内部各 pass 边界的 rng.reseed。
    ctx.rng.reseed(world.seed);
    // ★642:before-锚消费(终清理区段族:C# Insert(finalIndex-1)=Final Cleanup 前)
    {
      const grp = genPasses
        .filter((mp) => modAnchorSlot(mp).phase === 'before' && modAnchorSlot(mp).slot === passes[i].name)
        .sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || ((a as ModGenPass & { _reg?: number })._reg ?? 0) - ((b as ModGenPass & { _reg?: number })._reg ?? 0));
      for (const mp of grp) {
        ctx.rng.reseed(world.seed);
        prog?.beginVan(mp.name);
        try {
          (mp.fn as (st: unknown, r: unknown, g: unknown) => void)(ctx.store, ctx.rng, ctxGs[0]);
        } catch (err) {
          if (err instanceof RangeError) console.error(`[worldgen] mod pass ${mp.name} 栈溢出——跳过(优雅降级)`);
          else throw err;
        }
        if (cfg.onWorldPartial) cfg.onWorldPartial(world, i, mp.name);
      }
    }
    // ★642:替换语义——mod pass 声明 replace=本槽名 → 跳过 vanilla run 改跑 mod fn
    const replacePass = genPasses.find((mp) => mp.replace === passes[i].name);
    if (replacePass) {
      prog?.beginVan(replacePass.name);
      try {
        (replacePass.fn as (st: unknown, r: unknown, g: unknown) => void)(ctx.store, ctx.rng, ctxGs[0]);
      } catch (err) {
        if (err instanceof RangeError) console.error(`[worldgen] mod pass ${replacePass.name} 栈溢出——跳过(优雅降级)`);
        else throw err;
      }
      prog?.leaveSlot();
      if (cfg.onWorldPartial) cfg.onWorldPartial(world, i, replacePass.name);
      continue;
    }
    try {
      await passes[i].run(ctx, () => {});
    } catch (err) {
      // ★三百十六:栈溢出优雅降级(mod 生成 pass 摆的物块与原版帧循环交互曾致
      //  HalfBrickPass check2x2↔tileFrame 互递归溢出=整个世界生成失败;降级=
      //  该 pass 余段跳过(该区少量未帧化块,仅观感),世界照常完成+err 留痕)
      if (err instanceof RangeError) {
        console.error(`[worldgen] pass ${passes[i].name} 栈溢出——余段跳过(优雅降级):`, (err as Error)?.message?.slice(0, 80));
        continue;
      }
      // pass 级错误包一层名字——worker 端最小化栈只有 "Maximum call stack size
      // exceeded" 时无从定位（2026-08-18 用户报 21% 栈溢出）；重抛保原栈
      const wrapped = new Error(`[pass ${i + 1}/${passes.length} ${passes[i].name}] ${(err as Error)?.message ?? err}`);
      (wrapped as Error & { cause?: unknown }).cause = err;
      throw wrapped;
    } finally {
      // abort 路径也收账：开着的原版窗与声明余量都入账，防 overall 账面悬挂
      if (subsNow === undefined || subsNow.length > 0) prog.leaveSlot();
    }
    // 部分世界回调（生成期实时预览）：pass 完成即暴露，不等 finalize
    if (cfg.onWorldPartial) cfg.onWorldPartial(world, i, passes[i].name);
    // ★642:after-锚消费(本槽完成后跑锚定 mod pass;同锚按 order→注册序)
    {
      const grp = genPasses
        .filter((mp) => modAnchorSlot(mp).phase === 'after' && modAnchorSlot(mp).slot === passes[i].name)
        .sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || ((a as ModGenPass & { _reg?: number })._reg ?? 0) - ((b as ModGenPass & { _reg?: number })._reg ?? 0));
      for (const mp of grp) {
        ctx.rng.reseed(world.seed);
        prog?.beginVan(mp.name);
        try {
          (mp.fn as (st: unknown, r: unknown, g: unknown) => void)(ctx.store, ctx.rng, ctxGs[0]);
        } catch (err) {
          if (err instanceof RangeError) console.error(`[worldgen] mod pass ${mp.name} 栈溢出——跳过(优雅降级)`);
          else throw err;
        }
        prog?.leaveSlot();
        if (cfg.onWorldPartial) cfg.onWorldPartial(world, i, mp.name);
      }
    }
  }

  ctx.prog?.beginTail();     // 附尾窗：finalize 帧净化/幻影活性清扫 + 墓园时钟 + 秘种子终段 + 残片兜底
  finalize(ctx);
  // ★IIIII16：night of the living dead 初始态（ResetTempsToDayTime WorldFile.cs:1019-1024
  //   ——首存复位 dayTime=false/bloodMoon=true/time=1.0/moonPhase=0；tile 面（遍地墓园）
  //   在 potPass 槽 graveyardSeedGate 已有，此处只补时钟初始态）
  applyGraveyardInitialClockState(world);
  // ★IIIII110b：vampire/randomSpawn 两臂自本尾段【归位】——vanilla vampire 臂在
  //   FinalCleanup pass 体 cs:22659-22662、randomSpawn 臂在 FinalizeSecretSeeds
  //   内 cs:655-658（两臂同核共宿 randomizeWorldSpawnCore/doAdditional…Core）。
  //   IIII41 期挂尾的前提（SpawnPoint 写回内嵌 finalize 尾、重掷会被覆盖）自
  //   SpawnPoint 归位独立管线槽「出生点」后失效；尾挂时点晚于 #105 dump，
  //   火把环整个落在快照后（mch 链唯一红）→ 现按原版位执行：
  //   vampire 臂=finalCleanupPass beforeShimmer 钩头（cs:22659，Finish* 族之后、
  //   FinalizeSecretSeeds 之前）；randomSpawn 臂=finalizeSecretSeedDoEnds 体内
  //   cs:655-658 原位。旗关零掷 ⇒ 普通种子对金标链零扰动。
  // ★TTTTTTT（2026-08-26）：FinalSeedCleanup 移位——1457 WorldGen.cs:22666
  //   `SecretSeed.FinalizeSecretSeeds()` 实际在 FinalCleanup pass 体【内】
  //   （ShimmerCleanUp cs:22639 之前），曾挂此处（finalize 之后）时点晚于 dump
  //   #105 快照位 → mile8 槽 57 把静态化差全记在 #105。现经 finalCleanupPass
  //   的 opts.beforeShimmer 钩子在原版位执行（hfIs1457 门同前；1456 口径无此扫，
  //   双态文件不受扰）。
  // ★终扫(finalize 之后):曾因 finalize 幽灵净化把"flags=0 但 type 残留"的多格
  // 物体清成 0、在清扫 pass 之后【再造残片】而设兜底(2026-08-13 缺位断言实锤:
  // 生成后 pot 残片 1 处)。★幽灵保域后净化已删,残片主源消失,但清扫对活性格
  // 的残片判定(findFragments 活性格候选门)仍幂等且廉价,此处保留兜底。
  runMultitileFragmentSweepPass(ctx.store);
  // ★IIII102c：出口稠密化——生成全程 sink 稀疏（洞=null 镜像 Main.chest）,此处剥离
  // 洞保留槽序的活箱坐标序列（与 .wld chests 段同构;运行期/存档面零感知）。
  {
    const d = densifyChests(world.chests as never) as never;
    (world.chests as unknown[]).length = 0;
    for (const c of d as unknown[]) (world.chests as unknown[]).push(c);
  }
  for (const chest of world.chests) chest.naturalSupply = true;
  ctx.prog?.finish();
  onProgress?.('完成', 1);
  return world;
}

// ---------- 原版管线 pass(阶段 1-2 移植) ----------
import { newGenState, type GenState } from './vanilla/GenState';
import { densify as densifyChests } from './ChestRegistry';   // ★IIII102c 出口稠密化
import { flipGenSolid, resetGenSolid, snapshotGenSolid, vanGenSolidType, vanSolidOrSloped } from './vanilla/GenSolid';
// ★IIII191：SpreadingGrass remix 臂⑥ QuickWater(-2) 一次性实例（runExtraLiquidAddBubbleBlocks 同款接线）
import { LiquidSim } from '../liquid/LiquidSim';
import { setBoulderSolidity } from './vanilla/TrapsPass';
import { engineRegisterWallHouse, engineResetSignState } from './vanilla/FinalCleanupPass';   // ★IIIII221 CheckSign 引擎状态/签字牌钩; ★IIIII101d wallHouse 表注册
import { parseSeedChain, type SeedFlags } from './SeedEasterEggs';
import { runTerrainPass } from './vanilla/TerrainPass';
import { runRocksAndClayPass, runCavesPass } from './vanilla/CavesPass';
import { runOceanSandPass, runBeachesPass, runBeachDecorPass } from './vanilla/BeachPass';
import { runIceBiomePass, runSlushPass } from './vanilla/IceBiomePass';
import { runWebsPass as runVanillaWebsPass } from './vanilla/WebsPass';
import { runUnderworldPass, underworldAshGrassTrees, generateUnderworldStartingMound } from './vanilla/UnderworldPass';
import { runGrassPass } from './vanilla/GrassPass';
import { runJunglePass } from './vanilla/JunglePass';
import { runMudCavesPass, spreadGrass } from './vanilla/Spread';
import { runDesertPass } from './vanilla/DesertPass';
import { runMushroomPass } from './vanilla/MushroomPass';
import { runMarbleGranitePass } from './vanilla/MarbleGranitePass';
import { runDunesPass } from './vanilla/DunesPass';
import { runShimmerPass } from './vanilla/ShimmerPass';
import { runMicroBiomesPass } from './vanilla/MicroBiomesPass';
import { runDirtToMudAndSiltPass } from './vanilla/DirtToMudPass';
import { runCleanupPass, runNoSurfaceFillTheTop } from './vanilla/CleanupPass';   // ★IIIII228 noSurface FillTheTop 支
import { runDirtRockWallRunnerPass } from './vanilla/DirtRockWallRunnerPass';
import { runSmoothWorldPass, runWaterfallLipPass, setKillTileGetGood, setKillTileTailFlags, killTile, squareTileFrame } from './vanilla/HalfBrickPass';
import { spawnIsAreaValidSpawn, spawnForceClearArea } from '../spawn/SpawnPlacement';   // ★IIIII226 noSurface 随机落点臂（Player.Spawn_* 移植面）
import { runShiniesPass, runGemsPass } from './vanilla/ShiniesPass';
import { runGemCavesPass, runExposedGemsIcePass, runExposedGemsUndergroundPass, runGemTreesPass } from './vanilla/GemPasses';
import { runCaveWallsPass, runCaveWallVarietyPass, runJungleMudWallsPass } from './vanilla/CaveWallsPass';
import { runOasisPass } from './vanilla/OasisPass';
import { runCactusPalmTreesAndCoralPass } from './vanilla/StructuresPass';
import { runTileCleanupPass } from './vanilla/TileCleanupPass';
import { runBrokenTrapCleanupPass } from './vanilla/BrokenTrapCleanupPass';
import { runFinalCleanupPass, genSquareTileFrame } from './vanilla/FinalCleanupPass';
import { solidTile as solidTileFC } from './vanilla/FinalCleanupPass';   // ★IIIII214b remix 出生 relocation 消费（WorldGen.SolidTile cs:70650 口径）
// ★IIIII101e：FinishDrunkGen import 随调用位迁至 vanilla/FinalCleanupPass.ts（cs:22630 体位接线）
// IIIII16 秘种子生成终结面（Do* 族九旗标；接线点见下方各 ★IIIII16 注）
import {
  doDigExtraHoles, doSurfaceIsMushroomsEarly, pumpkinSeasonArm,
  finalizeSecretSeedDoEnds, applyGraveyardInitialClockState,
  doRoundLandMasses, doExtraLiquidAddLiquid,
  convertSingleCell,
  // ★IIIII41-T3①：vampire/randomSpawn 共宿核心（avoid 表四支补全在彼处）
  randomizeWorldSpawnCore, doAdditionalChangesAroundSpawnCore,
} from './vanilla/SecretSeedDoEndsPass';
import { runMultitileFragmentSweepPass } from './vanilla/MultitileFragmentSweep';
import { runMossAndMossCavesPass } from './vanilla/MossPass';
import { runGrassWallPass } from './vanilla/GrassWallPass';
import { starterNpcsPass } from './vanilla/StarterNPCsPass';
import { runMountCavesPass, runMountainCavesPass } from './vanilla/MountCavesPass';
import { runWavyCavesPass } from './vanilla/WavyCavesPass';
import { runTreePass, randomizeTreeStyle, randomizeCaveBackgrounds, growAshTree } from './vanilla/TreePass';
import { runLakesPass } from './vanilla/LakesPass';
import { runPotsPass } from './vanilla/PotsPass';
import { runBoulderPileSection } from './vanilla/PilesPass';
import { runTeleporterPass } from './vanilla/TeleporterPass';
import { runGravitatingSandPass } from './vanilla/GravitatingSandPass';
import { runTrapsPass } from './vanilla/TrapsPass';
import { runFloatingIslandsPass, runLifeCrystalsPass, runPyramidPass, runWetJunglePass, runAlchemyHerbsPass } from './vanilla/StructuresPass';
import {
  runSurfaceOreAndStonePass, runFallenLogsPass, runExtraLiquidAddBubbleBlocks, runDyePlantsPass, runVinesPass,
  runFlowersPass, runMushroomsPass, runLongMossPass, runLilypadsPass,
  runGrassPlantsPass, runGlowingMushroomPlantsPass,
  runSunflowersPart2Pass, runJunglePlantsPart2Pass,
  placeSunflower,   // ★IIII191：SpreadingGrass remix 臂④ PlaceTile(27) 复用
} from './vanilla/SurfaceDecorPasses';
import { WALL_HOUSE } from '../Housing';   // ★IIIII101d：Main.wallHouse 全表（SpawnOnPlayer 搜索支注册用）★BJ204 单源（曾经 SurfaceDecorPasses 中转）
import { runLivingTreesPass, runLivingTreeWallsPass } from './vanilla/LivingTreePass';
import { runBeehivePass, runSpiderNestPass, runWebsInSpiderCavesPass, runBeeLarvaPass } from './vanilla/HiveSpiderPass';
import { runPilesPass } from './vanilla/PilesPass';
import { runRemoveSurfaceWaterAboveSandPass, runFragileIcePass } from './vanilla/WaterIcePasses';
import { tileRunner } from './vanilla/TileRunner';
import { runDungeonPass } from './vanilla/DungeonPass';
import { runDualDungeonsDitherSnakePass } from './vanilla/DitherSnakePass'; // ★IIIII88 双地牢蛇槽
import { dualDungeonState } from './vanilla/DungeonStyles1457';   // ★IIIII88 双地牢共享态（Reset/Dunes 头装配）
import { runTemplePass, runTemplePart2Pass, runLihzahrdAltarPass } from './vanilla/TemplePass';
import { runIslandHousePass } from './vanilla/IslandHousePass';
import { runHellFortPass, hfIs1457 } from './vanilla/HellFortPass';
import { runBuriedChestsPass, runUnderworldChestsPass, runSurfaceChestsPass, runWaterChestsPass } from './vanilla/BuriedChestsPass';
import { runStatuesPass } from './vanilla/StatuesPass';
import { runJungleShrinePass, runJungleChestsPass } from './vanilla/JungleShrinePass';
import { runCaveHousesPass, rollHouseChestCounts } from './vanilla/CaveHousePass';
import { runOceanCavesPass, runUnderwaterChestsPass } from './vanilla/OceanCavesPass';
import { runHellforgesPass } from './vanilla/HellforgesPass';
import { runCorruptionPass, runAltarsPass } from './vanilla/CorruptionPass';
import { runSandPatchesPass, runTunnelsPass, runDirtWallBgPass, runSmallHolesPass } from './vanilla/MissingCavesPass';
import { settleWorldLiquids, finalGenMergeScan } from '../liquid/settle';
import vanillaJson from '../../../public/sprites/vanilla.json';
import { runUndergroundJungleTreesPass } from './vanilla/UndergroundJungleTreesPass';
import { runQuickCleanupPass } from './vanilla/QuickCleanupPass';
// ★UUUUUU（2026-08-23）：not the bees 两大全域转化（六槽头 + FinalCleanup 尾）
import { runNotTheBees } from './vanilla/NotTheBeesPass';
// ★IIIII44：skyblock 加型生成器本体 + deny 族门谓词（Skyblock 类 cs:3029-3250）
import {
  runSkyblockPass, sbDenyAll, sbDenySome, sbDenyFloatingIslands,
} from './vanilla/SkyblockPass';
// ★IIIII44 组合臂：extraLivingTrees 附岛树（GSB 尾 cs:23000-23007 只掷坐标）
import { growLivingTree } from './vanilla/LivingTreePass';
import type { ChestSink } from './vanilla/BuriedChestsPass';
// ★1457 对齐档 2（2026-08-23）复线：finalSeedCleanup import 恢复（1457 FinalizeSecretSeeds
//   尾无条件终扫;KKKKKK 批曾撤,基准回 1457 后按 1457 WorldGen.cs:22666/:692 接回）。
import { finalSeedCleanup } from './vanilla/FinalSeedCleanupPass';
// ★IIIII106：i am error 终结端点（WorldGen.cs:1301，FinalizeSecretSeeds :671-674）
import { doErrorWorldFinish } from './vanilla/SecretSeedDoEndsPass';
import { doErrorWorldShuffleBlocks } from './vanilla/SecretSeedDoEndsPass';
// ★IIIII17：DoPortalGunInChests（WorldGen.cs:3004，FinalizeSecretSeeds #18 位）
import { doPortalGunInChests } from './vanilla/FinalSeedCleanupPass';
import { modWallKeyEntries } from '../../mods/walls';   // ★刀3-墙:gs.mods.wallIdByKey 装载(裸键=tileIdByKey 同构)

// 原版 pass 49 SettleLiquids：中途沉降（见 passes 数组注释）
// ★UUUUUU：oceanStrip 形参化——原版 cs:16221-16231 海洋带归水全扫只在 #49
//   SettleLiquids 有（#97 SettleLiquidsPart2 cs:21051 无此前导），且**时序在
//   NotTheBees()（cs:16237）之前**——曾打包在 settleWorldLiquids(oceanStrip=true)
//   内=NTB 蜜转化后被归水（左缘洞穴 18,022 格蜜→水定罪），现拆到本函数体内
//   NTB 调用位之前（普通种子该域无非水液体，先后序零差）。
// ★IIIII70b：export + 可选 gs 直注（反演重放仪 _iii76st 用——生产调用不传参，
//   行为逐位不变；hydrate 基座单跑本 pass 时 ctxGs 为空须喂捕获的 gs）
export async function liquidSettlePass({ world, rng, store, prog }: GenCtx, oceanStrip: boolean, gsOverride?: NonNullable<typeof ctxGs[0]>) {
  const gs = gsOverride ?? ctxGs[0];
  if (gs) {
    // ★IIIII44：#49 SettleLiquids（cs:16229）与 #97 SettleLiquidsPart2AndNotTheBees
    //   （cs:21426）同为 `!Skyblock.denyAllGeneration` 整门——天空盒世界两沉降槽全跳
    //   （NotTheBees() 自身 cs:25384 亦早退;x86 实证 slot49/98 掷数=基线零消耗）。
    if (sbDenyAll(gs.seedFlags)) return;
    if (oceanStrip) {
      // cs:16221-16231：oceanDepths（y ≤ (groundLevel+rockLevel)/2+40 且
      //   x<380 ∪ x>w-380）内液体>0 且类型≠水 → 归水（settle.ts 同源副本，
      //   禁区文件不改动；零掷骰）
      const st0 = world.store;
      const oceanLevel = (world.groundLevel + world.rockLevel) / 2 + 40;
      for (let x = 0; x < st0.w; x++) {
        if (x >= 380 && x <= st0.w - 380) continue;
        for (let y = 0; y < st0.h; y++) {
          if (y > oceanLevel) break;
          const i = y * st0.w + x;
          if (st0.liquid[i] > 0 && st0.liquidType[i] !== 1) st0.liquidType[i] = 1;
        }
      }
    }
    // ★IIIII101（waterpark）：cs:16242-16245——DoExtraLiquidAddLiquid 在 oceanDepths
    //   归水之后、NotTheBees() 之前（仅首沉降 pass 调用；二次沉降只有旗标文案位）
    if (oceanStrip && gs.seedFlags.extraLiquid) {
      doExtraLiquidAddLiquid(store, rng, gs);
    }
    // ★UUUUUU：NotTheBees() 槽头（SettleLiquids cs:16237 / SettleLiquidsPart2
    //   cs:21064——两沉降 pass 头、QuickWater 之前的首掷消费者位；本函数被
    //   「水体沉降」与「二次沉降」两槽复用，与原版两次调用位一一对应）
    if (gs.seedFlags.notTheBees && !gs.seedFlags.skyblock) runNotTheBees(store, rng, gs);
    // ★落水越 waterLine 转岩浆接线（Liquid.cs:177-190；WorldGen.ts:383 旧禁改
    //   已解除）：水线=TerrainPass 的 GenVars.waterLine；地牢豁免盒=
    //   CreatePotentialDungeonBounds(percentInMiddle=0.1,percentOnEdges=0.05) 的
    //   outerPotentialDungeonBounds 半图矩形（DungeonCrawler.cs:109；y 界=
    //   worldSurface+10 .. UnderworldLayer-10）——落点在盒内且水源墙∈wallDungeon
    //   才豁免。world 字段化后续尾沉降（worker 'gen'）同享
    world.genWaterLine = gs.waterLine;
    if ((gs.dungeonSide as number) === 0) {
      world.genDungeonExempt = null;
    } else {
      const edge = Math.floor(world.w * 0.05);
      const mid = Math.floor(world.w * 0.55);
      world.genDungeonExempt = gs.dungeonSide < 0
        ? { x0: edge, x1: Math.floor(world.w * 0.45), y0: Math.floor(gs.worldSurface) + 10, y1: (world.h - 200) - 10 }
        : { x0: mid, x1: world.w - edge, y0: Math.floor(gs.worldSurface) + 10, y1: (world.h - 200) - 10 };
      // ★IIIII210（ddual #99 定罪修复）：dual 世界豁免域按原版全形传递——
      //   ①界域=Liquid.cs:187 InAnyPotentialDungeonBounds（**各座** outer bounds
      //   并集,DungeonUtils.cs:2136-2147;dual=2 盒;potentialBounds 由 Dunes 头
      //   refreshDualPotentialBounds 装配,半开 [l,r)×[t,b) 与单盒同式）；
      //   ②墙支=IsConsideredDungeonWall(tile.wall, allDungeons:true)（DU.cs:1929-1950
      //   ＝Main.wallDungeon 基线∪各座 isDungeonWall）——wallProtection 并集表
      //   （IIIII179 建,Cavinator 同源消费,vanilla wall id 索引）直传。旧版只传
      //   gs.dungeonSide 一座盒+基线墙集 ⇒ 丛林座域（205 等 biome 墙）落水越
      //   waterLine 被误转岩浆、原版回水（x86 L|751|831 b=0 实证）＝#99 全域
      //   ±1..±6 池差+8 罐 kill 集差根因。非 dual 两字段不置=旧语义逐位不变。
      if (dualDungeonState.enabled && dualDungeonState.wallProtection && dualDungeonState.potentialBounds.length > 0) {
        world.genDungeonExempt.walls = dualDungeonState.wallProtection;
        world.genDungeonExempt.boxes = dualDungeonState.potentialBounds.map((b) => ({ x0: b.l, y0: b.t, x1: b.r, y1: b.b }));
      }
    }
    // ★IIIII58：REMIX 落水分型带（Liquid.cs:182-185）——仅供 gen 模式沉降与
    // Underworld pass 内 QuickWater 消费；非 remix 恒 null（走 waterLine 规则）
    world.genRemixWater = !!gs.seedFlags.remix
      ? {
          lavaLine: gs.lavaLine,
          rockLevel: gs.rockLevel,
          oceanLevel: (gs.worldSurface + gs.rockLevel) / 2 + 40, // WorldGen.oceanLevel cs:4364
        }
      : null;
  }
  // ★进度：settle 收敛比例 0..1 直通当前窗 Value（settle.ts 的 ≥32ms yield 正是
  //   为让进度消息流出而保留——此前 #49/#97 槽位三参恒 undefined 等于白留）
  // ★IIIII176：QuickWater(3) 头臂补全（Liquid.cs:74/105 tilesIgnoreWater(true)）——
  //   SettleLiquids 段首巨石族/546 翻非实心（沉降窗口内语义），尾臂（↓ setBoulder-
  //   Solidity(true)+[546] 括弧收尾）SSSSSS 已建。与 UnderworldPass 同一机制族
  //   （truckstop #034 定谳：QuickWater 括弧是巨石族 tileSolid 的真实时间线）。
  flipGenSolid([379], true);
  setBoulderSolidity(false);
  flipGenSolid([546], false);
  await settleWorldLiquids(world, 'gen', prog ? (p) => prog.set(p) : undefined, rng, false);   // ★判别期还原
  // ★SSSSSS：QuickWater 尾 tilesIgnoreWater(false) → SetBoulderSolidity(true)
  //   （Liquid.cs:74/141——巨石九族沉降毕回实心；noTraps 的 cs:111/141 条件支与
  //   tilesIgnoreWater 语义重合,冗余）。Piles 巨石段尾的 false 由此还原——普通种子
  //   484 亦被还原（GenSolid 旧时间线注记「484 恒非实心到结束」漏计本路径,四链
  //   回归实证无读者不受扰）。
  setBoulderSolidity(true);
  flipGenSolid([546], true);
  // ★IIIII183（waterpark #53 +2 无主掷定谳）：SettleLiquids 尾 worldGenTilesIgnoreWater
  //   (ignoreSolids:false)（1456 cs:16328 / rig 16329；#97 二次沉降尾 cs:21601 同臂）——
  //   门 10/活树叶 192/活木 191/荧光菇块 190 沉降毕翻回实心。此臂在 pass 级
  //   `!denyAll` 门内、**无 extraLiquid 排除**——extraLiquid(waterpark) 世界沙上清水
  //   整 pass 早退（cs:16310 头门）跳过其内冗余的 16324 `tileSolid[192]=true` 后，
  //   本臂是 SmoothWorld(#53) 期叶块实心的唯一来源。曾整缺 ⇒ JS 叶区 SolidTile 全差
  //   （x86 三路 T62/悬顶 HANG 门在叶格进场,JS 零动作）= +2 相移诞生格 (3603,172)
  //   与首杀集分歧 (3603,752) 的根因；门级钩 x86 HT/SV 对拍 /tmp/iii183-out 实证。
  //   ★头臂 cs:16277 worldGenTilesIgnoreWater(true)（沉降窗内 10/191/190/192 非实心）
  //   仍未建模（LiquidSim.ts:18 备案「无对应系统」）——16 链 #49 liq 通道全绿实证
  //   沉降结果无读者,登记债不属本刀（加臂会改沉降引擎流动语义,16 链绿带面回归风险）。
  flipGenSolid([10, 192, 191, 190], true);
  // ★pass 尾 tileSolid 翻转（cs:16292 `Main.tileSolid[484] = false`）——DesertBiome
  //   头（cs:12537）已翻过,原版冗余重放,接线仅为时间线存档。★IIIII176 勘误：旧注
  //   「484 生成期恒非实心」不成立——QuickWater 首尾括弧（Underworld cs:13800 /
  //   本段 cs:16252）在 DesertBiome 之后反复把巨石族翻回实心（truckstop #034 实证）。
  flipGenSolid([484], false);
}

/** 种子等价对账钩子（terrain oracle）：只跑 Reset 掷骰 + Terrain pass，
 *  返回 GenState 与逐列地表（trunc(num3)），供与 C# 参考实现逐列比对 */
export function runResetAndTerrain(cfg: { width: number; height: number; seedText: string; evil?: -1 | 0 | 1; seedFlags?: SeedFlags }): {
  gs: GenState; surface: Int32Array; seed: number; world: World; rng: RNG; ctx: GenCtx;
} {
  const seed = translateSeed(cfg.seedText);
  const world = new World(cfg.width, cfg.height, seed);
  world.seedFlags = cfg.seedFlags ?? parseSeedChain(cfg.seedText).flags;
  const rng = new RNG(seed);
  const ctx: GenCtx = {
    world, store: world.store, rng,
    surface: new Float32Array(cfg.width),
    cfg: { ...cfg, evil: cfg.evil ?? -1 },
  };
  vanillaTerrain(ctx);
  const out = new Int32Array(cfg.width);
  for (let x = 0; x < cfg.width; x++) out[x] = ctx.surface[x];
  // rng 必须回传重播后的活对象（terrain 前已重绑 ctx.rng，链式对账续用同一条流）
  return { gs: ctxGs[0]!, surface: out, seed, world, rng: ctx.rng, ctx };
}

function vanillaTerrain(ctx: GenCtx) {
  const { store, world, surface, cfg, prog } = ctx;
  let rng = ctx.rng;
  prog?.beginVan('Reset');   // ▶Reset 段（权重窗内掷骰+状态装配；无 Message 设点→显示沿用）
  const gs = newGenState(store.w, store.h);
  // 世界种子 int——DesertHive 的 FastRandom(seed).WithModifier(57005) 主种子
  // （DesertHive.cs:253，与 genRand 完全独立的第二条随机流）
  gs.seed = translateSeed(cfg.seedText);
  // 彩蛋种子旗标——特殊种子 pass 分支消费（GemPasses 等）；cfg.seedFlags 直注优先
  // （S0-1 解耦），缺省回退 seedText 派生。金标种子 flags 恒空集 → 掷骰流位置不受影响
  gs.seedFlags = cfg.seedFlags ?? parseSeedChain(cfg.seedText).flags;
  // ★IIII67b：KillTile 内 getGoodWorld 灰烬崩塌级联旗标（1457 cs:64251 / 1458 cs:64259）
  //   ——世界级 Main.getGoodWorld，作用于生成期一切 KillTile 调用方（Smooth/Waterfalls/
  //   TileCleanup/陷阱等），经本 setter 广播给共享 killTile 引擎，等价 vanilla 全局数组读。
  setKillTileGetGood(!!gs.seedFlags.getGoodWorld);
  // ★IIIII187：KillTile 尾冰族灌水臂（cs:64439-41）的 remix/drunkenWorld 腿同点注入
  setKillTileTailFlags(!!gs.seedFlags.remix, !!gs.seedFlags.drunkWorld);
  // ===== Reset 掷骰（1456 WorldGen.generateWorld cs:11159-11472 逐行 1:1）=====
  // 原版在 AddPasses 循环之前按此固定顺序消耗 Main.rand（种子等价的流位置契约）。
  // 天气/背景/月亮等值我们未消费——照掷照弃，只保留 GenState 下游字段。
  const W = store.w;
  const H = store.h;
  // ① jungleHut（cs:11182 Next(5)，cs:11333-11352 映射 0-4→119/120/158/175/45）
  //    JungleShrinePass 复用本值（曾照掷照弃致 pass 内重掷、流位+样式双偏）
  gs.jungleHut = rng.nextInt(5);
  // ② crimsonLeft（cs:11235-11250）——Next(2)==0→false / 非0→true。
  //    ★IIIII14：普通世界无消费者（照掷即可），drunk 双邪恶的半侧分配键——落盘 gs
  //    （CorruptionAndCrimson cs:14031/14370 半侧锁 + 祭坛/珠/祭坛清理 style 半侧规则消费）
  gs.crimsonLeft = rng.nextInt(2) !== 0;
  // ③ RandomizeWeather（cs:7736-7746）：numClouds + 风速 do-while
  //   ★IIIII41-T3③：numClouds 从"照掷照弃"改落 gs（MoreLightning 世界面 DoRainsForAYear
  //   的 ChangeRain 分支键需要它；普通种子不读取，金标流零扰动）。
  const resetNumClouds = rng.nextIntRange(10, 200);
  let resetWind = 0;
  for (;;) {
    const wf = rng.next();              // NextFloat = (float)NextDouble（1 次采样）
    const windSign = rng.nextIntRange(0, 2) === 0 ? -1 : 1;   // Next(2)*2-1（符号掷）
    if (wf !== 0) {                     // ×0.35×(±1) 非零 ⇔ wf≠0（骰序/终止谓词不变）
      resetWind = wf * 0.35 * windSign;
      break;
    }
  }
  void resetNumClouds;
  // ★IIIII41-T3③ moreLightning/noLightning 世界生成期消费点＝DoRainsForAYear（WorldGen.cs:
  //   1878-1892 ← GenerateWorld Reset 段 :11261-11265， rainsForAYea 种子门内；位置=③
  //   RandomizeWeather 之后、④地狱箱洗牌之前）。初始天气面：
  //     rainTime=1892160000/raining=true；
  //     moreLightningSeed 支：numClouds=200 → ChangeRain(instant,1f)（override 不掷）→
  //       cloudAlpha=0.9 → windSpeedTarget=±0.8×**genRand.Next(2)**（★唯一生成期掷点）；
  //     非雷支：ChangeRain(instant)——按当时 numClouds 分支掷强度（Next(3)/Next(40..91)
  //       系），cloudAlpha=maxRaining，随后 numClouds=200。
  //   noLightning 无本段消费（其世界面仅存档位 WF57:1433-1434 布尔；WldParser.ts:399-400
  //   已读；运行时面 SpawnStormLightning（:72438 门，src/world/StormLightningSpawner.ts）
  //   已接）。ChangeRain 的 cloudBGActive>=1 支在 Reset 时点不成立（Main 初始 -1），
  //   分支按纯 numClouds 走。
  if (gs.seedFlags.rainsForAYear) {
    const wv = world.weather;
    wv.raining = true;
    wv.rainTime = 1892160000;
    if (world.seedFlags?.moreLightning) {                        // cs:1882 Main.moreLightningSeed
      wv.numClouds = 200; wv.numCloudsTemp = 200;
      wv.maxRaining = 1;                                         // strengthOverride=1f
      wv.cloudAlpha = 0.9;                                       // cs:1889 直接覆写
      const sign = rng.nextInt(2) !== 0 ? 1 : -1;                // cs:1890 风向符号掷
      wv.windSpeedTarget = 0.8 * sign;
    } else {                                                     // cs:1893-1895 ChangeRain(instant)
      let val: number;
      if (resetNumClouds > 150) {
        val = (rng.nextInt(3) !== 0 ? rng.nextIntRange(40, 91) : rng.nextIntRange(20, 91)) * 0.01;
      } else if (resetNumClouds > 100) {
        val = (rng.nextInt(3) !== 0 ? rng.nextIntRange(20, 61) : rng.nextIntRange(10, 71)) * 0.01;
      } else {
        val = (rng.nextInt(3) !== 0 ? rng.nextIntRange(5, 31) : rng.nextIntRange(5, 41)) * 0.01;
      }
      wv.maxRaining = val;
      wv.cloudAlpha = val;                                       // instant → cloudAlpha=maxRaining
      wv.numClouds = 200; wv.numCloudsTemp = 200;                // cs:1894 在 ChangeRain 之后
      // 非雷支不改风——但 WeatherState ctor 的开局随机风（Main.cs:10801 域外噪声，
      // 本仓 ctor 用 Math.random 种子）须归位到本世界 ③ RandomizeWeather 已掷的终值
      // （vanilla 生成末态；骰值已耗，仅落盘照抄）。
      wv.windSpeedCurrent = wv.windSpeedTarget = resetWind;
    }
  }
  // ④ 地狱箱主件洗牌（cs:11262-11274）：Next(5..1) 逐个抽出 → gs.hellChestItems
  // ★IIIII166（2026-09-02）：remix 池换件补移植（cs:11273-11277）——vanilla 洗牌前
  //   `if (remixWorldGen) list = { 274, 220, 683, 218, 3019 }`（112 花火→683 邪恶三叉戟）。
  //   JS 曾恒用非 remix 池 → REMIX 地狱主件轮转第二件恒错（x86 w.wld 直读 UW#1
  //   (418,1052) 主件 683 vs JS 112 实锤；骰面零差（洗牌掷数同 5）故值流对拍不可见,
  //   唯箱内容可判——战利品内容级取证仪 tools/_iii166loot.test.ts 首例战果）。
  {
    const pool = gs.seedFlags.remix ? [274, 220, 683, 218, 3019] : [274, 220, 112, 218, 3019];
    const out: number[] = [];
    while (pool.length > 0) out.push(...pool.splice(rng.nextInt(pool.length), 1));
    gs.hellChestItems = out;
  }
  // ⑤⑥ slimeRainTime / cloudBGActive（cs:11277-11283，天气初值，未消费）
  rng.nextIntRange(86400 * 2, 86400 * 3);
  rng.nextIntRange(8640, 86400);
  // ⑦-⑩ 矿石替代对（cs:11286-11310）——Next(2)==0 用替代矿。
  // ★PPPPP（2026-08-22）矿石锁：原版铁/金两掷包在 `(!dontStarveWorldGen||drunkWorldGen)&&`
  //   之内（cs:11294-11298 铁 / cs:11305-11310 金）——Next(2) 在 if **内**，纯 Constant
  //   两掷不发生（RNG 流恒 -2 样本，下游全体移位；.wld 头铁证=CONST worldId 抽取位
  //   t=16 而普通种子 t=18，RECON-CONST）。铜/银两掷无条件（cs:11289/11300）。
  const constOreLock = !!gs.seedFlags.theConstant && !gs.seedFlags.drunkWorld;
  gs.oreTiers = {
    copper: rng.nextIntRange(0, 2) === 0 ? TILE_BY_KEY['ore_tin']! : TILE_BY_KEY['ore_copper']!,
    iron: !constOreLock && rng.nextIntRange(0, 2) === 0 ? TILE_BY_KEY['ore_lead']! : TILE_BY_KEY['ore_iron']!,
    silver: rng.nextIntRange(0, 2) === 0 ? TILE_BY_KEY['ore_tungsten']! : TILE_BY_KEY['ore_silver']!,
    gold: !constOreLock && rng.nextIntRange(0, 2) === 0 ? TILE_BY_KEY['ore_platinum']! : TILE_BY_KEY['ore_gold']!,
  };
  // SavedOreTiers 肉前四档（cs:11294-11320）：tile id 记原版 sheet（7/6/9/8 与 166-169）
  const vanillaSheetOf = (t: number) => TILE_DEFS[t]?.vanilla?.sheet ?? -1;
  world.oreTiersPH = {
    copper: vanillaSheetOf(gs.oreTiers.copper),
    iron: vanillaSheetOf(gs.oreTiers.iron),
    silver: vanillaSheetOf(gs.oreTiers.silver),
    gold: vanillaSheetOf(gs.oreTiers.gold),
  };
  // ★IIII71b：重置期终值快照（SavedOreTiers.* 与 GenVars.*Bar 同语义——此后
  // **不再被改写**）。DRUNK 的 ShiniesPass 带内翻转只改「动态面」gs.oreTiers
  // （≡GenVars.copper 等，cs:13262 起逐带覆写）；cs 面两套变量并存：
  // OrePatch(cs:10601) 读 SavedOreTiers.Copper、AddBuriedChest 锭族(cs:36789)/
  // 银弹支(cs:37634)/MiningExplosivesBiome bar 族(MiningExplosivesBiome.cs:36-40)
  // 全部走重置期值。此前 JS 单变量承载 ⇒ DRUNK 世界翻带后上述消费点集体错矿种
  // (#74 Surface_Ore_and_Stone T7>166×71 实锤)。普通世界翻转恒不发生，快照与
  // 动态值恒等（七链零行为差）。锭 item id 与 GenVars.*Bar 重置终值同源：
  // copper=7→20/166→703、iron=6→22/167→704、silver=9→21/168→705、gold=8→19/169→706。
  const isAlt = (t: number, altKey: string): boolean => TILE_DEFS[t]?.key === altKey;
  gs.savedOreTiers = { ...gs.oreTiers };
  gs.savedOreBars = {
    copper: isAlt(gs.oreTiers.copper, 'ore_tin') ? 703 : 20,
    iron: isAlt(gs.oreTiers.iron, 'ore_lead') ? 704 : 22,
    silver: isAlt(gs.oreTiers.silver, 'ore_tungsten') ? 705 : 21,
    gold: isAlt(gs.oreTiers.gold, 'ore_platinum') ? 706 : 19,
  };

  // ⑪ crimson（cs:11321）+ UI 覆盖（骰照掷仅覆盖结果，cs:11326-11332）
  gs.crimson = rng.nextIntRange(0, 2) === 0;
  if (cfg.evil === 0) gs.crimson = false;
  else if (cfg.evil === 1) gs.crimson = true;
  world.crimson = gs.crimson;
  // ⑫ WorldId（cs:11354）——Next(int.MaxValue) 单次采样，未消费
  // ★SW-FX43（2026-09-12）：掷流位不变（同调用同序,零流扰动）,掷值落 gs——
  // vanilla WorldGen.cs:11364 `Main.ActiveWorldFileData.WorldId = genRand.Next(int.MaxValue)`
  // （自建世界 worldId=该掷值,finalize 写 world.worldId 随档;导出 footer 同值硬校验）
  gs.worldId = rng.nextIntRange(0, 2147483647);
  // ⑬ RandomizeTreeStyle（cs:8082）——树冠样式与边界
  const ts = randomizeTreeStyle(rng, W);
  gs.treeX = ts.treeX;
  gs.treeStyle = ts.treeStyle;
  // ⑭ RandomizeCaveBackgrounds（cs:8157-8210，尺寸分支 2/3/4 段——多尺寸化 2026-08-16）
  //    掷 caveBackX 边界 + 互异 caveBackStyle，值入 gs（.wld 头锚点可验）；掷骰序
  //    与 4200 既有链位级兼容（同序同计数：1 边界 + 2 样式 + retry 环）
  const cb = randomizeCaveBackgrounds(rng, W);
  gs.caveBackX = cb.caveBackX;
  gs.caveBackStyle = cb.caveBackStyle;
  // 尾部无条件 3 掷（cs:8211-8213：iceBackStyle/hellBackStyle/jungleBackStyle）——
  // 2026-08-12 审计发现整条 RNG 流自 Reset 起少 3 样本,后续世界形态整体平移
  gs.iceBackStyle = rng.nextInt(4);
  gs.hellBackStyle = rng.nextInt(3);
  gs.jungleBackStyle = rng.nextInt(2);
  // ⑮ RandomizeBackgrounds（cs:7913-7960，全部未消费照掷）
  {
    const rollForest = () => {
      let n = rng.nextInt(14);
      if ((n === 1 || n === 2) && rng.nextIntRange(0, 2) === 0) n = rng.nextInt(14);
      if (n === 0) n = rng.nextInt(14);
      if (n === 3 && rng.nextIntRange(0, 3) === 0) n = 31;
      if (n === 5 && rng.nextIntRange(0, 2) === 0) n = 51;
      if (n === 7 && rng.nextIntRange(0, 4) === 0) n = rng.nextIntRange(71, 74);
      return n;
    };
    const bg1 = rollForest();
    let bg2 = rollForest();
    while (bg2 === bg1) bg2 = rollForest();
    let bg3 = rollForest();
    while (bg3 === bg1 || bg3 === bg2) bg3 = rollForest();
    let bg4 = rollForest();
    while (bg4 === bg1 || bg4 === bg2 || bg4 === bg3) bg4 = rollForest();
    { // Corruption 背景：Next(6)；==5 时 Next(2) 定 51/52
      const n = rng.nextInt(6);
      if (n === 5) rng.nextIntRange(0, 2);
    }
    rng.nextInt(7);                                        // setBG(2, jungle)
    const snowBG = rng.nextInt(9);
    // ★真 exe（ilspycmd 2026-08-13）：命中时共消费**两个** Next(2)——外层判定 1 +
    // 内层 21/22（31/32、41/42）选择 1。曾只补一掷 → 每次命中少吞 1 掷（最多 3、
    // 是否命中随种子）→ Reset 尾部流错位 → dungeonLocation/terrain 全漂移
    if (snowBG === 2 && rng.nextIntRange(0, 2) === 0) rng.nextIntRange(0, 2);
    if (snowBG === 3 && rng.nextIntRange(0, 2) === 0) rng.nextIntRange(0, 2);
    if (snowBG === 4 && rng.nextIntRange(0, 2) === 0) rng.nextIntRange(0, 2);
    rng.nextInt(6);                                        // setBG(4, hallow)
    rng.nextInt(7);                                        // setBG(5, crimson)
    { // Desert 背景：Next(6)；==5 时 Next(5)
      const n = rng.nextInt(6);
      if (n === 5) rng.nextInt(5);
    }
    rng.nextInt(8);                                        // setBG(7, ice)
    rng.nextInt(5);                                        // setBG(8, mushroom)
    rng.nextInt(3);                                        // setBG(9, underworld)
  }
  // ⑯ RandomizeMoonState（cs:7748 → 调用点 cs:11357，guaranteeNewStyle=false）
  //    ——单次 Next(9) 赋 Main.moonType（wld 头锚点；曾掷而未存致 moon 恒 0）
  world.moonType = rng.nextInt(9);
  // （TreeTops.CopyExistingWorldInfoForWorldGeneration / SetupDungeonGenVars：零掷骰）
  // ⑰ dungeonSide（cs:11360）：Next(2)==0 → Left(我们 -1)
  gs.dungeonSide = rng.nextIntRange(0, 2) === 0 ? -1 : 1;
  // ⑱ 丛林（1458 cs:11373-11403）：与地牢异侧。★IIIII48 REMIX 勘误——remix 世界
  //    先于十周年分支：Next(20,35)（cs:11376-11384），非 remix 才走 Next(15,30)/
  //    十周年 Next(25,35)。此前只移植了十周年支 → remix 丛林起点带错位（mile8
    //    #017 泥域 ±13 万格对调的根因）。掷耗两侧均 1 次，流位不受影响。
  {
    const sfT = !!gs.seedFlags?.tenthAnniversary, sfR = !!gs.seedFlags?.remix;
    const jMin = sfR ? 20 : sfT ? 25 : 15;
    const jMax = sfR ? 35 : sfT ? 35 : 30;
    if (gs.dungeonSide === -1) {
      gs.jungleX = Math.trunc(W * (1 - rng.nextIntRange(jMin, jMax) * 0.01));
    } else {
      gs.jungleX = Math.trunc(W * (rng.nextIntRange(jMin, jMax) * 0.01));
    }
  }
  world.jungleX = gs.jungleX;
  // ⑲ 地牢侧锚点 num7（cs:11394-11416）：Next(w) 拒绝采样到地牢侧 15% 区间
  //    ★IIIII14（cs:11407-11414 + cs:11425-11432）：drunk 在采样**前翻面**、采样后翻回
  //    ——净效应=side 恢复原值，但 num7（雪原带中心）落到与普通世界相反的一侧
  //    （丛林同侧：wiki「丛林+雪原可能挤在同侧」 drunk 表现之一）。两道门
  //    `(!dontStarve||remix)` / `(!dontStarve||tenth)`——theConstant 未实装世界恒 true。
  //    remix/tenth 组合域照序转录（JS 该二旗在世时也按字面门生效）。
  let dX = rng.nextInt(W);
  if (gs.seedFlags.drunkWorld && (!gs.seedFlags.theConstant || gs.seedFlags.remix)) {
    gs.dungeonSide = (gs.dungeonSide === -1 ? 1 : -1);
  }
  const dLo = W * (gs.dungeonSide === 1 ? 0.60 : 0.25);
  const dHi = W * (gs.dungeonSide === 1 ? 0.75 : 0.40);
  while (dX < dLo || dX > dHi) dX = rng.nextInt(W);
  if (gs.seedFlags.drunkWorld && (!gs.seedFlags.theConstant || gs.seedFlags.tenthAnniversary)) {
    gs.dungeonSide = (gs.dungeonSide === -1 ? 1 : -1);
  }
  gs.dungeonX = dX;
  // ⑳ 雪原（cs:11425-11440）：锚点两侧独立扩展（num9 = w/4200，小世界恰 1.0）
  const num9 = W / 4200;
  const snowHalf = () => rng.nextIntRange(50, 90)
    + Math.trunc(rng.nextIntRange(20, 40) * num9)
    + Math.trunc(rng.nextIntRange(20, 40) * num9);
  const snowL = snowHalf(), snowR = snowHalf();
  gs.snowOriginLeft = Math.max(0, dX - snowL);
  gs.snowOriginRight = Math.min(W, dX + snowR);
  // ㉑㉒ 海滩（cs:11445-11459）：Next(300,340)（center 320±range 20）+ 侧别加宽
  // ★SSS-CELEB（1458 cs:11450-11452/11463-11465）：tenth&&!remix 恒取最大滩宽
  //   leftBeachEnd=center+range(340)/rightBeachStart=w-(center+range)——重掷被覆写
  //   不额外消耗掷骰（先掷后改，掷骰次数不变）
  {
    const sfT = !!gs.seedFlags?.tenthAnniversary, sfR = !!gs.seedFlags?.remix;
    const celbMaxBeach = sfT && !sfR;
    gs.beachLeftEnd = rng.nextIntRange(300, 340) + (gs.dungeonSide === 1 ? 40 : 20);
    if (celbMaxBeach) gs.beachLeftEnd = 320 + 20 + (gs.dungeonSide === 1 ? 40 : 20);
    gs.beachRightStart = W - rng.nextIntRange(300, 340) - (gs.dungeonSide === -1 ? 40 : 20);
    if (celbMaxBeach) gs.beachRightStart = W - (320 + 20) - (gs.dungeonSide === -1 ? 40 : 20);
  }
  // ㉓ 地牢入口（cs:11461-11470）：地牢侧海滩内 15% 区间（dungeonBeachPadding=50）
  if (gs.dungeonSide === -1) {
    gs.dungeonLocation = rng.nextIntRange(gs.beachLeftEnd + 50, Math.trunc(W * 0.2));
  } else {
    gs.dungeonLocation = rng.nextIntRange(Math.trunc(W * 0.8), gs.beachRightStart - 50);
  }
  world.dungeonX = gs.dungeonLocation;
  // ★IIIII88 双地牢 Reset 分支（WorldGen.cs:11477-11494）：dualDungeons 启用时在
  //   dungeon#0 入口掷后追加第二套 genvars——① GenerateWorld_SetupDungeonGenVars(1)
  //  （零掷,列表追加）;② dungeonSide 翻面（`num2 != Left ? Left : Right`）;③ 同公式
  //  再掷一颗 dungeonLocation（对侧海滩内带）;④ outer/inner potential bounds 复位
  //  （真值在 Dunes pass 头 SetupDungeonGenVarVariables 里才 Create 出）;⑤
  //  GenVars.CurrentDungeon 回 0;⑥ DualDungeon_NormalizedDistanceSafeFromDither =
  //  1-0.075×maxTilesY/1200（DitherSnake 控制线边界带宽系数,dungeonDitherSnake/
  //  DungeonControlLine 共用）。dungeon#0 的 gs.* 面照旧（单地牢消费端不变）。
  dualDungeonState.enabled = !!gs.seedFlags?.dualDungeons;
  dualDungeonState.dungeons = [];
  dualDungeonState.normalizedDistanceSafeFromDither = 1;
  if (gs.seedFlags.dualDungeons) {
    const s1 = gs.dungeonSide === -1 ? 1 : -1;                       // cs:11484 翻面
    const loc1 = s1 === -1
      ? rng.nextIntRange(gs.beachLeftEnd + 50, Math.trunc(W * 0.2)) // cs:11485-11490
      : rng.nextIntRange(Math.trunc(W * 0.8), gs.beachRightStart - 50);
    dualDungeonState.dungeons.push(
      { side: gs.dungeonSide, location: gs.dungeonLocation, theme: -1, entA: -1, entB: -1, entSeed: -1 },
      { side: s1, location: loc1, theme: -1, entA: -1, entB: -1, entSeed: -1 },
    );
    // cs:11488-11490：num12=maxTilesY/1200（f64）
    dualDungeonState.normalizedDistanceSafeFromDither = 1.0 - 0.075 * (H / 1200.0);
  }
  // ===== Terrain pass（原版第一个注册 pass，cs:11526）=====
  // ★RunPass 重播（num4 悬案根因，2026-08-16 Tier B IL 探针裁决）：
  // 原版每个 GenPass 执行前 `Main.rand = new UnifiedRandom(_seed)`
  // （1456 WorldGenerator.cs:497；服务器 exe IL RunPass: newobj UnifiedRandom::
  // ctor(Int32) + stsfld Main::rand），而 GenBase._random => WorldGen.genRand =>
  // Main.rand（GenBase.cs:9 / WorldGen.cs:4391）→ TerrainPass 从 stream(seed)
  // 第 0 掷开始，与 Reset 期消费无关。此前把 Reset 流续进 terrain 是 rockLayer
  // Δrl≠0 全量分叉的根因（9293480 探针实测 num4init 464.808 vs 续流 385.648；
  // 重播后 7 种子逐列 4200/4200 与原版位级一致）。后续 pass 续用重播后的同一
  // 条流——与 caves-oracle 侧 r 重绑同构，JS↔oracle 检查点口径保持一致。
  rng = new RNG(gs.seed);
  ctx.rng = rng;
  prog?.beginVan('Terrain');
  runTerrainPass(store, rng, gs, 5, prog);
  // surface 数组给后续旧 pass(surfacePass 树木等)用:每列首个实心行
  for (let x = 0; x < store.w; x++) {
    for (let y = 0; y < store.h; y++) {
      if (store.flags[store.idx(x, y)]) { surface[x] = y; break; }
    }
  }
  ctxGs[0] = gs;
  // 世界级常量同步
  world.groundLevel = gs.worldSurface;
  world.rockLevel = gs.rockLevel;
  world.lavaLine = gs.lavaLine;
  // ===== 生成期 tileSolid 初值（generateWorld 尾 cs:11500 `Main.tileSolid[659]=false`）=====
  // 659 以太石块：Main.cs:9538 初值 true,生成期恒非实心（生成全程无还原点）——
  // 本仓 TILE_DEFS 仍 solid:true,须运行时翻转。清零保证多次 generateWorld 不残留。
  resetGenSolid();
  flipGenSolid([659], false);
}

// 原版 pass "Dunes"(cs:11540):沙丘塑造 + 金字塔候选(gs.pyramidSpots)
function vanillaDunes({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  rng.reseed(gs.seed); // ▶DunesAndPyramidLocations cs:11540（pass 头含地牢主题掷+入口三掷）
  runDunesPass(store, rng, gs);
}

// 原版 pass "Shimmer"(cs:15256):以太微光生物群系
function vanillaShimmer({ store, rng, world }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenyAll(gs.seedFlags)) return;                 // ★IIIII44 cs:15272
  if (gs.seedFlags.dualDungeons) {
    // ★IIIII78：Shimmer 在 :22692 十二禁表——dual 跳过但 shimmerX/Y 维持 Reset 值回填
    // （vanilla Disable 后 GenVars.shimmerPosition 无写入端）。
    world.shimmerX = gs.shimmerX;
    world.shimmerY = gs.shimmerY;
    return;
  }
  rng.reseed(gs.seed); // ▶Shimmer cs:15256（shell/pillars/open 是内部段，不中间重播）
  runShimmerPass(store, rng, gs);
  // GenVars.shimmerPosition 落到 World（中途沉降 pass 在 finalize 之前就需要它）
  world.shimmerX = gs.shimmerX;
  world.shimmerY = gs.shimmerY;
}

// 原版 pass "Surface Ore And Stone"(cs:18559) + "Fallen Logs And Water Features"(cs:18625)
function vanillaSurfaceOre({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:18579
  runSurfaceOreAndStonePass(store, rng, gs);
}
function vanillaFallenLogs({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenySome(gs.seedFlags)) return;         // ★IIIII44 cs:18645
  // ★IIIII189（cs:18647-18651）：extraLiquid(waterpark) bubble(379) 团块臂——
  //   倒木段前置、同一 fresh pass 流内消费（每槽头 reseed=vanilla RunPass 重播）。
  //   首差=「倒木水景」槽 (591,79) A/T/L/Lt 全通道（/tmp/iii185-out 首差 #75）。
  if (gs.seedFlags.extraLiquid && !gs.seedFlags.roundLandmasses) {
    runExtraLiquidAddBubbleBlocks(store, rng, gs);
  }
  runFallenLogsPass(store, rng, gs);
}

// 原版表面装饰子 pass 群（cs:20126/20338/20592/20744/20915/22131，见 SurfaceDecorPasses.ts）
function vanillaDyePlants({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:20146
  runDyePlantsPass(store, rng, gs);
}
function vanillaVines({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenySome(gs.seedFlags)) return;         // ★IIIII44 cs:20358
  runVinesPass(store, rng, gs);
}
function vanillaFlowers({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenySome(gs.seedFlags)) return;         // ★IIIII44 cs:20612
  runFlowersPass(store, rng, gs);
}
function vanillaMushrooms({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenySome(gs.seedFlags)) return;         // ★IIIII44 cs:20764
  runMushroomsPass(store, rng, gs);
}
function vanillaLongMoss({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenySome(gs.seedFlags)) return;         // ★IIIII44 cs:20935
  runLongMossPass(store, rng, gs);
}
function vanillaLilypads({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:22165
  runLilypadsPass(store, rng, gs);
}

// 原版 pass "Micro Biomes"(cs:21785):露营地标 + 炸药陷阱屋
function vanillaMicroBiomes({ store, rng, world }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  // chests sink:MahoganyTreeBiome 常春藤箱(cs:22070 AddBuriedChest)写入
  runMicroBiomesPass(store, rng, gs, world.chests);
}

function vanillaLakes({ store, rng }: GenCtx) {
  // Lakes(30)/Slush(31) 已按注册序并入 vanillaBiomes（Corruption(29) 后、Dungeon(32) 前）
  // ——本槽保留空壳防外部引用。
  void store; void rng;
  const gs = ctxGs[0];
  if (!gs) return;
}

function vanillaCaves({ store, rng, prog }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  // ★IIIII44：本束全部成员（OceanSand cs:11617 / SandPatches :11726 / Tunnels :11757
  //   / MountainCaves :11823 / DirtWallBackgrounds :11897 / RocksInDirt :11936 /
  //   DirtInRocks :11966 / Clay :11999 / SmallHoles :12048 / DirtLayer :12108 /
  //   RockLayer :12149 / SurfaceCaves :12205 / WavyCaves :12315）原版均
  //   `if (!Skyblock.denyAllGeneration …)` 整门——天空盒世界整束跳过
  //   （x86 实证 slot2..15 掷数全为基线零消耗、dump 冻结不变）。
  if (sbDenyAll(gs.seedFlags)) return;
  // 原版注册序（1456）：OceanSand(11603) → SandPatches(11712) → Tunnels(11743) →
  // MountainCaves(11809) → DirtWallBackgrounds(11883) → RocksInDirt/DirtInRocks/Clay
  // → SmallHoles(12034) → DirtLayer/RockLayer/Surface Caves（WavyCaves 12301 仅
  // 饥荒世界，普通世界零掷骰跳过）
  // ★每个都是独立 GenPass——RunPass 每 pass 前重播种子（WorldGenerator.cs:497）。
  // ★进度：每个 reseed 边界=RunPass 头 Start(pass.Weight) 对应位 → beginVan 开窗
  //   （声明表 13 成员中 RocksInDirt/DirtInRocks/Clay 与 Dirt/Rock/SurfaceCaves 的
  //   内部边界由各自实现文件进一步细分，未细分处 leaveSlot 自愈补账）。
  rng.reseed(gs.seed); prog?.beginVan('Ocean Sand'); // ▶OceanSand cs:11603
  runOceanSandPass(store, rng, gs);
  rng.reseed(gs.seed); prog?.beginVan('Sand Patches'); // ▶SandPatches cs:11712
  runSandPatchesPass(store, rng, gs, prog);   // 地下沙团（沙漠雏形）
  rng.reseed(gs.seed); prog?.beginVan('Tunnels');      // ▶Tunnels cs:11743
  runTunnelsPass(store, rng, gs, prog);       // 地表隧道（dirt runner 双向填充）
  rng.reseed(gs.seed); prog?.beginVan('Mount Caves');  // ▶MountainCaves cs:11809
  runMountCavesPass(store, rng, gs, prog);    // 山丘本体
  rng.reseed(gs.seed); prog?.beginVan('Dirt Wall Backgrounds'); // ▶DirtWallBackgrounds cs:11883
  runDirtWallBgPass(store, rng, gs, prog);    // 地表自然墙（wall 2/40）
  rng.reseed(gs.seed); prog?.beginVan('Rocks In Dirt');         // ▶RocksInDirt cs:11922
  runRocksAndClayPass(store, rng, gs, prog);  // 内部含 DirtInRocks/Clay 边界重播与子窗
  rng.reseed(gs.seed); prog?.beginVan('Small Holes');           // ▶SmallHoles cs:12034
  runSmallHolesPass(store, rng, gs, prog);    // 小空洞（每轮 2 发挖除 runner）
  rng.reseed(gs.seed); prog?.beginVan('Dirt Layer Caves');      // ▶DirtLayerCaves cs:12094
  runCavesPass(store, rng, gs, prog);         // 内部含 RockLayer/SurfaceCaves 边界重播与子窗
  // ▶WavyCaves cs:12301（PPPPP CONST 批新增）：饥荒世界专属正弦波隧道——普通世界
  //   门内零掷骰跳过（原版同构）。注册序 SurfaceCaves(12240) < 本 pass < IceBiome(12343)。
  rng.reseed(gs.seed); prog?.beginVan('Wavy Caves');            // ▶WavyCaves cs:12301
  runWavyCavesPass(store, rng, gs);
}

// 原版 1456 真实注册序（执行序=注册序，WorldGenerator.cs:447 _passes[PassResults.Count]）：
//   14 SurfaceCaves → 15 WavyCaves(仅饥荒世界,普通零消耗) → 16 IceBiome → 17 Grass
//   → 18 MudCaves → 19 Desert → 20 Mushroom → 21 Marble → 22 Granite → 23 FloatingIslands
//   → 24 DirtToMud → 25 Silt → 26 OresAndShinies → 27 Webs(未移植) → 28 Underworld
//   → 29 Corruption → 30 Lakes → 31 Slush → 32 Dungeon → 33 MountainCaveOpenings
//   → 34 Beaches → 35 Gems → 36 GravitatingSand → 37 OceanCaves → 38 Shimmer → 39 DirtWallCleanup
// 本函数内对齐到 16-35 段（Underworld 28 在管线末"地狱"槽、Webs 27 后置——既有偏差另案）。
function vanillaBiomes({ store, rng, world, surface, prog }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  // ★IIIII44：本束全部成员（IceBiome cs:12357 / Grass :12468 / JunglePass 不注册
  //   [12507] / MudCavesToJungleGrass :12513 / FullDesert :12546 / GlowingMushroomPatches
  //   :12597 / Marble :12814 / Granite :12898 / FloatingIslands :12990(denyFloatingIslands)
  //   / DirtToMud :13186 / Silt :13206 / OresAndShinies :13247 / Webs :13673 /
  //   Underworld :13711(含 AddHellHouses 尾段) / CorruptionAndCrimson :13933 /
  //   Lakes :14627 / Slush :14770 / Dungeon :14830 / MountainCaveOpenings :14946 /
  //   BeachesAndOceanCleanup :14961 / Gems :15123）原版均 denyAll/denyFloatingIslands
  //   整门——天空盒世界整束跳过（x86 实证 slot16..35 零掷冻结；JunglePass 在 skyblock
  //   注册期即被排除）。tileSolid[481-483] 翻转窗口也随 Dungeon 跳过不触。
  if (sbDenyAll(gs.seedFlags)) return;
  // ★每个都是独立 GenPass——RunPass 每 pass 前重播种子（WorldGenerator.cs:497）。
  // ★IIIII78 dualDungeons（double daring dangers）：DisablePassesForSpecialSeeds
  //   （WorldGen.cs:22692-22706，调用点 :11113 CreateNewWorld 尾）把 IceBiome/
  //   DesertBiome/Jungle/JungleShrines/ChestsInJungleShrines/Beehives/
  //   BeeLarvaInBeehives/LihzahrdTemple/LihzahrdTemplePart2/LihzahrdAltar/
  //   CorruptionAndCrimson/Shimmer 十二 GenPass `genPass.Disable()` 整跳——
  //   RunPass 对 Skipped pass 不执行不掷骰（cs:491-497 Enabled 早退）。插桩 rig 的
  //   WorldGenerator.cs:456 对 Skipped pass 仍发 dump（=前态冻结快照、pc.txt 照常
  //   出行）⇒ 本仓同样零写、reseed 锚保持（reseed 无流消费,后续 pass 头重播使流位
  //   两引擎等价）；对应子束的双地牢专属内容（样式房间族）在 DungeonPass 内承接。
  if (!gs.seedFlags.dualDungeons) {
    rng.reseed(gs.seed); prog?.beginVan('Generate Ice Biome'); // ▶IceBiome cs:12343
    runIceBiomePass(store, rng, gs);       // 16 Generate Ice Biome
  } else { rng.reseed(gs.seed); prog?.beginVan('Generate Ice Biome'); } // ▶（dual 跳过锚，自愈补账）
  rng.reseed(gs.seed); prog?.beginVan('Grass'); // ▶Grass cs:12454
  // ★IIIII16：jagged rocks 打孔臂（cs:12470，skyblock 门内、roundLandmasses/撒草之前）
  // ★IIIII93：Grass 段双区段记账钩（仅挂 __swGBand 时生效，缺省零开销）——dig 区段=
  //   DoDigExtraHoles 全体（cs:2853-2868）、face 区段=本 pass 撒草主循环（:12475-12497）。
  const i93gb = (globalThis as { __swGBand?: (t: string, d?: unknown) => void }).__swGBand;
  if (gs.seedFlags.digExtraHoles && !gs.seedFlags.skyblock) {
    if (i93gb) i93gb('dig-start');
    doDigExtraHoles(store, rng, gs);
    if (i93gb) i93gb('dig-end');
  }
  // ★IIIII101（planetoids）：cs:12474-12476——DoRoundLandMasses 在 digExtraHoles 之后、
  //   撒草主循环之前（同一 !Skyblock.denyAllGeneration 门内；普通种子零调用零掷骰）。
  if (gs.seedFlags.roundLandmasses && !gs.seedFlags.skyblock) {
    doRoundLandMasses(store, rng, gs);
  }
  if (i93gb) i93gb('face-start');
  runGrassPass(store, rng, gs);          // 17 Grass
  if (i93gb) i93gb('face-end');
  rng.reseed(gs.seed); prog?.beginVan('Jungle'); // ▶JunglePass cs:12497
  let jx = gs.jungleX;
  if (!gs.seedFlags.dualDungeons) {
    jx = runJunglePass(store, rng, gs, prog); // JunglePass
    world.jungleX = jx;
  }
  // dual 跳过：world.jungleX 维持 Reset 期估值（gs.jungleX）——vanilla JunglePass 被
  // Disable 后 jungleX 无写入端（下游 WetJungle 等零 RNG 面与流位不受影响）。
  // （自造「丛林表面泥化补偿块」已删 2026-08-16：原为 ±0.12w 表层 10 格 dirt→mud
  //  的自创改写——补的是 noYChange 修复前巨型泥 runner 够不到地表的旧缺陷
  //  （JunglePass.ts:67 注释「曾致泥柱矮」）；runner noYChange 修复后 JunglePass/
  //  MudCaves 两检查点对 oracle 位级全绿（tests/caves-checkpoint），泥柱表面覆盖
  //  已与原版一致，该块只在原版终态之外额外加宽泥带=偏差，故移除。清点表偏差④）
  // 18 Mud Caves To Grass（cs:12499-12530 原版精确版：全图递归洪水+散块清除；
  // 曾用近似 spreadGrassAll 中心限距+2 轮快照——caves-oracle 位级对账后替换）
  rng.reseed(gs.seed); prog?.beginVan('Mud Caves To Grass'); // ▶MudCavesToJungleGrass cs:12499（零掷骰）
  // ★UUUUUU：NotTheBees() 首槽（cs:12504——pass 头首掷消费者；纯 NTB 六槽之一）
  if (gs.seedFlags.notTheBees && !gs.seedFlags.skyblock) runNotTheBees(store, rng, gs);
  // ★IIIII16：toadstool 首掷臂（cs:12517-12520，仅 !noSurface；SpreadGrass 扫描之前）
  doSurfaceIsMushroomsEarly(store, rng, gs);
  runMudCavesPass(store, TILE_BY_KEY['mud']!, TILE_BY_KEY['v_60_jungle_grass_block']!, prog);
  if (!gs.seedFlags.dualDungeons) {
    prog?.beginVan('Full Desert');
    runDesertPass(store, rng, gs, prog); // 19 Full Desert（pass 头重播在 runDesertMoundOnly 内）
  }
  rng.reseed(gs.seed); prog?.beginVan('Mushroom Patches');   // ▶GlowingMushroomPatches cs:12581
  runMushroomPass(store, rng, gs); // 20 Mushroom Patches
  prog?.beginVan('Marble');
  runMarbleGranitePass(store, rng, gs, prog); // 21/22 Marble/Granite（函数内部含两 pass 边界重播；Granite 子窗在彼处）
  rng.reseed(gs.seed); prog?.beginVan('Floating Islands');   // ▶FloatingIslands cs:12976
  runFloatingIslandsPass(store, rng, gs); // 23 Floating Islands（原在蘑菇前——注册序修正）
  prog?.beginVan('Dirt To Mud');
  runDirtToMudAndSiltPass(store, rng, gs, prog); // 24 Dirt To Mud / 25 Silt（内部含两 pass 边界重播；Silt 子窗在彼处）
  rng.reseed(gs.seed); prog?.beginVan('Shinies');            // ▶OresAndShinies cs:13233
  runShiniesPass(store, rng, gs); // 26 Ores And Shinies（原在很后"矿石"槽——移到 Silt 后=Webs 位）
  rng.reseed(gs.seed); prog?.beginVan('Webs');               // ▶Webs cs:13659
  runVanillaWebsPass(store, rng, gs); // 27 Webs（cs:13659——原后置防被清，注册序修正回 27 位）
  // ★IIIII87 反演重放窗口仪捕获钩（缺省零开销,仅 GFB-C 取证仪挂载;同 __i54Ctx 先例）：
  //   band 头 (store,gs,chests) 直递 —— probe 端在 rng.reseed 之前拿到完整生成态;
  //   probe 以专用 .swAbort 错误停止管线（不吞探针错误）。
  const i87Cap = () => {
    const h = (globalThis as { __swI87Cap?: (st: unknown, g: unknown, ch: unknown) => void }).__swI87Cap;
    if (h) h(store, gs, world.chests);
  };
  i87Cap(); // @UWHEAD
  rng.reseed(gs.seed); prog?.beginVan('Underworld');         // ▶Underworld cs:13697
  runUnderworldPass(store, rng, gs, prog); // 28 Underworld（cs:13697——原管线末"地狱"槽）
  // AddHellHouses（cs:13893，Underworld pass **尾**段调用，Corruption(13919) 之前）：
  // 地狱要塞 HellFort 原版属地狱 pass 尾——2026-08-16 前独立占「地狱屋」槽
  // （LifeCrystals 之后，晚原版位约 3000 行）= 顺序偏差，R 批归位到 Underworld 尾。
  // ★IIIII14 时序移位（cs:13876 else-if(!drunk) 跳过 + cs:13906 追加段）：普通世界
  // 灰烬草/树(外缘带)在 AddHellHouses 前；drunk 在其后、且全图无外缘门。
  // ★IIIII58（cs:13874）：REMIX 世界该位改调 GenerateUnderworldStartingMound，
  //   灰烬草/树两支全跳（else-if 链第三臂）。
  if (!!gs.seedFlags.remix) generateUnderworldStartingMound(store, rng, gs);
  else if (!gs.seedFlags.drunkWorld) underworldAshGrassTrees(store, rng, gs, false);
  runHellFortPass(store, rng, gs, undefined, world.chests); // TTTT:梳妆台 88 烧 chest 注册槽(cs:52169)
  if (gs.seedFlags.drunkWorld) underworldAshGrassTrees(store, rng, gs, true);
  i87Cap(); // @CORRHEAD
  rng.reseed(gs.seed); prog?.beginVan('Corruption');          // ▶CorruptionAndCrimson cs:13919
  if (!gs.seedFlags.dualDungeons) runCorruptionPass(store, rng, gs); // 29 Corruption/Crimson
  i87Cap(); // @LAKESHEAD
  rng.reseed(gs.seed); prog?.beginVan('Lakes');               // ▶Lakes cs:14613
  runLakesPass(store, rng, gs); // 30 Lakes（cs:14613——原"液体"槽在结构段后，注册序修正）
  i87Cap(); // @SLUSHHEAD
  rng.reseed(gs.seed); prog?.beginVan('Slush');               // ▶Slush cs:14756（零掷骰）
  runSlushPass(store, gs); // 31 StoneToIceAndSiltPlusMudIntoSlush（cs:14756，紧随 Lakes）
  // ★生成期 tileSolid 翻转（DungeonCrawler.cs:344 MakeDungeon 头
  //   `WorldGen.SetCrackedBrickSolidity(solid: false)` → 481/482/483 非实心）。
  //   本仓 TILE_DEFS 已把 481-483 预翻为 solid:false（数据不可动），此处接线仅为
  //   时间线存档——DungeonPass 内部消费端清单见 GenSolid.ts 头注（禁改该文件）。
  //   还原点 = SmoothWorld 头 cs:16510 翻 true（本仓数据无法表达该窗口,备案）→
  //   SmoothWorld 尾 cs:16695 翻回 false（HalfBrickPass 接线）。
  flipGenSolid([481, 482, 483], false);
  // ★IIIII88 双地牢抖动蛇槽（cs:14824-14826 注册于 Dungeon 前；dual 专属 pass——
  //   非双地牢世界不注册零调用）。输入=dungeonGenVars×2（Reset 侧锚 + Dunes 头装配）。
  i87Cap(); // @DGHEAD
  if (gs.seedFlags.dualDungeons) {
    rng.reseed(gs.seed); // ▶DitherSnake cs:14816 DitherSnakePass.ApplyPass(#32 槽)
    runDualDungeonsDitherSnakePass(store, rng, gs);
  }
  rng.reseed(gs.seed); prog?.beginVan('Dungeon');             // ▶Dungeon cs:14816
  runDungeonPass(store, rng, gs, world.chests); // 32 Dungeon(蓝/粉砖主题+走廊房间+宝箱)
  // 地牢 pass 预计算(legacy 入口)不迁移 dungeonLocation——但入口塔列仍可能与
  // Reset 期锚点偏差数百格,必须在此回写最终位置。优先取入口门厅可站立点:
  // 生成期 Main.dungeonX/Y 的唯一写入端 = SetOldManSpawnAndSpawnOldManIfDefault
  // Dungeon(DungeonUtils.cs:1665,守卫老人出生/游走锚 = 外前厅 0.5 框底部;
  // WorldGen.cs:72510 那处是运行时兜底 setter,非生成期语义)——塔心锚点会把老人漏进塔内
  world.dungeonX = gs.dungeonEntX || gs.dungeonLocation;
  world.dungeonY = gs.dungeonEntY || gs.dungeonY || 0;
  // 33 MountainCaveOpenings + 34 Beaches（原紧跟 SurfaceCaves——注册序修正移到 Dungeon 后）
  i87Cap(); // @MCOHEAD
  rng.reseed(gs.seed); prog?.beginVan('Mountain Caves');      // ▶MountainCaveOpenings cs:14932
  runMountainCavesPass(store, rng, gs);
  i87Cap(); // @BEACHHEAD
  rng.reseed(gs.seed); prog?.beginVan('Beaches');             // ▶BeachesAndOceanCleanup cs:14947
  runBeachesPass(store, rng, gs);
  // ★mod 生成 pass 通用消费面(mod 装载期经 sw.registerGenPass 注册;零 mod 知识):
  //  Beaches 后=海盆就位;gs.mods.tileIdByKey=mod tile 键→内部 id(pass 解析用)。
  const gsMods: { tileIdByKey: Record<string, number>; itemIdByKey: Record<string, number>; wallIdByKey: Record<string, number>; chests: Array<{ x: number; y: number; items: Array<{ id: number; stack: number } | null>; locked?: boolean }> } = {
    tileIdByKey: Object.fromEntries(
      Object.entries(TILE_BY_KEY).filter(([k]) => k.startsWith('mod_'))
        .map(([k, v]) => [k.replace(/^mod_[a-z0-9]+_/, ''), v])),
    // ★刀3-墙(2026-10-13):mod 墙键→wall id(pass 解析;裸键口径=tileIdByKey 同构)
    wallIdByKey: Object.fromEntries(
      modWallKeyEntries().map(({ fullKey, id }) => [fullKey.replace(/^mod_[a-z0-9]+_/, ''), id])),
    // ★一百一十三刀:item 键→vid(mod 箱 loot 解析;mod 键=mod_<mod>_ 前缀全键)
    itemIdByKey: Object.fromEntries(
      Object.entries(ITEM_BY_KEY).filter(([k]) => k.startsWith('mod_'))),
    // 生成期箱登记 sink(mod pass 写入;循环后转 world.chests=ChestData)
    chests: [],
  };
  (gs as { mods?: typeof gsMods }).mods = gsMods;   // ★二百七十八刀:挂回 gs(mod pass 读取面不变;原 cast 表达式赋值改显式两步修 never[] 推断)
  resetKillTileGuard();   // ★三百十六:级联护栏本局复位
  // ★642 勘误:旧「Beaches 后无条件全跑」环已废——mod pass 改由主循环锚消费
  // (after/before/replace;缺省锚=生物群系槽后=旧行为等价)。无锚声明的旧面
  // (探针/金标 rig 直调 fn)不受影响。
  for (const pass of genPasses) {
    if (modAnchorSlot(pass).slot === '生物群系' && modAnchorSlot(pass).phase === 'after') {
      rng.reseed(gs.seed);
      prog?.beginVan(pass.name);
      pass.fn(store, rng, gs);
    }
  }
  // ★一百一十三刀:mod 生成箱转正(ChestData 40 槽;loot 依序落;locked 透传)
  {
    const wc = world.chests as Array<{ x: number; y: number; items: unknown[]; locked?: boolean }>;
    for (const c of gsMods.chests) {
      const items: unknown[] = Array(40).fill(null);
      (c.items as Array<{ id: number; stack: number } | null>).forEach((it, i) => { if (it && i < 40) items[i] = it; });
      wc.push({ x: c.x, y: c.y, items, locked: c.locked });
    }
  }
  // 海盆挖完后刷新 surface[](后续旧 pass 依赖;本函数之后才到那些 pass)
  for (let x = 0; x < store.w; x++) {
    for (let y = 0; y < store.h; y++) {
      if (store.flags[store.idx(x, y)]) { surface[x] = y; break; }
    }
  }
  rng.reseed(gs.seed); prog?.beginVan('Gems');                // ▶Gems cs:15109
  runGemsPass(store, rng, gs); // 35 Gems（原捆绑在 Lakes 槽——注册序修正移到 Beaches 后）
  // 原版 1456 注册序（WorldGen.cs 行号 = 唯一权威，2026-08-11 review 依此重排）：
  //   GravitatingSand(15198) < OceanCaves(15228) < Pyramids(15426) <
  //   SurfaceWaterInJungle(15887) < Temple(15911) < Beehives(16005) <
  //   JungleShrines(16059) < Statues(16947) < UndergroundHouses+BuriedChests(17066) <
  //   SurfaceChests(17226) < ChestsInJungleShrines(17308) < UnderwaterChests(17343) <
  //   SpiderCaves(17455) < FloatingIslandHouses(17971) < MicroBiomes(21785)
  // 神庙/灌水提前到宝箱系之前（原版语义:大结构先占位,箱/雕像后放才不会塞进
  // 神庙体内或被灌水淹没;此前神庙在蜘蛛洞后 → 占地区内已塞雕像/箱,放置互相破坏）。
  // OceanCaves(15228) 2026-08-16 前在本函数尾执行（早于独立槽「引力沙」=清点表
  // 偏差①），本批后移至「引力沙」槽内尾（gravitatingSandSlot）——引力沙须先
  // 沉降悬空沙再挖海洋洞窟；宝藏点仍经 ctxOceanTreasures 跨槽传「雕像宝箱」槽。
  // 结构尾（Pyramids 15426 起 → SwordShrine）已拆出独立「结构」槽（「清理」之后执行，
  // 原版序 DirtWallCleanup 15310 < Pyramids 15426）——见 vanillaStructures；
  // 此前内嵌于此（微光/清理之前执行）= 结构先于清理，偏差（2026-08-13 清零批）
}

// 结构段 pass 群（原版注册序 DirtWallCleanup(15310) < Pyramids(15426) <
// DirtRockWallRunner(15536) < LivingTrees(15551) < LivingTreeWalls(15792) <
// DemonAndCrimsonAltars(15825) < SurfaceWaterInJungle(15887) < Temple(15911) <
// Beehives(16005) < JungleShrines(16059)）——2026-08-13 前结构尾内嵌 vanillaBiomes
// （微光/清理之前执行）= 顺序偏差，拆出为独立槽插在「清理」之后（清零批）；
// DirtRockWallRunner 同批补缺。2026-08-16（R 批）起止于 JungleShrines：Statues 起
// 的雕像+箱族块整体后移至「生命水晶」之后的「雕像宝箱」槽（Statues 16947 原版就
// 在 LifeCrystals 16847 之后）；FloatingIslandHouses(17971) 拆到「洞穴墙」槽后；
// templePart2 五段拆到「苔藓」槽后的「神庙陈设」槽（LihzahrdTemplePart2 17809）。
// 神庙/灌水提前到宝箱系之前（原版语义:大结构先占位,箱/雕像后放才不会塞进
// 神庙体内或被灌水淹没）。
function vanillaStructures({ store, rng, world, prog }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  // ★IIIII44：本束全部成员（Pyramids cs:15442 / DirtRockWallRunner :15550 /
  //   LivingTrees :15565 / LivingTreeWalls :15806 / DemonAndCrimsonAltars :15841 /
  //   SurfaceWaterInJungle :15901 / LihzahrdTemple :15925 / Beehives :16019 /
  //   JungleShrines :16073）原版均 denyAll 整门——天空盒世界整束跳过。
  if (sbDenyAll(gs.seedFlags)) return;
  // ★每个都是独立 GenPass——RunPass 每 pass 前重播种子（WorldGenerator.cs:497）。
  rng.reseed(gs.seed); prog?.beginVan('Pyramids');            // ▶Pyramids cs:15426
  runPyramidPass(store, rng, gs, world.chests); // Pyramids(沙岩砖金字塔+宝箱)
  // Dirt Rock Wall Runner(15536,近地表泥土自然墙 2 → 石墙 59 游走斑)——注册序夹在
  // 金字塔与世界树之间；2026-08-13 前整 pass 缺失
  rng.reseed(gs.seed); prog?.beginVan('Dirt Rock Wall Runner');        // ▶DirtRockWallRunner cs:15536
  runDirtRockWallRunnerPass(store, rng, gs);
  // 原版注册序 Pyramids(15426) < LivingTrees(15551) < LivingTreeWalls(15792) <
  // DemonAndCrimsonAltars(15825) < SurfaceWaterInJungle(15887)——世界树插在金字塔后、
  // 丛林灌水前（方案 A 原版位置）；全图祭坛独立 pass 卡在活木墙与灌水之间。
  // LivingTrees：GrowLivingTree 树干壳+枝叶+根系+贯通竖井+密室宝箱；LivingTreeWalls：
  // 全图 type==191 连通核补墙 244（零掷骰）。
  rng.reseed(gs.seed); prog?.beginVan('Living Trees');                 // ▶LivingTrees cs:15551
  runLivingTreesPass(store, rng, gs, world.chests);  // Living Trees(世界树)
  rng.reseed(gs.seed); prog?.beginVan('Wood Tree Walls');              // ▶LivingTreeWalls cs:15792（零掷骰）
  runLivingTreeWallsPass(store, gs);                 // Living Tree Walls(活木墙)
  // Demon And Crimson Altars(15825,全图随机撒 16 坛)——注册序 LivingTreeWalls(15792) <
  // 本 pass < SurfaceWaterInJungle(15887)。★与 Corruption pass 内猩红逐组祭坛(cs:14241)
  // 是原版两处放置,勿合并(见 CorruptionPass.runAltarsPass 头注);2026-08-13 前整 pass 缺失。
  rng.reseed(gs.seed); prog?.beginVan('Altars');                       // ▶DemonAndCrimsonAltars cs:15825（★IIIII174b 补锚标签=mile8 dump 043_Wood_Tree_Walls 窗,前值▶cs:15825 无名未接线）
  runAltarsPass(store, rng, gs);                      // Demon And Crimson Altars(全图祭坛)
  rng.reseed(gs.seed);                                    // ▶SurfaceWaterInJungle cs:15887（零掷骰）
  runWetJunglePass(store, rng, gs);             // SurfaceWaterInJungle(1456 cs:15887 逐列灌水,零 RNG)
  rng.reseed(gs.seed); prog?.beginVan('Jungle Temple');                // ▶LihzahrdTemple cs:15911
  if (!gs.seedFlags.dualDungeons) {
    runTemplePass(store, rng, gs);                // Jungle Temple(之字形房间链+走廊+门+祭坛+木刺;尾写 gs.tLeft… 供「神庙陈设」槽)
  }
  rng.reseed(gs.seed); prog?.beginVan('Hives');                        // ▶Beehives cs:16005
  if (!gs.seedFlags.dualDungeons) {
    runBeehivePass(store, rng, gs);               // Hives(丛林蜂巢:蜂巢壳+蜂蜜+腔)
  }
  // 丛林神龛(壳+腔+火把+金字塔顶)——坐标经 ctxShrineSpots 跨槽传给「雕像宝箱」槽
  // 的 ChestsInJungleShrines(17308)
  rng.reseed(gs.seed);                                    // ▶JungleShrines cs:16059（无声窗）
  ctxShrineSpots[0] = gs.seedFlags.dualDungeons ? [] : runJungleShrinePass(store, rng, gs);
  // ★IIIII98 探针钩（dormant，零开销）：神龛点跨槽上下文对单 pass 反演重放仪可见
  try { (globalThis as { __swJCSpots?: unknown }).__swJCSpots = ctxShrineSpots[0]; } catch { /* probe */ }
  // Webs(51) 已按注册序回到 #27 位（vanillaBiomes 前段）——此处旧迟置调用已删
  // 附魔剑圣地已归位到 MicroBiomes pass 内(ThinIce 与 Campsite 之间,原版 cs:21858-21908)
  // ——SwordShrinePass 曾在此槽近似执行(管线错位+洞穴中心方向颠倒),2026-08-13 移除;
  //   逻辑重写落在 MicroBiomesPass.placeEnchantedSwordShrine
}

// 雕像+箱族合并槽（原版注册序 Statues(16947) → UndergroundHousesAndBuriedChests
// (17066,#58 四循环) → SurfaceChests(17226) → ChestsInJungleShrines(17308) →
// UnderwaterChests+WaterChests(17343) → SpiderCaves(17455)）——2026-08-16 前内嵌
// 「结构」槽尾（执行位≈16059 之后即刻）= 比 Statues 原版位提前约 900 行的顺序
// 偏差，R 批整体后移至 LifeCrystals(16847) 之后归位。#58 四循环合一：洞穴箱→
// 地狱箱→地下小屋（含沙漠附加屋）按原版循环序排列（cs:17100/17122/17139/17194），
// 头尾 226/162/225/190 四翻接线（cs:17076-79/17220-23）——地狱箱曾独立占「地狱箱」
// 槽、且洞窟箱/地狱箱此前在四翻窗口之外（placeBuriedChest 的 genSolidType 落地
// 行锚定与原版相悖），R 批一并修正。
function statuesChestsPass({ store, rng, world, prog }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  // ★IIIII44：本束全部成员原版门——Statues cs:16964(denySome) / UndergroundHousesAndBuriedChests
  //   :17083(denySome； attempts 10000→100 窗口在门内不可达) / SurfaceChests :17243
  //   (denySome&&!noSurface) / ChestsInJungleShrines :17325 / UnderwaterChests :17360 /
  //   SpiderCaves :17472（denyAll）——天空盒世界整束跳过（含 #58 头尾四翻与四计数连掷
  //   的窗口本身，x86 实证 slot58..63 零掷冻结）。
  if (sbDenySome(gs.seedFlags)) return;
  // ★每个都是独立 GenPass——RunPass 每 pass 前重播种子。#58 四循环（洞穴箱/地狱箱/
  //   小屋）同属 UndergroundHousesAndBuriedChests(17066) 一个 pass，内部不重播。
  rng.reseed(gs.seed); prog?.beginVan('Statues');         // ▶Statues cs:16947
  runStatuesPass(store, rng, gs);                        // 雕像 73 序+陷阱雕像接线
  // ★#58 头四翻(cs:17076-17079)：226 蜥蜴砖/162 薄冰/225 蜂巢块/190 荧光菇块
  //   短暂回实心——原版窗口覆盖洞穴箱+地狱箱+小屋全部四循环
  rng.reseed(gs.seed); prog?.beginVan('Buried Chests');   // ▶UndergroundHousesAndBuriedChests cs:17066（#58 一个 pass）
  flipGenSolid([226, 162, 225, 190], true);
  // ★pass 59(#58) 头四计数连掷(cs:17081-17084:CaveHouse→Underworld→CaveChest→
  //  AdditionalDesert)——pass 拆分后各消费 pass 流位分散,统一在此(第一个消费
  //  pass 之前)预掷暂存 gs;此前 CaveChest→CaveHouse→AdditionalDesert 逐段自掷,
  //  序与流位均偏
  rollHouseChestCounts(store, rng, gs);
  // IIII52 探针钩（dormant，零开销）：pass59 入口态导出——store/gs/chests 快照供
  //   离线重放 harness（tools/_i54exp / _i54rep）使用；正常生成无钩不受影响。
  try { (globalThis as { __i54Ctx?: (st: TileStore, g: unknown, ch: unknown) => void }).__i54Ctx?.(store, gs, world.chests); } catch { /* probe */ }
  runBuriedChestsPass(store, rng, gs, world.chests);     // 循环① 洞穴箱(cs:17100-17118;洞穴金/冰箱/沙箱)
  runUnderworldChestsPass(store, rng, gs, world.chests); // 循环② 地狱箱(cs:17122-17146;须在地狱地形+地狱屋之后——两者均在「生物群系」槽内 ✓)
  runCaveHousesPass(store, rng, gs, world.chests);       // 循环③④ 地下小屋七主题+沙漠附加屋(内部头尾四翻与此处重放同值)
  // #58 尾四翻(cs:17220-23)——runCaveHousesPass 内部尾翻已达成同值,此处重放仅存档时间线
  flipGenSolid([226, 162, 225, 190], false);
  rng.reseed(gs.seed); prog?.beginVan('Surface Chests');  // ▶SurfaceChests cs:17226
  runSurfaceChestsPass(store, rng, gs, world.chests);    // Surface Chests(地表木箱/天空箱;只放一次——曾双调致密度翻倍)
  rng.reseed(gs.seed);                                   // ▶ChestsInJungleShrines cs:17308（无声窗）
  if (!gs.seedFlags.dualDungeons) {
    runJungleChestsPass(store, rng, gs, world.chests, ctxShrineSpots[0]); // 常春藤箱(神龛中心)
  }
  rng.reseed(gs.seed); prog?.beginVan('Water Chests');    // ▶UnderwaterChests(+WaterChests) cs:17343
  runUnderwaterChestsPass(store, rng, gs, world.chests, ctxOceanTreasures[0]); // 海洋洞窟水箱
  runWaterChestsPass(store, rng, gs, world.chests);      // Water Chests(水中 style17;1.4.4 概念保留)
  rng.reseed(gs.seed); prog?.beginVan('Spider Caves');    // ▶SpiderCaves cs:17455
  runSpiderNestPass(store, rng, gs, world.chests);       // Spider Caves(countTiles 门+波前BFS刷墙62+蛛网罐/箱/垂网/覆饰)
  // WebsInSpiderCavesAndHoney(cs:20140)按注册序(DyePlants 20126 < 本 pass <
  // GrassPlants 20232)在「蛛网蜂巢」独立槽(2026-08-13 Batch D)
}

// 神庙陈设（LihzahrdTemplePart2 cs:17809）——templePart2 五段独立槽
function templePart2Slot({ store, rng, world }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenyAll(gs.seedFlags)) return;                 // ★IIIII44 cs:17826
  if (!gs.seedFlags.dualDungeons) runTemplePart2Pass(store, rng, gs, world.chests); // ★IIIII78 禁表
}

// 浮空岛日光板房屋（FloatingIslandHouses cs:17971；前置「地下丛林树」槽已 2026-08-16
// 补缺（UndergroundJungleTrees cs:17952），注册序 CaveWalls < UndergroundJungleTrees
// < 本 pass < QuickCleanup）
function islandHouseSlot({ store, rng, world }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyFloatingIslands(gs.seedFlags)) return;   // ★IIIII44 cs:17988
  runIslandHousePass(store, rng, gs, world.chests);
}

// 原版 pass 37 Clean Up Dirt:表层墙清理 + 连通小块(<20)清除
export function vanillaCleanup({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenyAll(gs.seedFlags)) return;                 // ★IIIII44 cs:15324
  rng.reseed(gs.seed); // ▶DirtWallCleanup cs:15310
  // ★IIIII228 :15326-15328 noSurface 二分臂：noSurface 世界顶带填充
  //  （DoNoSurfaceFillTheTop）【替换】清墙支——原版 if/else,先掷 Next(2) 后清墙
  if (gs.seedFlags.noSurface) {
    runNoSurfaceFillTheTop(store, rng, gs);
    return;
  }
  runCleanupPass(store, rng, gs);
}

// 生命水晶(pass 55)——清完散块后放
function vanillaLifeCrystals({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenySome(gs.seedFlags)) return;                // ★IIIII44 cs:16864
  // ★IIIII223（2026-09-03）：getGood 雪块 56 非实心翻转（1457 cs:16871-16872
  //   ≡1458 同位，原位=errorWorld 支后、NotTheBees 支前）：`if (getGoodWorldGen)
  //   Main.tileSolid[56] = false;`——GFB 时间线 LifeCrystals false→MicroBiomes 头
  //   true（cs:21072,IIIII220 已接）→尾 false（cs:21420,已接）；本臂接线后三段闭环。
  //   pass 97 之前读窗（Statues/BuriedChests/SurfaceChests/JungleShrines/WaterChests/
  //   SpiderCaves…）雪块按非实心裁决;普通种子 getGood=false 零行为差。曾缺=
  //   GenSolid 文末「特殊种子专属翻转(不接线)」备案末笔清偿。
  // ★IIIII106b cs:16866-16870：errorWorld 乱块海（LifeCrystals 槽头首消费位；
  //   denySome 门内、getGood 56 翻转支之前）
  if (gs.seedFlags.errorWorld) doErrorWorldShuffleBlocks(store, rng, gs);
  if (gs.seedFlags.getGoodWorld) flipGenSolid([56], false);
  // ★UUUUUU：NotTheBees() 槽头（LifeCrystals cs:16861——errorWorld/getGood 门后首掷位）
  if (gs.seedFlags.notTheBees && !gs.seedFlags.skyblock) runNotTheBees(store, rng, gs);
  runLifeCrystalsPass(store, rng, gs);
}

// 原版 "Smooth World"(L7568)：地表凸起 → 半砖/削除（HalfBrickPass）
function halfBrickSmoothPass({ prog, rng, store }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  runSmoothWorldPass(store, rng, gs, prog);
}

// 原版 "Waterfalls"(L7697)：水边唇缘砸半砖（瀑布触发来源）
function waterfallLipPass({ prog, rng, store }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenySome(gs.seedFlags)) return;         // ★IIIII44 cs:16714
  runWaterfallLipPass(store, rng, gs, prog);
}

// 沙上清水（RemoveSurfaceWaterAboveSand cs:16295）：零掷骰
function surfaceWaterAboveSandPass({ store }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:16309
  // ★IIIII101（waterpark）：cs:16310 头门 `denyAll && !SecretSeed.extraLiquid.Enabled`
  //   ——extraLiquid 世界整 pass 跳过（水世界不清地表沙上悬空水）
  if (gs.seedFlags.extraLiquid) return;
  runRemoveSurfaceWaterAboveSandPass(store, gs);
}

// 薄冰（FragileIceOverIceBiomeWater cs:16771-16799）：worldIsFrozen 时含全带冰化重放掷骰
function fragileIcePass({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenySome(gs.seedFlags)) return;                // ★IIIII44 cs:16773
  // ★UUUUUU：NotTheBees() 槽头（cs:16775——pass 头首掷消费者位）
  if (gs.seedFlags.notTheBees && !gs.seedFlags.skyblock) runNotTheBees(store, rng, gs);
  // ★IIIII110：rng 直传（冻结世界 DoWorldIsFrozen 重放的每列 Next(3) 流在本 pass 内消化，
  //   per-pass reseed 纪律下不外溢到后续槽）
  runFragileIcePass(store, gs, rng);
}

// 蜂巢幼虫（BeeLarvaInBeehives cs:21018）：蜂巢 pass 已登记坐标，此处放置
function beeLarvaPass({ store }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:21038
  if (!gs.seedFlags.dualDungeons) runBeeLarvaPass(store, gs); // ★IIIII78 禁表（双地牢无蜂巢）
}

// 地狱熔炉(原版 Hellforges,cs:18298)
function hellforgesPass({ store, rng }: GenCtx) {
  runHellforgesPass(store, rng, ctxGs[0] ?? undefined);
}

// 矿/骨堆（原版 pass 81 Piles，cs:18900-19599 七子段 1:1——见 vanilla/PilesPass.ts；
// 旧实现 w*0.06 单段近似 + 30% 小堆/骨堆自造掷骰，与原版完全不符，已整体替换）
function pilesPass({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenySome(gs.seedFlags)) return;                // ★IIIII44 cs:18920
  // ★IIIII108c 重放仪捕获钩（env 门,缺省零开销,零行为面）：Piles 头 (store,gs) 直递
  const h148 = (globalThis as { __swI148Grab?: (st: unknown, g: unknown) => void }).__swI148Grab;
  if (h148) h148(store, gs);
  runPilesPass(store, rng, gs);
}

// 原版 pass 76 Traps（cs:18769）。★EEEE 批 2026-08-18：槽 76 在原版只有 Traps——
// 旧"地表装饰近似段"（runSurfaceDecorPass：JS 自造流写 TALLGRASS/FLOWER/VINE，
// 无原版对应物）整段退役（WWW 批定罪 #76 自因 1048 格；与 #78 Spawn_Point 自造
// 清理盒同类自创写入）。杂草/花/藤/蘑菇由后续槽 86-91（GrassPlants/Vines/Flowers/
// Mushrooms，均 1:1）承担，雪原不长草测试不受影响。
function vanillaSurfaceDecor({ store, rng, world }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  rng.reseed(gs.seed); // ▶Traps cs:18769
  // SSSSS：CheckChest 语境需箱注册表（CanDestroyChest 有物箱不可毁）
  runTrapsPass(store, rng, gs, world.chests); // 原版 pass 76 Traps（返回 slot15 排查计数回归）
}

// 宝石系统（原版序 GemCaves → ExposedGems → SpeleothemsAndGemTrees；
// GemCaves 已按注册序前移到"宝石洞"独立槽——必须先于苔藓与洞穴墙）
function gemCavesPass({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  // ★UUUUUU：GemCaves 整 pass 跳过（cs:17545 `!Skyblock.denyAllGeneration && !notTheBees`
  //   ——NTB 蜂蜜世界被蜂巢块取代；★IIIII44 补 skyblock 半边：旧条件 `ntb&&!skyblock`
  //   会让天空盒跑宝石洞=与原版相悖，x86 实证 slot64 零掷）
  if (gs.seedFlags.notTheBees || sbDenyAll(gs.seedFlags)) return;
  runGemCavesPass(store, rng, gs);
}

function vanillaGems({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  // ★IIIII44：ExposedGemsInIceBiome(cs:20862)/ExposedGemsUnderground(cs:20894)
  //   均 `!Skyblock.denyAllGeneration` 整门（x86 实证 slot92/93 零掷）
  if (sbDenyAll(gs.seedFlags)) return;
  // ★原版 1456 是两个独立 GenPass：ExposedGemsInIceBiome(20842) / ExposedGemsUnderground
  //   (20874)——每 pass 前重播种子。曾一函数一气流 → #93 掷流错位（WWW 批拆分）。
  rng.reseed(gs.seed); // ▶ExposedGemsInIceBiome cs:20842
  runExposedGemsIcePass(store, rng, gs);
  rng.reseed(gs.seed); // ▶ExposedGemsUnderground cs:20874
  runExposedGemsUndergroundPass(store, rng, gs);
}

/** SpeleothemsAndGemTrees（cs:22196-22282）——独立槽（清零批 2026-08-13
 *  前捆绑在 vanillaGems 内 ≈20842 位执行，顺序偏差已归位，见"钟乳石宝石树"槽注释） */
// ★BJ331：prog 接线（vanilla cs:22231-22237 pass 头 Set(0) + 逐列 Set(i/num)——曾缺线
//   =大世界本 pass 静默 199s+ 被静默看门狗误报「疑似卡死」并撞 180s 硬超时回退同步重做）
function speleothemSlot({ store, rng, prog }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  runGemTreesPass(store, rng, gs, prog);
}

/** SunflowersPart2（cs:20043-20084）——普通种子向日葵唯一生成来源 */
function sunflowersSlot({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenySome(gs.seedFlags)) return;                // ★IIIII44 cs:20063
  runSunflowersPart2Pass(store, rng, gs);
}

/** JunglePlantsPart2（cs:20310-20337）——地表丛林大株植物 233 */
function junglePlantsSlot({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenySome(gs.seedFlags)) return;                // ★IIIII44 cs:20330
  runJunglePlantsPart2Pass(store, rng, gs);
}

/** DirtWallsIntoMudWallsInJungle（cs:20963-21017）——丛林表层泥墙→丛林泥墙 15 */
function jungleMudWallsSlot({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenyAll(gs.seedFlags)) return;                 // ★IIIII44 cs:20985
  runJungleMudWallsPass(store, rng, gs);
}

/** LihzahrdAltar 终保 pass（cs:21753-21791）——TileCleanup 后重放祭坛 */
function lihzahrdAltarSlot({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenyAll(gs.seedFlags)) return;                 // ★IIIII44 cs:22133
  if (!gs.seedFlags.dualDungeons) runLihzahrdAltarPass(store, gs, rng); // ★IIIII78 禁表
}

// 洞穴墙（CaveWallsInEnclosedSpaces cs:17819）+ 墙变体（CaveWallVariety cs:16786）
function caveWallsPass({ prog, rng, store }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  runCaveWallsPass(store, rng, gs, prog);
}

// 遗留批接线包装（原版注册序：Oasis 16327 / CactusPalmTreesAndCoral 21115 /
// TileCleanup 21327 / BrokenTrapCleanup 22283 / FinalCleanup 22304）
function oasisPass({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  runOasisPass(store, rng, gs);
}

function cactusCoralPass({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  runCactusPalmTreesAndCoralPass(store, rng, gs);
}

function tileCleanupPass({ store, rng, world, prog }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenySome(gs.seedFlags)) return;                // ★IIIII44 cs:21702
  runTileCleanupPass(store, rng, gs, world.chests, prog);
}

function brokenTrapCleanupPass({ store, rng, world }: GenCtx) {
  // cs:22286 门：!noTraps || tenthAnniversary || notTheBees——普通世界恒跑
  const f = world.seedFlags;
  if (f?.noTraps && !f?.tenthAnniversary && !f?.notTheBees) return;
  // ★AAAAAA：透传 rng——KillTile 改派引擎（尘掷表+级联，#104 孤儿 411 案）
  runBrokenTrapCleanupPass(store, rng);
}

function finalCleanupPass({ store, rng, world }: GenCtx) {
  // ★SSSSSS：opts.chests 透传——FinishNoTraps (E) 段（每箱 1/15 塞 5346 Gas Trap）
  // ★TTTTTTT：opts.beforeShimmer 接线 FinalSeedCleanup（1457 WorldGen.cs:22666
  //   SecretSeed.FinalizeSecretSeeds() 在 pass 体【内】、ShimmerCleanUp 之前；
  //   :692 尾部无条件调 FinalSeedCleanup :695 悬空 Falling 块静态化）。曾挂在
  //   generateWorld 尾（finalize 之后）=时点晚于 dump #105 快照位，mile8 槽 57
  //   对拍把静态化差全记在 #105（const/s22222 T1>332×11 金币堆假债主）。
  //   ★IIIII17（2026-08-28）：FinalizeSecretSeeds 内端点按原版序挂载——
  //   #18 portalGunInChests → DoPortalGunInChests(:3004，rainbowStuff(IIIII16 已落)
  //   之后、worldIsFrozen Finish/errorWorld Finish/FinalSeedCleanup 尾扫之前)。
  //   掷流走本 pass 自有流(genRand 在 RunPass 头重播;旗关零掷);后续批次补
  //   worldIsFrozen Finish/errorWorld Finish/teamBasedSpawns 时按 vanilla 序插在
  //   本钩子内 portalGun 与 finalSeedCleanup 之间。
  runFinalCleanupPass(store, ctxGs[0]!, rng, {
    chests: world.chests as never,
    // ★IIIII203：Main.spawnTileX/Y（SpawnPoint pass 出口值）——FinishRemixWorld
    //   ④ 出生列复检（cs:26908-26912 `tile[spawnX, spawnY-num7].liquid>0`）消费
    spawnX: world.spawnX,
    spawnY: world.spawnY,
    beforeShimmer: () => {
          // ★IIIII110b：vampire 臂归位（cs:22659-22662——Finish* 族之后、
          //   FinalizeSecretSeeds(:22666) 之前；!worldSpawnHasBeenRandomized 门内
          //   { RandomizeWorldSpawn(); DoAdditionalChangesAroundSpawnIfNeeded(); }，
          //   PutMonsterVanityInChests 登记债维持原判）。原尾挂位（generateWorld 尾）
          //   时点晚于 #105 dump 且后于 randomSpawn 臂=组合序错位，一并清偿。
          vampireSeedFinishPass(store, rng, world);
          // ★IIIII16（2026-08-28）：FinalizeSecretSeeds 终结面九旗标子集，按 cs:589-663
          //   原 if 链序——surfaceIsInSpace(:599) → surfaceIsMushrooms(:607-614 含 !noSurface
          //   时 **连调两次** 的怪癖照录) → noInfection(:619) → hallowOnTheSurface(:623)
          //   → startInHardmode(:1905，Main.hardMode+initializeHardMode V 带) →
          //   rainbowStuff(:2715)。全部位于 portalGun(:663) 之前；逐旗独立门内消费
          //   genRand ⇒ 普通种子零掷零写。实现体 = vanilla/SecretSeedDoEndsPass.ts。
          //   ★双态注：本子集函数体 1457≡1458≡1456 三树逐字相同且旗关零掷——
          //   故不套 hfIs1457 门，两种基线态都按原版位执行（默认运行时也可玩秘种子）。
          finalizeSecretSeedDoEnds(store, rng, ctxGs[0]!, world);
          // ★IIIII17：FinalizeSecretSeeds 已实装端点按原版序——#18 portalGunInChests
          //   （cs:3004;rainbowStuff 之后、worldIsFrozen Finish/errorWorld Finish/
          //   FinalSeedCleanup 尾扫之前）。掷流走本 pass 流（旗关零掷）;
          //   ★IIIII16 批已并入 space/mushrooms/noInfection/hallow/startInHardmode/
          //   rainbowStuff 六端点于上方（均在本钩 rainbow 位之后、portalGun 位之前），
          //   此处即 cs:22666 可达面全序，后续批次按 vanilla 序插在本钩子内。
          if (hfIs1457()) {
            if (ctxGs[0]!.seedFlags?.portalGunInChests) {
              doPortalGunInChests(world.chests as never, () => rng.nextInt(7) === 0);
            }
            // ★IIIII106 cs:671-674：errorWorld Finish（worldIsFrozen Finish 位后）
            if (ctxGs[0]!.seedFlags?.errorWorld) {
              doErrorWorldFinish(store, rng, ctxGs[0]!, world.chests as never, world.starterTownNpcs as never);
            }
            finalSeedCleanup(store, ctxGs[0]!.seedFlags ?? {}, world.chests as never);
          }
        },
  });
  // ★IIIII21（2026-08-28）→ ★IIIII101e 迁移：FinishDrunkGen 调用位从本处
  //   （runFinalCleanupPass 返回之后）迁回 runFinalCleanupPass 体原版位
  //   （1458 cs:22630：Tenth 之后、NTB/GG/Remix 之前）——单 Finish* 车道相对序
  //   不变仍绿；zenith 七依赖下原位使 Drunk 掷流落到 NTB/GG/Remix 之后 ⇒ 三支
  //   掷流全错位 + GG paint==14 扫描读不到 Drunk 涂装（GFB #105 定罪主根①）。
  // ★DDDDDD 批（2026-08-21）归位：原版 FinalCleanup pass 体末的全图 LiquidCheck
  // (createMergeTilesDuringGen:true)（cs:22639-50，ShimmerCleanUp 之后）——曾挂在
  // #49/#97 沉降尾（settle.ts，时点早 8 pass）。终清理槽直调，掷骰走 pass 链流。
  finalGenMergeScan(store, rng);
  // KKKK 移交（2026-08-18，IIII 批落地）：槽 101 v_383 活红木等后至写入可覆写已
  // 登记树的冠格（vanilla SkipTiles={21,467,226,237} 不含树干=原版语义覆写，tile
  // 侧无债）——管线尾修剪幽灵登记（冠格失活/非树族即出表），防运行期砍伐判定/
  // 树冠摆动误读残条目。GGGG 的 Flowers 尾修剪只覆盖槽 90 时点，本修剪收全尾段。
  {
    // sheetOfInternal：内部 id → 原版 sheet（TILE_DEFS.vanilla.sheet）。
    // ★须修剪 gs.genTrees（finalize `world.trees = gs.genTrees` 会整表覆写）
    const sh2 = (t: number) => TILE_DEFS[t]?.vanilla?.sheet ?? -1;
    const alive = (tr: { x: number; y: number; h: number }) => {
      const i = store.idx(tr.x, tr.y);
      if (!store.flags[i]) return false;
      const s = sh2(store.type[i]!);
      return s === 5 || s === 23 || s === 323;
    };
    ctxGs[0]!.genTrees = ctxGs[0]!.genTrees.filter(alive);
    world.trees = ctxGs[0]!.genTrees;
  }
}

function multitileSweepPass({ store }: GenCtx) {
  runMultitileFragmentSweepPass(store);
}

// ---- Batch D 顺序归位包装(2026-08-13)----
// 原版注册序:GrassWall(19734) < SpawnStarterNPCs(19830,读档侧) < Trees(20085)
// < AlchemyHerbs(20109) < DyePlants(20126) < WebsInSpiderCavesAndHoney(20140)
// < GrassPlants(20232) < GlowingMushroomPlants+JunglePlants(20278) < Vines(20338)
function treesPass({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenySome(gs.seedFlags)) return;         // ★IIIII44 cs:20105
  runTreePass(store, rng, gs);
}

function alchemyHerbsSlot({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:20129
  runAlchemyHerbsPass(store, rng, gs);
}

function websInSpiderCavesSlot({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenySome(gs.seedFlags)) return;         // ★IIIII44 cs:20160
  runWebsInSpiderCavesPass(store, rng, gs);
}

function grassPlantsSlot({ store, rng }: GenCtx) {
  // ★IIIII44：GrassPlants(cs:20229)/GlowingMushroomPlants+JunglePlants(cs:20287)
  //   均 `!Skyblock.denySomeGeneration` 整门——天空盒两支全跳（含南瓜季臂=pass 内部，
  //   原版整 pass 不进）
  if (sbDenySome(ctxGs[0]?.seedFlags)) return;
  // GrassPlants(20232)/GlowingMushroomPlants(20278) 是两个独立 GenPass
  rng.reseed(ctxGs[0]!.seed); // ▶GrassPlants cs:20232
  // ★IIIII16：南瓜季臂（cs:20232-20248，halloweenGen||endlessHalloween 门在函数体内；
  //   位于地表植物散布循环之前=原版 pass 头位）
  pumpkinSeasonArm(store, rng, ctxGs[0]!);
  runGrassPlantsPass(store, rng);
  rng.reseed(ctxGs[0]!.seed); // ▶GlowingMushroomPlants cs:20278
  const gs = ctxGs[0];
  if (gs) runGlowingMushroomPlantsPass(store, rng, gs);
}

function caveWallVarietyPass({ prog, rng, store }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:16805
  runCaveWallVarietyPass(store, rng, gs, prog);
}

// 苔藓（原版 MossAndMossCaves cs:17573-17833）
function vanillaMoss({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  // 原版门 cs:17596 `!Skyblock.denyAllGeneration && !worldIsFrozen &&
  //   (!notTheBees || remixWorldGen || dontStarveWorldGen)`——★IIIII44 补前两项：
  //   skyblock/永冬世界苔藔全跳（旧条件只有 NTB 半边且放天空盒跑苔藔=与原版相悖）
  const f = gs.seedFlags;
  if (sbDenyAll(f) || f.worldIsFrozen ||
      (f.notTheBees && !f.remix && !f.theConstant)) return;
  runMossAndMossCavesPass(store, rng, gs);
}

// 草墙（原版 SurfaceDirtWallsToGrassWalls cs:19734-19824）
function vanillaGrassWall({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  runGrassWallPass(store, rng, gs);
}

// ★IIIIIII6：起始镇民（原版 SpawnStarterNPCs cs:19848-20068）。掷流 = 每命名镇民
// 2×Next(名字类目宽)（GiveTownUniqueDataToNPCsThatNeedIt），白兔另有 variant/B 两掷；
// RunPass 每 pass 头重播种子（WorldGenerator.cs:497）故不外溢下游 pass——starterNpcsPass
// 内部注有逐行锚点
function starterNpcsSlot(ctx: GenCtx) {
  // ★IIIII194：gs 透传——EmptyTile 实体面（wgNpcs）登记域
  starterNpcsPass({ store: ctx.store, rng: ctx.rng, world: ctx.world, gs: ctxGs[0]! });
}

// 海滩装饰：贝壳堆 + 海藻（原版 ShellPiles pass + GrowCheckSeaweed）
function vanillaBeachDecor({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:16367
  runBeachDecorPass(store, rng, gs);
}

// 引力沙（原版 GravitatingSandCleanup cs:15198-15226）：地表内悬空 Falling 系落定
// （导出签名保持只读 store——caves-checkpoint 直调本函数对账,勿内嵌其他 pass）
export function gravitatingSandPass({ store }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  runGravitatingSandPass(store, gs);
}

// 引力沙槽 = GravitatingSand(#36) + OceanCaves(#37)（cs:15198 → cs:15228 注册序，
// 2026-08-16 归位——此前 OceanCaves 在 vanillaBiomes 尾早于引力沙，清点表偏差①）
function gravitatingSandSlot(ctx: GenCtx) {
  gravitatingSandPass(ctx);
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenyAll(gs.seedFlags)) return;                 // ★IIIII44 cs:15242
  const { store, rng } = ctx;
  rng.reseed(gs.seed); ctx.prog?.beginVan('Ocean Caves');   // ▶OceanCaves cs:15228
  // 海洋洞窟蠕虫+宝藏点记录(→「雕像宝箱」槽 UnderwaterChests 消费)
  ctxOceanTreasures[0] = runOceanCavesPass(store, rng, gs);
  // ★IIIII98 探针钩（dormant，零开销）：海洋宝藏点对单 pass 反演重放仪可见
  try { (globalThis as { __swOceanTreasures?: unknown }).__swOceanTreasures = ctxOceanTreasures[0]; } catch { /* probe */ }
}

// 地下丛林树（原版 UndergroundJungleTrees cs:17952-17970 + GrowUndergroundTree
// cs:31007）：全列 × [worldSurface-1,h-350) Next(10)==0 门 → 丛林草基座地下树
function undergroundJungleTreesSlot({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs || sbDenyAll(gs.seedFlags)) return;          // ★IIIII44 cs:17969
  rng.reseed(gs.seed); // ▶UndergroundJungleTrees cs:17952
  runUndergroundJungleTreesPass(store, rng, gs);
}

// 快清理（原版 QuickCleanup cs:17987-18107 五子段，见 QuickCleanupPass.ts 头注）
function quickCleanupSlot({ store, rng }: GenCtx) {
  const gs = ctxGs[0];
  if (!gs) return;
  if (sbDenyAll(gs.seedFlags)) return;                 // ★IIIII44 cs:18004
  rng.reseed(gs.seed); // ▶QuickCleanup cs:17987
  // ★UUUUUU：NotTheBees() 槽头（cs:17993——progress 门后首掷消费者位）
  if (gs.seedFlags.notTheBees && !gs.seedFlags.skyblock) runNotTheBees(store, rng, gs);
  runQuickCleanupPass(store, rng, gs);
}

// 原版 pass 与旧 pass 的桥接存储(单次生成生命周期)
const ctxGs: [GenState | null] = [null];
/** OceanCaves(生物群系槽 15228) → UnderwaterChests(雕像宝箱槽 17343) 的宝藏点跨槽传递 */
const ctxOceanTreasures: [Array<{ x: number; y: number }>] = [[]];
/** JungleShrines(结构槽 16059) → ChestsInJungleShrines(雕像宝箱槽 17308) 的神龛坐标跨槽传递 */
const ctxShrineSpots: [Array<{ x: number; y: number }>] = [[]];
/** 探针/测试用：最近一次生成的 GenState（山丘坐标等） */
export function lastGenState(): GenState | null { return ctxGs[0]; }
/** 探针用（WWW 批 golden 基座重放 rig）：注入 GenState 到生成期槽位——生产路径勿用。 */
export function __setGenStateForProbe(gs: GenState | null): void { ctxGs[0] = gs; }

function nextFrame(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}


// ---------- 地狱层(原版 Underworld pass,L5952,完整) ----------
// 1) 边界随机走(h-190..h-160),界上~20格灰烬,界下清空;
// 2) 岩浆线随机走(h-120..h-60),线以下空气灌岩浆;
// 3) 大灰烬丘陵(addTile 填充虚空)+ 横向灰烬团 + 挖掘隧道(填岩浆);
// 4) 底部 h-145/144 岩浆层 + 地狱石 58 矿脉
function hellPass({ store, rng }: GenCtx) {
  const gsUW = ctxGs[0];
  if (!gsUW) return;
  if (sbDenyAll(gsUW.seedFlags)) return;               // ★IIIII44 cs:13711
  runUnderworldPass(store, rng, gsUW);
}

/** 地狱专用 runner:超界安全(地狱区常越界) */
function tileRunnerHell(st: World['store'], rng: RNG, gs: GenState, i: number, j: number,
  strength: number, steps: number, type: number, addTile: boolean,
  speedX: number, speedY: number, noYChange: boolean): void {
  tileRunner(st, rng, gs, i, Math.max(2, Math.min(st.h - 3, j)), {
    strength, steps, type, addTile, speedX, speedY, noYChange,
  });
}


// ---------- 墓园群系（原版 SpawnGraveyardBiomesEverywhere cs:25074-25096） ----------
// 调用位 = PotsGraveyardsAndBoulderPiles pass 首段（cs:18108-18120）——**秘密种子专属**：
//   (dontStarve && (drunk || getGood) && !tenthAnniversary) || graveyardBloodmoonStart
// 普通世界不调用（墓园的常态来源 = 玩家自放墓碑 tile 85 计数，SceneMetrics 侧已就位）。
// 每处 SpawnGraveyardBiome（cs:25098-25165）：锚点上下归位 → 81×81 排斥扫描 →
// 5000 次尝试放 2×2 墓碑 + 写 Epitaph 碑文（cs:25161——RandomText.ts 数据的唯一消费端）。
const GY_EXCLUDE_SHEETS = new Set([
  25, 203, 53, 191, 383, 226, 225, 367, 368, 57, 70, 189,   // cs:25124 字面 id
  ...TILE_DUNGEON_SHEETS,                                    // tileDungeon[] 全表（★BJ187 单源 data/tiles.ts）
  // ★IIIII214 勘误：曾写 {481,482,483}（与 Pots pass 的字面 type 判定混淆）——原版
  //   tileDungeon[] 实为 {41,43,44,677,678,679}（1457≡1458）。本 seed 482 全图 5706 格
  //   （y459..904 恰地下墓园带）——曾致 81×81 扫描误拒整处墓园（本轮 rig 对拳实证惰性：
  //   本链无箱体命中 482,但语义仍须归位）。
]);

/** IsTileNearby（cs:8828-8850）：type!=235 时步长 1 的方形邻域扫描 */
function isTileNearby(store: TileStore, x: number, y: number, sheet: number, distance: number): boolean {
  for (let i = x - distance; i <= x + distance; i++) {
    for (let j = y - distance; j <= y + distance; j++) {
      if (!store.inBounds(i, j)) continue;
      if (store.flags[store.idx(i, j)] && TILE_DEFS[store.type[store.idx(i, j)]]?.vanilla?.sheet === sheet) {
        return true;
      }
    }
  }
  return false;
}

/** 墓园 pass 触发门（cs:18110-18120 原文条件）：
 *  `!Skyblock.denySomeGeneration && ((dontStarve && (drunk || getGood) && !tenthAnniversary)
 *   || SecretSeed.graveyardBloodmoonStart.Enabled)`
 *  注：1.4.5.6 "getfixedboi"（Everything）七依赖全开（WorldSeedOption_Everything.cs:24-31，
 *  含 DontStarve 与 Anniversary）→ 被最后的 !tenthAnniversary 否决（S0-2 后 parseSeed
 *  同表全置，与原版 zenith 逐门同值）。 */
export function graveyardSeedGate(sf: import('./SeedEasterEggs').SeedFlags): boolean {
  if (sf.skyblock) return false;                                    // :18110 Skyblock.denySomeGeneration
  return (sf.theConstant && (sf.drunkWorld || sf.getGoodWorld) && !sf.tenthAnniversary)
    || !!sf.graveyardBloodmoonStart;                                 // :18117-18120
}

export function spawnGraveyardBiome(
  store: TileStore, rng: RNG, world: World, X: number, Y: number,
): void {
  const TOMB = TILE_BY_KEY['tombstone_v'];
  if (TOMB === undefined) return;
  const num = 40;                 // cs:25100 半径
  const distance = 3;             // cs:25101 墓碑排斥距离
  const num2 = 5000;              // cs:25102 尝试次数
  const underworldLayer = store.h - 200;   // Main.UnderworldLayer = maxTilesY-200（Main.cs:2863）
  // 锚点归位（cs:25103-25119）：先向上跳出实心，再下落到首个实心
  while (store.inBounds(X, Y) && store.flags[store.idx(X, Y)]) {
    Y--;
    if (Y < 100) return;          // cs:25106-25109
  }
  Y++;
  while (store.inBounds(X, Y) && !store.flags[store.idx(X, Y)]) {
    Y++;
    if (Y > underworldLayer - 100) return;   // cs:25115-25118
  }
  if (!store.inBounds(X, Y)) return;
  // 81×81 排斥扫描（cs:25120-25129）：命中任一排斥族 tile 整处放弃
  // （anyShimmer 涂层门：生成期无任何 tile 带微光涂层，恒 false，省略即等价）
  for (let i = X - num; i <= X + num; i++) {
    for (let j = Y - num; j <= Y + num; j++) {
      if (!store.inBounds(i, j) || !store.flags[store.idx(i, j)]) continue;
      if (GY_EXCLUDE_SHEETS.has(TILE_DEFS[store.type[store.idx(i, j)]]?.vanilla?.sheet ?? -1)) return;
    }
  }
  for (let k = 0; k < num2; k++) {
    // cs:25132-25133：Next(-40, 41)（含 +40）
    let num3 = X + rng.int(-num, num);
    let num4 = Y + rng.int(-num, num);
    // ★IIIII214 休眠探针（照 __swPotCap/__i54Ctx 先例,logging-only 零掷零写）：
    //   墓园逐候选观测（对拳 x86 rig SW_GRVLOG 同格式）
    try { (globalThis as { __swGrvCand?: (k: number, x: number, y: number, X: number, Y: number) => void }).__swGrvCand?.(k, num3, num4, X, Y); } catch { /* probe */ }
    // cs:25134-25136：InWorld(num3,num4,50) 且目标格须空气
    if (num3 < 50 || num4 < 50 || num3 >= store.w - 50 || num4 >= store.h - 50) continue;
    if (store.flags[store.idx(num3, num4)]) continue;
    // cs:25138-25146：向下落到首个实心（越界 55 边距 → 钉在 maxTilesY-50）
    while (store.inBounds(num3, num4) && !store.flags[store.idx(num3, num4)]) {
      num4++;
      if (num3 < 55 || num4 < 55 || num3 >= store.w - 55 || num4 >= store.h - 55) {
        num4 = store.h - 50;
        break;
      }
    }
    num4--;                        // cs:25147：锚格定在首实心上一格
    // cs:25148-25151 放置门禁：右邻非空 / 3 格内有墓碑 / 落点有液体 /
    // 下方双列非实心支撑 → 全部 continue
    if (!store.inBounds(num3, num4) || !store.inBounds(num3 + 1, num4 + 1)) continue;
    if (store.flags[store.idx(num3 + 1, num4)]) continue;
    if (isTileNearby(store, num3, num4, 85, distance)) continue;
    if (store.liquid[store.idx(num3, num4)] !== 0) continue;
    let supported = true;
    for (const dx of [0, 1]) {
      const gi = store.idx(num3 + dx, num4 + 1);
      // ★IIIII214 主刀：支撑判定须读**生成期 tileSolid**（x86 `Main.tileSolid[type]`，
      //  cs:25149-25151）——曾读裸 TILE_DEFS.solid（运行期碰撞语义），绕过 solidOverrides
      //  覆写表：神庙陈设/洞穴墙头翻 `flipGenSolid([162],false)`（薄冰 162 非实心，
      //  1457 WorldGen.cs:17853≡1458）后 x86 拒收薄冰地面候选而 JS 仍受理 → 墓碑多放
      //  （grv 链 429 vs x86 396）+ 掷流错位级联全链（rig 门探针 g6=0 实证）。
      if (!store.flags[gi] || !vanGenSolidType(store.type[gi])) { supported = false; break; }
    }
    if (!supported) continue;
    // cs:25152-25155：支撑格清坡面/半砖
    for (const dx of [0, 1]) {
      const gi = store.idx(num3 + dx, num4 + 1);
      store.slope[gi] = 0;
      store.half[gi] = 0;
    }
    // PlaceTile(num3, num4, 85, style=Next(6))（cs:25156）。tile 85 的 TileObject 锚 =
    // 【底行左格】（同 Projectile aiStyle17 的落点语义——Tombstone.ts 注释 :23689）：
    // 对象占 num4-1..num4 两行，支撑在 num4+1。净空不足（Place2x2Horizontal false）则
    // 跳过且不立碑。
    // ★IIIII214：`genRand.Next(6)` 是 **调用点实参**，C# 先于 PlaceTile 体无条件求值——
    //   净空败仍耗 1 掷（cs:25156）。曾置于净空检查之后=败路零掷 → 掷流相对 x86 前移
    //   （rig 逐候选日志：同候选 x86 拒收耗 2 掷 / JS 放置耗 4 掷后错一位级联）。
    const style = rng.int(0, 5);
    let clear = true;
    for (let dy = -1; dy <= 0 && clear; dy++) {
      for (let dx = 0; dx <= 1; dx++) {
        if (store.flags[store.idx(num3 + dx, num4 + dy)]) { clear = false; break; }
      }
    }
    if (!clear) continue;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        store.setTileSilent(num3 + dx, num4 - 1 + dy, TOMB, style * 36 + dx * 18, dy * 18);
      }
    }
    // Sign.ReadSign/TextSign（cs:25158-25162）：ReadSign 按 frameX/Y 归一到对象【左上】格
    // （Sign.cs:26-30 num%=2 / num2%=2 回退），Tombstone.ts 的 {x, y=top} 同口径。
    // ★IIIII214：碑文选位 = Language.RandomFromCategory("Epitaph", genRand)（cs:25161）
    //   → LanguageManager.RandomFromCategory `(random??Main.rand).Next(value.Count)` ——
    //   **无条件耗生成主流 1 掷**（x86 Epitaph 类别恒存在,47 键;曾走 Math.random 且
    //   测试环境 l10n 包未加载时零耗 → 每座成功立碑掷流差 1）。此处显式掷 Next(47),
    //   文案经 IndexedFromCategory 同索引取（LanguageManager.cs:431 对称位）。
    const epitaphIndex = rng.int(0, 46);
    if (!world.signs.some((s) => s.x === num3 && s.y === num4 - 1)) {
      world.signs.push({ x: num3, y: num4 - 1, text: Lang.indexedFromCategory('Epitaph', epitaphIndex) ?? '' });
    }
  }
}

export function spawnGraveyardBiomesEverywhere(
  store: TileStore, rng: RNG, world: World, gs: GenState,
): void {
  const num = Math.floor(store.w / 4200);    // cs:25076 C# int/int 截断（小/中 1，大 2）
  const bd = gs.beachDistance;               // 380（WorldGen.cs:4102 常量）
  const underworldLayer = store.h - 200;
  // 地表批（cs:25077-25089）：worldSurface>150 时 10×num 处，锚 y ∈ [150, worldSurface)
  if (gs.worldSurface > 150) {
    const hi = store.w - bd - 100;
    if (bd + 100 < hi) {
      for (let i = 0; i < 10 * num; i++) {
        let num2 = rng.int(bd + 100, hi - 1);            // cs:25081 Next(bd+100, w-bd-100)
        while (num2 > store.w * 0.48 && num2 < store.w * 0.52) {  // cs:25082-25085 避开出生带
          num2 = rng.int(bd + 100, hi - 1);
        }
        const y = rng.int(150, Math.max(150, gs.worldSurface - 1)); // cs:25086 Next(150, worldSurface)
        spawnGraveyardBiome(store, rng, world, num2, y);
      }
    }
  }
  // 地下批（cs:25090-25095）：30×num 处，锚 y ∈ [worldSurface+50, underworldLayer-100)
  const lo = gs.worldSurface + 50;
  const hi2 = underworldLayer - 100;
  if (bd + 100 < store.w - bd - 100 && lo < hi2) {
    for (let j = 0; j < 30 * num; j++) {
      const x = rng.int(bd + 100, store.w - bd - 100 - 1); // cs:25092
      const y2 = rng.int(lo, hi2 - 1);                     // cs:25093
      spawnGraveyardBiome(store, rng, world, x, y2);
    }
  }
}

// ---------- 瓦罐散布 ----------
// ★BJ331：prog 接线（vanilla Pots cs:18215 逐尝试 Set(num9/num7)——曾缺线=大世界
//   本 pass 静默 34s 被静默看门狗误报「疑似卡死」；传参零 RNG 面）
function potPass({ store, rng, world, prog }: GenCtx) {
  // 原版 Pots pass(1.4.5.6 WorldGen.cs:18108-18286)——实现体外提 vanilla/PotsPass.ts
  // （尾部清剿批 2026-08-17：行为/掷序零变化；样式链/PlacePot 细注见彼处）。
  const gs = ctxGs[0];
  if (!gs) return;
  // ★IIIII44：PotsGraveyardsAndBoulderPiles 整门 cs:18125 `!Skyblock.denySomeGeneration`
  //   （teleporter/墓园/巨石三角/瓦罐四段全在门内）——天空盒世界整 pass 跳过
  //   （graveyardSeedGate 的 skyblock 早退是其子集;x86 实证 slot71 零掷）。
  if (sbDenySome(gs.seedFlags)) return;
  // ---- ★1457 传送门放置（TeleporterGenerator，cs:18128-18134 本 pass 首段，
  //      先于墓园/瓦罐消耗 RNG 流；"beam me up" 秘密种子专属，普通世界零掷）----
  //  skyblock 变体臂 cs:16700-16705 登记不接（本仓无 skyblock 生成管线）。
  //  spawn 距门传 (0,0)：生成期 Main.spawnTile 尚为静态缺省 0（clearWorld/Reset
  //  均不复位，SpawnPoint pass cs:19605 在本 pass 之后）→ <20 门恒不触发
  runTeleporterPass(store, rng, gs, {
    addTeleporters: !!gs.seedFlags?.addTeleporters,
    dualDungeons: !!gs.seedFlags?.dualDungeons,
    skyblock: false,                                // cs:16700 臂未接（见上注）
    spawnX: 0,
    spawnY: 0,
  });
  // ---- 墓园群系（cs:18110-18120：本 pass 首段，先于瓦罐消耗 RNG 流）----
  // 门见 graveyardSeedGate（秘密种子专属；普通世界零墓碑=原版常态）
  if (graveyardSeedGate(gs.seedFlags)) {
    spawnGraveyardBiomesEverywhere(store, rng, world, gs);
  }
  // ---- ★QQQQQQQQ 位次勘误（1457 cs:18135-18204）：noTraps/errorWorld 巨石三角段
  //      归属 **本 pass**（teleporters/墓园段之后、瓦罐主循环之前）——SSSSSS 批曾错挂
  //      PilesPass 头 → notraps 链 #71 起全流位漂移。执行序=原版注册序。
  runBoulderPileSection(store, rng, gs);
  runPotsPass(store, rng, gs, prog);
}

/** tile 379（SpawnPoint 回避族，cs:19683/19704-19707：列扫描跳过 + IsTileNearby(10) 重试） */
const TILE_379 = TILE_BY_KEY['v_379_bubble'] ?? -1;

// ---------- 矿石 ----------
// 已由 vanilla/ShiniesPass.ts（原版 pass 27/36）整体替换，旧 orePass/growOreBlob 删除

// ---------- 液体 ----------
// 已由 vanilla/LakesPass.ts（原版 pass 31）替换，旧 liquidPass 删除

// ---------- 表面 ----------
function surfacePass({ store, surface, world, rng }: GenCtx) {
  const gs0 = ctxGs[0];
  // 铺草（原版 SpreadingGrassOnSurfaceSunflowersEvilsOnSurfaceAndLavaCleanup cs:18349-18460）：
  //  段① 丛林草 3×3 邻接泥土填充 + 地表暴露石/黏土/矿 7×7 扫描转周边群系；
  //  段② 逐列 SpreadGrass 递归扩散（flag2 空气重置——洞穴口露土处也补草）；
  //  ★IIII191 段③④⑤⑥ remix 臂（cs:18484-18573）——见 spreadingGrassPass 尾注。
  //  Trees/AlchemyHerbs/GrassPlants/GlowingMushroomPlants 曾内嵌于此（地表矿石/倒木/
  //  陷阱/矿骨堆/草墙之前）——2026-08-13 按 1456 注册序拆出独立槽归位（Batch D）
  //  ★UUUUUU：NTB 整 pass 跳过（cs:18351 `(!notTheBees || remix || tenth)`——蜂蜜
  //  世界地表已是泥/丛林草，SpreadingGrass 不再跑；掷骰随整段消失=原版语义）
  const f0 = gs0?.seedFlags;
  // ★IIIII44：补 denyAll 半边（cs:18369 `!Skyblock.denyAllGeneration && (!notTheBees ||
  //   remixWorldGen || tenthAnniversaryWorldGen)`——旧式曾以 `!skyblock` 放行天空盒撒草,
  //   与原版相悖:x86 实证 slot73 Spreading Grass 零掷冻结）
  if (gs0 && !(f0!.notTheBees && !f0!.remix && !f0!.tenthAnniversary)
    && !sbDenyAll(f0)) {
    spreadingGrassPass(store, gs0, rng);
  }
  void surface; void world;
}

/** SpreadingGrass 段①②（cs:18354-18460）+ remix 臂③④⑤⑥（cs:18484-18573）1:1
 *  （导出供 WWW 基座重放 rig 复用；rng 为槽流 genRand——remix 臂为重掷消费者） */
export function spreadingGrassPass(store: World['store'], gs: GenState, rng: RNG) {
  const w = store.w;
  const h = store.h;   // ★IIII191：remix 臂⑤⑥ y 域用（cs:18518 num11 < maxTilesY-10 等）
  const sheetAt = (x: number, y: number): number => {
    if (!store.inBounds(x, y)) return -1;
    const i = store.idx(x, y);
    return store.flags[i] ? (TILE_DEFS[store.type[i]]?.vanilla?.sheet ?? -1) : -1;
  };
  // ---- 段①（cs:18354-18432）：丛林草邻接填充 + 暴露石/矿群系转换 ----
  for (let i = 50; i < w - 50; i++) {
    for (let j = 50; j <= gs.worldSurface; j++) {
      const ii = store.idx(i, j);
      if (!store.flags[ii]) continue;
      const s = sheetAt(i, j);
      if (s === 60) {
        // 丛林草 3×3 邻接的泥土(0)：上格空 → 60（草）否则 59（泥）
        for (let k = i - 1; k <= i + 1; k++) {
          for (let l = j - 1; l <= j + 1; l++) {
            if (!store.inBounds(k, l)) continue;
            const ki = store.idx(k, l);
            if (store.flags[ki] && sheetAt(k, l) === 0) {
              store.type[ki] = !store.flags[store.idx(k, l - 1)]
                ? TILE_BY_KEY['v_60_jungle_grass_block']! : TILE_BY_KEY['mud']!;
            }
          }
        }
      } else if (s === 1 || s === 40 || ORE_SHEETS.has(s)) {
        // 石/黏土/矿：7×7 扫描定目标群系 + 上方是否有露天（n<j 且无墙）
        let flag = false;
        let num2 = 0;
        for (let m = i - 3; m <= i + 3; m++) {
          for (let n = j - 3; n <= j + 3; n++) {
            if (!store.inBounds(m, n)) continue;
            const ni = store.idx(m, n);
            if (store.flags[ni]) {
              const ns = sheetAt(m, n);
              if (ns === 53 || num2 === 53) num2 = 53;
              else if (ns === 59 || ns === 60 || ns === 147 || ns === 161 || ns === 199 || ns === 23) num2 = ns;
            } else if (n < j && store.wall[ni] === 0) {
              flag = true;
            }
          }
        }
        if (flag) {
          switch (num2) {
            case 23:
            case 199:
              // 腐化/猩红：上格有块 → 不转（num2 归 0 = 转泥土）
              if (store.flags[store.idx(i, j - 1)]) num2 = 0;
              break;
            case 59:
            case 60:
              // cs:18421 jungleMinX/MaxX 此 pass 时仍为 Reset 初值 -1/-1（cs:21004
              // 才赋值）→ 恒不触发，bug-for-bug 保留
              break;
            default:
              break;
          }
          // cs:18431：无条件 type = num2（num2=0 即转泥土——露天石/黏土/矿泥化）
          store.type[ii] = num2 === 0 ? T.DIRT : sheetToTile(num2);
        }
      }
    }
  }
  // ---- 段②（cs:18432-18460）：逐列 SpreadGrass 递归（flag2=空气无墙时重置）----
  for (let x = 10; x < w - 10; x++) {
    let flag2 = true;
    for (let y = 0; y < gs.worldSurface - 1; y++) {
      const yi = store.idx(x, y);
      if (store.flags[yi]) {
        if (flag2 && sheetAt(x, y) === 0) {
          // SpreadGrass(x, y, 0, 2, repeat)（cs:75210）——泥→草递归扩散，
          // 深度上限近似原版 grassSpread≤1000（try/catch 栈溢出回退）
          spreadGrass(store, x, y, T.DIRT, T.GRASS, true, gs.worldSurface);
        }
        if (y > gs.worldSurfaceHigh) break;
        flag2 = false;
      } else if (store.wall[yi] === 0) {
        flag2 = true;
      }
    }
  }
  // ---- ★IIII191 remix 臂（cs:18484-18573）——Don't Dig Up 表面带整段，此前整缺 =
  //      mile8 REMIX #73 Spreading_Grass 首差域（A=8/T=347,710/W=24,524/L=17,214/
  //      Lt=15,154 @ (3701,70)，x86 金标 pass73 R=11,590,708 掷 vs JS 段①②零掷）。
  //      ③孤块草化 ④remix 向日葵 ⑤全域邪恶转化（||短路掷骰）⑥出生腔清液+
  //      QuickWater(-2) 括弧（GenSolid 时间线注「SpreadingGrass cs:18556/18570-71
  //      remix 翻转不接线,备案」在本批清偿）。1457≡1458 同域（1458 增量对账零变更）。
  if (!!gs.seedFlags.remix) {
    // 段③（cs:18487-18496）：每列掷 Next(-1,2) 定起始行（列头活掷,被弃 x/y 判例族）；
    //   活性泥土(sheet0) 八邻有缺 → 裸 type=2 直写（活性位/帧/漆不动,同 C# 赋值）
    for (let x = 5; x < w - 5; x++) {
      for (let y = gs.remixSurfaceLayerLow + rng.int(-1, 1); y < gs.remixSurfaceLayerHigh; y++) {
        if (!store.inBounds(x, y)) continue;
        const ii = store.idx(x, y);
        if (!store.flags[ii] || sheetAt(x, y) !== 0) continue;
        let edge = false;
        for (let dx = -1; dx <= 1 && !edge; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            if (dx === 0 && dy === 0) continue;
            if (!store.flags[store.idx(x + dx, y + dy)]) { edge = true; break; }
          }
        }
        if (edge) store.type[ii] = T.GRASS;
      }
    }
    // 段④（cs:18498-18507）：remix 向日葵——type==2 为**裸 type 读不问活性**（幽灵草
    //   同受理）；上格非活性才掷 Next(20)（两门后短路）；命中 PlaceTile(x,y-1,27,mute)
    //   → PlaceSunflower（cs:60643-60645 case27=PlaceSunflower+SquareTileFrame,完整
    //   2×4 写时级联恒 no-op 未移植——SurfaceDecorPasses 同判例）。PlaceSunflower 的
    //   y>worldSurface 门带 !Main.remixWorld 豁免（cs:54100-54102）,remix 深带可放置。
    for (let x = 5; x < w - 5; x++) {
      for (let y = gs.remixSurfaceLayerLow + rng.int(-1, 1); y < gs.remixSurfaceLayerHigh; y++) {
        const ii = store.idx(x, y);
        const sh = TILE_DEFS[store.type[ii]]?.vanilla?.sheet ?? -1;
        if (sh !== 2 || store.flags[store.idx(x, y - 1)]) continue;
        if (rng.nextInt(20) !== 0) continue;
        placeSunflower(store, rng, gs, x, y - 1);
      }
    }
    // 段⑤（cs:18509-18552）：全域邪恶转化——crimson?4:1；门条件三支 || 逐支短路掷骰
    //   （`y<ws+Next(3)` 每格必掷 1;假才掷左带 `x<num9+Next(3)`;再假才掷右带
    //   `x>=w-num9-Next(3)`——命中格 1/2/3 掷可变）;命中 → Convert(x,y,conv)
    //   （drunk 左右分流各掷 Next(-2,3)）+ color/wallColor 归零（Convert 亦写墙）。
    const conv = gs.crimson ? 4 : 1;
    const num9 = Math.trunc(w / 7);
    for (let x = 10; x < w - 10; x++) {
      for (let y = 10; y < h - 10; y++) {
        let hit: boolean;
        if (y < gs.worldSurface + rng.nextInt(3)) {
          hit = true;
        } else if (x < num9 + rng.nextInt(3)) {
          hit = true;
        } else {
          hit = x >= w - num9 - rng.nextInt(3);
        }
        if (!hit) continue;
        const ii = store.idx(x, y);
        if (!!gs.seedFlags.drunkWorld) {
          // cs:18522-18547：drunk 半场分流（Next(-2,3)=int(-2,2) 双闭三值域 -2..2）
          if (gs.crimsonLeft) {
            if (x < Math.trunc(w / 2) + rng.int(-2, 2)) convertSingleCell(store, rng, gs, x, y, 4);
            else convertSingleCell(store, rng, gs, x, y, 1);
          } else if (x < Math.trunc(w / 2) + rng.int(-2, 2)) {
            convertSingleCell(store, rng, gs, x, y, 1);
          } else {
            convertSingleCell(store, rng, gs, x, y, 4);
          }
        } else {
          convertSingleCell(store, rng, gs, x, y, conv);
        }
        store.paint[ii] = 0;      // cs:18548 color(0)
        store.paintWall[ii] = 0;  // cs:18549 wallColor(0)
      }
    }
    // 段⑥（cs:18554-18572）：出生腔清液——[225] 实心括弧（开）→ QuickWater(-2) 全图
    //   单趟沉降（生成期语义：首尾 ShimmerRemoveWater+LiquidInteractionsCleanup;
    //   落水分型=remix 恒改写臂 Liquid.cs:182-185 + 地牢墙豁免 :186-188）→ 中央带
    //   (0.31w..0.69w+15)×(h-200..h-135) 液体清零 → [225]=false、[484]=false。
    //   一次性 LiquidSim 接线=runExtraLiquidAddBubbleBlocks 同款（★IIIII100d passRand
    //   入 pass 流;solidNP←当前 GenSolid 面板,含 225=true——先翻转后注入保序）。
    flipGenSolid([225], true);
    {
      const sim = new LiquidSim({ store, seed: gs.seed } as unknown as World);
      sim.isGeneratingOrLoadingWorld = true;
      sim.generatingWorld = true;
      sim.passRand = (max) => rng.nextInt(max);
      sim.passRng = rng;
      sim.genWaterLine = gs.waterLine;
      // 地牢墙豁免盒（liquidSettlePass 同构重建：CreatePotentialDungeonBounds 半图矩形）
      {
        const edge = Math.floor(w * 0.05);
        const mid = Math.floor(w * 0.55);
        const d = gs.dungeonSide < 0
          ? { x0: edge, x1: Math.floor(w * 0.45), y0: Math.floor(gs.worldSurface) + 10, y1: h - 210 }
          : { x0: mid, x1: w - edge, y0: Math.floor(gs.worldSurface) + 10, y1: h - 210 };
        sim.dungeonWaterExempt = (x, y, wl) => x >= d.x0 && x <= d.x1 && y >= d.y0 && y <= d.y1
          && (wl === 7 || wl === 8 || wl === 9 || (wl >= 94 && wl <= 99));
      }
      sim.remixWaterRule = true;    // ★IIIII58：remix 落水分型带（本臂恒真）
      sim.remixLavaLine = gs.lavaLine;
      sim.remixRockLevel = gs.rockLevel;
      sim.remixOceanLevel = (gs.worldSurface + gs.rockLevel) / 2 + 40;
      sim.remixWorldGen = true;
      sim.dualDungeonsSeed = !!gs.seedFlags.dualDungeons;
      if (gs.shimmerX > 0) sim.shimmerCenter = { x: gs.shimmerX, y: gs.shimmerY };
      sim.applyGenSolidOverrides(snapshotGenSolid());
      flipGenSolid([379], true);    // Liquid.cs:105 粘性（quickWater 头臂,JS 侧显式）
      setBoulderSolidity(false);
      flipGenSolid([546], false);
      sim.quickWater();
      sim.dispose();
      setBoulderSolidity(true);
      flipGenSolid([546], true);
    }
    const x12 = Math.trunc(w * 0.31), x13 = Math.trunc(w * 0.69), y14 = h - 135;
    for (let x = x12; x < x13 + 15; x++) {
      for (let y = h - 200; y < y14; y++) store.liquid[store.idx(x, y)] = 0;
    }
    flipGenSolid([225], false);
    flipGenSolid([484], false);
  }
}

// TileID.Sets.Ore（TileID.cs:403）——段① 的"矿"判定；★BJ203 收编单源
// data/tiles.ts:ORE_SHEETS（同名 import,tests/tile-domain-sentinel §6h）
/** sheet id → 本仓内部 tile id（段① 转换目标用；仅 53/59/60/147/161/199/23 可能命中） */
const SHEET_TO_TILE = new Map<number, number>();
{
  TILE_DEFS.forEach((d, id) => {
    const sh = d?.vanilla?.sheet;
    if (typeof sh === 'number' && [53, 59, 60, 147, 161, 199, 23].includes(sh) && !SHEET_TO_TILE.has(sh)) {
      SHEET_TO_TILE.set(sh, id);
    }
  });
}
function sheetToTile(sheet: number): number {
  return SHEET_TO_TILE.get(sheet) ?? T.DIRT;
}

// ---------- 结构（地下小屋 + 宝箱） ----------
// 已删除:legacy structurePass/buildHut/placeChest。原版管线下 CaveHousePass(七主题
// 地下小屋)/BuriedChestsPass/SurfaceChestsPass/UnderwaterChestsPass 在生物群系 pass 内
// 完整覆盖(见 vanillaBiomes),legacy 版会造成双倍密度+索引帧宝箱(已修的 bug 源)。

// ---------- 收尾：出生点（选最平坦区域并整平） ----------
// sheet id → 贴图表 [宽,高]（★IIIII188 改判后仅剩 139 超页折页判据消费，见 finalize 内注；
//   数据源 public/sprites/vanilla.json）
const V_SHEET_DIM: Record<number, [number, number]> = (() => {
  const out: Record<number, [number, number]> = {};
  const t = (vanillaJson as unknown as { tiles: Record<string, { grid: [number, number]; cols: number; rows: number }> }).tiles;
  for (const [k, m] of Object.entries(t)) {
    if (!m || !m.cols || !m.rows) continue;
    out[Number(k)] = [m.cols * m.grid[0] + (m.cols - 1) * 2, m.rows * m.grid[1] + (m.rows - 1) * 2];
  }
  return out;
})();
function finalize({ store, world }: GenCtx) {
  // ★幽灵保域（2026-09-02 GH-A/GH-B 双审计定谳）：幽灵净化【删除】——原指征
  //   （存档格式无 active 位，防重读激活成浮空块）已由 serialize.ts 的 tileActive
  //   差分通道（v5）根治，active 位随档落盘=对齐原版 .wld（inactive 位随档）。
  //   x86 pre 世界有 1,471,380 幽灵格（act=0,type≠0），本净化曾使 JS pre=0：
  //   138 个裸 active(false) 保型写点（ghost-audit.tsv DEACT 族）的产出被出口
  //   一笔勾销，GERunner（WG.cs:77013 裸读 type 转化链，HardmodePass IIIII177
  //   纯 type 直写）/TileCleanup/FinalCleanup 等裸读 type 消费者失配。
  //   消费者门（vanilla 语义）：非活性格不渲染（ChunkCache 主遍 flags 门）、
  //   不碰撞（TileStore.isSolid/isPlatform/isActive active 位门=SolidTile/
  //   TileCollision :2331 首》、不挡光（TileLightScanner LightIsBlocked :154
  //   active 门）、不挡液（LiquidSim blocksLiquid flags 门=IIIII70b 在案）。
  //   仅保留幻影活性不变量：type=0 格不可带活位（裸写遗留的活位幻影）。
  for (let i = 0; i < store.type.length; i++) {
    if (store.type[i] === 0) store.flags[i] = 0; // 幻影活性(type 0 不可有 flags)
  }
  // ---- 帧净化 ★IIIII188 改判刀（2026-09-05，CLXI/IIIRS186 章移交终局）：目标域重定义。
  //      旧净化「越表即清（分带/折页解码救回为例外）」在继承帧域整族误杀：x86 世界生成
  //      存在大量【无帧直写/失帧覆写】（type 裸写不写帧；Tile.ClearTile() 不碰帧），新
  //      类型继承供体帧、越出自身表底，vanilla 不清帧原样落盘 .wld（x86 渲染端=XNA 源
  //      矩形 Clamp 溢染=原版视觉）：
  //      · LifeTree 叶 cs:28793/28804 `type=192` 裸写 → 继承树冠帧 fx2700-2790（树冠
  //        style*54 帧域）；leaf→hive 换型 cs:25471-25476（type=384 裸写，ntb）同构；
  //      · PlaceSandTrap 灭罐补沙 cs:36020-36022（t53）/沙化石边界 cs:35997-36010、
  //        36051-36056（t396/397）→ 继承瓦罐帧 fy=style*36+(l+1)*18（PlacePot
  //        cs:54537-54569，Tiles_28 108×1332 表内合法，越 53/396/75 自身表底）；
  //      · HellFort cs:33166-33169 `type=tileType(75)` 裸写 → 继承供体帧（fy1062 等）；
  //      · t638 填充 cs:20593-20595 裸写。
  //        x86 22 链终态活性越真表底帧共 2,414 格（tools/_iii188census 实测：
  //        192×2229 / 53×54 / 384×110 / 396×15 / 75×3 / 638×3）——旧净化每清一格即
  //        一帧通道伪差（x86_framed_js0），CLXI drunk 658 残差中 565 格即此源。
  //        ⇒【越真表底帧一律保留】，越表域的数据侧净化删除（曾按越表清零的既有
  //        事故账：keg/loom 象限帧（IIIII182 N3-a）、skyblock 音乐盒页帧（N5）、
  //        187 头骨石堆分带（2026-08-17）、92/93/453 竖排样式带（IIIII99d）——本刀
  //        为其结构性终局：放置侧写面已 1:1，绘制端自有解码/回退，数据侧不再代偿）。
  //      仅清【真正越界】（实存面皆空集，22 链普查零命中）：
  //      ① 非法 tile：无表 type 持帧=帧域无主（TILE_DEFS 仅 leaves(9) 无表，装饰族，
  //         生成域零活性格；x86 侧 typ=sheet 空间全表覆盖不可能出现）。
  //      ② 超页：139 音乐盒虚拟页折后仍出表（wld 帧空间 style*36 无界，绘制端
  //         TileDrawing.cs:5093-5099 `num5=frameY/2016; addFrY-=2016*num5;
  //         addFrX+=72*num5` 折页；skyblock style87=fy3132/3150 页 1 在域内=x86 原样
  //         存，本刀维持放行）。
  //      ③ 负帧：回绕区间（≥32768）=刻意的有符号偏移——棕榈 323 干身/树冠倾斜像素
  //         （65534=-2 等，VanillaTiler.ts palm 分支同约定解码）+ 65535 未定帧哨兵
  //         （normFrame 双侧归零；清哨兵会误伤 ShimmerPass/DungeonPass 的 -1 惯用法
  //         消费面）。22 链普查负帧半区全属棕榈约定（62..335 格/链），无真垃圾负帧
  //         ⇒ 维持放行（棕榈被清 → 树冠+倾斜全部消失，2026-08 前科）。
  {
    for (let i = 0; i < store.type.length; i++) {
      if (!store.flags[i]) continue;
      const d = TILE_DEFS[store.type[i]];
      const sh = d?.vanilla?.sheet;
      const fxv = store.frameX[i], fyv = store.frameY[i];
      if (sh == null) {
        // ①非法 tile（帧域无主）——生成域空集，防御性保留旧「清垃圾」语义
        if (fxv !== 0 || fyv !== 0) { store.frameX[i] = 0; store.frameY[i] = 0; }
        continue;
      }
      // ③回绕区间=有符号偏移/未定帧哨兵域，绝不可清
      if (fxv >= 32768 || fyv >= 32768) continue;
      if (sh === 139) {
        // ②超页：折页（TileDrawing.cs:5093-5099 同构）后仍出表才清；域内原样保留
        const m = V_SHEET_DIM[139];
        const page = Math.floor(fyv / 2016);
        const wx = fxv + 72 * page, wy = fyv - 2016 * page;
        if (m && (wx + 16 > m[0] || wy + 16 > m[1])) { store.frameX[i] = 0; store.frameY[i] = 0; }
      }
      // 其余（越真表底继承帧/样式带/折页域内帧）一律原样保留——vanilla 不清帧，x86 同构
    }
  }
  // ---- 出生点（原版 SpawnPoint cs:19605-19724）已归位为独立管线槽「出生点」
  //      （地表装饰之后、草墙之前——注册序 Piles(18900) < SpawnPoint(19605) <
  //      GrassWall(19734)）——见 spawnPointPass；曾内嵌本函数尾（全部 pass 之后
  //      执行）,2026-08-13 清零批归位。finalize 仅保留幽灵/帧净化与常量同步

  // 原版管线的地表/岩石线来自 TerrainPass 输出,旧 fbm 常数仅作回退
  const gs = ctxGs[0];
  if (gs) {
    world.groundLevel = gs.worldSurface;
    world.rockLevel = gs.rockLevel;
  } else {
    world.groundLevel = Math.floor(store.h * 0.28);
    world.rockLevel = Math.floor(store.h * 0.33);
  }
  // 原版树样式（RandomizeTreeStyle 掷出：边界 + 互异样式）
  if (gs) {
    world.treeX = gs.treeX;
    world.treeStyle = gs.treeStyle;
    // ★SW-FX43（2026-09-12）：caveBackX（RandomizeCaveBackgrounds 掷值,WF:1266-1268
    //  随 .wld 头落盘;此前只入 gs——导出按 treeX 派生=自建世界漂移）
    world.caveBackX = [...gs.caveBackX];
    // ★SW-FX43：worldId（Reset ⑫ 掷流位 WorldGen.cs:11364 掷值——曾照掷弃值;
    //  导出 header+footer 同值,LoadFooter :3003-3015 硬校验）
    world.worldId = gs.worldId;
    world.trees = gs.genTrees; // 砍伐整棵判定（Player/Game 消费）
  }
  // 树登记保留:树干不再被清理盒删除,world.trees 与实际树一一对应
  // (原 |t.x-sx|<=5 过滤是配合"清掉树干防幽灵树"的,已不适用;
  //  上空清理盒(3×3+5×5)已随出生点段迁往 spawnPointPass)
}

// ---------- 出生点（原版 SpawnPoint pass，注册 cs:19605 / 实现 cs:19605-19724） ----------
// 中心随机扩张采样自然地表（不改地形），叠加我们的上空净空清理盒。
// 旧实现为"找最平坦窗口+人工整平平台"——出生点是一块突兀平台，与原版自然地表不符。
// 2026-08-13 前内嵌 finalize 尾（全部 pass 之后执行）——现按注册序归位为独立槽
// （「地表装饰」之后、「草墙」之前）。
// ★IIIII44：skyblock 加型槽（vanilla AddPasses cs:11546 注册位 = Terrain 之后）
function skyblockSlot({ store, rng, world }: GenCtx) {
  const gs = ctxGs[0]; if (!gs) return;
  rng.reseed(gs.seed);                                 // ▶Skyblock（RunPass 每 pass 重播）
  runSkyblockPass(store, rng, gs, world);
  // extraLivingTrees 组合臂（cs:23000-23007）：GSB 尾只掷锚点坐标；树同槽续流生成。
  // 注：growLivingTree 内部 28288-28299 的 skyblock 根系特化支未移植（组合域 GAP）。
  if (gs.seedFlags.skyblock && gs.skyblockExtraTreeAt) {
    const scratch: ChestSink = [];
    growLivingTree(store, rng, gs, scratch, gs.skyblockExtraTreeAt.x, gs.skyblockExtraTreeAt.y);
  }
}

export function spawnPointPass({ store, rng, world }: GenCtx) {
  // ★IIIII44：原版 SpawnPoint 的天空盒专用支（cs:19626-19641）——保留 GenerateSkyBlockWorld
  //   写入的出生 X/Y，仅沿出生列向下做 SolidTile3 吸附回推；零掷骰零 tileSolid 翻转
  //   （tileSolid[379] 翻转在 else 支内，本支不触）。世界出生已被 GSB 定案
  //  （worldSpawnHasBeenRandomized=true），vampireSeed 终段让位与原版一致。
  if (world.seedFlags?.skyblock) {
    const spawnTileX = world.spawnX;
    let i0 = world.spawnY;
    const num = 20;
    while (!vanSolidOrSloped(store, spawnTileX, i0) && i0 < store.h - 1 - num) i0++;
    while (vanSolidOrSloped(store, spawnTileX, i0) && i0 > num) i0--;
    i0++;
    if (Math.abs(i0 - world.spawnY) <= num) {
      world.spawnY = Math.max(4, i0); world.spawnY0 = Math.max(4, i0);
      // spawnX 不变（cs:19639 只写 Y;X 原样保留语义）
    }
    return;
  }
  // ★pass 头 tileSolid 翻转（cs:19628 `Main.tileSolid[379] = false`）：出生点采样
  //   期间泡泡块(379)视为非实心——非 skyblock 分支。尾 cs:19731 还原 true（见函数尾）。
  //   本仓生成期从不放置 379，翻转仅存档时间线。
  flipGenSolid([379], false);
  // ★IIIII226：noSurface「mole people」随机落点支（cs:19641-19668）——214b 备案清偿
  //   （content-parity「备案债（未越刀）」条目：vanilla SpawnPoint 同委托的
  //   SecretSeed.noSurface.Enabled 随机落点支此前整缺）。原版语义：世界中心
  //   (maxTilesX/2, maxTilesY/2) ±300/±200 盒内拒绝采样 ≤1000 次（每 attempt 必掷
  //   Next(600)×Next(400)——★先 X 后 Y 双掷在前、InWorld(10) 门在后），收
  //   `!active && liquid<=0 && Player.Spawn_IsAreaValidSpawn(x,y,generatingSpawn:true)`
  //   的四行空腔（floorY 行本体inactive+上方 3 行净空）；全败回退中心点 +
  //   Spawn_ForceClearArea（3×3 破块排水）。落点写 spawnTileX/Y（floorY 行口径与
  //   常规臂一致,消费端自行抬高）；此后 fall-through 到 remix relocation（cs:19740
  //   在 if/else 之外——组合种子两臂先后生效）与 tileSolid[379] 还原。
  //   ★RNG：本支在十周年沙滩 roll（cs:19689 SpawnOnBeach Next(2)）之前接管——
  //   vanilla noSurface 分支不掷 Next(2),故非 noSurface 世界掷流零变化（旗关零掷）。
  //   车道例外备案：本臂属 src/world/gen 域,按交办书「214b 备案清偿」明示越刀,
  //   严格 seedFlags?.noSurface 门控。
  if (world.seedFlags?.noSurface) {
    const num3 = Math.floor(store.w / 2);                       // cs:19637 num3 = maxTilesX/2
    const num4 = Math.floor(store.h / 2);                       // cs:19642 num4 = maxTilesY/2
    const num5 = 300;                                           // cs:19643
    const num6 = 200;                                           // cs:19644
    let placed = false;                                         // cs:19646 flag2
    let sxNS = num3, syNS = num4;                               // cs:19632-19634 缺省=中心
    for (let num7 = 1000; num7 > 0; num7--) {                   // cs:19647-19651 while(true){num7--; if(num7<=0) break;}
      const num8 = num3 - num5 + rng.nextInt(num5 * 2);         // cs:19652 Next(600)
      const num9 = num4 - num6 + rng.nextInt(num6 * 2);         // cs:19653 Next(400)
      // cs:19654 InWorld(num8, num9, 10)
      if (num8 >= 10 && num9 >= 10 && num8 < store.w - 10 && num9 < store.h - 10) {
        const ni = store.idx(num8, num9);
        // cs:19657 `!tile.active() && tile.liquid <= 0 && Spawn_IsAreaValidSpawn(...,true)`
        if (!store.hasTile(num8, num9) && store.liquid[ni] <= 0
          && spawnIsAreaValidSpawn(store, num8, num9,
            { generatingSpawn: true, dualDungeonsSeed: world.seedFlags?.dualDungeons === true })) {
          sxNS = num8; syNS = num9;                             // cs:19659-19660
          placed = true;                                        // cs:19661
          break;
        }
      }
    }
    if (!placed) {
      sxNS = num3; syNS = num4;                                 // cs:19665-19666 回退中心
      // cs:19667 Spawn_ForceClearArea(num3, num4)（Player.cs:38199-38220：3×3 破块+排水
      //  +SquareTileFrame——killTile/squareTileFrame=HalfBrickPass 的 WorldGen 1:1 移植件;
      //  排液走 setLiquid(0,0) 通道=lava 一并清除,与 Game 运行时 ForceClearArea 同道）
      spawnForceClearArea(store, num3, num4,
        (x, y) => killTile(store, rng, x, y),
        (x, y) => {
          if (store.liquid[store.idx(x, y)] > 0) {
            store.setLiquid(x, y, 0, 0);                        // :38212-38215 lava(false)+liquid=0
            squareTileFrame(store, rng, x, y);                  // :38216
          }
        });
    }
    world.spawnX = sxNS; world.spawnX0 = sxNS;                  // cs:19659 spawnTileX 写回
    world.spawnY = Math.max(4, syNS); world.spawnY0 = Math.max(4, syNS);
    // noSurface 支后 vanilla 落到 remix relocation（cs:19740 在 if/else 之外——组合
    //   种子两臂先后生效）与 tileSolid[379] 还原（cs:19731）。本仓常规臂在下方延续,
    //   故本支以「remix 臂 + 还原 + 提前 return」收口（与函数尾 remix 段逐行同构,
    //   仅避免无门重入常规采样循环）。
    if (world.seedFlags?.remix) {
      world.spawnX = Math.floor(store.w / 2);                   // cs:19741（整除）
      world.spawnX0 = world.spawnX;
      let num14 = store.h - 10;                                 // cs:19742
      while (num14 > 0 && solidTileFC(store, world.spawnX, num14)) num14--;   // cs:19743-19746
      world.spawnY = Math.max(4, num14 + 1);                    // cs:19747
      world.spawnY0 = world.spawnY;
    }
    flipGenSolid([379], true);
    return;
  }
  // ★IIIIIII6：十周年沙滩出生（cs:19689-19695 + SpecialSeedFeatures.cs:95-105）——
  //   SpawnOnBeach = tenthAnniversary && !remix && !dontStarve；取样中心 num3 =
  //   genRand.Next(2)!=0 ? maxTilesX−(beachBordersWidth+15) : +(同值)
  //   （GenVars.beachBordersWidth=275 恒常量，cs:11218）。普通世界中心恒 maxTilesX/2，
  //   不掷该 Next(2)（★分支首掷，后续循环掷序原序不变）。
  let baseCenter = Math.floor(store.w / 2);
  if (!!world.seedFlags?.tenthAnniversary && !world.seedFlags?.remix && !world.seedFlags?.theConstant) {
    const num10 = 275 + 15;
    baseCenter = rng.nextInt(2) !== 0 ? store.w - num10 : num10;   // cs:19694
  }
  let range = 5;
  let sx = baseCenter, sy = 0;
  for (;;) {
    const x = baseCenter + rng.int(-range, range); // Next(-num2, num2+1)，中心 cs:19674=num3+
    for (let y = 0; y < store.h; y++) {
      const i = store.idx(x, y);
      // 首个活性格(原版 cs:19683 仅 `active() && type != 379`——无 solid 判据。
      // 曾自制 TILE_DEFS?.solid 门"防树干浮空出生",与原版语义相悖:树干/平台上出生
      // 是原版行为,出生点本身不做地形修正,删门归位)
      if (store.flags[i] && store.type[i] !== TILE_379) { sx = x; sy = y; break; }
    }
    let bad = false;
    range++;
    const gs2 = ctxGs[0];
    if (gs2 && sy > gs2.worldSurface) bad = true;
    // 出生点上方 3 格任一有水即弃（原版 cs:19700-19703 查 sy-1/-2/-3 三格——
    // 只查 sy-1 会漏检水面下 1-2 格,出生进浅水）
    for (const dy of [1, 2, 3]) {
      if (store.liquid[store.idx(sx, Math.max(0, sy - dy))] > 0) { bad = true; break; }
    }
    // IsTileNearby(379, 10)（cs:19704-19707）：±10 盒内有 379 → 重试
    if (!bad) {
      outer:
      for (let nx = sx - 10; nx <= sx + 10; nx++) {
        for (let ny = sy - 10; ny <= sy + 10; ny++) {
          if (store.inBounds(nx, ny) && store.flags[store.idx(nx, ny)] && store.type[store.idx(nx, ny)] === TILE_379) {
            bad = true;
            break outer;
          }
        }
      }
    }
    if (!bad) break;
  }
  let widen = 10;
  const gs0 = ctxGs[0];
  while (gs0 && sy > gs0.worldSurface) {
    // cs:19712 `Next(num3 - num12, num3 + num12)` —— 上界独占（曾 rng.int 闭区间
    // 多 1 个采样位）；谓词与首循环同为 active()+type!=379（cs:19717，曾误用
    // isGenSolid —— active 含草面/装饰等非实性格，实心语义会跳到更深的首实心行）。
    // ★IIIIIII6：中心同取沙滩/世界中心 baseCenter
    const x = rng.nextIntRange(baseCenter - widen, baseCenter + widen);
    for (let y = 0; y < store.h; y++) {
      const i = store.idx(x, y);
      if (store.flags[i] && store.type[i] !== TILE_379) { sx = x; sy = y; break; }
    }
    widen++;
  }
  world.spawnX = sx;
  world.spawnX0 = sx;   // 原始出生点快照（床 RemoveSpawn 回退锚）
  // spawnY = 地面行本身（原版 spawnTileY = j 直存,cs:19724）。消费端自行抬高：
  // Game.ts Player 用 (spawnY-3)*TILE（玩家 3 格高）。此前这里也 -3 → 双重偏移,
  // 玩家浮空 6 格后坠落
  world.spawnY = Math.max(4, sy);
  world.spawnY0 = Math.max(4, sy);
  // ★原版 SpawnPoint（cs:19605-19731）不做任何地形清理——只写 spawnTileX/Y +
  //   tileSolid[379] 还原。此前自造"上空净空清理盒"（豁免树干/草面的 3×3+5×5 清空）
  //   = 8 通道外的自创写入：#78 干净基座下 4 格硬化沙被误清（T187>0×4）。
  //   为逐位一致已整段移除（WWW 批 2026-08-18）——玩家卡块由消费端抬高处理。
  // ★IIIII214b：remix 出生 relocation（1457/1458 cs:19740-19748；1456 cs:19722-19730）
  //   ——SpawnPoint 委托尾、tileSolid[379] 还原前：`if (remixWorldGen) { spawnTileX =
  //   maxTilesX/2; num14 = maxTilesY-10; while (SolidTile(spawnTileX, num14)) num14--;
  //   spawnTileY = num14+1; }`。此前整臂缺失 ⇒ remix/zenith 世界出生留在地表采样点
  //   ⇒ FinishRemixWorld ④ 出生列复检窗 [spawnY-14, spawnY+10]（cs:26908-26912）落在
  //   地表（④ 清扫带 [h-200, h-125) 之外）⇒ 带清永远清不到复检窗，窗内既定液体
  //  （地表穴袋熔岩）永不干 ⇒ while(flag) 零进展死循环（UI 'getfixedboi' 生成
  //  watchdog 37s 无进展→3min 硬超时实锤；重放遥测 qw#232 次窗湿=1 恒定）。
  //   零掷骰（RNG 流不动）；X0/Y0 快照同步=床 RemoveSpawn 回退锚同位语义。
  //   vanilla SolidTile 越界=null→true，JS 口径 inBounds→false + num14>0 偿垫
  //  （remix 恒有土墩 ash 柱（GenerateUnderworldStartingMound cs:13874），循环
  //   必在墩顶首空格终止，垫位仅防退化世界）。
  if (world.seedFlags?.remix) {
    world.spawnX = Math.floor(store.w / 2);        // cs:19741（整除）
    world.spawnX0 = world.spawnX;
    let num14 = store.h - 10;                      // cs:19742
    while (num14 > 0 && solidTileFC(store, world.spawnX, num14)) num14--;   // cs:19743-19746
    world.spawnY = Math.max(4, num14 + 1);         // cs:19747（JS max4 安全垫，原版无界）
    world.spawnY0 = world.spawnY;
  }
  // ★pass 尾还原（cs:19731/19749 `Main.tileSolid[379] = true`）
  flipGenSolid([379], true);
}

// ===================== 吸血鬼种子终段（WorldGen.cs:22625-22631） =====================

// ★IIIII41-T3①（2026-08-29）：RandomizeWorldSpawn / DoAdditionalChangesAroundSpawnIfNeeded
//   核心自本函数原位外提到 vanilla/SecretSeedDoEndsPass.ts（randomSpawn 臂同核共宿，
//   avoid 表四支组合过滤补全见彼处头注）。vampire 路径保持逐行同序等价：
//   cs:22659-22662 `if (Main.vampireSeed) { if (!GenVars.worldSpawnHasBeenRandomized)
//   { RandomizeWorldSpawn(); DoAdditionalChangesAroundSpawnIfNeeded(); } PutMonsterVanityInChests(); }`
/** 吸血鬼种子终段：出生点重掷到地牢对侧地下带 + 出生周边火把/清障。
 *  ★PutMonsterVanityInChests（cs:25010-25064，1/7 箱注入怪物时装）登记 GAP：物品族未
 *  全量入库。落点检查为 Utils.CheckForGoodTeleportationSpot（cs:55234-55370）精简核。 */
function vampireSeedFinishPass(st: World['store'], rng: RNG, world: World): void {
  if (!world.seedFlags?.vampireSeed) return;
  const gs = ctxGs[0];
  if (!gs) return;
  // cs:22659-22662 的 !worldSpawnHasBeenRandomized 门：noSurface(:1048)/remix 岛链尾
  // （:23015）先行置位时让位（vanilla 同构）。
  if (!gs.worldSpawnHasBeenRandomized) {
    randomizeWorldSpawnCore(st, rng, gs, world);
    doAdditionalChangesAroundSpawnCore(st, rng, gs, world);
  }
}

/** ★IIIII41-T3① 遗构（doRandomSpawnFinishPass）已退役（★IIIII110b）：randomSpawn
 *  臂归位 finalizeSecretSeedDoEnds 体内 cs:655-658 原位（vanilla DoRandomSpawn
 *  :1896-1903）——挂位史与归位理由见 generateWorld 尾注与彼处臂注。 */
