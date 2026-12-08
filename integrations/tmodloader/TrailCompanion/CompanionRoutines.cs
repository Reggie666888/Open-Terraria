#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.ModLoader.IO;

namespace TrailCompanion;

// A model can propose and repair a procedure; only authoritative game observations advance it.
internal sealed partial class CompanionMember
{
    private static readonly JsonSerializerOptions WireJson = new(JsonSerializerDefaults.Web);
    private sealed record Atom(string Id, int Item, int Number, int Height, AgentClient.Instruction Wire);
    private sealed class Trial {
        internal string Goal = "";
        internal List<Atom> Steps = new();
        internal int Index, Repairs, Ticks;
        internal Point Anchor;
        internal Vector2 Origin;
        internal bool Rose, Impulse;
        internal string Why = "";
        internal List<(Point Cell,int Type)> Placed = new();
        internal List<Atom> Promises = new();
    }
    private readonly Dictionary<string,List<Atom>> routines = new(StringComparer.Ordinal);
    private Trial? trial;
    private bool correcting;
    private bool? languageEnabled;
    private string unresolved = "";
    internal bool CanAsk => languageEnabled ?? true;

    private static string Phrase(string text) => text.Trim().Normalize(NormalizationForm.FormKC);
    private static bool HasArgs(JsonElement args, params string[] names) => args.ValueKind == JsonValueKind.Object &&
        args.EnumerateObject().Count()==names.Length && names.All(name=>args.TryGetProperty(name,out _));
    private static bool Number(JsonElement args,string key,int low,int high,out int value)
    {
        value=0;
        return args.TryGetProperty(key,out var v) && v.ValueKind==JsonValueKind.Number && v.TryGetInt32(out value) && value>=low && value<=high;
    }
    private static Atom? Bind(AgentClient.Instruction? step)
    {
        if (step == null || step.Intent == null) return null;
        int item=0, number=1, height=0;
        var args=step.Args;
        bool BindItem() {
            if (!args.TryGetProperty("item",out var value) || value.ValueKind!=JsonValueKind.String) return false;
            string name=value.GetString() ?? "";
            if (name.Length is 0 or >128) return false;
            item=Orders.ItemType(name);
            return item>0;
        }
        bool valid = step.Intent switch {
            "atom-jump" or "atom-heal" or "atom-place-torch" => HasArgs(args),
            "atom-move" => HasArgs(args,"tiles") && Number(args,"tiles",-8,8,out number) && number!=0,
            "atom-harvest" or "atom-craft" or "atom-pickup" => HasArgs(args,"item") && BindItem(),
            "atom-equip" => HasArgs(args,"item") && BindItem() && CanEquip(item),
            "atom-deliver" => HasArgs(args,"item","quantity") && BindItem() && Number(args,"quantity",1,9999,out number),
            "atom-place-solid" => HasArgs(args,"item","x","height") && BindItem() && SolidType(item)>=0 &&
                Number(args,"x",-5,5,out number) && Number(args,"height",0,5,out height),
            _ => false
        };
        return valid ? new(step.Intent,item,number,height,new(step.Intent,args.Clone())) : null;
    }
    private static int SolidType(int item)
    {
        if (!ContentSamples.ItemsByType.TryGetValue(item,out var sample) || !sample.consumable) return -1;
        int tile=sample.createTile;
        return tile>=0 && tile<TileID.Count && Main.tileSolid[tile] && !Main.tileSolidTop[tile] &&
            !Main.tileFrameImportant[tile] && !TileID.Sets.Falling[tile] ? tile : -1;
    }
    private static List<Atom>? Bind(AgentClient.Instruction[]? data)
    {
        if (data==null || data.Length is 0 or >12) return null;
        var steps=new List<Atom>();
        foreach (var step in data) { var s=Bind(step); if (s==null) return null; steps.Add(s); }
        return steps;
    }

