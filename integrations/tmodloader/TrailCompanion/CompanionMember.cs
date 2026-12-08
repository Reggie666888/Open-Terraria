#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;
using Terraria.ModLoader.IO;

namespace TrailCompanion;

internal sealed partial class CompanionMember
{
    private List<Item> bag = new();
    private Dictionary<string,int> experience = new();
    private string order = "", goal = "", message = "ready";
    private int itemType, remaining, delivered, actorId = -1, respawn, cooldown, actionTicks, scoutDirection = 1;
    private bool useEngine;
    internal string Id { get; }
    internal string Name { get; }
    private readonly bool legacyMemory;
    private readonly int formation;
    private readonly List<(string Input,string Reply)> transcript = new();
    private readonly List<(string Kind,string Detail)> activity = new();
    internal bool UsesEngine => useEngine;
    internal CompanionMember(string id, string name, int index, bool legacyMemory, bool useEngine,bool? allowLanguage=null)
    {
        Id = id; Name = name; this.legacyMemory = legacyMemory; this.useEngine = useEngine; languageEnabled=allowLanguage;
        formation = index == 0 ? 0 : (index % 2 == 1 ? -1 : 1) * (24 + 16 * ((index-1)/2 % 6));
    }

    private AgentClient NewClient() => new(legacyMemory ? "terraria-tmodloader" : "terraria-tmodloader/" + Id);
    private void Say(string value) => Main.NewText($"[{Name}] {value}");
    private int tilesHarvested, collectedUnits, craftedUnits, meleeDamage, stationsPlaced;
    public bool Enabled { get; private set; }

    private AgentClient? client;
    private CancellationTokenSource? worldLifetime, planLifetime;
    private Task<AgentClient.Selection>? proposal;
    private Task? reporting;
    private AgentClient? chatClient;
    private Task<AgentClient.LanguageReply>? conversation;
    private string pendingMessage = "";
    private AgentClient.Selection? current;
    private string[] offered = Array.Empty<string>();
    private Dictionary<string,object> before = new();
    private Vector2 start;
    private HashSet<int> activeWanted = new();
    private Point? harvestTarget;
    private int harvestTile;
    private int nextServerTry;
    private bool offlineNotice;

    internal void LeaveWorld()
    {
        if (Actor is NPC npc) npc.active = false;
        ClearTasks();
        worldLifetime?.Cancel();
        worldLifetime?.Dispose();
        CancelConversation();
        RetireClient();
    }

    private void ClearTasks()
    {
        planLifetime?.Cancel();
        planLifetime?.Dispose();
        planLifetime = null;
        if (proposal != null) ObserveFault(proposal);
        proposal = null;
        current = null;
        offered = Array.Empty<string>(); activeWanted=new HashSet<int>(); harvestTarget = null;
        actionTicks = cooldown = 0;
    }

    private static void ObserveFault(Task task) => _ = task.ContinueWith(failed => { _ = failed.Exception; },
        CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);

    internal void Save(TagCompound tag)
    {
        SaveSupplies(tag); SaveRoutines(tag);
        tag["id"] = Id; tag["name"] = Name; tag["legacyMemory"] = legacyMemory;
        tag["chatHistory"] = transcript.Select(t => new TagCompound { ["input"] = t.Input, ["reply"] = t.Reply }).ToList();
        tag["activity"] = activity.Select(e => new TagCompound { ["kind"]=e.Kind, ["detail"]=e.Detail }).ToList();
        tag["useEngine"] = useEngine; tag["enabled"] = Enabled; tag["order"] = order; tag["goal"] = goal;
        tag["item"] = itemType; tag["remaining"] = remaining; tag["delivered"] = delivered;
        tag["bag"] = bag.Where(i => !i.IsAir).Select(ItemIO.Save).ToList();
        tag["experience"] = experience.Select(p => new TagCompound { ["key"] = p.Key, ["score"] = p.Value }).ToList();
    }

