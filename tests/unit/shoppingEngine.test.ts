import { describe, expect, it } from 'vitest';
import type { ShoppingItemDoc } from '../../src/types/schema';
import {
  CATEGORY_ORDER,
  findExisting,
  groupActiveItems,
  guessCategory,
  normalizeName,
  parseQuickAdd,
  purchasedItems,
  stapleSuggestions,
} from '../../src/lib/shoppingEngine';

function item(p: Partial<ShoppingItemDoc>): ShoppingItemDoc {
  return { id: 'i', name: 'Thing', quantity: '', category: 'other', isPurchased: false, isStaple: false, addedByUid: 'u', addedAt: 0, ...p };
}

describe('guessCategory', () => {
  it.each([
    ['Bananas', 'produce'],
    ['cherry tomatoes', 'produce'],
    ['Sourdough bread', 'bakery'],
    ['Oat milk', 'dairy_fridge'],
    ['Free range eggs', 'dairy_fridge'],
    ['Pasta', 'pantry'],
    ['Coffee beans', 'pantry'],
    ['Bin bags', 'household'],
    ['Dishwasher tablets', 'household'],
    ['Toothpaste', 'pharmacy'],
    ['Birthday card', 'other'],
  ])('%s → %s', (name, category) => {
    expect(guessCategory(name)).toBe(category);
  });

  it('matches whole-word prefixes only', () => {
    expect(guessCategory('Pineapple')).toBe('other'); // "apple" is mid-word
  });
});

describe('parseQuickAdd', () => {
  it.each([
    ['2L milk', { name: 'Milk', quantity: '2L' }],
    ['3 eggs', { name: 'Eggs', quantity: '3' }],
    ['x2 bin bags', { name: 'Bin bags', quantity: 'x2' }],
    ['milk x3', { name: 'Milk', quantity: 'x3' }],
    ['Chicken breast 500g', { name: 'Chicken breast', quantity: '500g' }],
    ['  bread  ', { name: 'Bread', quantity: '' }],
    ['7up', { name: '7up', quantity: '' }],
    ['tinned tomatoes 2 tins', { name: 'Tinned tomatoes', quantity: '2 tins' }],
  ])('%s', (input, expected) => {
    expect(parseQuickAdd(input)).toEqual(expected);
  });
});

describe('grouping & lists', () => {
  const items = [
    item({ id: 'a', name: 'Milk', category: 'dairy_fridge', addedAt: 1 }),
    item({ id: 'b', name: 'Apples', category: 'produce', addedAt: 2 }),
    item({ id: 'c', name: 'Cheese', category: 'dairy_fridge', addedAt: 3 }),
    item({ id: 'd', name: 'Bread', category: 'bakery', isPurchased: true, isStaple: true, purchasedAt: 10 }),
    item({ id: 'e', name: 'Bin Bags', category: 'household', isPurchased: true, isStaple: true, purchasedAt: 20 }),
    item({ id: 'f', name: 'Cake', category: 'bakery', isPurchased: true, isStaple: false }),
    item({ id: 'g', name: 'Butter', category: 'dairy_fridge', addedAt: 3 }),
  ];

  it('groups unpurchased items in aisle order, newest first', () => {
    const groups = groupActiveItems(items);
    expect(groups.map((g) => g.category)).toEqual(['produce', 'dairy_fridge']);
    expect(groups[1]!.items.map((i) => i.id)).toEqual(['g', 'c', 'a']);
    expect(groups[0]!.label).toBe('Fruit & Veg');
    expect(CATEGORY_ORDER).toHaveLength(7);
  });

  it('filters by search text', () => {
    expect(groupActiveItems(items, ' CHE ').flatMap((g) => g.items.map((i) => i.id))).toEqual(['c']);
    expect(groupActiveItems(items, 'zzz')).toEqual([]);
  });

  it('suggests purchased staples alphabetically', () => {
    expect(stapleSuggestions(items).map((i) => i.name)).toEqual(['Bin Bags', 'Bread']);
  });

  it('lists purchased items most recent first', () => {
    expect(purchasedItems(items).map((i) => i.id)).toEqual(['e', 'd', 'f']);
    const undated = [item({ id: 'x', isPurchased: true }), item({ id: 'y', isPurchased: true, purchasedAt: 5 })];
    expect(purchasedItems(undated).map((i) => i.id)).toEqual(['y', 'x']);
  });

  it('finds existing items ignoring case and spacing', () => {
    expect(findExisting(items, '  bin   bags')?.id).toBe('e');
    expect(findExisting(items, 'Ham')).toBeUndefined();
    expect(normalizeName('  Oat   MILK ')).toBe('oat milk');
  });
});
