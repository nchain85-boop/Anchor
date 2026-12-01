// Shopping list grouping, quick-add parsing and category guessing. Pure functions only.
import type { ShoppingItemDoc } from '../types/schema';

export type ShoppingCategory = ShoppingItemDoc['category'];

/** Rough supermarket walk order. */
export const CATEGORY_ORDER: ShoppingCategory[] = ['produce', 'bakery', 'dairy_fridge', 'pantry', 'household', 'pharmacy', 'other'];

export const CATEGORY_LABELS: Record<ShoppingCategory, string> = {
  produce: 'Fruit & Veg',
  bakery: 'Bakery',
  dairy_fridge: 'Dairy & Fridge',
  pantry: 'Pantry',
  household: 'Household',
  pharmacy: 'Pharmacy',
  other: 'Other',
};

// Checked in order: specific multi-word household/pharmacy terms before food words.
const KEYWORDS: Array<[ShoppingCategory, string[]]> = [
  ['household', ['bin bag', 'bin liner', 'toilet', 'loo roll', 'kitchen roll', 'paper towel', 'washing', 'detergent', 'laundry', 'soap', 'sponge', 'bleach', 'cleaner', 'foil', 'cling', 'battery', 'batteries', 'bulb', 'dishwasher', 'tablet', 'fabric', 'tissue']],
  ['pharmacy', ['paracetamol', 'ibuprofen', 'plaster', 'medicine', 'vitamin', 'toothpaste', 'toothbrush', 'shampoo', 'conditioner', 'deodorant', 'razor', 'sunscreen', 'suncream', 'nappies', 'nappy', 'diaper', 'floss', 'mouthwash']],
  ['produce', ['apple', 'banana', 'orange', 'lemon', 'lime', 'grape', 'berr', 'melon', 'pear', 'avocado', 'tomato', 'potato', 'onion', 'garlic', 'carrot', 'lettuce', 'salad', 'spinach', 'broccoli', 'pepper', 'cucumber', 'mushroom', 'courgette', 'zucchini', 'herb', 'ginger', 'fruit', 'veg', 'kale', 'celery', 'leek']],
  ['bakery', ['bread', 'loaf', 'bagel', 'croissant', 'roll', 'bun', 'wrap', 'tortilla', 'pitta', 'pita', 'cake', 'muffin', 'baguette', 'crumpet']],
  ['dairy_fridge', ['milk', 'cheese', 'butter', 'yogurt', 'yoghurt', 'cream', 'egg', 'chicken', 'beef', 'pork', 'mince', 'bacon', 'ham', 'sausage', 'fish', 'salmon', 'tofu', 'hummus', 'juice']],
  ['pantry', ['pasta', 'rice', 'flour', 'sugar', 'salt', 'oil', 'vinegar', 'cereal', 'oat', 'coffee', 'tea', 'bean', 'tin', 'can', 'sauce', 'soup', 'spice', 'jam', 'honey', 'peanut', 'nut', 'crisp', 'chip', 'biscuit', 'cookie', 'chocolate', 'snack', 'noodle', 'stock']],
];

/** Best-guess aisle for a new item; `other` when nothing matches. */
export function guessCategory(name: string): ShoppingCategory {
  const n = ` ${normalizeName(name)}`;
  for (const [category, words] of KEYWORDS) {
    if (words.some((w) => n.includes(` ${w}`))) return category;
  }
  return 'other';
}

export function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

const UNIT = '(?:x|kg|g|l|ml|pack|packs|tin|tins|bottle|bottles|bag|bags|box|boxes|loaf|loaves|dozen)';

/**
 * Split "2L milk", "milk x3", "3 eggs" or "eggs 12" into name & quantity.
 * Anything not recognised becomes the name with an empty quantity.
 */
export function parseQuickAdd(input: string): { name: string; quantity: string } {
  const text = input.trim().replace(/\s+/g, ' ');
  const leading = text.match(new RegExp(`^(x?\\d+(?:\\.\\d+)?\\s?${UNIT}?)\\s+(.+)$`, 'i'));
  if (leading) return { name: capitalise(leading[2]!), quantity: leading[1]! };
  const trailing = text.match(new RegExp(`^(.+?)\\s+(x?\\d+(?:\\.\\d+)?\\s?${UNIT}?)$`, 'i'));
  if (trailing) return { name: capitalise(trailing[1]!), quantity: trailing[2]! };
  return { name: capitalise(text), quantity: '' };
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export interface CategoryGroup {
  category: ShoppingCategory;
  label: string;
  items: ShoppingItemDoc[];
}

/** Unpurchased items grouped in walk order; newest first within each aisle. */
export function groupActiveItems(items: ShoppingItemDoc[], filter = ''): CategoryGroup[] {
  const f = normalizeName(filter);
  const active = items.filter((i) => !i.isPurchased && (!f || normalizeName(i.name).includes(f)));
  return CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    items: active.filter((i) => i.category === category).sort((a, b) => b.addedAt - a.addedAt || a.name.localeCompare(b.name)),
  })).filter((g) => g.items.length > 0);
}

/** Bought staples, offered as one-tap re-add pills. */
export function stapleSuggestions(items: ShoppingItemDoc[]): ShoppingItemDoc[] {
  return items.filter((i) => i.isStaple && i.isPurchased).sort((a, b) => a.name.localeCompare(b.name));
}

/** Items ticked off, most recent first. */
export function purchasedItems(items: ShoppingItemDoc[]): ShoppingItemDoc[] {
  return items.filter((i) => i.isPurchased).sort((a, b) => (b.purchasedAt ?? 0) - (a.purchasedAt ?? 0));
}

/** An existing item with the same name (case/space-insensitive), so adds can reuse it. */
export function findExisting(items: ShoppingItemDoc[], name: string): ShoppingItemDoc | undefined {
  const n = normalizeName(name);
  return items.find((i) => normalizeName(i.name) === n);
}
