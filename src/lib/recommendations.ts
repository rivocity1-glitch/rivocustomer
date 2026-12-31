import type { CartItem } from './cart';

type RecommendationProduct = CartItem & {
  status?: string | null;
  category_name?: string | null;
  brand?: string | null;
};

const GROUPS: Record<string, RegExp> = {
  dairy: /milk|curd|yogurt|paneer|cheese|butter|ghee/i,
  biscuits: /biscuit|cookie|rusk|toast/i,
  snacks: /snack|chips|namkeen|noodle|pasta|bread|cereal|oats/i,
  staples: /atta|flour|sooji|rava|rice|dal|pulse/i,
  seasoning: /salt|sugar|chilli|chili|turmeric|masala|spice|pepper|cumin|jeera|coriander/i,
  personalCare: /face wash|shampoo|conditioner|soap|hand wash|body wash|toothpaste/i,
  household: /dishwash|detergent|floor cleaner|toilet cleaner|cleaner|scrub/i,
};

const PAIRS: Record<string, string[]> = {
  dairy: ['biscuits', 'snacks'],
  biscuits: ['dairy', 'beverages'],
  snacks: ['dairy', 'beverages'],
  staples: ['seasoning'],
  seasoning: ['staples', 'seasoning'],
  personalCare: ['personalCare'],
  household: ['household'],
  beverages: ['biscuits', 'snacks'],
};

function groupsFor(product: RecommendationProduct): string[] {
  const text = [product.name, product.brand, product.description, product.category_name]
    .filter(Boolean).join(' ');
  return Object.entries(GROUPS)
    .filter(([, pattern]) => pattern.test(text))
    .map(([group]) => group);
}

/** Suggestions are derived only from active, in-stock products fetched for the same vendor. */
export function getCartRecommendations(
  cartItems: RecommendationProduct[],
  availableProducts: RecommendationProduct[],
  limit = 6
): RecommendationProduct[] {
  if (!cartItems.length) return [];
  const vendorId = String(cartItems[0].vendor_id || '');
  const inCart = new Set(cartItems.map(item => String(item.cart_key || item.id)));
  const scores = new Map<string, { product: RecommendationProduct; score: number }>();

  for (const item of cartItems) {
    const itemGroups = groupsFor(item);
    for (const candidate of availableProducts) {
      if (
        !candidate?.id ||
        String(candidate.vendor_id || '') !== vendorId ||
        candidate.status !== 'active' ||
        Number(candidate.stock || 0) <= 0 ||
        inCart.has(String(candidate.cart_key || candidate.id))
      ) continue;

      const candidateGroups = groupsFor(candidate);
      let score = 0;
      for (const group of itemGroups) {
        const allowed = PAIRS[group] || [];
        if (candidateGroups.some(candidateGroup => allowed.includes(candidateGroup))) score += 2;
        if (candidateGroups.includes(group) && group === 'seasoning') score += 1;
      }
      if (score > 0) {
        const key = String(candidate.id);
        const current = scores.get(key);
        scores.set(key, { product: candidate, score: Math.max(score, current?.score || 0) });
      }
    }
  }

  return Array.from(scores.values())
    .sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name))
    .slice(0, limit)
    .map(entry => entry.product);
}
