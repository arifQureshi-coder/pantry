/**
 * Food Types: one field per item that groups it (grid, stats) and tells recipes what it is.
 * A Type covers every form of a food: "Tomatoes" = whole, cherry, tinned, paste, passata.
 * Split only when a recipe can't use one in place of the other (beef mince vs beef steak).
 * Each Type sits in a group, which is one of the app's categories (renamable in Settings).
 */
import { canonical, relatedCanon, mapIngredients, fixKey, type Fixes } from './ingredients.ts';

export interface FoodType {
  id: string; name: string; icon: string;
  group: string;        // category id: meat, dairy, produce, pantry, bakery, canned, condiments, spices, snacks, drinks, frozen, household, other
  ings: string[];       // recipe ingredient names it covers ([] = not used for recipes)
  mix?: boolean;        // a mixed product (four bean mix): counts only for recipes that use at least 2 of what's in it
  kw?: RegExp;          // name keywords, for things that aren't recipe ingredients (chips, cleaning…)
  custom?: boolean;     // added by the user
  worksLike?: string;   // custom types: counts for recipes like this built-in type
}

const T = (id: string, name: string, icon: string, group: string, ings: string[] = [], kw?: RegExp, mix?: boolean): FoodType => ({ id, name, icon, group, ings, ...(kw ? { kw } : {}), ...(mix ? { mix } : {}) });

/** Section headings for the Type picker (the order types are shown in). */
export const TYPE_SECTIONS: [string, string[]][] = [];
const section = (title: string, list: FoodType[]) => { TYPE_SECTIONS.push([title, list.map(t => t.id)]); return list; };