    internal void Load(TagCompound tag)
    {
        LoadSupplies(tag);
        foreach (var entry in tag.GetList<TagCompound>("activity").TakeLast(40)) {
            string kind = entry.GetString("kind"), detail = entry.GetString("detail");
            if ((kind is "Order" or "Succeeded" or "Failed") && detail.Length is >0 and <=512)
                activity.Add((kind,detail));
        }
        foreach (var t in tag.GetList<TagCompound>("chatHistory").TakeLast(12)) {
            string input=t.GetString("input"), reply=t.GetString("reply");
            if (input.Length is >0 and <=512 && reply.Length is >0 and <=2000) transcript.Add((input,reply));
        }
        useEngine = tag.GetBool("useEngine");
        Enabled = tag.GetBool("enabled");
        order = tag.GetString("order"); goal = tag.GetString("goal");
        itemType = tag.GetInt("item"); remaining = Math.Clamp(tag.GetInt("remaining"),0,9999);
        delivered = Math.Max(0,tag.GetInt("delivered"));
        if (itemType < 1 || itemType >= ItemID.Count) { itemType = 0; remaining = 0; }
        if (order == "obtain" && (itemType == 0 || remaining == 0)) order = "follow";
        bag = tag.GetList<TagCompound>("bag").Select(t => ItemIO.Load(t)).Where(i => !i.IsAir).ToList();
        LoadRoutines(tag);
        foreach (var entry in tag.GetList<TagCompound>("experience").Take(512))
            experience[entry.GetString("key")] = Math.Clamp(entry.GetInt("score"),-8,8);
    }

    internal NPC? Actor => actorId >= 0 && actorId < Main.maxNPCs && Main.npc[actorId]?.active == true
        && Main.npc[actorId].ModNPC is TrailMate npc && npc.Member == this ? Main.npc[actorId] : null;

    internal void Update()
    {
        if (Main.netMode != NetmodeID.SinglePlayer || !Main.LocalPlayer.active) return;
        ApplyConversation();
        if (potionTicks > 0) potionTicks--;
        if (!Enabled || Main.LocalPlayer.dead) return;
        if (respawn > 0) { respawn--; return; }
        if (Actor != null) return;
        Player p = Main.LocalPlayer;
        int x = (int)p.Center.X + formation;
        if (!WorldGen.InWorld(x / 16,(int)p.Center.Y / 16,2) ||
            Collision.SolidCollision(new Vector2(x-9,p.Bottom.Y-40),18,40)) x = (int)p.Center.X;
        int id = NPC.NewNPC(p.GetSource_Misc("TrailCompanion"), x, (int)p.Bottom.Y, ModContent.NPCType<TrailMate>());
        if (id >= Main.maxNPCs || Main.npc[id].ModNPC is not TrailMate mate) return;
        actorId = id; mate.Member = this;
        Main.npc[id].life = Math.Clamp(savedLife,1,Main.npc[id].lifeMax);
        Defend(Main.npc[id]);
    }

    internal void LostActor()
    {
        if (trial!=null) EndTrial("这次动作因队友倒下而中断，尚未验证。");
        CancelConversation(); ClearTasks(); actorId = -1; respawn = 600; savedLife = 100;
    }

    internal void Order(string next, string text, int requested = 0, int quantity = 1)
    {
        CancelConversation(); trial=null; correcting=false; ClearTasks(); Enabled = true; goal = text; order = next;
        itemType = requested; remaining = quantity; delivered = 0; message = "accepted";
        Record("Order",text);
    }

    private void Record(string kind,string detail)
    {
        activity.Add((kind,detail[..Math.Min(512,detail.Length)]));
        if (activity.Count>40) activity.RemoveAt(0);
    }

