#nullable enable
using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Terraria;
using Terraria.ID;

namespace TrailCompanion;

internal static class Orders
{
    private static readonly Dictionary<string,int> Aliases = new(StringComparer.OrdinalIgnoreCase) {
        ["火把"] = ItemID.Torch, ["木材"] = ItemID.Wood, ["木头"] = ItemID.Wood, ["凝胶"] = ItemID.Gel,
        ["木剑"] = ItemID.WoodenSword, ["木弓"] = ItemID.WoodenBow, ["石块"] = ItemID.StoneBlock, ["土块"]=ItemID.DirtBlock, ["泥土"]=ItemID.DirtBlock,
        ["铜矿"] = ItemID.CopperOre, ["铁矿"] = ItemID.IronOre, ["锡矿"] = ItemID.TinOre,
        ["铅矿"] = ItemID.LeadOre, ["工作台"] = ItemID.WorkBench, ["熔炉"] = ItemID.Furnace,
        ["铜锭"] = ItemID.CopperBar, ["铁锭"] = ItemID.IronBar, ["锡锭"] = ItemID.TinBar,
        ["铅锭"] = ItemID.LeadBar, ["木平台"] = ItemID.WoodPlatform, ["木锤"] = ItemID.WoodenHammer,
        ["torches"] = ItemID.Torch, ["workbench"] = ItemID.WorkBench
    };

    internal static int ItemType(string text)
    {
        if (int.TryParse(text,out int id)) return id > 0 && id < ItemID.Count ? id : 0;
        if (text.Length == 0) return 0;
        if (Aliases.TryGetValue(text,out int alias)) return alias;
        string compare = text.Replace(" ","");
        for (int i = 1; i < ItemID.Count; i++)
            if (string.Equals(compare, Lang.GetItemNameValue(i).Replace(" ",""),StringComparison.OrdinalIgnoreCase) ||
                (ItemID.Search.ContainsId(i) && string.Equals(compare,ItemID.Search.GetName(i),StringComparison.OrdinalIgnoreCase))) return i;
        return 0;
    }

    internal static int Quantity(string raw)
    {
        if (raw.Length == 0) return 1;
        if (int.TryParse(raw,out int n)) return n;
        int total = 0, digit = 0;
        foreach (char ch in raw) {
            int place = ch switch { '十'=>10, '百'=>100, '千'=>1000, _=>0 };
            if (place != 0) { total += Math.Max(1,digit)*place; digit = 0; }
            else digit = ch == '两' ? 2 : "零一二三四五六七八九".IndexOf(ch);
        }
        return total+digit;
    }

    internal static bool Interpret(string text, out string order, out int type, out int amount)
    {
        order = ""; type = 0; amount = 1;
        text = text.Trim().TrimEnd('。','，','！','!','.','?','？');
        if (text.Length > 180) return false;
        if (Regex.IsMatch(text, @"^(请|麻烦)?(你)?(跟着我|跟我来|跟上我)$|^(please )?follow me$",RegexOptions.IgnoreCase)) { order = "follow"; return true; }
        if (Regex.IsMatch(text, @"^(请|你)?(等我|在这里等我|原地待命)$|^wait here$",RegexOptions.IgnoreCase)) { order = "wait"; return true; }
        Match m = Regex.Match(text,@"^(?:请|麻烦)?(?:帮我|给我|替我|我想要|我需要|我要|我急用)(?:去)?(?:做|制作|合成|拿|找|采集|搓|挖|带来)?\s*(?<n>[零一二三四五六七八九十百千两\d]+)?\s*[个把根份块支组]?\s*(?<item>.+?)\s*(?:吧)?$");
        if (m.Success && text.Contains('组')) return false; // stack-sized orders need an explicit item count
        if (!m.Success) m = Regex.Match(text,@"^(?:please +)?(?:make|craft|bring|fetch|get|find) +(?:me +)?(?:(?<n>\d+)|an?|some)?\s*(?<item>.+)$",RegexOptions.IgnoreCase);
        if (!m.Success) return false;
        amount = Quantity(m.Groups["n"].Value);
        type = ItemType(m.Groups["item"].Value.Trim());
        order = "obtain"; return type > 0 && amount > 0 && amount <= 9999;
    }
}
