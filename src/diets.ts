/**
 * Diet filters for recipes (recipe book and AI Chef). They check ingredient names only,
 * so they can't certify a product as halal or kosher — the label on the pack still decides.
 */
export const DIETS: { id: string; name: string; icon: string }[] = [
  { id: 'halal', name: 'Halal', icon: '☪️' },
  { id: 'kosher', name: 'Kosher', icon: '✡️' },
  { id: 'vegetarian', name: 'Vegetarian', icon: '🥕' },
  { id: 'vegan', name: 'Vegan', icon: '🌱' },
  { id: 'nut-free', name: 'Nut-free', icon: '🥜' },
  { id: 'gluten-free', name: 'Gluten-free', icon: '🌾' },
  { id: 'dairy-free', name: 'Dairy-free', icon: '🥛' },
];

const w = (list: string) => new RegExp(`\\b(${list})\\b`, 'i');
const PORK = w('pork|bacon|ham|lard|pancetta|prosciutto|chorizo|salami|pepperoni|gammon|speck|chipolatas?|guanciale');
const ALCOHOL = w('wine|beer|ale|stout|lager|rum|brandy|cognac|sherry|mirin|sake|vodka|whisky|whiskey|gin|cider|marsala|kirsch|liqueur|port|bourbon|tequila|vermouth|shaoxing|amaretto|calvados|madeira');
const GELATINE = w('gelatine|gelatin');
const SHELLFISH = w('prawns?|shrimps?|crabs?|lobsters?|mussels?|clams?|scallops?|oysters?|squid|calamari|octopus|crayfish|langoustines?');
const MEAT = w('beef|lamb|mutton|goat|veal|pork|chicken|turkey|duck|steak|sausages?|bacon|ham|salami|chorizo|meatballs?|venison|rabbit|liver|oxtail|brisket|goose|pheasant|lard|suet');
const FISH = w('fish|salmon|tuna|cod|haddock|hake|trout|mackerel|sardines?|anchov(y|ies)|basa|barramundi|snapper|monkfish|prawns?|shrimps?|crabs?|lobsters?|mussels?|clams?|scallops?|oysters?|squid|calamari|octopus|fish sauce|oyster sauce|worcestershire');
const MEAT_STOCK = /\b(chicken|beef|lamb|fish) (stock|broth)\b|\bstock cubes?\b/i;
const EGG = w('eggs?|egg yolks?|egg whites?|mayonnaise|mayo');
const DAIRY = /\b(milk|butter|cream|cheese|cheddar|parmesan|mozzarella|ricotta|feta|halloumi|mascarpone|paneer|ghee|yogh?urt|curd|creme fraiche|crème fraîche|buttermilk|custard|gruyere|brie|camembert)\b/i;
const NOT_DAIRY = /\b(coconut|almond|oat|soy|soya|rice|peanut|cocoa) (milk|cream|butter|yogh?urt)\b|\bcream of tartar\b|\bbutter beans?\b|\bbutternut\b/gi;
const NUTS = w('peanuts?|almonds?|cashews?|walnuts?|pistachios?|pecans?|hazelnuts?|macadamias?|pine nuts?|brazil nuts?|nuts?|praline|marzipan|nutella|peanut butter|almond (milk|flour|meal)|satay');
const GLUTEN = /\b(flour|bread|breadcrumbs?|pasta|spaghetti|penne|fusilli|macaroni|lasagne|linguine|tagliatelle|noodles?|couscous|bulgur|barley|semolina|pastry|tortillas?|wraps?|naan|pita|pitta|beer|soy sauce|seitan|croutons?|biscuits?|rye|spelt|crackers?)\b/i;
const NOT_GLUTEN = /\b(corn ?flour|rice flour|chickpea flour|gram flour|almond flour|coconut flour|rice noodles?|corn tortillas?|gluten[- ]free \w+|tamari)\b/gi;

/** True when none of the recipe's ingredients break the chosen diets. */
export function dietOk(ingredients: string[], diets: string[] = []): boolean {
  if (!diets.length) return true;
  const text = ingredients.join(' | ').toLowerCase();
  const has = (re: RegExp, strip?: RegExp) => re.test(strip ? text.replace(strip, ' ') : text);
  for (const d of diets) {
    if (d === 'halal' && (has(PORK) || has(ALCOHOL, /\b(wine|rice|cider) vinegar\b/g) || has(GELATINE))) return false;
    if (d === 'kosher' && (has(PORK) || has(SHELLFISH) || (has(MEAT) && has(DAIRY, NOT_DAIRY)))) return false;
    if ((d === 'vegetarian' || d === 'vegan') && (has(MEAT) || has(FISH) || has(GELATINE) || has(MEAT_STOCK))) return false;
    if (d === 'vegan' && (has(EGG) || has(DAIRY, NOT_DAIRY) || /\bhoney\b/.test(text))) return false;
    if (d === 'nut-free' && has(NUTS, /\bbutternut\b|\bnutmeg\b|\bcoconut\b|\bwater chestnuts?\b/g)) return false;
    if (d === 'gluten-free' && has(GLUTEN, NOT_GLUTEN)) return false;
    if (d === 'dairy-free' && has(DAIRY, NOT_DAIRY)) return false;
  }
  return true;
}