    internal IEnumerable<string> InspectionRows(InspectorTab tab)
    {
        string L(string key,params object[] args) => CompanionInspector.Label(key,args);
        switch (tab) {
            case InspectorTab.Status:
                yield return L("CurrentTask",goal.Length>0 ? goal : L("None"));
                yield return L("CurrentState",Enabled ? message : L("Dismissed"));
                yield return L("Vitals",Actor?.life ?? savedLife,Actor?.defense ?? 0);
                if (itemType>0) yield return L("Delivery",Lang.GetItemNameValue(itemType),delivered,remaining);
                yield return L("Loadout",equipment.Count>0 ? string.Join(", ",equipment.Values.Select(i=>i.Name)) : L("None"));
                if (potionTicks>0) yield return L("Potion",(potionTicks+59)/60);
                yield return L("Learning",experience.Count);
                foreach (string instruction in routines.Keys) yield return L("Procedure",instruction);
                break;
            case InspectorTab.Bag:
                if (bag.Count==0) yield return L("EmptyBag");
                foreach (var item in bag) yield return $"{item.Name} ×{item.stack}";
                break;
            case InspectorTab.Activity:
                if (activity.Count==0) yield return L("EmptyActivity");
                for (int i=activity.Count-1; i>=0; i--) {
                    var entry = activity[i];
                    string detail = entry.Kind!="Order" && (AgentClient.Catalog.ContainsKey(entry.Detail) ||
                        entry.Detail.StartsWith("atom-",StringComparison.Ordinal) && entry.Kind=="Succeeded")
                        ? L("Actions."+entry.Detail) : entry.Detail;
                    yield return L(entry.Kind,detail);
                }
                break;
            case InspectorTab.Chat:
                if (transcript.Count==0) yield return L("EmptyChat");
                for (int i=transcript.Count-1; i>=0; i--) {
                    yield return L("PlayerSaid",transcript[i].Input);
                    yield return $"{Name} · {transcript[i].Reply}";
                }
                break;
        }
    }

    private void RetireClient()
    {
        if (client != null) _ = client.DisposeAfter(reporting);
        client = null;
        reporting = null;
        chatClient?.Dispose();
        chatClient = null;
    }

    private void CancelConversation()
    {
        if (conversation != null) {
            // A superseding command takes effect immediately. Drain the stale language call on
            // its separate session; it must never replace the new order or enter future chat history.
            if (chatClient != null) _ = chatClient.DisposeAfter(conversation);
            chatClient = null;
            ObserveFault(conversation);
        }
        conversation = null; pendingMessage = "";
    }

    private void Ask(string text,object? failure=null)
    {
        var facts = Actor is NPC n ? Facts(n,Main.LocalPlayer) : new Dictionary<string,object> {
            ["actorActive"] = false, ["bagslots"] = bag.Count, ["night"] = !Main.dayTime
        };
        facts["companionName"] = Name;
        // The native save restores this member's recent dialogue after its HTTP session expires.
        for (int i=0; i<Math.Min(3,transcript.Count); i++) {
            var turn = transcript[transcript.Count - Math.Min(3,transcript.Count) + i];
            facts["previousInput"+i] = turn.Input;
            facts["previousReply"+i] = turn.Reply[..Math.Min(512,turn.Reply.Length)];
        }
        AddRoutineFacts(facts);
        chatClient ??= NewClient();
        pendingMessage = text;
        conversation = chatClient.Interpret(text,facts,CancellationToken.None,failure);
    }

