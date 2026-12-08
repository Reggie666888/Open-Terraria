#nullable enable
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace TrailCompanion;

internal sealed class AgentClient : IDisposable
{
    // Only game data leaves this adapter. Credentials and provider selection belong to the engine.
    private readonly HttpClient http = new(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false }) {
        BaseAddress = new Uri($"http://127.0.0.1:{LoopbackPort()}/v1/"),
        Timeout = TimeSpan.FromSeconds(30)
    };
    private static int LoopbackPort() => int.TryParse(Environment.GetEnvironmentVariable("TRAIL_AGENT_PORT"),out int port)
        && port is >= 1 and <= 65535 ? port : 5274;
    private readonly string gameId;
    internal AgentClient(string gameId) { this.gameId = gameId; }
    private string? session;
    internal record Selection(string Action, string? Decision, string Source);
    private record Registration(string Session);
    internal record Instruction(string Intent, JsonElement Args);
    internal record LanguageReply(string Reply, string? Intent, JsonElement Args, Instruction[]? Steps = null,
        string? ResumeInstruction = null);

    private static object Atomic(string id,string description, object? fields=null) =>
        new {id, description = "Observable primitive. "+description, fields=fields ?? new { }};
    private static readonly object[] Intents = {
        Atomic("atom-jump","Impulse a grounded companion upward and verify ascent and landing."),
        Atomic("atom-move","Walk signed horizontal tiles relative to current position (-8..-1 left, 1..8 right).", new {tiles="integer"}),
        Atomic("atom-pickup","Pick up one visible nearby dropped stack of the named item.", new {item="text"}),
        Atomic("atom-craft","Produce one batch of exactly the named registered recipe, using owned ingredients.", new {item="text"}),
        Atomic("atom-harvest","Break one reachable ordinary tree or basic resource tile whose drop is the named item. Pickup is a separate action.",new {item="text"}),
        Atomic("atom-deliver","Transfer exactly this many owned named items into the player's inventory.",new {item="text",quantity="integer"}),
        Atomic("atom-place-solid","Place ONE carried solid foreground block. x is horizontal tiles from the player (-5..5); height 0 is foot level above ground, 1 is the cell above. Use a vertical stack for a physical barrier. Requires reach and an existing support.",new {item="text",x="integer",height="integer"}),
        Atomic("atom-place-torch","Place one actual torch near the player, charged to the companion's bag."),
        Atomic("atom-equip","Equip a named carried piece of functional armour or contact melee weapon.",new {item="text"}),
        Atomic("atom-heal","Drink one carried ordinary healing potion, subject to injury and cooldown."),
        new { id="heal", description="Use a carried healing potion on the companion." },
        new { id="equip", description="Acquire and equip a named piece of armour or contact melee weapon.", fields=new {item="text"} },
        new { id="place-torch", description="Place torches from the companion bag near the player.", fields=new {quantity="integer"} },
        new { id="follow", description="Follow the player." },
        new { id="wait", description="Wait here." },
        new { id="explore", description="Scout the local area." },
        new { id="hunt", description="Fight nearby enemies." },
        new { id="obtain", description="Obtain, craft or gather a specific item and deliver it to the player. Use its original Terraria item name.",
            fields=new {item="text",quantity="integer"} }
    };

    internal static readonly Dictionary<string, string> Catalog = new() {
        ["heal"] = "Use a carried potion to restore the companion's actual health.",
        ["equip"] = "Equip a carried item; return previous equipment to the bag.",
        ["place-torch"] = "Place a carried torch near the player.",
        ["pickup"] = "Approach and collect a visible useful world item.",
        ["harvest"] = "Approach and harvest a nearby tree or basic ore with a starter tool.",
        ["hunt"] = "Engage a nearby enemy using melee attacks.",
        ["craft"] = "Craft one batch with carried ingredients and nearby stations.",
        ["place-station"] = "Place an owned workstation on valid surrounding ground to unlock the requested recipe.",
        ["deliver"] = "Approach the player and transfer requested items from the companion's bag.",
        ["scout-left"] = "Explore the nearby area towards the left.",
        ["scout-right"] = "Explore the nearby area towards the right."
    };

    private async Task Register(CancellationToken token)
    {
        var manifest = new List<object>();
        foreach (var entry in Catalog) {
            var fields = entry.Key switch {
                "heal" => (new[] {"order","potionReady"}, new[] {"hp","dosesUsed"}),
                "equip" => (new[] {"order","targetItem"}, new[] {"equippedTarget","defense"}),
                "place-torch" => (new[] {"order","targetItem"}, new[] {"torchesPlaced","held"}),
                "craft" => (new[] {"order","targetItem","craftProduct"}, new[] {"craftedUnits","held"}),
                "harvest" => (new[] {"order","targetItem","resourceTile"}, new[] {"tilesHarvested"}),
                "hunt" => (new[] {"order","targetItem","enemyType"}, new[] {"meleeDamage"}),
                "pickup" => (new[] {"order","targetItem","dropType"}, new[] {"collectedUnits","held"}),
                "place-station" => (new[] {"order","targetItem"}, new[] {"stationsPlaced"}),
                "deliver" => (new[] {"order","targetItem"}, new[] {"delivered","held"}),
                _ => (new[] {"order","targetItem","underground"}, new[] {"tileX","nearPlayer","workVisible"})
            };
            manifest.Add(new { id = entry.Key, description = entry.Value, context = fields.Item1, observes = fields.Item2 });
        }
        using var res = await http.PostAsJsonAsync("register", new {
            game = gameId, version = "1", actions = manifest, intents = Intents,
            rules = "Single player, ground movement. Actual inventory changes and physical outcomes verify progress. Use atom-* exclusively for novel procedures. Other intents are individual existing orders and cannot be combined. Player-relative block coordinates are anchored at the start of the procedure. Read the bag and terrain. If the player asks to learn after a refusal, use the pending request. Never claim completion: the game confirms each result."
        }, token).ConfigureAwait(false);
        res.EnsureSuccessStatusCode();
        session = (await res.Content.ReadFromJsonAsync<Registration>(cancellationToken: token).ConfigureAwait(false))?.Session
            ?? throw new InvalidOperationException("Missing engine session.");
    }

    internal async Task<LanguageReply> Interpret(string message, Dictionary<string,object> facts, CancellationToken token, object? failure=null)
    {
        // The world keeps one conversation session separate from action receipts across chat turns.
        for (int attempt = 0; attempt < 2; attempt++) {
            if (session == null) await Register(token).ConfigureAwait(false);
            var body = new Dictionary<string,object> { ["session"]=session!, ["message"]=message, ["facts"]=facts, ["multiStep"]=true };
            if (failure != null) body["failure"] = failure;
            using var response = await http.PostAsJsonAsync("interpret", body, token).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.NotFound && attempt == 0) { session=null; continue; }
            response.EnsureSuccessStatusCode();
            var reply = await response.Content.ReadFromJsonAsync<LanguageReply>(cancellationToken:token).ConfigureAwait(false);
            if (reply == null || string.IsNullOrWhiteSpace(reply.Reply) || reply.Reply.Length > 2000)
                throw new InvalidOperationException("Invalid conversation reply.");
            return reply;
        }
        throw new InvalidOperationException("The conversation session expired.");
    }

    internal async Task<Selection> Decide(string goal, Dictionary<string,object> facts,
        string[] actions, object? target, CancellationToken token)
    {
        for (int attempt = 0; attempt < 2; attempt++) {
            if (session == null) await Register(token).ConfigureAwait(false);
            var request = new Dictionary<string,object> { ["session"] = session!, ["goal"] = goal, ["facts"] = facts, ["actions"] = actions };
            if (target != null) request["target"] = target;
            using var decision = await http.PostAsJsonAsync("decide", request, token).ConfigureAwait(false);
            if (decision.StatusCode == HttpStatusCode.NotFound && attempt == 0) {
                session = null;
                continue;
            }
            decision.EnsureSuccessStatusCode();
            var choice = await decision.Content.ReadFromJsonAsync<Selection>(cancellationToken: token).ConfigureAwait(false);
            if (choice == null || Array.IndexOf(actions, choice.Action) < 0 || string.IsNullOrWhiteSpace(choice.Decision))
                throw new InvalidOperationException("The engine returned an unavailable action.");
            return choice;
        }
        throw new InvalidOperationException("The engine session expired.");
    }

    internal async Task Report(string decision, Dictionary<string,object> facts, bool success, CancellationToken token)
    {
        using var res = await http.PostAsJsonAsync("learn", new { session, decision, after = facts, success }, token).ConfigureAwait(false);
        res.EnsureSuccessStatusCode();
    }

    internal async Task DisposeAfter(Task? lastReport)
    {
        try { if (lastReport != null) await lastReport.ConfigureAwait(false); }
        catch (Exception) { /* the game kept the action and its offline outcome */ }
        finally { Dispose(); }
    }

    public void Dispose()
    {
        if (session is string id) {
            session = null;
            _ = Close(id);
        } else http.Dispose();
    }

    private async Task Close(string id)
    {
        try {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            using var result = await http.PostAsJsonAsync("close",new {session=id},timeout.Token).ConfigureAwait(false);
        } catch (Exception) { /* session expiry also releases abandoned connections */ }
        finally { http.Dispose(); }
    }
}