    private void SaveRoutines(TagCompound tag)
    {
        if (languageEnabled.HasValue) tag["languageEnabled"]=languageEnabled.Value;
        if (!string.IsNullOrWhiteSpace(unresolved)) tag["unresolvedRequest"]=unresolved;
        tag["verifiedProcedures"]=routines.Select(r=>new TagCompound {
            ["request"]=r.Key, ["steps"]=JsonSerializer.Serialize(r.Value.Select(a=>a.Wire),WireJson)
        }).ToList();
    }
    private void LoadRoutines(TagCompound tag)
    {
        languageEnabled=tag.ContainsKey("languageEnabled") ? tag.GetBool("languageEnabled") : null;
        routines.Clear();
        unresolved=tag.GetString("unresolvedRequest");
        if (unresolved.Length>512) unresolved="";
        foreach (var row in tag.GetList<TagCompound>("verifiedProcedures").TakeLast(32)) {
            string name=row.GetString("request"), raw=row.GetString("steps");
            if (name.Length is 0 or >512 || raw.Length is 0 or >12000) continue;
            try {
                var steps=Bind(JsonSerializer.Deserialize<AgentClient.Instruction[]>(raw,WireJson));
                if (steps!=null) routines[Phrase(name)]=steps;
            } catch (JsonException) { /* skip invalid or obsolete records */ }
        }
        if (order=="routine") { order="wait"; message="上次动作未验完，已暂停"; }
    }
    private void AddRoutineFacts(Dictionary<string,object> facts)
    {
        string inventory=string.Join(", ",bag.Select(i=>$"{ItemID.Search.GetName(i.type)}({i.type})x{i.stack}"));
        facts["carriedItems"]=inventory[..Math.Min(512,inventory.Length)];
        if (unresolved.Length>0) facts["unresolvedRequest"]=unresolved;
        if (Actor is not NPC n) return;
        Vector2 at=n.Center;
        string units=string.Join(", ",Main.item.Take(Main.maxItems).Where(i=>i!=null && i.active && i.stack>0 &&
                Vector2.DistanceSquared(at,i.Center)<384*384 && Collision.CanHitLine(at,1,1,i.Center,1,1))
            .Take(10).Select(i=>$"{ItemID.Search.GetName(i.type)}x{i.stack}"));
        facts["visibleDrops"]=units[..Math.Min(512,units.Length)];
        var here=(Main.LocalPlayer.Bottom-Vector2.UnitY).ToTileCoordinates();
        string cells=string.Join(" ",Enumerable.Range(-5,11).Select(x => {
            string column=string.Concat(Enumerable.Range(-1,7).Select(y=>WorldGen.InWorld(here.X+x,here.Y-y,2) &&
                Main.tile[here.X+x,here.Y-y].HasTile ? '#' : '.'));
            return $"{x}:{column}";
        }));
        facts["playerColumns"]="x: occupied # / empty . from below feet (-1) upwards through height 5. "+cells;
        facts["grounded"]=Grounded(n);
    }
    private static bool Grounded(NPC n) => Math.Abs(n.velocity.Y)<0.01f && (n.collideY ||
        Collision.TileCollision(n.position,Vector2.UnitY,n.width,n.height).Y<0.5f);
    private static bool Same(Atom a, Atom b) => a.Id==b.Id && a.Item==b.Item && a.Number==b.Number && a.Height==b.Height;
    private static bool VisibleCommitment(Atom a) => a.Id is "atom-place-solid" or "atom-jump" or "atom-place-torch" or
        "atom-deliver" or "atom-equip" or "atom-heal" or "atom-move";
    private static bool KeepsPromises(List<Atom> steps,List<Atom> goals)
    {
        int i=0;
        foreach (var step in steps) if (i<goals.Count && Same(step,goals[i])) i++;
        return i==goals.Count;
    }