    private void ApplyConversation()
    {
        if (conversation == null || !conversation.IsCompleted) return;
        var finished = conversation;
        string request = pendingMessage;
        conversation = null; pendingMessage = "";
        if (!finished.IsCompletedSuccessfully) {
            _ = finished.Exception;
            if (correcting) { EndTrial("步骤未完成，暂时未取得模型纠正。"); return; }
            unresolved=request;
            Say("未取得模型回复，未执行新步骤。请检查本机服务及模型设置。 / Model unavailable.");
            return;
        }
        var reply = finished.Result;
        transcript.Add((request,reply.Reply));
        if (transcript.Count > 12) transcript.RemoveAt(0);
        if (correcting) { Repair(reply); return; }
        if (reply.Steps is { Length: >0 } modelSteps) {
            var plan=Bind(modelSteps);
            if (plan!=null) {
                string expression=unresolved.Length>0 && reply.ResumeInstruction==unresolved ? unresolved : request;
                BeginRoutine(expression,plan,false); return;
            }
            if (modelSteps.Length!=1 || modelSteps[0].Intent.StartsWith("atom-")) {
                unresolved=request; Say("模型返回的组合含有无法执行的动作或参数，未开始执行。"); return;
            }
            reply=reply with {Intent=modelSteps[0].Intent, Args=modelSteps[0].Args};
        }
        if (reply.Intent == null) { unresolved=request; Say(reply.Reply); return; }
        if (reply.Intent is "follow" or "wait" or "explore" or "hunt" or "heal") {
            Order(reply.Intent,request); Say(reply.Reply); return;
        }
        if (reply.Intent == "equip" && reply.Args.ValueKind == JsonValueKind.Object &&
            reply.Args.TryGetProperty("item",out var gear) && gear.ValueKind == JsonValueKind.String) {
            int gearType = Orders.ItemType(gear.GetString() ?? "");
            if (CanEquip(gearType)) { Order("equip",request,gearType); Say(reply.Reply); return; }
        }
        if (reply.Intent == "place-torch" && reply.Args.ValueKind == JsonValueKind.Object &&
            reply.Args.TryGetProperty("quantity",out var howMany) && howMany.ValueKind == JsonValueKind.Number &&
            howMany.TryGetInt32(out var torches) && torches is >= 1 and <= 9999) {
            Order("place-torch",request,ItemID.Torch,torches); Say(reply.Reply); return;
        }
        if (reply.Intent == "obtain" && reply.Args.ValueKind == JsonValueKind.Object &&
            reply.Args.TryGetProperty("item",out var name) && name.ValueKind == JsonValueKind.String &&
            reply.Args.TryGetProperty("quantity",out var count) && count.ValueKind == JsonValueKind.Number &&
            count.TryGetInt32(out int quantity) && quantity is >= 1 and <= 9999 &&
            Orders.ItemType(name.GetString() ?? "") is int id && id > 0) {
            Order("obtain",request,id,quantity); Say(reply.Reply); return;
        }
        Say("需要可识别的原版物品和数量。 / Try /companion fetch 3 Torch.");
    }

