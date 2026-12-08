using System;
using System.IO;
using System.Linq;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;
using Terraria.ModLoader.IO;
using TrailCompanion;

namespace CompanionCraftTest;

// Dedicated test process only. Uses the loaded Terraria recipes, object placement and player inventory.
public sealed class CompanionCraftTest : Mod { }

public sealed class CraftScenario : ModSystem
{
    private sealed class Caller : CommandCaller
    {
        public CommandType CommandType => CommandType.Chat;
        public Player Player => Main.LocalPlayer;
        public void Reply(string text, Color color = default) => Console.WriteLine(text);
    }

    public override void PostSetupRecipes()
    {
        string result = Environment.GetEnvironmentVariable("TRAIL_CRAFT_TEST_RESULT");
        if (string.IsNullOrEmpty(result) || !Main.dedServ) return;
        try { File.WriteAllText(result, Run()); }
        catch (Exception e) { File.WriteAllText(result, e.ToString()); }
    }

    private static string Run()
    {
        Main.netMode = NetmodeID.SinglePlayer;
        Main.gameMenu = false;
        Main.myPlayer = 0;
        Main.dayTime = true;
        Main.worldSurface = 60;
        Main.maxTilesX = 240; Main.maxTilesY = 160;
        var player = Main.player[0] = new Player { whoAmI = 0, active = true, position = new Vector2(88*16, 52*16-42) };
        for (int x = 72; x < 106; x++) {
            var tile = Main.tile[x,52];
            tile.HasTile = true; tile.TileType = TileID.Dirt;
        }
        var world = ModContent.GetInstance<CompanionWorld>();
        world.ClearWorld();
        var command = ModContent.GetInstance<CompanionCommand>();
        var caller = new Caller();
        void Order(string item) => command.Action(caller, "/companion fetch 1 " + item, new[] {"fetch","1",item});
        Order("WoodenSword");
        world.PostUpdateNPCs();
        var actor = Main.npc.First(n => n != null && n.active && n.ModNPC is TrailMate);

        void Drop(int id, int quantity) {
            int index = Item.NewItem(player.GetSource_Misc("test materials"), actor.Center, id, quantity);
            Main.item[index].noGrabDelay = 0;
        }
        int Tiles(int type) {
            int count = 0;
            for (int x = 72; x < 106; x++)
                for (int y = 45; y < 52; y++)
                    if (Main.tile[x,y].HasTile && Main.tile[x,y].TileType == type) count++;
            return count;
        }
        void UntilDelivered(int id) {
            for (int tick = 0; tick < 600; tick++) {
                actor.ModNPC.AI();
                if (player.inventory.Where(i => i.type == id).Sum(i => i.stack) == 1) return;
            }
            var save = new TagCompound(); world.SaveWorldData(save);
            var bag = string.Join(",",save.GetList<TagCompound>("bag").Select(ItemIO.Load).Select(i => i.type+"x"+i.stack));
            throw new Exception("Missing delivery " + id + "; bag " + bag + "; benches " + Tiles(TileID.WorkBenches) + "; furnaces " + Tiles(TileID.Furnaces));
        }
        // Empty inventories and flat dirt, no stations. Only raw material drops are supplied.
        Drop(ItemID.Wood,17);
        UntilDelivered(ItemID.WoodenSword);
        if (Tiles(TileID.WorkBenches) != 2) throw new Exception("Expected one complete workbench");
        Order("CopperBar");
        Drop(ItemID.StoneBlock,20); Drop(ItemID.Wood,5); Drop(ItemID.Gel,1); Drop(ItemID.CopperOre,3);
        UntilDelivered(ItemID.CopperBar);
        if (Tiles(TileID.Furnaces) != 6) throw new Exception("Expected one complete furnace");
        var final = new TagCompound(); world.SaveWorldData(final);
        if (final.GetList<TagCompound>("bag").Any(t => !ItemIO.Load(t).IsAir)) throw new Exception("Ingredients or outputs duplicated");
        return "PASS: WoodenSword=1 CopperBar=1 workbenchTiles=2 furnaceTiles=6 bag=empty";
    }
}
