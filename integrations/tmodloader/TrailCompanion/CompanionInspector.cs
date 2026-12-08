#nullable enable
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.Localization;
using Terraria.ModLoader;
using Terraria.UI;

namespace TrailCompanion;

internal enum InspectorTab { Status, Bag, Activity, Chat }

public sealed class CompanionInspector : ModSystem
{
    private ModKeybind? openKey;
    private bool visible, refresh, held;
    private InspectorTab tab;
    private int page, pageCount = 1, ticks, wrappedWidth;
    private string? subject;
    private string[] rows = Array.Empty<string>(), lines = Array.Empty<string>();

    internal static string Label(string key, params object[] args) =>
        Language.GetTextValue("Mods.TrailCompanion.Inspector." + key, args);

    public override void Load()
    {
        openKey = KeybindLoader.RegisterKeybind(Mod,"OpenInspector","K");
    }

    internal void CheckShortcut()
    {
        if (openKey?.JustPressed == true && !Main.gameMenu && !Main.drawingPlayerChat && !Main.editSign &&
            !Main.editChest && !Main.blockInput && Main.netMode == NetmodeID.SinglePlayer) Toggle();
    }

    internal void Toggle()
    {
        visible = !visible;
        refresh = true;
        if (visible) { page = 0; held = Main.mouseLeft; }
    }

    public override void ClearWorld()
    {
        visible = held = false; subject = null; page = ticks = wrappedWidth = 0;
        tab = InspectorTab.Status; rows = lines = Array.Empty<string>();
    }

    // UpdateUI and InterfaceScaleType.UI both receive screen and mouse coordinates in Terraria UI units.
    private static Rectangle Bounds => Centered(Math.Min(500,Main.screenWidth-12),Math.Min(338,Main.screenHeight-12));
    private static Rectangle Centered(int w,int h) => new((Main.screenWidth-w)/2,(Main.screenHeight-h)/2,w,h);
    private static Rectangle Close(Rectangle b) => new(b.Right-44,b.Y+8,32,28);
    private static Rectangle PrevMember(Rectangle b) => new(b.X+12,b.Y+46,44,32);
    private static Rectangle NextMember(Rectangle b) => new(b.Right-56,b.Y+46,44,32);
    private static Rectangle TabButton(Rectangle b,int i) {
        int w=(b.Width-24)/4;
        return new(b.X+12+i*w,b.Y+88,w-2,30);
    }
    private static Rectangle PrevPage(Rectangle b) => new(b.X+12,b.Bottom-38,44,28);
    private static Rectangle NextPage(Rectangle b) => new(b.Right-56,b.Bottom-38,44,28);
    private static int RowsPerPage(Rectangle b) => Math.Max(1,(b.Height-175)/21);

    public override void UpdateUI(GameTime gameTime)
    {
        if (!visible || Main.gameMenu || Main.netMode!=NetmodeID.SinglePlayer) return;
        var world = ModContent.GetInstance<CompanionWorld>();
        var bounds = Bounds;
        var mouse = Main.MouseScreen.ToPoint();
        bool down = Main.mouseLeft, clicked = down && !held && Main.mouseLeftRelease;
        held = down;
        if (bounds.Contains(mouse)) {
            Main.LocalPlayer.mouseInterface = true;
            if (clicked) {
                Main.mouseLeftRelease = false;
                if (Close(bounds).Contains(mouse)) { Toggle(); return; }
                if (PrevMember(bounds).Contains(mouse)) world.StepObserver(-1);
                if (NextMember(bounds).Contains(mouse)) world.StepObserver(1);
                for (int i=0; i<4; i++) if (TabButton(bounds,i).Contains(mouse) && tab!=(InspectorTab)i) {
                    tab = (InspectorTab)i; page = 0; refresh = true;
                }
                if (PrevPage(bounds).Contains(mouse)) page = Math.Max(0,page-1);
                if (NextPage(bounds).Contains(mouse)) page = Math.Min(pageCount-1,page+1);
            }
        }

        var member = world.Observed;
        if (subject != member?.Id) { subject = member?.Id; page = 0; refresh = true; }
        if (refresh || ++ticks>=12) {
            refresh = false; ticks = 0;
            var next = member?.InspectionRows(tab).ToArray() ?? new[]{ Label("NoCompanions") };
            if (!rows.SequenceEqual(next)) { rows = next; wrappedWidth = 0; }
        }
    }