    internal void Command(CommandCaller caller, string[] args)
    {
        void Reply(string value) => caller.Reply($"[{Name}] {value}");
        void Unknown(string text,string offlineHelp) {
            if (text.Length is 0 or >512) { Reply(offlineHelp); return; }
            if (Recall(text)) return;
            if (!CanAsk) { Reply(offlineHelp+"（模型连接已关闭：/companion engine on）"); return; }
            if (correcting) EndTrial("已停止上一条未完成的尝试。");
            CancelConversation(); Ask(text); Reply("正在向本机引擎咨询游戏操作。");
        }
        string text = string.Join(" ", args).Trim();
        string cmd = args.Length == 0 ? "help" : args[0].ToLowerInvariant();
        if (args.Length<=1 && cmd is ("help" or "帮助")) {
            Reply("/companion follow | wait | explore | hunt | fetch <amount> <item name or ID> | equip <item> | heal | bag | status | watch | engine on/off | dismiss");
            Reply("同行：跟随、等待、探索、狩猎、获取 10 木材、装备 木剑、治疗、在我身边放3个火把、背包、状态、观察、解散。");
            return;
        }
        if (cmd is "engine" or "引擎") {
            string mode = args.Length == 2 ? args[1].ToLowerInvariant() : "";
            if (!(mode is "on" or "off" or "开" or "关")) {
                Reply("/companion engine on | /companion engine off"); return;
            }
            if (correcting) EndTrial("已中止待处理的纠正。");
            CancelConversation(); useEngine = mode is "on" or "开"; languageEnabled=useEngine;
            if (trial==null) ClearTasks();
            nextServerTry = 0;
            if (!useEngine) RetireClient();
            Reply(useEngine ? "已启用本机引擎 / Local agent service enabled." : "已启用离线经验 / Offline mode.");
            return;
        }
        if (cmd is "bag" or "背包") {
            Reply(bag.Count == 0 ? "背包为空 / Empty bag." : string.Join(", ",bag.Select(i => $"{i.Name} ×{i.stack}")));
            return;
        }
        if (cmd is "status" or "状态") {
            Reply($"Trail Companion · {goal} · {message} · {delivered} · HP {Actor?.life ?? savedLife} · DEF {Actor?.defense ?? 0} · {experience.Count} learned situations");
            foreach (string instruction in routines.Keys) Reply(CompanionInspector.Label("Procedure",instruction));
            if (equipment.Count > 0) Reply(string.Join(", ", equipment.Values.Select(i=>i.Name)));
            if (potionTicks > 0) Reply($"药水冷却 / Potion Sickness: {(potionTicks+59)/60}s");
            return;
        }
        if (cmd is "history" or "记录") {
            if (transcript.Count == 0) Reply("暂无模型对话 / No conversation yet.");
            foreach (var turn in transcript) { Reply("你 / You: " + turn.Input); Reply(turn.Reply); }
            return;
        }
        if (args.Length==1 && cmd is ("dismiss" or "解散")) {
            if (Actor is NPC npc) { savedLife = npc.life; npc.active = false; }
            CancelConversation(); trial=null; correcting=false; Enabled = false; actorId = -1; ClearTasks(); order = goal = "";
            Reply("队友已离开，背包已保留。 / Companion dismissed.");
            return;
        }
        string next;
        int requested = 0, quantity = 1;
        if (TorchPlacement.Interpret(text,out var amount)) {
            Order("place-torch",text,ItemID.Torch,amount); Reply($"同行 / Place torches ×{amount}"); return;
        }
        if (args.Length>1 && cmd is "heal" or "治疗" or "喝药" or "summon" or "follow" or "跟随" or "召唤" or
            "wait" or "等待" or "explore" or "探索" or "hunt" or "狩猎") {
            if (Orders.Interpret(text,out next,out requested,out quantity)) {
                Order(next,text,requested,quantity); Reply(text);
            } else Unknown(text,"无法在本地确认整条指令。");
            return;
        }
        switch (cmd) {
            case "heal": case "治疗": case "喝药": next = "heal"; break;
            case "equip": case "装备":
                requested = Orders.ItemType(string.Join(" ",args.Skip(1)));
                if (!CanEquip(requested)) { Unknown(text,"请选择可用护甲或近战武器。 / Choose armour or a contact melee weapon."); return; }
                next = "equip"; break;
            case "summon": case "follow": case "跟随": case "召唤": next = "follow"; break;
            case "wait": case "等待": next = "wait"; break;
            case "explore": case "探索": next = "explore"; break;
            case "hunt": case "狩猎": next = "hunt"; break;
            case "fetch" when args.Length > 1: case "craft" when args.Length > 1: case "obtain": case "mine": case "获取": case "制作": case "采集":
                int from = 1;
                if (args.Length >= 3 && int.TryParse(args[1], out quantity)) from++;
                else quantity = 1;
                requested = Orders.ItemType(string.Join(" ",args.Skip(from)));
                if (quantity < 1 || quantity > 9999 || requested <= 0) {
                    if (!Orders.Interpret(text,out next,out requested,out quantity)) {
                        Unknown(text,"用法 / Usage: /companion fetch 5 Wood   或   /companion 获取 5 木材"); return;
                    }
                }
                next = "obtain"; break;
            default:
                if (!Orders.Interpret(text,out next,out requested,out quantity)) {
                    Unknown(text,"可以试试 /companion 给我做三个火把 或 /companion help"); return;
                }
                break;
        }
        Order(next,text,requested,quantity);
        Reply($"同行 / Trail Companion: {text}");
    }

    private int Count(int type) => bag.Where(i => i.type == type).Sum(i => i.stack);
    private bool ItemOrder => order is "obtain" or "equip" or "place-torch";
    private HashSet<int> Wanted() => order == "heal" ? HealingItems : itemType > 0 ? FieldWork.Wanted(itemType,bag,Actor) : new HashSet<int>();

