#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;

namespace TrailCompanion;

internal static partial class FieldWork
{
    internal sealed record Workshop(Recipe Recipe, Dictionary<Item,int> Cost);
    private sealed record StationSite(Item Item, Point Origin, TileObject Object);
    private sealed class CraftPlan
    {
        internal Workshop? Craft;
        internal StationSite? Site;
        internal HashSet<int> Wanted = new();
        internal int Missing;
        internal bool Ready => Craft != null || Site != null;
    }

    // Costs, recipe groups and results come from the running game's registry. These are the
    // vanilla stations the companion knows how to establish, in addition to stations it finds.
    private static readonly Dictionary<int,int[]> StationItems = new() {
        [TileID.WorkBenches] = new int[] {ItemID.WorkBench},
        [TileID.Furnaces] = new int[] {ItemID.Furnace},
        [TileID.Anvils] = new int[] {ItemID.IronAnvil, ItemID.LeadAnvil},
        [TileID.Hellforge] = new int[] {ItemID.Hellforge}
    };
    private static ILookup<int,Recipe>? book;
    private static Recipe[]? source;
    private static int recipeCount;

    private static ILookup<int,Recipe> Book()
    {
        if (book != null && ReferenceEquals(Main.recipe,source) && recipeCount == Recipe.numRecipes) return book;
        source = Main.recipe;
        recipeCount = Recipe.numRecipes;
        // Actor-local inventory and station semantics. Player-specific conditions and modded
        // recipes can run arbitrary player callbacks, so they require their own host support.
        book = source.Take(recipeCount).Where(r => r != null && r.Mod == null && !r.Disabled &&
            r.Conditions.Count == 0 && r.requiredItem.Count > 0 &&
            r.requiredTile.All(StationItems.ContainsKey)).ToLookup(r => r.createItem.type);
        return book;
    }

    private static bool NearStation(NPC npc, int type)
    {
        Point p = npc.Center.ToTileCoordinates();
        for (int x = Math.Max(p.X - 4, 1); x <= Math.Min(p.X + 4, Main.maxTilesX - 2); x++)
            for (int y = Math.Max(p.Y - 3, 1); y <= Math.Min(p.Y + 3, Main.maxTilesY - 2); y++) {
                Tile tile = Main.tile[x,y];
                if (!tile.HasTile || tile.IsActuated) continue;
                if (tile.TileType == type || (type == TileID.Furnaces && tile.TileType == TileID.Hellforge)) return true;
            }
        return false;
    }

    private static StationSite? FindSite(NPC npc, Item station)
    {
        Point origin = npc.Bottom.ToTileCoordinates();
        // Try both sides at walking reach. Terraria checks the whole object's footprint and support.
        foreach (int dx in new[] {2, -2, 3, -3, 4, -4}) {
            for (int dy = -2; dy <= 2; dy++) {
                Point p = new(origin.X + dx, origin.Y + dy);
                if (!WorldGen.InWorld(p.X,p.Y,8) || Main.tile[p.X,p.Y].HasTile ||
                    !Collision.CanHitLine(npc.Center,1,1,p.ToWorldCoordinates(),1,1)) continue;
                if (!TileObject.CanPlace(p.X,p.Y,station.createTile,station.placeStyle,npc.direction,out var placement)) continue;
                var data = Terraria.ObjectData.TileObjectData.GetTileData(placement.type,placement.style,placement.alternate);
                if (data == null) continue;
                var rect = new Rectangle(placement.xCoord * 16, placement.yCoord * 16, data.Width * 16, data.Height * 16);
                if (rect.Intersects(npc.Hitbox) || rect.Intersects(Main.LocalPlayer.Hitbox)) continue;
                return new(station,p,placement);
            }
        }
        return null;
    }

    private static CraftPlan Needs(int type, int quantity)
    {
        return new CraftPlan { Wanted = new HashSet<int>{ type }, Missing = quantity };
    }

    private static CraftPlan Prefer(CraftPlan? current, CraftPlan next)
    {
        if (current == null || next.Ready && !current.Ready ||
            next.Ready == current.Ready && next.Missing < current.Missing) return next;
        if (!next.Ready && !current.Ready) current.Wanted.UnionWith(next.Wanted);
        return current;
    }

    private static void Merge(CraftPlan plan, CraftPlan dependency)
    {
        if (!plan.Ready) { plan.Craft = dependency.Craft; plan.Site = dependency.Site; }
        plan.Missing += dependency.Missing;
        plan.Wanted.UnionWith(dependency.Wanted);
    }