export const FOOD_TYPES: FoodType[] = [
  ...section('🍗 Chicken & poultry', [
    T('chicken', 'Chicken', '🍗', 'meat', ['chicken', 'chicken breast', 'chicken thigh', 'chicken drumstick', 'chicken wing', 'whole chicken', 'chicken leg']),
    T('chicken-mince', 'Chicken mince', '🍗', 'meat', ['chicken mince']),
    T('turkey', 'Turkey', '🦃', 'meat', ['turkey']),
    T('duck', 'Duck', '🦆', 'meat', ['duck']),
  ]),
  ...section('🥩 Meat', [
    T('beef-mince', 'Beef mince', '🥩', 'meat', ['minced beef']),
    T('beef', 'Beef', '🥩', 'meat', ['beef', 'beef steak', 'beef brisket', 'stewing beef', 'beef fillet', 'sirloin steak', 'rump steak', 'veal']),
    T('lamb-mince', 'Lamb mince', '🥩', 'meat', ['lamb mince']),
    T('lamb', 'Lamb', '🍖', 'meat', ['lamb', 'lamb chop', 'lamb leg', 'lamb shoulder']),
    T('goat', 'Goat & mutton', '🍖', 'meat', ['goat meat', 'goat', 'mutton']),
    T('pork', 'Pork', '🥓', 'meat', ['pork', 'pork chop', 'pork belly', 'pork mince']),
    T('sausages', 'Sausages', '🌭', 'meat', ['sausage']),
    T('bacon-ham', 'Bacon & ham', '🥓', 'meat', ['bacon', 'ham']),
    T('deli', 'Deli meats', '🥪', 'meat', ['salami', 'chorizo', 'pepperoni'], /\b(salami|chorizo|pepperoni|pastrami|deli|kabana|cabanossi|luncheon)\b/i),
  ]),
  ...section('🐟 Seafood', [
    T('white-fish', 'White fish', '🐟', 'meat', ['white fish', 'fish', 'cod', 'basa', 'barramundi', 'snapper']),
    T('salmon', 'Salmon', '🐟', 'meat', ['salmon']),
    T('tuna', 'Tuna', '🐟', 'meat', ['tuna']),
    T('prawns', 'Prawns', '🦐', 'meat', ['prawn']),
    T('seafood', 'Other seafood', '🦑', 'meat', ['squid', 'mussel', 'crab', 'scallop', 'sardine', 'mackerel', 'anchovy']),
    T('smoked-salmon', 'Smoked salmon', '🐟', 'meat', ['smoked salmon']),
  ]),
  ...section('🥚 Dairy & eggs', [
    T('eggs', 'Eggs', '🥚', 'dairy', ['egg']),
    T('milk', 'Milk', '🥛', 'dairy', ['milk', 'evaporated milk', 'condensed milk']),
    T('cream', 'Cream', '🥛', 'dairy', ['cream']),
    T('butter', 'Butter & ghee', '🧈', 'dairy', ['butter', 'ghee']),
    T('yoghurt', 'Yoghurt', '🥣', 'dairy', ['yoghurt', 'greek yoghurt']),
    T('cheese', 'Cheese', '🧀', 'dairy', ['cheese', 'cheddar cheese', 'parmesan cheese', 'mozzarella']),
    T('soft-cheese', 'Soft cheese', '🧀', 'dairy', ['feta', 'ricotta', 'cream cheese', 'halloumi', 'mascarpone']),
    T('paneer', 'Paneer', '🧀', 'dairy', ['paneer']),
    T('sour-cream', 'Sour cream', '🥛', 'dairy', ['sour cream']),
  ]),
  ...section('🧅 Veg basics', [
    T('onions', 'Onions', '🧅', 'produce', ['onion', 'red onion', 'shallot']),
    T('spring-onions', 'Spring onions', '🌱', 'produce', ['spring onion']),
    T('garlic', 'Garlic', '🧄', 'produce', ['garlic']),
    T('ginger', 'Ginger', '🫚', 'produce', ['ginger']),
    T('potatoes', 'Potatoes', '🥔', 'produce', ['potato']),
    T('sweet-potato', 'Sweet potato', '🍠', 'produce', ['sweet potato']),
    T('carrots', 'Carrots', '🥕', 'produce', ['carrot']),
    T('tomatoes', 'Tomatoes', '🍅', 'produce', ['tomato', 'cherry tomato', 'chopped tomato', 'tomato paste', 'tomato puree', 'passata']),
    T('chillies', 'Chillies', '🌶️', 'produce', ['chilli', 'green chilli']),
  ]),
  ...section('🥦 Vegetables', [
    T('capsicum', 'Capsicum', '🫑', 'produce', ['bell pepper']),
    T('cucumber', 'Cucumber', '🥒', 'produce', ['cucumber']),
    T('zucchini', 'Zucchini', '🥒', 'produce', ['zucchini']),
    T('eggplant', 'Eggplant', '🍆', 'produce', ['eggplant']),
    T('pumpkin', 'Pumpkin', '🎃', 'produce', ['pumpkin', 'butternut squash']),
    T('broccoli', 'Broccoli', '🥦', 'produce', ['broccoli']),
    T('cauliflower', 'Cauliflower', '🥦', 'produce', ['cauliflower']),
    T('cabbage', 'Cabbage', '🥬', 'produce', ['cabbage', 'red cabbage']),
    T('greens', 'Spinach & greens', '🥬', 'produce', ['spinach', 'kale']),
    T('lettuce', 'Lettuce & salad', '🥗', 'produce', ['lettuce', 'rocket']),
    T('mushrooms', 'Mushrooms', '🍄', 'produce', ['mushroom']),
    T('peas', 'Peas', '🫛', 'produce', ['pea', 'snow pea']),
    T('green-beans', 'Green beans', '🫛', 'produce', ['green bean']),
    T('corn', 'Corn', '🌽', 'produce', ['sweetcorn', 'corn on the cob']),
    T('celery', 'Celery', '🥬', 'produce', ['celery']),
    T('leek', 'Leek', '🥬', 'produce', ['leek']),
    T('asparagus', 'Asparagus', '🥬', 'produce', ['asparagus']),
    T('beetroot', 'Beetroot', '🫜', 'produce', ['beetroot']),
    T('okra', 'Okra', '🫛', 'produce', ['okra']),
    T('avocado', 'Avocado', '🥑', 'produce', ['avocado']),
    T('asian-greens', 'Asian greens', '🥬', 'produce', ['bok choy']),
    T('mixed-veg', 'Mixed vegetables', '🥗', 'frozen', ['pea', 'carrot', 'sweetcorn', 'green bean', 'broccoli', 'bell pepper', 'snow pea'], /\b(mixed veg\w*|stir ?fry veg\w*|veg(etable)? mix|peas,? corn|peas and corn|peas & corn)\b/i, true),
  ]),
  ...section('🌿 Fresh herbs', [
    T('coriander', 'Coriander', '🌿', 'produce', ['coriander']),
    T('parsley', 'Parsley', '🌿', 'produce', ['parsley']),
    T('mint', 'Mint', '🌿', 'produce', ['mint']),
    T('basil', 'Basil', '🌿', 'produce', ['basil']),
    T('curry-leaves', 'Curry leaves', '🌿', 'produce', ['curry leaf']),
    T('herbs', 'Other herbs', '🌿', 'produce', ['thyme', 'rosemary', 'dill', 'sage', 'chive', 'lemongrass']),
  ]),
  ...section('🍎 Fruit', [
    T('lemons', 'Lemons & limes', '🍋', 'produce', ['lemon', 'lime']),
    T('apples', 'Apples', '🍎', 'produce', ['apple']),
    T('bananas', 'Bananas', '🍌', 'produce', ['banana']),
    T('oranges', 'Oranges', '🍊', 'produce', ['orange']),
    T('berries', 'Berries', '🍓', 'produce', ['strawberry', 'blueberry', 'raspberry']),
    T('grapes', 'Grapes', '🍇', 'produce', ['grape']),
    T('stone-fruit', 'Stone fruit', '🍑', 'produce', ['peach', 'plum', 'apricot', 'cherry']),
    T('tropical', 'Mango & tropical', '🥭', 'produce', ['mango', 'pineapple', 'passionfruit', 'kiwi fruit']),
    T('melon', 'Melon', '🍉', 'produce', ['watermelon', 'melon']),
    T('dried-fruit', 'Dates & dried fruit', '🌰', 'pantry', ['date', 'raisin', 'sultana', 'fig']),
  ]),
  ...section('🫘 Legumes & tofu', [
    T('chickpeas', 'Chickpeas', '🫘', 'pantry', ['chickpea']),
    T('kidney-beans', 'Kidney beans', '🫘', 'pantry', ['kidney bean']),
    T('beans', 'Black & white beans', '🫘', 'pantry', ['black bean', 'cannellini bean', 'butter bean']),
    T('baked-beans', 'Baked beans', '🥫', 'canned', ['baked bean']),
    T('mixed-beans', 'Mixed beans', '🫘', 'pantry', ['kidney bean', 'chickpea', 'butter bean', 'cannellini bean'], /\b(four bean|4 bean|three bean|3 bean|bean mix|mixed beans?)\b/i, true),
    T('lentils', 'Lentils', '🫘', 'pantry', ['lentil', 'red lentil']),
    T('dal', 'Dal', '🫘', 'pantry', ['yellow lentil', 'black lentil', 'mung bean']),
    T('split-peas', 'Split peas', '🫘', 'pantry', ['split pea']),
    T('tofu', 'Tofu', '⬜', 'dairy', ['tofu']),
  ]),
  ...section('🍚 Grains & pasta', [
    T('rice', 'Rice', '🍚', 'pantry', ['rice', 'basmati rice', 'jasmine rice', 'brown rice', 'arborio rice']),
    T('pasta', 'Pasta', '🍝', 'pantry', ['pasta', 'spaghetti', 'penne', 'fusilli', 'macaroni', 'lasagne sheet', 'linguine', 'tagliatelle']),
    T('noodles', 'Noodles', '🍜', 'pantry', ['egg noodle', 'rice noodle', 'udon noodle', 'ramen noodle', 'vermicelli']),
    T('couscous', 'Couscous & quinoa', '🌾', 'pantry', ['couscous', 'quinoa', 'bulgur wheat']),
    T('oats', 'Oats', '🌾', 'pantry', ['oat']),
    T('flour', 'Flour', '🌾', 'pantry', ['plain flour', 'self raising flour', 'bread flour', 'cornflour', 'chickpea flour']),
    T('semolina', 'Semolina & polenta', '🌾', 'pantry', ['polenta', 'semolina']),
    T('cereal', 'Cereal', '🥣', 'pantry', [], /\b(cereal|corn ?flakes|weet-?bix|coco pops|nutri-?grain|muesli|granola|special k|rice bubbles)\b/i),
  ]),
  ...section('🍞 Bread & bakery', [
    T('bread', 'Bread', '🍞', 'bakery', ['bread']),
    T('wraps', 'Wraps & tortillas', '🌯', 'bakery', ['tortilla']),
    T('flatbread', 'Naan & flatbread', '🫓', 'bakery', ['naan bread', 'pita bread']),
    T('pastry', 'Pastry', '🥧', 'frozen', ['puff pastry', 'shortcrust pastry', 'filo pastry']),
    T('breadcrumbs', 'Breadcrumbs', '🍞', 'pantry', ['breadcrumb']),
    T('cakes', 'Cakes & sweets', '🍰', 'bakery', [], /\b(cakes?|muffins?|donuts?|doughnuts?|croissants?|brownies?|pastries|scones?|cupcakes?|slices?|danish)\b/i),
  ]),
  ...section('🥫 Tins & jars', [
    T('coconut-milk', 'Coconut milk & cream', '🥥', 'canned', ['coconut milk', 'coconut cream']),
    T('stock', 'Stock', '🍲', 'canned', ['chicken stock', 'beef stock', 'vegetable stock', 'stock cube']),
    T('olives', 'Olives & pickles', '🫒', 'canned', ['olive'], /\b(pickle|gherkin|caper|jalapeno)s?\b/i),
    T('curry-paste', 'Curry paste', '🍛', 'canned', ['curry paste', 'red curry paste', 'green curry paste']),
    T('soup', 'Soup', '🥣', 'canned', [], /\bsoup\b/i),
  ]),
  ...section('🍯 Sauces & spreads', [
    T('asian-sauce', 'Soy & Asian sauces', '🥢', 'condiments', ['soy sauce', 'oyster sauce', 'fish sauce', 'hoisin sauce', 'sweet chilli sauce']),
    T('tomato-sauce', 'Tomato & BBQ sauce', '🥫', 'condiments', ['tomato sauce', 'barbecue sauce', 'worcestershire sauce']),
    T('mayo', 'Mayo & mustard', '🫙', 'condiments', ['mayonnaise', 'mustard', 'dijon mustard']),
    T('vinegar', 'Vinegar', '🫙', 'condiments', ['vinegar', 'balsamic vinegar', 'rice vinegar', 'white wine vinegar']),
    T('oil', 'Cooking oil', '🫒', 'condiments', ['olive oil', 'vegetable oil', 'sesame oil']),
    T('hot-sauce', 'Hot sauce', '🌶️', 'condiments', ['sriracha'], /\b(hot sauce|peri ?peri|tabasco|chilli sauce)\b/i),
    T('pesto', 'Pesto', '🌿', 'condiments', ['pesto']),
    T('honey', 'Honey & syrup', '🍯', 'condiments', ['honey', 'maple syrup', 'golden syrup']),
    T('jam', 'Jam & spreads', '🍓', 'condiments', ['jam'], /\b(vegemite|nutella|marmite|spread)\b/i),
    T('peanut-butter', 'Peanut butter', '🥜', 'condiments', ['peanut butter']),
    T('tahini', 'Tahini', '🫙', 'condiments', ['tahini']),
  ]),
  ...section('🌶️ Spices & baking', [
    T('salt-pepper', 'Salt & pepper', '🧂', 'spices', ['salt', 'black pepper']),
    T('cumin', 'Cumin', '🌶️', 'spices', ['cumin', 'ground cumin', 'cumin seed']),
    T('turmeric', 'Turmeric', '🌶️', 'spices', ['turmeric']),
    T('chilli-powder', 'Chilli powder & paprika', '🌶️', 'spices', ['chilli powder', 'paprika', 'smoked paprika', 'cayenne pepper', 'chilli flake']),
    T('masala', 'Garam masala & curry powder', '🌶️', 'spices', ['garam masala', 'curry powder']),
    T('ground-coriander', 'Ground coriander', '🌶️', 'spices', ['ground coriander', 'coriander seed']),
    T('whole-spices', 'Whole spices', '🌶️', 'spices', ['cinnamon', 'cinnamon stick', 'clove', 'cardamom', 'star anise', 'nutmeg', 'bay leaf', 'fennel seed', 'mustard seed', 'fenugreek', 'saffron', 'five spice']),
    T('dried-herbs', 'Dried herbs', '🌿', 'spices', ['oregano', 'mixed herbs', 'italian seasoning']),
    T('sugar', 'Sugar', '🍬', 'pantry', ['sugar', 'brown sugar', 'caster sugar', 'icing sugar']),
    T('baking', 'Baking powder & yeast', '🧁', 'pantry', ['baking powder', 'bicarbonate of soda', 'yeast', 'vanilla extract', 'gelatine']),
    T('cocoa', 'Cocoa & baking chocolate', '🍫', 'pantry', ['cocoa powder', 'dark chocolate']),
    T('nuts', 'Nuts', '🥜', 'pantry', ['almond', 'cashew nut', 'walnut', 'pine nut', 'pistachio', 'peanut']),
    T('seeds', 'Seeds & coconut', '🌻', 'pantry', ['sesame seed', 'desiccated coconut']),
  ]),
  ...section('🍪 Snacks & drinks', [
    T('chips', 'Chips', '🥔', 'snacks', [], /\b(chips?|crisps?|doritos|pringles|twisties|cheezels|smiths)\b/i),
    T('biscuits', 'Biscuits', '🍪', 'snacks', [], /\b(biscuits?|cookies?|tim ?tams?|oreos?|shortbread|arnott)\b/i),
    T('lollies', 'Lollies & chocolate', '🍫', 'snacks', ['chocolate'], /\b(lolly|lollies|candy|kit ?kat|mars|cadbury|freddo|snickers|chocolate block|gummy)\b/i),
    T('bars', 'Muesli bars', '🍫', 'snacks', [], /\b(muesli bars?|granola bars?|protein bars?|snack bars?)\b/i),
    T('crackers', 'Crackers', '🍘', 'snacks', [], /\b(crackers?|rice cakes?|jatz|vita-?weat|cruskits|savoy)\b/i),
    T('water', 'Water', '💧', 'drinks', [], /\b(water|mineral|sparkling)\b/i),
    T('soft-drinks', 'Soft drinks', '🥤', 'drinks', [], /\b(cola|coke|pepsi|soft drink|soda|lemonade|sprite|fanta|solo|energy drink|red bull|cordial)\b/i),
    T('juice', 'Juice', '🧃', 'drinks', [], /\bjuice\b/i),
    T('tea-coffee', 'Tea & coffee', '☕', 'drinks', [], /\b(tea|coffee|nescafe|espresso|chai|milo)\b/i),
  ]),
  ...section('🧻 Other', [
    T('ready-meals', 'Ready meals', '🍱', 'frozen', [], /\b(ready meals?|frozen meals?|pizzas?|pies?|nuggets?|kievs?|fish fingers?|dumplings?|spring rolls?|lasagne meal|garlic bread|sausage rolls?|hot chips|wedges)\b/i),
    T('dips', 'Dips', '🫙', 'other', [], /\b(dip|hummus|houmous|tzatziki|guacamole|salsa)\b/i),
    T('ice-cream', 'Ice cream', '🍦', 'frozen', [], /\b(ice ?cream|gelato|sorbet|ice ?blocks?|icy poles?|magnum|paddle pop)\b/i),
    T('baby', 'Baby food & formula', '👶', 'other', [], /\b(baby|formula|infant|toddler|rusks?|puree pouch)\b/i),
    T('cleaning', 'Cleaning', '🧼', 'household', [], /\b(detergent|cleaners?|bleach|dishwash\w*|laundry|spray|sponges?|disinfect\w*|wipes?|softener|bin bags?|bin liners?|foil|cling ?wrap|baking paper|dish liquid)\b/i),
    T('paper', 'Paper & toiletries', '🧻', 'household', [], /\b(toilet|tissues?|paper towel|napkins?|shampoo|conditioner|soap|toothpaste|toothbrush|deodorant|nappy|nappies|razor|body wash|sanitary|pads?)\b/i),
    T('pet', 'Pet food', '🐾', 'household', [], /\b(dog|cat|pet|puppy|kitten)\b/i),
  ]),
];
const BY_ID = new Map(FOOD_TYPES.map(t => [t.id, t]));
export const typeById = (id?: string, custom: FoodType[] = []): FoodType | undefined => id ? (BY_ID.get(id) ?? custom.find(t => t.id === id)) : undefined;

