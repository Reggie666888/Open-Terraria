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

// Native items, NPC, command dispatcher and save hooks; the dedicated fixture supplies the drops.
public sealed class SuppliesScenario : ModSystem
{
    private sealed class Caller : CommandCaller {
        public CommandType CommandType => CommandType.Chat;
        public Player Player => Main.LocalPlayer;
        public void Reply(string text, Color color = default) { }
    }

    public override void PostSetupRecipes()
    {
        string file = Environment.GetEnvironmentVariable("TRAIL_CRAFT_TEST_RESULT");
        if (!Main.dedServ || string.IsNullOrEmpty(file)) return;
        try { File.WriteAllText(file+".supplies", Run()); }
        catch (Exception e) { File.WriteAllText(file+".supplies",e.ToString()); }
    }

    private static string Run()
    {
        Main.netMode=NetmodeID.SinglePlayer; Main.gameMenu=false; Main.myPlayer=0;
        Main.maxTilesX=240; Main.maxTilesY=160; Main.worldSurface=60;
        Main.player[0] = new Player {whoAmI=0,active=true,position=new Vector2(36*16,52*16-42)};
        for(int x=28;x<45;x++) { var t=Main.tile[x,52]; t.HasTile=true; t.TileType=TileID.Dirt; }
        foreach(var old in Main.npc) if(old?.active==true && old.ModNPC is TrailMate) old.active=false;
        var world=ModContent.GetInstance<CompanionWorld>();
        var cmd=ModContent.GetInstance<CompanionCommand>();
        var caller=new Caller();
        void Order(params string[] args) => cmd.Action(caller,"/companion "+string.Join(' ',args),args);
        TagCompound Snapshot() { var tag=new TagCompound(); world.SaveWorldData(tag); return tag; }
        int Saved(string key,int item) => Snapshot().GetList<TagCompound>(key).Select(ItemIO.Load).Where(i=>i.type==item).Sum(i=>i.stack);
        void Assert(bool ok,string detail) { if(!ok)throw new Exception(detail); }

        world.ClearWorld(); Order("follow"); world.PostUpdateNPCs();
        var actor=Main.npc.First(n=>n?.active==true && n.ModNPC is TrailMate);
        void Drop(int id,int count=1) {
            int i=Item.NewItem(Main.LocalPlayer.GetSource_Misc("supplies test"),actor.Center,id,count);
            Main.item[i].noGrabDelay=0;
        }
        void RunUntil(Func<bool> ready) {
            for(int i=0;i<450 && !ready();i++) actor.ModNPC.AI();
            Assert(ready(),"Native order did not finish: "+Snapshot().GetString("order"));
        }

        int baseDef=actor.defense;
        Drop(ItemID.CopperHelmet); Order("equip","CopperHelmet");
        RunUntil(()=>Saved("equipment",ItemID.CopperHelmet)==1);
        Assert(actor.defense==baseDef+new Item(ItemID.CopperHelmet).defense,"Helmet did not affect live NPC defence");
        Drop(ItemID.IronHelmet); Order("equip","IronHelmet");
        RunUntil(()=>Saved("equipment",ItemID.IronHelmet)==1);
        Assert(Saved("bag",ItemID.CopperHelmet)==1 && Saved("bag",ItemID.IronHelmet)==0,"Previous helmet was not returned exactly once");
        Assert(actor.defense==baseDef+new Item(ItemID.IronHelmet).defense,"Helmet replacement stacked defence");
        Drop(ItemID.WoodenSword); Order("equip","WoodenSword");
        RunUntil(()=>Saved("equipment",ItemID.WoodenSword)==1);
        actor.life=20;
        Drop(ItemID.LesserHealingPotion,2); Order("heal");
        RunUntil(()=>actor.life>20);
        int healed=20+new Item(ItemID.LesserHealingPotion).healLife;
        Assert(actor.life==healed && Saved("bag",ItemID.LesserHealingPotion)==1,"Wrong healing or item consumption");
        Order("heal"); actor.ModNPC.AI();
        Assert(actor.life==healed && Saved("bag",ItemID.LesserHealingPotion)==1,"Potion sickness was bypassed");
        var saved=Snapshot();
        Assert(saved.GetInt("potionTicks")>0,"No stored potion cooldown");
        actor.active=false; world.ClearWorld(); world.LoadWorldData(saved); world.PostUpdateNPCs();
        actor=Main.npc.First(n=>n?.active==true && n.ModNPC is TrailMate);
        Assert(actor.life==healed && Saved("equipment",ItemID.IronHelmet)==1 &&
            actor.defense==baseDef+new Item(ItemID.IronHelmet).defense,"Actor stats lost on reload");
        Assert(Snapshot().GetInt("potionTicks")==saved.GetInt("potionTicks")-1 && Saved("bag",ItemID.LesserHealingPotion)==1,
            "Cooldown or carried potion reset on reload");
        actor.active=false; world.ClearWorld();
        return $"PASS: armour swapped, melee weapon equipped, HP 20->{healed}, one potion consumed and cooldown & gear restored";
    }
}