    private Dictionary<string,object> Facts(NPC n, Player player)
    {
        var need = Wanted();
        int drop = FieldWork.NearbyDrop(n,need);
        Point? resource = FieldWork.FindResource(n,need);
        NPC? enemy = FieldWork.Enemy(n);
        var crafting = ItemOrder ? FieldWork.FindCraft(itemType,n,bag) : null;
        return new() {
            ["order"] = order, ["targetItem"] = itemType, ["held"] = Count(itemType), ["delivered"] = delivered,
            ["bagslots"] = bag.Count, ["hp"] = n.life, ["nearPlayer"] = n.Distance(player.Center) < 72,
            ["underground"] = n.Center.Y / 16 > Main.worldSurface, ["night"] = !Main.dayTime,
            ["defense"] = n.defense, ["equippedTarget"] = Wears(itemType), ["potionReady"] = potionTicks==0,
            ["dosesUsed"] = consumedDoses, ["torchesPlaced"] = torchesPlaced,
            ["tileX"] = (int)n.Center.X/16, ["collectedUnits"] = collectedUnits, ["tilesHarvested"] = tilesHarvested,
            ["craftedUnits"] = craftedUnits, ["meleeDamage"] = meleeDamage, ["stationsPlaced"] = stationsPlaced,
            ["workVisible"] = drop>=0 || resource!=null || enemy!=null || crafting!=null,
            ["resourceTile"] = resource is Point pt ? (int)Main.tile[pt.X,pt.Y].TileType : -1,
            ["dropType"] = drop >= 0 ? Main.item[drop].type : -1,
            ["enemyType"] = enemy?.type ?? -1, ["craftProduct"] = crafting?.Recipe.createItem.type ?? -1
        };
    }

    private string[] Options(NPC n)
    {
        if (order == "follow" || order == "wait") return new[] {order};
        var options = new List<string>();
        if (order == "heal") {
            if (HealingItem(n)!=null && n.life < n.lifeMax && potionTicks==0) return new[] {"heal"};
            if (FieldWork.NearbyDrop(n,HealingItems)>=0) return new[] {"pickup"};
        }
        if (ItemOrder) {
            if (order == "equip" && Count(itemType)>0) return new[] {"equip"};
            if (order == "place-torch" && Count(ItemID.Torch)>0) return new[] {"place-torch"};
            if (order == "obtain" && Count(itemType) >= remaining) return new[] {"deliver"};
            var wanted = Wanted();
            if (FieldWork.NearbyDrop(n,wanted) >= 0) options.Add("pickup");
            var craft = FieldWork.FindCraft(itemType,n,bag);
            if (craft != null && FieldWork.Fits(bag, craft.Recipe.createItem, craft.Cost)) options.Add("craft");
            if (FieldWork.CanPlaceStation(itemType,n,bag)) options.Add("place-station");
            if (FieldWork.FindResource(n,wanted) != null) options.Add("harvest");
            if ((wanted.Contains(ItemID.Gel) || options.Count == 0) && FieldWork.Enemy(n) != null) options.Add("hunt");
            if (order=="obtain" && Count(itemType)>0 && options.Count==0) options.Add("deliver");
        }
        if (order == "hunt" && FieldWork.Enemy(n) != null) options.Add("hunt");
        if (options.Count == 0) {
            float dx = n.Center.X - Main.LocalPlayer.Center.X;
            if (Math.Abs(dx) > 650) options.Add(dx > 0 ? "scout-left" : "scout-right");
            else { options.Add(scoutDirection < 0 ? "scout-left" : "scout-right"); options.Add(scoutDirection < 0 ? "scout-right" : "scout-left"); }
        }
        return options.ToArray();
    }

    private string ExperienceKey(string action, Dictionary<string,object> facts) =>
        $"{facts["order"]}:{facts["targetItem"]}:{facts["underground"]}:{facts["night"]}:{action}";

    private AgentClient.Selection LocalChoice()
    {
        string best = offered.OrderByDescending(a => experience.GetValueOrDefault(ExperienceKey(a,before))).First();
        return new(best, null, "local");
    }