/** Recipe ingredients a type covers. Custom types: their own name, plus what the type they "work like" covers. */
export function typeIngredients(t: FoodType | undefined, custom: FoodType[] = []): string[] {
  if (!t) return [];
  if (!t.custom) return t.ings;
  const own = canonical(t.name);
  const like = t.worksLike ? typeById(t.worksLike, custom)?.ings ?? [] : [];
  return [...new Set([...(own ? [own] : []), ...like])];
}

/** Built-in type for one plain ingredient ("chicken breast" → Chicken). Exact names win over related ones. */
const ING_INDEX = FOOD_TYPES.flatMap(t => t.ings.filter(() => !t.mix).map(i => ({ i: canonical(i), t })));
export function typeForIngredient(ing: string): FoodType | undefined {
  const c = canonical(ing);
  if (!c) return undefined;
  return ING_INDEX.find(x => x.i === c)?.t ?? ING_INDEX.find(x => relatedCanon(x.i, c))?.t;
}

const LEGUME = new Set(['chickpeas', 'kidney-beans', 'beans', 'lentils', 'dal', 'split-peas']);
/** Type for a list of plain ingredients: two or more legumes = a mixed can. */
export function typeForIngredients(list: string[]): FoodType | undefined {
  const ts = [...new Set(list.map(typeForIngredient).filter((t): t is FoodType => !!t))];
  if (ts.length >= 2 && ts.every(t => LEGUME.has(t.id))) return BY_ID.get('mixed-beans');
  return ts[0];
}

