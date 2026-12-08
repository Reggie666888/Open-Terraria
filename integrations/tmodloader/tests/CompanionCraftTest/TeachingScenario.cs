using System;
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

public sealed class TeachingScenario : ModSystem
{
    private sealed class Caller : CommandCaller {
        public CommandType CommandType=>CommandType.Chat;
        public Player Player=>Main.LocalPlayer;
        public void Reply(string text,Color color=default) => Console.WriteLine(text);
    }
    public override void PostSetupRecipes()
    {
        var file=Environment.GetEnvironmentVariable("TRAIL_CRAFT_TEST_RESULT");
        string mode=Environment.GetEnvironmentVariable("TRAIL_TEACHING_TEST") ?? "";
        if (!Main.dedServ || string.IsNullOrEmpty(file) || !(mode is "1" or "unavailable")) return;
        try { File.WriteAllText(file+".teaching",Run(file+".teach.twld",mode=="unavailable")); }
        catch(Exception e) { File.WriteAllText(file+".teaching",e.ToString()); }
    }

    private static string Run(string checkpoint,bool unavailable)
    {
        Main.netMode=NetmodeID.SinglePlayer; Main.gameMenu=false; Main.myPlayer=0;
        Main.worldSurface=60; Main.maxTilesX=240; Main.maxTilesY=160;
        var p=Main.player[0]=new Player {active=true,whoAmI=0,position=new Vector2(164*16,59*16-42)};
        for(int x=150;x<=183;x++) for(int y=44;y<=60;y++) {
            var tile=Main.tile[x,y]; tile.ClearEverything();
            if (y>=59) { tile.HasTile=true; tile.TileType=TileID.Dirt; }
        }
        var world=ModContent.GetInstance<CompanionWorld>(); var cmd=ModContent.GetInstance<CompanionCommand>(); var caller=new Caller();
        world.ClearWorld();
        void Send(params string[] a)=>cmd.Action(caller,"/companion "+string.Join(' ',a),a);
        TagCompound Save() { var t=new TagCompound(); world.SaveWorldData(t); return t; }
        int Learned()=>Save().GetList<TagCompound>("verifiedProcedures").Count;
        bool HasWall(int x) {
            var origin=new Vector2(x*16-16,58*16);
            return WorldGen.SolidTile(x,58) && WorldGen.SolidTile(x,57) &&
                Collision.TileCollision(origin,new Vector2(6,0),16,16).X==0;
        }
        void Require(bool flag,string text) {if(!flag) throw new Exception(text);}
        void Tick() {
            world.PostUpdateNPCs();
            foreach(var member in Main.npc.Where(a=>a?.active==true && a.ModNPC is TrailMate)) {
                member.UpdateNPC(member.whoAmI);
            }
            Thread.Sleep(3);
        }
        void Wait(Func<bool> fn,string context) {
            for(int i=0;i<1000 && !fn();i++) Tick();
            Require(fn(),context+"; state="+Save().GetString("order")+"; history="+string.Join('/',Save().GetList<TagCompound>("activity").Select(t=>t.GetString("detail"))));
        }
        NPC Actor()=>Main.npc.First(a=>a?.active==true && a.ModNPC is TrailMate);
        void Stones() {
            int i=Item.NewItem(p.GetSource_Misc("verified learning fixture"),Actor().Center,ItemID.StoneBlock,2);
            Main.item[i].noGrabDelay=0;
        }

        // No player model toggle or stored skill; a configured test service must receive this unknown command.
        Send("follow"); Tick();
        if (unavailable) {
            Send("跳起来");
            Wait(()=>Save().GetString("unresolvedRequest")=="跳起来","Missing provider was not reported");
            Send("help","me","design","a","barrier");
            Wait(()=>Save().GetString("unresolvedRequest")=="help me design a barrier","A multiword request was mistaken for the help menu");
            Require(Learned()==0 && Save().GetString("order")=="follow","Missing provider changed the order or taught a procedure");
            Send("wait"); Require(Save().GetString("order")=="wait","Local command failed with no provider");
            world.ClearWorld(); return "PASS: no provider configured; no instruction learned or run, existing local orders still work";
        }
        float baseline=Actor().Center.Y,minY=baseline;
        Send("跳起来");
        Wait(()=> { minY=Math.Min(minY,Actor().Center.Y); return Learned()==1; },"A real rise and landing did not teach jumping");
        Require(minY < baseline-8 && Math.Abs(Actor().Center.Y-baseline)<4,"Jump needs both measured ascent and landing");
        const string ask="在我身边建墙，阻挡怪物";
        int wallX=(p.Bottom-Vector2.UnitY).ToTileCoordinates().X+2;
        Stones(); Send(ask);
        Wait(()=>Save().GetString("unresolvedRequest")==ask,"Initial missing procedure was not retained");
        Send("你可以的，学一下");
        Wait(()=>Learned()==2,"Unrecognized wall order was not learned after correction");
        Require(HasWall(wallX) && !Save().GetList<TagCompound>("bag").Select(ItemIO.Load).Any(i=>i.type==ItemID.StoneBlock),"No conserved two-tile solid wall");

        TagIO.ToFile(Save(),checkpoint); world.ClearWorld(); world.LoadWorldData(TagIO.FromFile(checkpoint)); Tick();
        p.position.X+=6*16; Actor().Center+=new Vector2(6*16,0);
        Send("engine","off"); Stones(); Send(ask);
        Wait(()=>HasWall(wallX+6) && Save().GetString("order")=="follow","Verified instruction was not reused offline after reload");
        Require(Learned()==2 && !Save().GetList<TagCompound>("bag").Select(ItemIO.Load).Any(i=>i.type==ItemID.StoneBlock),"Offline replay did not charge both blocks");

        Send("add","Other"); Send("engine","off"); Send(ask);
        Require(Save().GetList<TagCompound>("others")[0].GetList<TagCompound>("verifiedProcedures").Count==0,
            "A different member inherited the learned instruction");
        Send("use","#1"); Send("engine","on");
        Send("尝试在我脚下放块");
        Wait(()=>Save().GetString("unresolvedRequest")=="尝试在我脚下放块" && Save().GetString("order")=="wait",
            "A failed wall learned instead of remaining incomplete");
        Require(Learned()==2,"A failed or unverified correction was persisted");
        world.ClearWorld();
        return $"PASS: native jump rose {baseline-minY:F1}px then landed; wall at {wallX} and {wallX+6}; one failed placement corrected with pickup; 2 owned blocks consumed per wall; saved procedure reused offline by same member only";
    }
}
