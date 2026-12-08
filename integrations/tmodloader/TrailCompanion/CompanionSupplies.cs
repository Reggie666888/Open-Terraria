#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using Terraria;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.ModLoader;
using Terraria.ModLoader.IO;

namespace TrailCompanion;

internal sealed partial class CompanionMember
{
    // These four ordinary life potions share vanilla's base one-minute Potion Sickness.
    private static readonly HashSet<int> HealingItems = new() {
        ItemID.LesserHealingPotion, ItemID.HealingPotion, ItemID.GreaterHealingPotion, ItemID.SuperHealingPotion
    };
    private readonly Dictionary<string,Item> equipment = new();
    private int potionTicks, savedLife = 100, consumedDoses, torchesPlaced;

    private static string? GearSlot(Item item)
    {
        if (item.IsAir || item.vanity || item.type >= ItemID.Count) return null;
        if (item.headSlot >= 0 && item.defense > 0) return "head";
        if (item.bodySlot >= 0 && item.defense > 0) return "body";
        if (item.legSlot >= 0 && item.defense > 0) return "legs";
        if (item.damage > 0 && item.CountsAsClass(DamageClass.Melee) && !item.noMelee &&
            item.shoot == ProjectileID.None && !item.consumable) return "weapon";
        return null;
    }

    private static bool CanEquip(int type) => ContentSamples.ItemsByType.TryGetValue(type,out var sample) && GearSlot(sample) != null;
    private bool Wears(int type) => equipment.Values.Any(i => i.type == type);
    private Item Weapon => equipment.TryGetValue("weapon",out var w) ? w : ContentSamples.ItemsByType[ItemID.CopperShortsword];
    private void Defend(NPC actor) => actor.defense = actor.defDefense + equipment.Values.Sum(i => i.defense);

    private bool Equip(NPC actor)
    {
        Item? source = bag.FirstOrDefault(i => i.type == itemType);
        if (source == null || GearSlot(source) is not string slot || Wears(itemType)) return false;
        if (equipment.ContainsKey(slot) && bag.Count >= 40 && source.stack > 1) return false;
        Item worn = ItemLoader.TransferWithLimit(source,1);
        if (worn.IsAir) return false;
        bag.RemoveAll(i => i.IsAir || i.stack <= 0);
        if (equipment.TryGetValue(slot,out var previous)) bag.Add(previous);
        equipment[slot] = worn; Defend(actor);
        return true;
    }

    private Item? HealingItem(NPC actor) => bag.Where(i => HealingItems.Contains(i.type) && i.stack > 0)
        .OrderByDescending(i => Math.Min(i.healLife,actor.lifeMax-actor.life)).ThenBy(i=>i.healLife).FirstOrDefault();

    private bool Heal(NPC actor)
    {
        if (potionTicks > 0 || actor.life <= 0 || actor.life >= actor.lifeMax || HealingItem(actor) is not Item item) return false;
        int amount = Math.Min(item.healLife,actor.lifeMax-actor.life);
        if (amount <= 0) return false;
        item.stack--; bag.RemoveAll(i => i.stack <= 0);
        actor.life += amount; savedLife = actor.life;
        potionTicks = 60 * 60; consumedDoses++;
        if (!Main.dedServ) actor.HealEffect(amount,false);
        return true;
    }

    private void SaveSupplies(TagCompound tag)
    {
        tag["equipment"] = equipment.Values.Select(ItemIO.Save).ToList();
        tag["life"] = Actor?.life ?? savedLife;
        tag["potionTicks"] = potionTicks;
    }
    private void LoadSupplies(TagCompound tag)
    {
        equipment.Clear();
        foreach (var t in tag.GetList<TagCompound>("equipment")) {
            var item = ItemIO.Load(t);
            if (GearSlot(item) is string slot) equipment[slot] = item;
        }
        savedLife = tag.ContainsKey("life") ? Math.Clamp(tag.GetInt("life"),1,100) : 100;
        potionTicks = Math.Clamp(tag.GetInt("potionTicks"),0,3600);
    }
}
