using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;
using Terraria.ModLoader.IO;
using TrailCompanion;

namespace CompanionCraftTest;

// Run against the loaded product through its command, native NPC, camera and save entry points.
public sealed class RosterScenario : ModSystem
{
    private sealed class Caller : CommandCaller {
        public CommandType CommandType => CommandType.Chat;
        public Player Player => Main.LocalPlayer;
        public readonly List<string> Replies = new();
        public void Reply(string text, Color color = default) => Replies.Add(text);
    }

    public override void PostSetupRecipes()
    {
        string result = Environment.GetEnvironmentVariable("TRAIL_CRAFT_TEST_RESULT");
        if (!Main.dedServ || string.IsNullOrEmpty(result)) return;
        try { File.WriteAllText(result + ".roster", Run(result + ".roster.twld")); }
        catch (Exception e) { File.WriteAllText(result + ".roster", e.ToString()); }
    }

    private static string Run(string checkpoint)
    {
        Main.netMode=NetmodeID.SinglePlayer; Main.gameMenu=false; Main.myPlayer=0;
        Main.maxTilesX=240; Main.maxTilesY=160; Main.worldSurface=60;
        Main.player[0] = new Player { whoAmI=0, active=true, position=new Vector2(112*16,52*16-42) };
        for (int x=104; x<121; x++) { var floor=Main.tile[x,52]; floor.HasTile=true; floor.TileType=TileID.Dirt; }

        var world=ModContent.GetInstance<CompanionWorld>();
        var cmd=ModContent.GetInstance<CompanionCommand>();
        var caller=new Caller();
        void Require(bool value,string detail) { if (!value) throw new Exception(detail); }
        string Send(params string[] args) {
            caller.Replies.Clear(); cmd.Action(caller,"/companion " + string.Join(' ',args),args);
            return string.Join("\n",caller.Replies);
        }
        TagCompound Snapshot() { var t=new TagCompound(); world.SaveWorldData(t); return t; }
        TagCompound Second() => Snapshot().GetList<TagCompound>("others").Single();
        int Count(TagCompound member,string bag,int type) => member.GetList<TagCompound>(bag)
            .Select(ItemIO.Load).Where(i=>i.type==type).Sum(i=>i.stack);
        NPC Actor(string name) => Main.npc.Single(n=>n?.active==true && n.ModNPC is TrailMate && n.TypeName==name);
        void Reload() {
            using (var stream=File.Create(checkpoint)) TagIO.ToStream(Snapshot(),stream);
            world.ClearWorld();
            using (var stream=File.OpenRead(checkpoint)) world.LoadWorldData(TagIO.FromStream(stream));
            world.PostUpdateNPCs();
        }

        world.ClearWorld();
        var legacy = new TagCompound {
            ["enabled"]=true, ["order"]="wait", ["goal"]="legacy-goal",
            ["bag"]=new List<TagCompound> { ItemIO.Save(new Item(ItemID.Gel,3)) },
            ["experience"]=new List<TagCompound> { new TagCompound { ["key"]="old-score", ["score"]=2 } }
        };
        world.LoadWorldData(legacy);
        Require(Send("状态").Contains("legacy-goal") && Count(Snapshot(),"bag",ItemID.Gel)==3,"Old singleton data lost");
        Require(cmd.IsCaseSensitive,"The tML chat parser would lowercase player names and messages");
        Send("添加","Jade","Star");
        Require(Send("add","jade","star").Contains("unique"),"Duplicate name created another NPC");
        world.PostUpdateNPCs();
        NPC first=Actor("同行"), second=Actor("Jade Star");
        Require(first!=second && first.Center != second.Center,"Two distinct NPCs did not spawn");
        Send("inspect","同行"); Send("use","Jade","Star");
        Require(Send("bag").StartsWith("[同行]") && Send("status","#2").StartsWith("[Jade Star]"),
            "Inspect target was changed by selecting a conversation");
        string firstId=Snapshot().GetString("id"), secondId=Second().GetString("id");
        Require(firstId!=secondId && Snapshot().GetBool("legacyMemory") && !Second().GetBool("legacyMemory"),
            "Unstable roster identities or wrong legacy learning namespace");
        Send("watch","Jade","Star"); world.ModifyScreenPosition();
        Require(Main.screenPosition+new Vector2(Main.screenWidth,Main.screenHeight)/2==second.Center,"Camera did not follow named actor");
        Send("inspect","同行"); world.ModifyScreenPosition();
        Require(Main.screenPosition+new Vector2(Main.screenWidth,Main.screenHeight)/2==first.Center,"Camera did not switch with inspect target");
        Send("watch");
        Send("对","同行","装备","CopperHelmet"); Send("equip","WoodenSword");
        int helm=Item.NewItem(Main.LocalPlayer.GetSource_Misc("roster test"),first.Center,ItemID.CopperHelmet,1);
        int sword=Item.NewItem(Main.LocalPlayer.GetSource_Misc("roster test"),second.Center,ItemID.WoodenSword,1);
        Main.item[helm].noGrabDelay=Main.item[sword].noGrabDelay=0;
        for (int i=0; i<450; i++) {
            first.ModNPC.AI(); second.ModNPC.AI();
            if (Count(Snapshot(),"equipment",ItemID.CopperHelmet)==1 && Count(Second(),"equipment",ItemID.WoodenSword)==1) break;
        }
        Require(Count(Snapshot(),"equipment",ItemID.CopperHelmet)==1 && Count(Second(),"equipment",ItemID.WoodenSword)==1 &&
            first.defense>second.defense && Count(Second(),"bag",ItemID.Gel)==0 && Count(Snapshot(),"bag",ItemID.Gel)==3,
            "Concurrent gear or bag actions crossed between NPCs");
        var firstXP=Snapshot().GetList<TagCompound>("experience");
        Require(Snapshot().GetList<TagCompound>("activity").Any(x=>x.GetString("kind")=="Succeeded" && x.GetString("detail")=="equip") &&
            Second().GetList<TagCompound>("activity").Any(x=>x.GetString("kind")=="Succeeded" && x.GetString("detail")=="equip"),
            "Completed actions missing from a teammate's inspector history");
        Require(firstXP.Any(x=>x.GetString("key")=="old-score") &&
            !Second().GetList<TagCompound>("experience").Any(x=>x.GetString("key")=="old-score"),
            "Per-member experience leaked");
        Send("inspect","#2");
        Require(first.ModNPC.GetChat().Contains("同行"),"Clicked NPC did not identify itself");
        Send("wait");
        Require(Snapshot().GetString("order")=="wait" && Second().GetString("order")!="wait" &&
            Send("status").StartsWith("[Jade Star]"),"NPC selection redirected inspection or another actor's order");
        Send("tell","#2","hunt");
        Require(Snapshot().GetString("selectedMember")==firstId && Second().GetString("order")=="hunt",
            "Direct order changed selected conversation recipient");
        Reload();
        first=Actor("同行"); second=Actor("Jade Star");
        Require(Snapshot().GetString("id")==firstId && Second().GetString("id")==secondId &&
            Snapshot().GetString("selectedMember")==firstId && Snapshot().GetString("observedMember")==secondId &&
            Snapshot().GetString("order")=="wait" && Second().GetString("order")=="hunt" &&
            Count(Snapshot(),"equipment",ItemID.CopperHelmet)==1 && Count(Second(),"equipment",ItemID.WoodenSword)==1 &&
            Count(Snapshot(),"bag",ItemID.Gel)==3,"Reload lost identity, selections, inventory, gear or tasks");

        second.ModNPC.OnKill(); second.active=false;
        for (int ticks=0; ticks<601; ticks++) world.PostUpdateNPCs();
        Require(Actor("同行")==first && Actor("Jade Star").active && Second().GetString("order")=="hunt",
            "One companion's death interrupted its teammate or its own respawn");

        string modelVerdict="";
        if (Environment.GetEnvironmentVariable("TRAIL_ROSTER_MODEL")=="1") {
            // run-roster-model.mjs owns a loopback test engine with deterministic, differently delayed replies.
            void WaitFor(Func<bool> condition) {
                for (int i=0; i<400 && !condition(); i++) { Thread.Sleep(15); world.PostUpdateNPCs(); }
                Require(condition(),"Timed out waiting for per-member model response");
            }
            Send("引擎","开"); Send("tell","#2","engine","on");
            Send("silver-slow"); Send("tell","#2","jade-quick"); Send("use","#2"); Send("inspect","#1");
            WaitFor(()=>Snapshot().GetList<TagCompound>("chatHistory").Count==1 && Second().GetList<TagCompound>("chatHistory").Count==1);
            Require(Snapshot().GetString("order")=="explore" && Second().GetString("order")=="wait" &&
                Send("history").Contains("同行|silver-slow") && !Send("history").Contains("jade-quick") &&
                Send("history","#2").Contains("Jade Star|jade-quick"), "A delayed model reply crossed recipients");
            Reload();
            Send("recall-jade");
            WaitFor(()=>Second().GetList<TagCompound>("chatHistory").Count==2);
            Require(Send("history","#2").Contains("Jade Star|recall-jade|jade-quick") &&
                !Send("history","#2").Contains("silver-slow"), "Model did not receive only its owner's saved conversation");
            modelVerdict=", delayed and post-reload model replies stayed with the named NPC";
        }
        world.ClearWorld();
        return "PASS: two coexisting NPCs, named orders, gear and bags, independent observation/camera, click selection, legacy import, respawn and two-actor save/reload" + modelVerdict;
    }
}
