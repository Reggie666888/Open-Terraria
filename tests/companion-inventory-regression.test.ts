// Companion transfers reuse Inventory.add (src/items/Inventory.ts) and stable item keys.
// Fixture inventories are deliberately independent, including all equipment and slot objects.
import { describe, expect, it, vi } from 'vitest';
import { Inventory } from '../src/items/Inventory';
import { ITEM_DEFS } from '../src/data/items';
import { VI_ID } from '../src/data/itemKeys';
import { packSlots, restoreSlots, transferSlot } from '../src/companion/supplies';

describe('companion inventory conservation', () => {
  const wood = VI_ID(9);
  const sword = VI_ID(24);

  it('keeps the donor stack when a reported acceptance never increases the recipient inventory',()=>{
    const donor=new Inventory(), recipient=new Inventory();
    donor.slots[0]={id:wood,stack:3};
    recipient.slots[0]={id:wood,stack:3};
    vi.spyOn(recipient,'add').mockReturnValue(0);
    expect(transferSlot(donor,0,recipient,3)).toBe(0);
    expect(donor.countOf(wood)).toBe(3);
    expect(recipient.countOf(wood)).toBe(3);
  });

  it('keeps the overflow with the donor when the recipient has room for two wood', () => {
    const donor = new Inventory(), recipient = new Inventory();
    donor.slots[3] = { id: wood, stack: 6 };
    for (let i = 0; i < 50; i++) recipient.slots[i] = { id: sword, stack: 1 };
    const cap = ITEM_DEFS[wood].maxStack;
    recipient.slots[2] = { id: wood, stack: cap - 2 };
    expect(transferSlot(donor, 3, recipient, 6)).toBe(2);
    expect(donor.slots[3]?.stack).toBe(4);
    expect(recipient.slots[2]?.stack).toBe(cap);
    expect(transferSlot(donor, 3, recipient, 6)).toBe(0);
    expect(donor.slots[3]?.stack).toBe(4);
  });

  it('carries unknown mod gear through a save and preserves the sword prefix after delivery', () => {
    const bag = new Inventory(), restored = new Inventory(), recipient = new Inventory();
    bag.slots[5] = { id: sword, stack: 1, prefix: 12, favorited: true };
    const unknown = { slot: 7, key: 'missing_mod:sword', stack: 1, prefix: 5 };
    const packed = packSlots(bag.slots, [unknown]);
    const carried = restoreSlots(packed, restored.slots);
    expect(carried).toEqual([unknown]);
    expect(packSlots(restored.slots, carried)).toEqual(packed);
    expect(transferSlot(restored, 5, recipient, 1)).toBe(1);
    expect(restored.slots[5]).toBeNull();
    expect(recipient.slots.filter(s => s?.id === sword)).toEqual([bag.slots[5]]);
  });
});