    private void BeginRoutine(string expression,List<Atom> steps,bool recalled)
    {
        Order("routine",expression);
        trial=new Trial { Goal=expression, Steps=new(steps), Anchor=(Main.LocalPlayer.Bottom-Vector2.UnitY).ToTileCoordinates() };
        trial.Promises=steps.Where(VisibleCommitment).ToList();
        if (trial.Promises.Count==0) trial.Promises.Add(steps[^1]);
        message=recalled ? "正在复验已学步骤" : "正在试验模型步骤";
        Record("Order",message+": "+string.Join(" → ",steps.Select(s=>s.Id)));
        Say(message);
    }
    private bool Recall(string text)
    {
        if (!routines.TryGetValue(Phrase(text),out var plan)) return false;
        BeginRoutine(text,plan,true); return true;
    }
    private void EndTrial(string why)
    {
        if (trial!=null) unresolved=trial.Goal;
        trial=null; correcting=false; order="wait"; message=why; Record("Failed",why); Say(why);
    }

    private void FailedStep(Trial t, Atom step, string why)
    {
        Record("Failed",step.Id+" · "+why);
        if (step.Id=="atom-deliver" && delivered>0) { EndTrial($"已经交付 {delivered}，剩余 {remaining}；此次未验证全部数量。"); return; }
        if (t.Repairs>=2 || !CanAsk) { EndTrial("步骤未完成："+why); return; }
        t.Repairs++;
        correcting=true; message="步骤失败，正在咨询模型调整："+why;
        var evidence=new {instruction=t.Goal,completed=t.Steps.Take(t.Index).Select(s=>s.Wire).ToArray(),step=step.Wire,observation=why};
        Ask(t.Goal,evidence);
    }
    private void Repair(AgentClient.LanguageReply reply)
    {
        correcting=false;
        if (trial is not Trial t) return;
        var rest=Bind(reply.Steps);
        if (rest==null || t.Index+rest.Count>12) { EndTrial("模型未给出可执行的剩余步骤。"); return; }
        var revised=t.Steps.Take(t.Index).Concat(rest).ToList();
        if (!KeepsPromises(revised,t.Promises)) { EndTrial("修订步骤未保留原来承诺验证的动作。"); return; }
        t.Steps=revised; t.Ticks=0; t.Rose=false; message="正在试验修订后的步骤";
        Record("Order",message); Say(message);
    }

    private void RunRoutine(NPC n,Player p)
    {
        Trial? t=trial;
        if (t==null || correcting) { n.velocity.X*=0.65f; return; }
        var step=t.Steps[t.Index];
        if (t.Ticks++==0) {
            t.Origin=n.Center; t.Rose=t.Impulse=false; t.Why="";
            itemType=step.Item; remaining=step.Number; delivered=0;
            actionTicks=0; start=n.Center; activeWanted=new HashSet<int>{step.Item};
            harvestTarget=step.Id=="atom-harvest" ? FieldWork.FindResource(n,activeWanted) : null;
            harvestTile=harvestTarget is Point target ? Main.tile[target.X,target.Y].TileType : -1;
        }
        actionTicks++;
        bool? result=TryAtom(t,step,n,p);
        if (result==null && t.Ticks<240) return;
        if (result!=true) {
            string reason=t.Why.Length>0 ? t.Why : $"{step.Id} 未产生要求的现场结果；位置 {n.Center.ToTileCoordinates()}，目标物品库存 {Count(step.Item)}";
            FailedStep(t,step,reason);
            return;
        }
        Record("Succeeded",step.Id); t.Index++; t.Ticks=0;
        if (t.Index<t.Steps.Count) return;
        if (t.Placed.Any(c => !Main.tile[c.Cell.X,c.Cell.Y].HasTile || Main.tile[c.Cell.X,c.Cell.Y].TileType!=c.Type)) {
            EndTrial("复核时已放置的物块发生变化，未学会这次组合。"); return;
        }
        string expression=Phrase(t.Goal);
        if (!routines.ContainsKey(expression) && routines.Count>=32) routines.Remove(routines.Keys.First());
        routines[expression]=new(t.Steps);
        unresolved=""; message=$"已实测 {t.Steps.Count} 个动作并记住这条指令"; Say(message);
        trial=null; order="follow"; itemType=remaining=delivered=0;
    }

