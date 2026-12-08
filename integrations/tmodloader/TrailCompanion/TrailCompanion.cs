#nullable enable
using Terraria;
using Terraria.GameInput;
using Terraria.ID;
using Terraria.ModLoader;

namespace TrailCompanion;

public sealed class TrailCompanion : Mod { }

public sealed class CompanionWelcome : ModPlayer
{
    public override void OnEnterWorld()
    {
        if (Main.netMode == NetmodeID.SinglePlayer)
            Main.NewText("同行 · /companion 添加 <名字> · /companion 面板 / panel · /companion help");
    }

    public override void ProcessTriggers(TriggersSet triggersSet) => ModContent.GetInstance<CompanionInspector>().CheckShortcut();
}

public sealed class CompanionCommand : ModCommand
{
    public override CommandType Type => CommandType.Chat;
    public override string Command => "companion";
    public override bool IsCaseSensitive => true;
    public override string Usage => "/companion help";
    public override string Description => "Add a companion, choose whom to talk to, or inspect a teammate.";
    public override void Action(CommandCaller caller, string input, string[] args)
    {
        if (Main.netMode != NetmodeID.SinglePlayer || Main.gameMenu) {
            caller.Reply("Trail Companion requires a single-player world.");
            return;
        }
        ModContent.GetInstance<CompanionWorld>().Command(caller, args);
    }
}

public sealed class TrailMate : ModNPC
{
    internal CompanionMember? Member { get; set; }
    public override void ModifyTypeName(ref string typeName) { if (Member != null) typeName = Member.Name; }
    public override string Texture => "Terraria/Images/NPC_" + NPCID.Guide;

    public override void SetStaticDefaults() => Main.npcFrameCount[Type] = Main.npcFrameCount[NPCID.Guide];
    public override void SetDefaults()
    {
        NPC.width = 18;
        NPC.height = 40;
        NPC.lifeMax = 100;
        NPC.defense = 8;
        NPC.friendly = true;
        NPC.aiStyle = -1;
        NPC.knockBackResist = 0.4f;
        AnimationType = NPCID.Guide;
    }

    public override bool CheckActive() => false;
    public override bool CanChat() => Main.netMode == NetmodeID.SinglePlayer;
    public override string GetChat()
    {
        if (Member == null) return "";
        ModContent.GetInstance<CompanionWorld>().Select(Member);
        return $"正在和 {Member.Name} 交谈。/companion 后输入消息或委托。\nTalking to {Member.Name}. Try /companion fetch 3 Torch.";
    }
    public override void SetChatButtons(ref string button, ref string button2)
    {
        button = "跟随 / Follow"; button2 = "等待 / Wait";
    }
    public override void OnChatButtonClicked(bool firstButton, ref string shopName)
    {
        var command = firstButton ? "follow" : "wait";
        Member?.Order(command,command);
        Main.npcChatText = firstButton ? "我跟着你。 / I'll follow you." : "我在这里等你。 / I'll wait here.";
    }

    public override void AI()
    {
        var state = Member;
        if (Main.netMode != NetmodeID.SinglePlayer || state?.Enabled != true) {
            NPC.active = false;
            return;
        }
        state.Act(NPC, Main.LocalPlayer);
        NPC.spriteDirection = NPC.direction;
    }

    public override void OnKill() => Member?.LostActor();
}
