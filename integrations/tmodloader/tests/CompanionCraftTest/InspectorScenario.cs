using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.GameInput;
using Terraria.ID;
using Terraria.ModLoader;
using Terraria.ModLoader.IO;
using Terraria.UI;
using TrailCompanion;

namespace CompanionCraftTest;

public sealed class InspectorScenario : ModSystem
{
    private sealed class Caller : CommandCaller {
        public CommandType CommandType => CommandType.Chat;
        public Player Player => Main.LocalPlayer;
        public void Reply(string text, Color color = default) { }
    }

    public override void PostSetupRecipes()
    {
        string result = Environment.GetEnvironmentVariable("TRAIL_CRAFT_TEST_RESULT");
        if (!Main.dedServ || string.IsNullOrEmpty(result)) return;
        try { File.WriteAllText(result+".panel",Run()); }
        catch (Exception error) { File.WriteAllText(result+".panel",error.ToString()); }
    }

    private static string Run()
    {
        Main.netMode=NetmodeID.SinglePlayer; Main.gameMenu=false; Main.myPlayer=0;
        Main.player[0]=new Player { active=true, whoAmI=0 };
        Main.drawingPlayerChat=Main.editSign=Main.editChest=Main.blockInput=false;
        int oldWidth=Main.screenWidth, oldHeight=Main.screenHeight;
        Main.screenWidth=800; Main.screenHeight=600;
        var panel=ModContent.GetInstance<CompanionInspector>();
        var world=ModContent.GetInstance<CompanionWorld>();
        var commands=ModContent.GetInstance<CompanionCommand>();
        var caller=new Caller();
        var time=new GameTime();
        var pages=typeof(CompanionInspector).GetMethod("PageBody",BindingFlags.Instance|BindingFlags.NonPublic);
        // Same pages as Draw(). The headless loader supplies no game font or graphics device.
        Func<string,float> measure=s=>s.Length*9f;
        Rectangle bounds=new(150,131,500,338);
        string Body() => string.Join("\n",(ArraySegment<string>)pages.Invoke(panel,new object[]{bounds,measure}));
        void Require(bool ok,string message) { if (!ok) throw new Exception(message); }
        void Command(params string[] args) => commands.Action(caller,"/companion "+string.Join(' ',args),args);
        bool Shown() { var layers=new List<GameInterfaceLayer>(); panel.ModifyInterfaceLayers(layers);
            return layers.Any(l=>l.Name=="TrailCompanion: Companion inspector"); }
        TagCompound Save() { var s=new TagCompound(); world.SaveWorldData(s); return s; }
        void Key() {
            var keyStates=PlayerInput.Triggers.JustPressed.KeyStatus;
            keyStates["TrailCompanion/OpenInspector"]=true;
            ModContent.GetInstance<CompanionWelcome>().ProcessTriggers(PlayerInput.Triggers.Current);
            keyStates["TrailCompanion/OpenInspector"]=false;
        }
        void Tick() => panel.UpdateUI(time);
        void Click(int x,int y) {
            Main.mouseX=bounds.X+x; Main.mouseY=bounds.Y+y; Main.mouseLeft=false; Main.mouseLeftRelease=true; Tick();
            Main.LocalPlayer.mouseInterface=false; Main.mouseLeft=true; Tick();
            Require(Main.LocalPlayer.mouseInterface && !Main.mouseLeftRelease,"Click passed through inspector");
            Main.mouseLeft=false; Main.mouseLeftRelease=true; Tick();
        }

        world.ClearWorld(); panel.ClearWorld(); Main.mouseLeft=false;
        Main.drawingPlayerChat=true; Key(); Main.drawingPlayerChat=false;
        Require(!Shown(),"Typing the shortcut in chat opened the inspector");
        Key(); Tick();
        Require(Shown() && Body().Contains("/companion"),"Shortcut or empty roster view failed");
        Command("面板"); Require(!Shown(),"Panel command did not close window");
        var a=Guid.NewGuid().ToString("N"); var b=Guid.NewGuid().ToString("N");
        var second=new TagCompound {
            ["id"]=b,["name"]="June",["order"]="wait",["goal"]="June task",["enabled"]=true,
            ["activity"]=Enumerable.Range(0,20).Select(i=>new TagCompound {["kind"]="Order",["detail"]="June action "+i}).ToList(),
            ["chatHistory"]=new List<TagCompound>{new TagCompound {["input"]="June question",["reply"]="June answer"}}
        };
        world.LoadWorldData(new TagCompound {
            ["id"]=a,["name"]="May",["order"]="follow",["goal"]="May task",["enabled"]=true,
            ["bag"]=new List<TagCompound>{ItemIO.Save(new Item(ItemID.Gel,7))},
            ["others"]=new List<TagCompound>{second}, ["selectedMember"]=a, ["observedMember"]=a
        });
        Command("panel"); Tick(); Require(Shown() && Body().Contains("May task"),"Panel did not open at observer");
        Click(468,62); Require(Body().Contains("June task") && Save().GetString("selectedMember")==a,
            "Clicking next member changed the conversation recipient or stale task");
        Click(195,101); Require(!Body().Contains("×7"),"Bag still belongs to May");
        Click(32,62); Require(Body().Contains("×7"),"Clicking previous member did not redraw the bag");
        Click(468,62); Click(313,101);
        Require(Body().Contains("June action 19") && !Body().Contains("June action 0"),"Wrong first action page");
        Click(469,314); Require(!Body().Contains("June action 19") && Body().Contains("June action 12"),"No next page");
        Click(35,314); Require(Body().Contains("June action 19"),"No previous page");
        Click(439,101); Require(Body().Contains("June answer"),"Chat tab displays wrong actor or no replies");

        Command("explore"); Require(Save().GetString("order")=="explore" &&
            Save().GetList<TagCompound>("others")[0].GetString("order")=="wait" &&
            Save().GetString("observedMember")==b,"Inspector redirected a subsequent player order");
        Command("inspect","May"); Click(71,101);
        Require(Body().Contains("explore"),"Open window did not follow external observation changes");
        Command("hunt"); for(int i=0; i<13; i++) Tick();
        Require(Body().Contains("hunt"),"Live task data did not refresh while the window remained open");

        // Coordinates on a narrow scaled UI viewport. Scroll data must reflow and selectors remain clickable.
        Main.screenWidth=340; Main.screenHeight=280; bounds=new Rectangle(6,6,328,268);
        Click(291,62); Require(Body().Contains("June task"),"Narrow viewport member control failed");
        Click(299,22); Require(!Shown(),"Close button did not close the interface layer");
        Key(); Tick(); Require(Shown(),"Could not reopen panel with its keybind");
        world.ClearWorld(); panel.ClearWorld(); Require(!Shown(),"Panel survived world unload");
        Main.screenWidth=oldWidth; Main.screenHeight=oldHeight;
        return "PASS: inspector key and command, layer, mouse hit tests, next/previous member, four live tabs, pagination, narrow UI, close/unload and independent chat target";
    }
}
