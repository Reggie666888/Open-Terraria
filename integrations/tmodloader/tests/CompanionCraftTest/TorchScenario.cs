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

public sealed class TorchScenario : ModSystem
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
        try { File.WriteAllText(result + ".torches", Run(result + ".twld")); }
        catch (Exception e) { File.WriteAllText(result + ".torches", e.ToString()); }
    }

    private static string Run(string checkpoint)
    {
        Main.netMode = NetmodeID.SinglePlayer;
        Main.gameMenu = false; Main.myPlayer = 0; Main.dayTime = true;
        Main.maxTilesX = 240; Main.maxTilesY = 160; Main.worldSurface = 60;
        const int px = 146, floor = 52;
        var player = Main.player[0] = new Player { whoAmI = 0, active = true, position = new Vector2(px*16, floor*16-42) };
        player.inventory[0] = new Item(ItemID.Torch, 7);
        for (int x=px-16; x<=px+16; x++)
            for (int y=floor-10; y<=floor+10; y++) Main.tile[x,y].ClearEverything();
        var world = ModContent.GetInstance<CompanionWorld>();
        world.ClearWorld();
        var command = ModContent.GetInstance<CompanionCommand>();
        command.Action(new Caller(), "/companion 在我身边放三个火把", new[]{"在我身边放三个火把"});
        world.PostUpdateNPCs();
        NPC Actor() => Main.npc.First(n => n != null && n.active && n.ModNPC is TrailMate && n.Distance(player.Center)<100);
        var actor = Actor();
        void Drop(int id) {
            int index = Item.NewItem(player.GetSource_Misc("torch-test"), actor.Center, id, 1);
            Main.item[index].noGrabDelay = 0;
        }
        TagCompound State() { var tag = new TagCompound(); world.SaveWorldData(tag); return tag; }
        int Held(int id) => State().GetList<TagCompound>("bag").Select(ItemIO.Load).Where(i=>i.type==id).Sum(i=>i.stack);
        int Lights() {
            int count = 0;
            for (int x=px-12; x<=px+20; x++) for (int y=floor-6; y<floor; y++)
                if (Main.tile[x,y].HasTile && Main.tile[x,y].TileType==TileID.Torches) count++;
            return count;
        }
        void Require(bool ok,string detail) { if (!ok) throw new Exception(detail + "; state: " + State()); }
        Drop(ItemID.Wood); Drop(ItemID.Gel);
        for (int t=0; t<420; t++) actor.ModNPC.AI();
        Require(State().GetString("order")=="place-torch" && Held(ItemID.Torch)==3 && Lights()==0,
            "Expected torch recipe, three unspent torches, no anchors and no placements");

        Vector2 original = player.position;
        player.position.X += 14 * 16;
        for (int x=px+10; x<=px+20; x++) {
            var tile = Main.tile[x,floor]; tile.HasTile=true; tile.TileType=TileID.Dirt;
        }
        // AI updates alone apply walking velocity, without transporting the actor.
        for (int t=0; t<80; t++) actor.ModNPC.AI();
        Require(Held(ItemID.Torch)==3 && Lights()==0, "Placed beyond the actor's reach");
        player.position = original;
        for (int x=px-8; x<=px+8; x++) {
            var tile = Main.tile[x,floor]; tile.HasTile=true; tile.TileType=TileID.Dirt;
        }
        WorldGen.PlaceTile(px-2,floor-1,TileID.Torches);
        Require(Lights()==1,"Preexisting torch fixture missing");
        // Only one target has both a native anchor and a dry empty cell. It is
        // within arm's reach on the opposite side of an opaque stone wall.
        for (int x=px-6; x<=px+6; x++) for (int y=floor-6; y<floor; y++) {
            var tile=Main.tile[x,y];
            if (!tile.HasTile) tile.LiquidAmount=128;
            if (x==px+1) { tile.HasTile=true; tile.TileType=TileID.Stone; }
        }
        var dry=Main.tile[px+3,floor-1]; dry.LiquidAmount=0;
        for (int t=0; t<120; t++) actor.ModNPC.AI();
        Require(Lights()==1 && Held(ItemID.Torch)==3, "Placed through the stone wall or spent a torch in water");
        for (int y=floor-6; y<floor; y++) { var wall=Main.tile[px+1,y]; wall.HasTile=false; }
        for (int t=0; t<240 && Lights()==1; t++) actor.ModNPC.AI();
        var save = State();
        Require(dry.HasTile && dry.TileType==TileID.Torches && Lights()==2 && Held(ItemID.Torch)==2 && save.GetInt("remaining")==2 &&
                save.GetInt("delivered")==1, "Expected exactly one charged placement");
        for (int x=px-6; x<=px+6; x++) for (int y=floor-6; y<floor; y++) {
            var tile=Main.tile[x,y]; tile.LiquidAmount=0;
        }
        using (var stream=File.Create(checkpoint)) TagIO.ToStream(save,stream);
        actor.active=false;
        world.ClearWorld();
        using (var stream=File.OpenRead(checkpoint)) world.LoadWorldData(TagIO.FromStream(stream));
        world.PostUpdateNPCs(); actor=Actor();
        for (int t=0; t<400; t++) actor.ModNPC.AI();
        Require(Lights()==4 && Main.tile[px-2,floor-1].TileType==TileID.Torches &&
                State().GetString("order")=="follow" && State().GetInt("delivered")==3 &&
                Held(ItemID.Torch)==0 && Held(ItemID.Wood)==0 && Held(ItemID.Gel)==0 &&
                player.inventory[0].type==ItemID.Torch && player.inventory[0].stack==7,
                "Expected exactly three new torches across the reload");
        actor.active=false; world.ClearWorld();
        return "PASS: crafted=3 noAnchorDebit=0 outOfReachDebit=0 blockedSightOrWetDebit=0 oldTorches=1 placed=3 midSave=1+2 finalTiles=4 playerTorches=7 bagTorches=0";
    }
}