    // Recompute from the live bag for each action. Never turn a hypothetical recipe result
    // into an inventory item. Depth and node limits also bound reversible vanilla recipes.
    private static CraftPlan Plan(int goal, List<Item> bag, NPC? npc)
    {
        var recipes = Book();
        var chain = new HashSet<int>();
        int expansions = 0;
        var stations = new Dictionary<int,bool>();
        var sites = new Dictionary<int,StationSite?>();
        bool Nearby(int tile) {
            if (!stations.TryGetValue(tile, out bool nearby)) stations[tile] = nearby = npc != null && NearStation(npc,tile);
            return nearby;
        }

        CraftPlan Search(int id, int quantity)
        {
            if (chain.Count >= 6 || expansions >= 80 || Harvest.ContainsValue(id) || id == ItemID.Gel || !chain.Add(id))
                return Needs(id,quantity);
            expansions++;
            try {
                CraftPlan? best = null;
                foreach (Recipe recipe in recipes[id]) {
                    if (recipe.Disabled) continue;
                    var result = new CraftPlan();
                    var cost = new Dictionary<Item,int>();
                    bool materialsReady = true, stationsReady = true;
                    foreach (Item ingredient in recipe.requiredItem) {
                        int missing = ingredient.stack;
                        foreach (Item item in bag) {
                            if (item.type != ingredient.type && !recipe.AcceptedByItemGroups(item.type,ingredient.type)) continue;
                            int held = cost.GetValueOrDefault(item);
                            int pay = Math.Min(item.stack - held,missing);
                            if (pay > 0) { cost[item] = held + pay; missing -= pay; }
                            if (missing == 0) break;
                        }
                        if (missing == 0) continue;
                        materialsReady = false;
                        CraftPlan required = Search(ingredient.type,missing);
                        foreach (int groupId in recipe.acceptedGroups) {
                            RecipeGroup group = RecipeGroup.recipeGroups[groupId];
                            if (!group.ValidItems.Contains(ingredient.type)) continue;
                            // Any variant can be picked up. The common ore alternatives can also be smelted.
                            foreach (int alt in group.ValidItems) {
                                if (alt == ingredient.type) continue;
                                if (alt == ItemID.LeadBar || alt == ItemID.IronBar)
                                    required = Prefer(required,Search(alt,missing));
                                required.Wanted.Add(alt);
                            }
                        }
                        Merge(result,required);
                    }
                    foreach (int tile in recipe.requiredTile) {
                        if (Nearby(tile)) continue;
                        stationsReady = false;
                        Item? carried = bag.FirstOrDefault(i => i.createTile == tile && i.stack > 0);
                        if (npc != null && carried != null) {
                            if (!sites.TryGetValue(tile,out var site)) sites[tile] = site = FindSite(npc,carried);
                            if (site != null && !result.Ready) result.Site = site;
                        } else if (carried == null) {
                            CraftPlan? stationPlan = null;
                            foreach (int station in StationItems[tile])
                                stationPlan = Prefer(stationPlan,Search(station,1));
                            if (stationPlan != null) Merge(result,stationPlan);
                        }
                    }
                    if (materialsReady && stationsReady) {
                        result.Craft = new Workshop(recipe,cost);
                        return result;
                    }
                    best = Prefer(best,result);
                }
                if (best == null) return Needs(id,quantity);
                best.Wanted.Add(id);
                return best;
            } finally { chain.Remove(id); }
        }
        return Search(goal,1);
    }

    internal static Workshop? FindCraft(int goal, NPC npc, List<Item> bag) => Plan(goal,bag,npc).Craft;
    internal static HashSet<int> Wanted(int goal, List<Item> bag, NPC? npc = null) => Plan(goal,bag,npc).Wanted;
    internal static bool CanPlaceStation(int goal, NPC npc, List<Item> bag) => Plan(goal,bag,npc).Site != null;
    internal static bool PlaceStation(int goal, NPC npc, List<Item> bag)
    {
        var site = Plan(goal,bag,npc).Site;
        if (site == null || !TileObject.Place(site.Object)) return false;
        Tile tile = Main.tile[site.Origin.X,site.Origin.Y];
        if (!tile.HasTile || tile.TileType != site.Item.createTile) return false;
        site.Item.stack--;
        if (site.Item.stack == 0) bag.Remove(site.Item);
        return true;
    }
}
