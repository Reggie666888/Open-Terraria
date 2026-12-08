#nullable enable
using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;

namespace TrailCompanion;

internal static class TorchPlacement
{
    private static readonly int[] Sides = { -2, 2, -3, 3, -1, 1, -4, 4 };
    private static readonly int[] Heights = { 0, -1, -2, 1, -3 };
    private const string BesideMe = "(?:在我(?:身边|旁边|附近)|在这里)";
    private static readonly Regex Chinese = new(
        @"^(?:请|麻烦)?(?:你)?(?:帮我|给我)?(?:" + BesideMe + @")?\s*(?:放置|放|插|摆)\s*(?<n>[0-9]{1,4}|[零一二三四五六七八九十百千两]{1,8})?\s*[个支根把]?\s*火把(?:" + BesideMe + @")?(?:吧)?$");
    private static readonly Regex English = new(
        @"^(?:please\s+)?(?:place|put)\s+(?:(?<n>[0-9]{1,4})\s+|a\s+)?torch(?:es)?(?:\s+(?:near me|beside me|next to me|here))?$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    internal static bool Interpret(string text, out int quantity)
    {
        quantity = 0;
        if (text.Length > 180) return false;
        text = text.Trim().TrimEnd('。', '.', '!', '！');
        var match = Chinese.Match(text);
        if (!match.Success) match = English.Match(text);
        if (!match.Success) return false;
        quantity = Orders.Quantity(match.Groups["n"].Value);
        return quantity is >= 1 and <= 9999;
    }

    internal static bool Place(NPC actor, Player player, List<Item> bag)
    {
        if (Main.netMode != NetmodeID.SinglePlayer || player.dead || !player.active || actor.Distance(player.Center) > 64) return false;
        var torch = bag.Find(item => item.type == ItemID.Torch && item.stack > 0);
        if (torch == null) return false;
        var foot = (player.Bottom - Vector2.UnitY).ToTileCoordinates();
        foreach (int dy in Heights) {
            foreach (int dx in Sides) {
                int x = foot.X + dx, y = foot.Y + dy;
                if (!WorldGen.InWorld(x,y,8)) continue;
                var cell = Main.tile[x,y];
                if (cell.HasTile || cell.LiquidAmount != 0) continue;
                Vector2 center = new Point(x,y).ToWorldCoordinates();
                if (Vector2.DistanceSquared(center,actor.Center) > 64 * 64 ||
                    !Collision.CanHitLine(actor.Center,1,1,center,1,1)) continue;
                // WorldGen.PlaceTile checks native anchors. Its bool is unreliable
                // (tML XML, WorldGen.PlaceTile); inspect the previously empty cell.
                WorldGen.PlaceTile(x,y,TileID.Torches,forced:false,style:torch.placeStyle);
                if (!cell.HasTile || cell.TileType != TileID.Torches) continue;
                if (--torch.stack == 0) bag.Remove(torch);
                return true;
            }
        }
        return false;
    }
}