    private bool? TryAtom(Trial t, Atom s,NPC n,Player p)
    {
        switch(s.Id) {
            case "atom-jump":
                if (!t.Impulse) {
                    if (!Grounded(n)) { t.Why="尚未获得起跳的地面支撑"; return null; }
                    t.Origin=n.Center; t.Impulse=true; n.velocity.Y=-6.5f; return null;
                }
                if (n.Center.Y<t.Origin.Y-4f) t.Rose=true;
                if (Grounded(n) && t.Ticks>2) {
                    if (!t.Rose) t.Why="起跳后没有测到离地上升";
                    return t.Rose;
                }
                return null;
            case "atom-move":
                float distance=s.Number*16;
                if (Math.Sign(distance)*(n.Center.X-t.Origin.X)>=Math.Abs(distance)-2) { n.velocity.X=0; return true; }
                FieldWork.Walk(n,t.Origin+new Vector2(distance,0),0); return null;
            case "atom-place-solid":
                return PlaceSolid(t,s,n,p);
            case "atom-place-torch": return Execute("place-torch",n,p);
            case "atom-heal": return Heal(n);
            case "atom-equip": return Equip(n);
            case "atom-pickup":
                int held=Count(s.Item); var result=Execute("pickup",n,p);
                if (result==null) return null;
                if (result==true && Count(s.Item)>held) return true;
                t.Why=$"未拾取 {ItemID.Search.GetName(s.Item)}；附近无可取得的该掉落物或背包已满。"; return false;
            case "atom-harvest": return Execute("harvest",n,p);
            case "atom-craft":
                var recipe=FieldWork.FindCraft(s.Item,n,bag);
                if (recipe==null || recipe.Recipe.createItem.type!=s.Item) {
                    t.Why=$"当前背包材料或工位不足以直接制作 {ItemID.Search.GetName(s.Item)}"; return false;
                }
                int prior=Count(s.Item);
                return Execute("craft",n,p)==true && Count(s.Item)>prior;
            case "atom-deliver":
                if (Count(s.Item)<remaining) { t.Why="随身目标物品不足以完成剩余交付"; return false; }
                var moved=Execute("deliver",n,p);
                return moved==true && remaining>0 ? null : moved;
            default: return false;
        }
    }

    private bool? PlaceSolid(Trial t,Atom s,NPC n,Player player)
    {
        Point cell=new(t.Anchor.X+s.Number,t.Anchor.Y-s.Height);
        int x=cell.X,y=cell.Y,type=SolidType(s.Item);
        if (!WorldGen.InWorld(x,y,4) || type<0) { t.Why="不是可放置的普通实心块或超出世界"; return false; }
        var carried=bag.Find(i=>i.type==s.Item && i.stack>0);
        if (carried==null) { t.Why=$"缺少携带的 {ItemID.Search.GetName(s.Item)}；未放置，未扣材料"; return false; }
        Rectangle area=new(x*16,y*16,16,16);
        if (Main.tile[x,y].HasTile || player.Hitbox.Intersects(area) || n.Hitbox.Intersects(area)) {
            t.Why="目标格已占用"; return false;
        }
        var center=cell.ToWorldCoordinates();
        if (n.Distance(center)>78) {FieldWork.Walk(n,center,0); return null;}
        if (!Collision.CanHitLine(n.Center,1,1,center,1,1)) { t.Why="目标格视线被遮挡"; return false; }
        if (!WorldGen.SolidTile(x,y+1) && !WorldGen.SolidTile(x-1,y) && !WorldGen.SolidTile(x+1,y) &&
            !WorldGen.SolidTile(x,y-1) && Main.tile[x,y].WallType==0) { t.Why="目标格没有相邻支撑"; return false; }
        WorldGen.PlaceTile(x,y,type,mute:true,forced:false,style:carried.placeStyle);
        if (!Main.tile[x,y].HasTile || Main.tile[x,y].TileType!=type || !WorldGen.SolidTile(x,y)) {
            t.Why="原版没有放成可碰撞的实体块"; return false;
        }
        carried.stack--; if (carried.stack==0) bag.Remove(carried);
        t.Placed.Add((cell,type)); return true;
    }
}