    internal void Act(NPC npc, Player player)
    {
        Defend(npc);
        if (order == "heal" && (npc.life >= npc.lifeMax || potionTicks > 0)) {
            message = npc.life >= npc.lifeMax ? "生命已满 / Full health" : "药水冷却中 / Potion Sickness";
            Say(message); order = "follow";
        }
        if (order == "equip" && Wears(itemType)) { message = "装备已就绪 / Equipped"; order = "follow"; }
        if (player.dead || !player.active) { npc.velocity.X *= 0.7f; return; }
        if (order=="routine") { RunRoutine(npc,player); return; }
        // Following and standing are continuous orders. Let normal physics run each tick.
        if (order == "follow") { FieldWork.Walk(npc,player.Center + new Vector2(formation,0),formation == 0 ? 38 : 12); return; }
        if (order == "wait" || order == "") { npc.velocity.X *= 0.65f; return; }
        if (nextServerTry > 0) nextServerTry--;
        if (reporting != null) {
            if (!reporting.IsCompleted) { npc.velocity.X *= 0.7f; return; }
            if (reporting.IsFaulted) { _ = reporting.Exception; message = "feedback unavailable"; nextServerTry = 600; }
            reporting = null;
        }
        if (current == null) {
            if (cooldown > 0) { cooldown--; npc.velocity.X *= 0.7f; return; }
            if (proposal == null) {
                offered = Options(npc); before = Facts(npc,player);
                if (useEngine && nextServerTry == 0) {
                    client ??= NewClient();
                    worldLifetime ??= new CancellationTokenSource();
                    planLifetime?.Dispose();
                    planLifetime = CancellationTokenSource.CreateLinkedTokenSource(worldLifetime.Token);
                    object? target = order switch {
                        "obtain" => new {key="delivered",op="gte",value=remaining+delivered},
                        "place-torch" => new {key="torchesPlaced",op="gte",value=torchesPlaced+remaining},
                        "equip" => new {key="equippedTarget",op="eq",value=true},
                        "heal" => new {key="dosesUsed",op="gte",value=consumedDoses+1},
                        _ => null
                    };
                    proposal = client.Decide(goal,before,offered,target,planLifetime.Token);
                } else current = LocalChoice();
            }
            if (proposal != null) {
                if (!proposal.IsCompleted) { npc.velocity.X *= 0.7f; return; }
                if (proposal.IsCompletedSuccessfully) { current = proposal.Result; offlineNotice = false; }
                else {
                    _ = proposal.Exception; current = LocalChoice(); nextServerTry = 1800;
                    if (!offlineNotice) { Say("同行使用本地经验 / Using local experience (agent service offline)."); offlineNotice = true; }
                }
                proposal = null;
            }
            activeWanted = Wanted();
            harvestTarget = current!.Action == "harvest" ? FieldWork.FindResource(npc, activeWanted) : null;
            harvestTile = harvestTarget is Point h ? Main.tile[h.X,h.Y].TileType : -1;
            start = npc.Center; actionTicks = 0; message = current!.Source + " · " + current.Action;
        }
        actionTicks++;
        bool? result = Execute(current.Action,npc,player);
        if (result == null && actionTicks < 240) return;
        bool success = result == true;
        Record(success ? "Succeeded" : "Failed",current.Action);
        string key = ExperienceKey(current.Action,before);
        if (experience.ContainsKey(key) || experience.Count < 512)
            experience[key] = Math.Clamp(experience.GetValueOrDefault(key) + (success ? 1 : -1), -8, 8);
        if (current.Decision is string receipt && client != null && worldLifetime != null) {
            reporting = client.Report(receipt,Facts(npc,player),success,CancellationToken.None);
            ObserveFault(reporting);
        }
        if (current.Action.StartsWith("scout-") && (!success || npc.Distance(player.Center)>600))
            scoutDirection = current.Action == "scout-left" ? 1 : -1;
        if (success && (current.Action is "equip" or "heal")) {
            message = current.Action == "equip" ? "已装备 / Equipped: "+Lang.GetItemNameValue(itemType) : "已治疗 / Healed: "+npc.life;
            Say(message); order = "follow";
        }
        if (order == "place-torch" && remaining <= 0) {
            message = $"已放置 / Placed: {delivered}"; Say(message); order="follow";
        }
        if (order == "obtain" && remaining <= 0) {
            Say($"同行 / Delivered: {Lang.GetItemNameValue(itemType)} ×{delivered}");
            order = "follow"; message = "delivered";
        }
        current = null; cooldown = 12;
    }