    public override void ModifyInterfaceLayers(List<GameInterfaceLayer> layers)
    {
        if (!visible || Main.gameMenu || Main.netMode!=NetmodeID.SinglePlayer) return;
        int index = layers.FindIndex(layer => layer.Name == "Vanilla: Mouse Text");
        layers.Insert(index < 0 ? layers.Count : index,new LegacyGameInterfaceLayer(
            "TrailCompanion: Companion inspector",Draw,InterfaceScaleType.UI));
    }

    private const float Scale = 0.84f;
    private static float Width(string text) => FontAssets.MouseText.Value.MeasureString(text).X*Scale;
    private static void Fill(Rectangle r,Color color) => Main.spriteBatch.Draw(TextureAssets.MagicPixel.Value,r,color);
    private static void Text(string text,Vector2 pos,Color color,float anchor=0f) =>
        Utils.DrawBorderString(Main.spriteBatch,text,pos,color,Scale,anchor);

    // Wrap long messages without cutting a grapheme. Text gets measured again only after data or width changes.
    private static IEnumerable<string> Wrap(string value,int width,Func<string,float> measure)
    {
        foreach (string paragraph in value.Replace("\r","").Split('\n')) {
            string text = paragraph;
            while (text.Length>0 && measure(text)>width) {
                int[] starts = StringInfo.ParseCombiningCharacters(text);
                int lo=1, hi=starts.Length;
                while (lo<hi) {
                    int mid=(lo+hi+1)/2;
                    int end = mid==starts.Length ? text.Length : starts[mid];
                    if (measure(text[..end])<=width) lo=mid; else hi=mid-1;
                }
                int cut = lo==starts.Length ? text.Length : starts[lo];
                int space = text.LastIndexOf(' ',cut-1,cut);
                if (space>cut/2) cut=space;
                yield return text[..cut];
                text = text[cut..].TrimStart();
            }
            if (text.Length>0) yield return text;
        }
    }

    private ArraySegment<string> PageBody(Rectangle bounds,Func<string,float> measure)
    {
        int width = bounds.Width-32, count = RowsPerPage(bounds);
        if (wrappedWidth!=width) {
            lines = rows.SelectMany(row=>Wrap(row,width,measure)).ToArray();
            wrappedWidth = width;
        }
        pageCount = Math.Max(1,(lines.Length+count-1)/count);
        page = Math.Clamp(page,0,pageCount-1);
        int first = page*count;
        return new ArraySegment<string>(lines,first,Math.Min(count,lines.Length-first));
    }

    private static void Button(Rectangle rect,string label,bool active=false,bool enabled=true)
    {
        bool over = rect.Contains(Main.MouseScreen.ToPoint());
        Fill(rect, !enabled ? new Color(49,62,84) : active ? new Color(53,97,123) :
            over ? new Color(77,104,144) : new Color(48,67,102));
        Text(label,new Vector2(rect.Center.X,rect.Y+(rect.Height-20)/2),enabled ? Color.White : Color.Silver,0.5f);
    }

    private bool Draw()
    {
        var world = ModContent.GetInstance<CompanionWorld>();
        var b = Bounds;
        Fill(b,new Color(101,127,163));
        Fill(new Rectangle(b.X+2,b.Y+2,b.Width-4,b.Height-4),new Color(24,35,55,246));
        Fill(new Rectangle(b.X+2,b.Y+2,b.Width-4,36),new Color(38,56,87));
        Text(Label("Title"),new Vector2(b.X+14,b.Y+11),Color.White);
        Button(Close(b),"×");
        int idx=world.ObservedIndex;
        string heading = idx>=0 ? $"{idx+1}/{world.MemberCount}   {world.Observed!.Name}" : Label("NoTarget");
        string name = Wrap(heading,b.Width-132,Width).FirstOrDefault() ?? "";
        if (name.Length<heading.Length) name = Wrap(heading,b.Width-150,Width).FirstOrDefault()+"…";
        Text(name,new Vector2(b.Center.X,b.Y+52),new Color(172,226,228),0.5f);
        Button(PrevMember(b),"<",enabled:world.MemberCount>1);
        Button(NextMember(b),">",enabled:world.MemberCount>1);
        for (int i=0; i<4; i++) Button(TabButton(b,i),Label(((InspectorTab)i).ToString()),tab==(InspectorTab)i);
        var body = PageBody(b,Width);
        for (int i=0; i<body.Count; i++)
            Text(body[i],new Vector2(b.X+16,b.Y+128+i*21),Color.White);
        Button(PrevPage(b),"<",enabled:page>0);
        Text(Label("Page",page+1,pageCount),new Vector2(b.Center.X,b.Bottom-33),Color.LightGray,0.5f);
        Button(NextPage(b),">",enabled:page+1<pageCount);
        return true;
    }
}
