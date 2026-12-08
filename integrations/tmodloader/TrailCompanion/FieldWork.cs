#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;

namespace TrailCompanion;

internal static partial class FieldWork
{
    private static readonly Dictionary<ushort,int> Harvest = new() {
        [TileID.Dirt] = ItemID.DirtBlock, [TileID.Trees] = ItemID.Wood, [TileID.Stone] = ItemID.StoneBlock,
        [TileID.Copper] = ItemID.CopperOre, [TileID.Tin] = ItemID.TinOre,
        [TileID.Iron] = ItemID.IronOre, [TileID.Lead] = ItemID.LeadOre
    };

    internal static Point? FindResource(NPC npc, HashSet<int> wanted)
    {
        Point p = npc.Center.ToTileCoordinates();
        int best = int.MaxValue;
        Point? result = null;
        for (int x = Math.Max(2,p.X - 20); x <= Math.Min(Main.maxTilesX - 3,p.X + 20); x++) {
            for (int y = Math.Max(2,p.Y - 4); y <= Math.Min(Main.maxTilesY - 3,p.Y + 4); y++) {
                Tile tile = Main.tile[x,y];
                if (!tile.HasTile || tile.IsActuated || !Harvest.TryGetValue(tile.TileType, out int drop) || !wanted.Contains(drop)) continue;
                // Protected tiles and sealed walls are not targets.
                int dx = x - p.X, dy = y - p.Y, distance = dx*dx + dy*dy;
                if (distance >= best || !WorldGen.CanKillTile(x,y) || !Collision.CanHitLine(
                    npc.Center, 1, 1, new Vector2((x + 0.5f)*16, (y + 0.5f)*16) - new Vector2(Math.Sign(dx)*9,Math.Sign(dy)*9), 1, 1)) continue;
                result = new Point(x,y); best = distance;
            }
        }
        return result;
    }

    internal static int NearbyDrop(NPC npc, HashSet<int> wanted)
    {
        int best = -1;
        float range = 24*16*24*16;
        for (int i = 0; i < Main.maxItems; i++) {
            Item item = Main.item[i];
            if (!item.active || item.noGrabDelay > 0 || item.stack <= 0 || !wanted.Contains(item.type)) continue;
            float d = Vector2.DistanceSquared(npc.Center,item.Center);
            if (d >= range || !Collision.CanHitLine(npc.Center,1,1,item.Center,1,1)) continue;
            best = i; range = d;
        }
        return best;
    }

    internal static NPC? Enemy(NPC npc)
    {
        NPC? closest = null;
        float range = 18*16*18*16;
        for (int i = 0; i < Main.maxNPCs; i++) {
            NPC e = Main.npc[i];
            if (!e.CanBeChasedBy(npc) || e.friendly || e.boss || e.immortal) continue;
            float d = Vector2.DistanceSquared(npc.Center,e.Center);
            if (d >= range || !Collision.CanHitLine(npc.Center,1,1,e.Center,1,1)) continue;
            closest = e; range = d;
        }
        return closest;
    }

    internal static void Walk(NPC npc, Vector2 target, float stop = 18)
    {
        float dx = target.X - npc.Center.X;
        if (Math.Abs(dx) <= stop) {
            npc.velocity.X *= 0.65f;
        } else {
            npc.direction = Math.Sign(dx);
            npc.velocity.X = MathHelper.Lerp(npc.velocity.X, npc.direction*2.4f, 0.16f);
        }
        if (npc.collideY && (npc.collideX || target.Y < npc.Center.Y-26)) npc.velocity.Y = -6f;
    }

    internal static bool Store(List<Item> bag, Item source)
    {
        int start = source.stack;
        foreach (Item held in bag) {
            if (held.type != source.type || held.stack >= held.maxStack) continue;
            ItemLoader.TryStackItems(held, source, out _);
            if (source.stack <= 0) break;
        }
        if (source.stack > 0 && bag.Count < 40) {
            bag.Add(source.Clone());
            source.TurnToAir();
        }
        return source.stack < start;
    }

    internal static bool Fits(List<Item> bag, Item result, Dictionary<Item,int> cost)
    {
        if (bag.Count < 40 || cost.Any(kv => kv.Value == kv.Key.stack)) return true;
        int room = 0;
        foreach (var entry in bag) {
            if (entry.type == result.type && ItemLoader.CanStack(entry,result))
                room += entry.maxStack - entry.stack + cost.GetValueOrDefault(entry);
        }
        return room >= result.stack;
    }
}