    private bool? Execute(string action, NPC n, Player p)
    {
        switch (action) {
            case "equip": return Equip(n);
            case "heal": return Heal(n);
            case "place-torch":
                if (n.Distance(p.Center)>55) { FieldWork.Walk(n,p.Center,16); return null; }
                if (!TorchPlacement.Place(n,p,bag)) return false;
                torchesPlaced++; delivered++; remaining--; return true;
            case "scout-left": case "scout-right":
                int dir = action == "scout-left" ? -1 : 1;
                FieldWork.Walk(n, start + new Vector2(dir*190,0));
                if (actionTicks < 90 && Math.Abs(n.Center.X-start.X)<160) return null;
                if (Math.Abs(n.Center.X-start.X)<48) return false;
                return order == "explore" || Options(n).Any(a => !a.StartsWith("scout-"));
            case "pickup":
                int idx = FieldWork.NearbyDrop(n,activeWanted);
                if (idx < 0) return false;
                Item drop = Main.item[idx];
                if (n.Distance(drop.Center) > 36) { FieldWork.Walk(n,drop.Center,8); return null; }
                int original = drop.stack;
                bool picked = FieldWork.Store(bag,drop);
                collectedUnits += original - Math.Max(0,drop.stack);
                if (drop.IsAir || drop.stack <= 0) drop.active = false;
                return picked;
            case "harvest":
                if (harvestTarget is not Point t || !Main.tile[t.X,t.Y].HasTile ||
                    Main.tile[t.X,t.Y].TileType != harvestTile || !WorldGen.CanKillTile(t.X,t.Y)) return false;
                Vector2 center = t.ToWorldCoordinates();
                if (n.Distance(center)>68) { FieldWork.Walk(n,center,8); return null; }
                n.velocity.X *= 0.7f;
                if (actionTicks % 40 != 0) return null;
                Vector2 face = center + new Vector2(Math.Sign(n.Center.X-center.X)*9,Math.Sign(n.Center.Y-center.Y)*9);
                if (!Collision.CanHitLine(n.Center,1,1,face,1,1)) return false;
                int prior = Main.tile[t.X,t.Y].TileType;
                WorldGen.KillTile(t.X,t.Y);
                bool removed = !Main.tile[t.X,t.Y].HasTile || Main.tile[t.X,t.Y].TileType != prior;
                if (removed) tilesHarvested++;
                return removed;
            case "hunt":
                NPC? e = FieldWork.Enemy(n);
                if (e == null) return false;
                if (n.Distance(e.Center)>48) { FieldWork.Walk(n,e.Center,8); return null; }
                if (actionTicks % Math.Max(1,Weapon.useAnimation) != 0) return null;
                int hp = e.life;
                e.SimpleStrikeNPC(Weapon.damage,Math.Sign(e.Center.X - n.Center.X),false,Weapon.knockBack);
                meleeDamage += Math.Max(0,hp-Math.Max(0,e.life));
                return !e.active || e.life < hp;
            case "place-station":
                if (!FieldWork.PlaceStation(itemType,n,bag)) return false;
                stationsPlaced++; return true;
            case "craft":
                var w = FieldWork.FindCraft(itemType,n,bag);
                if (w == null || !FieldWork.Fits(bag,w.Recipe.createItem,w.Cost)) return false;
                foreach (var cost in w.Cost) cost.Key.stack -= cost.Value;
                bag.RemoveAll(s => s.stack <= 0);
                bool made = FieldWork.Store(bag,w.Recipe.createItem.Clone());
                if (made) craftedUnits += w.Recipe.createItem.stack;
                return made;
            case "deliver":
                if (n.Distance(p.Center)>54 || !Collision.CanHitLine(n.Center,1,1,p.Center,1,1)) {
                    FieldWork.Walk(n,p.Center,12); return null;
                }
                Item? cargo = bag.FirstOrDefault(i => i.type == itemType);
                if (cargo == null) return false;
                Item gift = cargo.Clone(); gift.stack = Math.Min(cargo.stack,remaining);
                int sent = gift.stack;
                Item rest = p.GetItem(p.whoAmI,gift,GetItemSettings.InventoryEntityToPlayerInventorySettings);
                int accepted = sent - Math.Max(0,rest.stack);
                if (accepted <= 0) return false;
                cargo.stack -= accepted; bag.RemoveAll(s => s.stack <= 0);
                remaining -= accepted; delivered += accepted;
                return true;
            default: return false;
        }
    }
}
