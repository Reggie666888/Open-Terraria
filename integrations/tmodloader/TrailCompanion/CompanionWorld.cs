#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;
using Terraria.ModLoader.IO;

namespace TrailCompanion;

// The ModSystem retains its original name so tModLoader routes existing world saves here.
public sealed class CompanionWorld : ModSystem
{
    private readonly List<CompanionMember> members = new();
    private CompanionMember? selected, observed;
    private bool watching;
    internal CompanionMember? Observed => observed;
    internal int ObservedIndex => observed == null ? -1 : members.IndexOf(observed);
    internal int MemberCount => members.Count;

    internal void StepObserver(int step)
    {
        if (members.Count > 0)
            observed = members[(ObservedIndex + step + members.Count) % members.Count];
    }

    private CompanionMember Add(string name, string? id = null, bool legacyMemory = false)
    {
        var member = new CompanionMember(id ?? Guid.NewGuid().ToString("N"),name,members.Count,
            legacyMemory, selected?.UsesEngine ?? false,selected?.CanAsk);
        members.Add(member);
        selected ??= member;
        observed ??= member;
        return member;
    }

    private static bool ValidName(string name) => name.Length is > 0 and <= 32 &&
        !name.StartsWith('#') && !name.Any(c => char.IsControl(c) || c == '[' || c == ']');

    private CompanionMember? Find(string query)
    {
        if (query.StartsWith('#') && int.TryParse(query[1..],out int index))
            return index > 0 && index <= members.Count ? members[index-1] : null;
        return members.Find(m => string.Equals(m.Name,query,StringComparison.OrdinalIgnoreCase));
    }

    internal void Select(CompanionMember member)
    {
        if (members.Contains(member)) selected = member;
    }

    public override void ClearWorld()
    {
        foreach (var member in members) member.LeaveWorld();
        members.Clear();
        selected = observed = null;
        watching = false;
    }

    public override void Unload() => ClearWorld();

    public override void SaveWorldData(TagCompound tag)
    {
        if (members.Count == 0) return;
        // Keep the first member at the established keys, with one copy of each inventory.
        members[0].Save(tag);
        tag["others"] = members.Skip(1).Select(member => {
            var row = new TagCompound(); member.Save(row); return row;
        }).ToList();
        tag["selectedMember"] = selected?.Id ?? members[0].Id;
        tag["observedMember"] = observed?.Id ?? members[0].Id;
    }

    public override void LoadWorldData(TagCompound tag)
    {
        ClearWorld();
        if (!tag.ContainsKey("id") && !tag.ContainsKey("enabled") && !tag.ContainsKey("bag")) return;
        foreach (var row in new[] {tag}.Concat(tag.GetList<TagCompound>("others"))) {
            string id = row.GetString("id"), name = row.GetString("name").Trim();
            bool legacy = !row.ContainsKey("id") && members.Count == 0;
            if (!Guid.TryParseExact(id,"N",out _) || members.Any(m=>m.Id == id)) id = Guid.NewGuid().ToString("N");
            if (!ValidName(name) || Find(name) != null) name = NextName();
            var member = Add(name,id,legacy || row.GetBool("legacyMemory"));
            member.Load(row);
        }
        selected = members.Find(m=>m.Id==tag.GetString("selectedMember")) ?? members[0];
        observed = members.Find(m=>m.Id==tag.GetString("observedMember")) ?? selected;
    }

    private string NextName()
    {
        if (members.Count == 0) return "同行";
        int index = members.Count + 1;
        while (Find("同行" + index) != null) index++;
        return "同行" + index;
    }

    public override void PostUpdateNPCs()
    {
        foreach (var member in members) member.Update();
    }

    public override void ModifyScreenPosition()
    {
        if (watching && Main.netMode == NetmodeID.SinglePlayer && observed?.Actor is NPC actor)
            Main.screenPosition = actor.Center - new Vector2(Main.screenWidth,Main.screenHeight)/2;
    }

    internal void Command(CommandCaller caller, string[] args)
    {
        string cmd = args.FirstOrDefault()?.ToLowerInvariant() ?? "help";
        string name = string.Join(' ',args.Skip(1)).Trim();
        if (args.Length<=1 && cmd is ("help" or "帮助")) {
            caller.Reply("/companion add <名字> | list | use <名字> | tell <名字> <消息> | inspect <名字>");
            caller.Reply("/companion 面板 / panel | status [名字] | bag [名字] | history [名字] | watch [名字]");
            caller.Reply("/companion follow | wait | explore | hunt | fetch <数量> <物品> | equip <装备> | heal | engine on/off | dismiss");
            caller.Reply("例：/companion 添加 小林  ·  /companion 对 小林 给我做三个火把  ·  /companion 查看 小青");
            return;
        }
        if (args.Length==1 && cmd is ("panel" or "面板")) {
            ModContent.GetInstance<CompanionInspector>().Toggle();
            return;
        }
        if (args.Length==1 && cmd is ("list" or "队友" or "列表")) {
            if (members.Count == 0) caller.Reply("用 /companion 添加 <名字> 添加队友。 / Use /companion add <name>.");
            for (int i=0; i<members.Count; i++) {
                var m = members[i];
                caller.Reply($"#{i+1} {m.Name}{(m == selected ? " · 对话 / Chat" : "")}{(m == observed ? " · 观察 / Inspect" : "")}{(m.Enabled ? "" : " · 已解散 / Dismissed")}");
            }
            return;
        }
        if (cmd is "add" or "添加") {
            if (name.Length == 0) name = NextName();
            if (!ValidName(name) || Find(name) != null) {
                caller.Reply("请使用一个不重复的名字（1–32 字）。 / Choose a unique name."); return;
            }
            if (members.Count >= Main.maxNPCs) { caller.Reply("已达世界 NPC 容量。 / NPC capacity reached."); return; }
            selected = Add(name); selected.Order("follow","跟随 / Follow");
            caller.Reply($"已添加并选中 {name}。 / Added and selected {name}."); return;
        }

        void Unknown() => caller.Reply("找不到这个队友。用 /companion list 查看名字与编号。 / Unknown companion.");
        if (cmd is "use" or "选择" or "切换" or "inspect" or "查看") {
            var target = Find(name);
            if (target == null) { Unknown(); return; }
            if (cmd is "inspect" or "查看") {
                observed=target;
                caller.Reply($"观察对象 / Inspect: {target.Name}");
            } else {
                selected=target;
                caller.Reply($"对话与指令 / Chat and orders: {target.Name}");
            }
            return;
        }

        if (cmd is "tell" or "对") {
            for (int i=args.Length-1; i>=2; i--) {
                var target = Find(string.Join(' ',args[1..i]));
                if (target == null) continue;
                target.Command(caller,args[i..]); return;
            }
            Unknown(); return;
        }

        if (cmd is "watch" or "观察" or "status" or "状态" or "bag" or "背包" or "history" or "记录") {
            var target = name.Length == 0 ? observed : Find(name);
            if (target == null) { Unknown(); return; }
            if (cmd is "watch" or "观察") {
                if (name.Length > 0) { observed = target; watching = target.Enabled; }
                else watching = !watching && target.Enabled;
                caller.Reply(watching ? $"队友视角 / Watching: {target.Name}" : "玩家视角 / Player camera.");
            } else target.Command(caller,new[]{cmd});
            return;
        }
        (selected ?? Add(NextName())).Command(caller,args);
    }
}