/**
 * The Type for a product name, picked automatically: the user's earlier choice for this product, then the
 * ingredient list (works for receipts' short names too), then keywords for non-food and snacks. Custom types match by name.
 */
export function guessType(name: string, fixes: Record<string, string> = {}, custom: FoodType[] = [], generic?: string): FoodType | undefined {
  const key = fixKey(name);
  if (key && fixes[key]) { const t = typeById(fixes[key], custom); if (t) return t; }
  const own = custom.find(t => canonical(t.name) && ` ${canonical(name)} `.includes(` ${canonical(t.name)} `));
  if (own) return own;
  // Mixed products first ("four bean mix" isn't "beans"), then single ingredients, then other keywords.
  const mixed = FOOD_TYPES.find(t => t.mix && t.kw?.test(name));
  if (mixed) return mixed;
  for (const src of generic ? [generic, name] : [name]) {
    const t = typeForIngredients(mapIngredients(src));
    if (t) return t;
  }
  return FOOD_TYPES.find(t => !t.mix && t.kw?.test(name));
}

/** v8 upgrade: an item's old ingredient tags → its Type (else from its name). Old ingredient fixes are reused. */
export function typeFromOld(name: string, ingredients: string[] | undefined, oldFixes: Fixes = {}): FoodType | undefined {
  const key = fixKey(name);
  const fixed = key in oldFixes ? oldFixes[key] : undefined;
  const list = Array.isArray(fixed) ? fixed : fixed ? [fixed] : ingredients ?? [];
  return (list.length ? typeForIngredients(list) : undefined) ?? guessType(name);
}
