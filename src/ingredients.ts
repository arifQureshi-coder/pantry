/**
 * Ingredient mapping: turns a grocery name ("WW Beef Mince 500g") into a plain recipe ingredient ("minced beef").
 * Runs on the phone: no AI, no network, works offline. Also used to compare recipe ingredients with the pantry.
 */

/** Plain ingredient names, roughly as recipe sites (TheMealDB) write them. Lower case, singular. */
export const INGREDIENTS: string[] = [
  // meat and seafood
  'chicken', 'chicken breast', 'chicken thigh', 'chicken drumstick', 'chicken wing', 'chicken mince', 'whole chicken',
  'beef', 'minced beef', 'beef steak', 'beef brisket', 'stewing beef', 'beef fillet', 'sirloin steak', 'rump steak',
  'lamb', 'lamb mince', 'lamb chop', 'lamb leg', 'lamb shoulder', 'goat meat', 'pork', 'pork mince', 'pork chop', 'pork belly',
  'bacon', 'ham', 'sausage', 'chorizo', 'salami', 'turkey', 'duck', 'veal',
  'fish', 'salmon', 'tuna', 'cod', 'white fish', 'barramundi', 'snapper', 'basa', 'sardine', 'mackerel', 'anchovy',
  'prawn', 'mussel', 'squid', 'crab', 'scallop', 'smoked salmon',
  // dairy and eggs
  'egg', 'milk', 'butter', 'cream', 'sour cream', 'cream cheese', 'yoghurt', 'greek yoghurt', 'ghee',
  'cheese', 'cheddar cheese', 'parmesan cheese', 'mozzarella', 'feta', 'halloumi', 'ricotta', 'paneer', 'condensed milk', 'evaporated milk',
  // vegetables
  'onion', 'red onion', 'spring onion', 'shallot', 'garlic', 'ginger', 'potato', 'sweet potato', 'carrot', 'celery',
  'tomato', 'cherry tomato', 'bell pepper', 'chilli', 'green chilli', 'cucumber', 'zucchini', 'eggplant', 'pumpkin', 'butternut squash',
  'broccoli', 'cauliflower', 'cabbage', 'red cabbage', 'bok choy', 'spinach', 'kale', 'lettuce', 'rocket', 'mushroom',
  'pea', 'green bean', 'snow pea', 'sweetcorn', 'corn on the cob', 'asparagus', 'leek', 'beetroot', 'radish', 'okra',
  'avocado', 'bean sprout', 'fennel', 'turnip', 'parsnip', 'brussels sprout', 'artichoke', 'olive', 'lemongrass',
  // fruit
  'lemon', 'lime', 'orange', 'apple', 'banana', 'pear', 'mango', 'pineapple', 'strawberry', 'blueberry', 'raspberry',
  'grape', 'peach', 'plum', 'apricot', 'cherry', 'watermelon', 'kiwi fruit', 'passionfruit', 'coconut', 'date', 'raisin', 'sultana', 'fig', 'pomegranate',
  // herbs and spices
  'coriander', 'parsley', 'basil', 'mint', 'thyme', 'rosemary', 'dill', 'oregano', 'sage', 'bay leaf', 'chive', 'curry leaf',
  'cumin', 'ground cumin', 'cumin seed', 'coriander seed', 'ground coriander', 'turmeric', 'paprika', 'smoked paprika', 'chilli powder', 'chilli flake',
  'garam masala', 'curry powder', 'cinnamon', 'cinnamon stick', 'nutmeg', 'clove', 'cardamom', 'star anise', 'fennel seed', 'mustard seed',
  'fenugreek', 'cayenne pepper', 'five spice', 'saffron', 'vanilla extract', 'garlic powder', 'onion powder', 'mixed herbs', 'italian seasoning',
  // pantry
  'rice', 'basmati rice', 'jasmine rice', 'brown rice', 'arborio rice', 'pasta', 'spaghetti', 'penne', 'fusilli', 'macaroni', 'lasagne sheet', 'linguine', 'tagliatelle',
  'egg noodle', 'rice noodle', 'udon noodle', 'ramen noodle', 'vermicelli', 'couscous', 'quinoa', 'bulgur wheat', 'oat', 'polenta',
  'plain flour', 'self raising flour', 'bread flour', 'cornflour', 'chickpea flour', 'baking powder', 'bicarbonate of soda', 'yeast',
  'sugar', 'brown sugar', 'caster sugar', 'icing sugar', 'honey', 'maple syrup', 'golden syrup',
  'lentil', 'red lentil', 'yellow lentil', 'black lentil', 'mung bean', 'chickpea', 'kidney bean', 'black bean', 'cannellini bean', 'baked bean', 'butter bean', 'split pea',
  'chopped tomato', 'tomato paste', 'tomato puree', 'passata', 'tomato sauce', 'coconut milk', 'coconut cream',
  'chicken stock', 'beef stock', 'vegetable stock', 'soy sauce', 'oyster sauce', 'fish sauce', 'hoisin sauce', 'sweet chilli sauce', 'sriracha',
  'worcestershire sauce', 'barbecue sauce', 'mayonnaise', 'mustard', 'dijon mustard', 'vinegar', 'balsamic vinegar', 'rice vinegar', 'white wine vinegar',
  'peanut butter', 'tahini', 'curry paste', 'red curry paste', 'green curry paste', 'pesto', 'jam', 'sesame oil', 'sesame seed',
  'peanut', 'almond', 'cashew nut', 'walnut', 'pine nut', 'pistachio', 'desiccated coconut',
  'chocolate', 'dark chocolate', 'cocoa powder', 'breadcrumb', 'bread', 'tortilla', 'pita bread', 'naan bread', 'puff pastry', 'shortcrust pastry', 'filo pastry',
  'tofu', 'red wine', 'white wine', 'stock cube', 'gelatine',
];

/** Australian / other names → the plain name used above (and by recipes). Keys and values are already lower case. */
export const SYNONYMS: [string, string][] = [
  ['beef mince', 'minced beef'], ['mince beef', 'minced beef'], ['ground beef', 'minced beef'], ['mince', 'minced beef'], ['premium mince', 'minced beef'],
  ['lamb mince', 'lamb mince'], ['minced lamb', 'lamb mince'], ['chicken mince', 'chicken mince'], ['minced chicken', 'chicken mince'], ['pork mince', 'pork mince'], ['minced pork', 'pork mince'],
  ['capsicum', 'bell pepper'], ['red pepper', 'bell pepper'], ['green pepper', 'bell pepper'], ['yellow pepper', 'bell pepper'], ['red capsicum', 'bell pepper'], ['green capsicum', 'bell pepper'],
  ['cilantro', 'coriander'], ['fresh coriander', 'coriander'], ['coriander leaf', 'coriander'],
  ['courgette', 'zucchini'], ['aubergine', 'eggplant'], ['brinjal', 'eggplant'], ['arugula', 'rocket'],
  ['scallion', 'spring onion'], ['green onion', 'spring onion'], ['shallot onion', 'shallot'],
  ['shrimp', 'prawn'], ['king prawn', 'prawn'], ['tiger prawn', 'prawn'], ['mangetout', 'snow pea'], ['sugar snap pea', 'snow pea'],
  ['corn', 'sweetcorn'], ['corn kernel', 'sweetcorn'], ['beet', 'beetroot'], ['silverbeet', 'spinach'], ['english spinach', 'spinach'], ['baby spinach', 'spinach'],
  ['pak choi', 'bok choy'], ['bok choi', 'bok choy'], ['pak choy', 'bok choy'], ['ladyfinger', 'okra'], ['bhindi', 'okra'],
  ['chili', 'chilli'], ['chile', 'chilli'], ['red chilli', 'chilli'], ['bird eye chilli', 'chilli'], ['hot pepper', 'chilli'],
  ['chilli flakes', 'chilli flake'], ['red pepper flake', 'chilli flake'], ['crushed chilli', 'chilli flake'],
  ['heavy cream', 'cream'], ['double cream', 'cream'], ['single cream', 'cream'], ['thickened cream', 'cream'], ['pure cream', 'cream'], ['whipping cream', 'cream'],
  ['yogurt', 'yoghurt'], ['natural yoghurt', 'yoghurt'], ['plain yoghurt', 'yoghurt'], ['greek yogurt', 'greek yoghurt'], ['curd', 'yoghurt'], ['dahi', 'yoghurt'],
  ['tasty cheese', 'cheddar cheese'], ['cheddar', 'cheddar cheese'], ['parmesan', 'parmesan cheese'], ['parmigiano', 'parmesan cheese'],
  ['full cream milk', 'milk'], ['whole milk', 'milk'], ['skim milk', 'milk'], ['lite milk', 'milk'], ['semi skimmed milk', 'milk'],
  ['plain flour', 'plain flour'], ['all purpose flour', 'plain flour'], ['flour', 'plain flour'], ['maida', 'plain flour'], ['atta', 'plain flour'],
  ['self raising flour', 'self raising flour'], ['self rising flour', 'self raising flour'], ['cornstarch', 'cornflour'], ['corn flour', 'cornflour'], ['besan', 'chickpea flour'], ['gram flour', 'chickpea flour'],
  ['baking soda', 'bicarbonate of soda'], ['bicarb soda', 'bicarbonate of soda'], ['powdered sugar', 'icing sugar'], ['superfine sugar', 'caster sugar'], ['white sugar', 'sugar'], ['granulated sugar', 'sugar'],
  ['tinned tomato', 'chopped tomato'], ['canned tomato', 'chopped tomato'], ['diced tomato', 'chopped tomato'], ['crushed tomato', 'chopped tomato'], ['plum tomato', 'chopped tomato'],
  ['tomato passata', 'passata'], ['tomato ketchup', 'tomato sauce'], ['ketchup', 'tomato sauce'], ['bbq sauce', 'barbecue sauce'], ['mayo', 'mayonnaise'],
  ['garbanzo', 'chickpea'], ['garbanzo bean', 'chickpea'], ['chick pea', 'chickpea'], ['kabuli chana', 'chickpea'], ['chana dal', 'split pea'], ['chana daal', 'split pea'],
  ['red kidney bean', 'kidney bean'], ['kidney bn', 'kidney bean'], ['kidney bns', 'kidney bean'], ['red kidney bns', 'kidney bean'], ['chkpeas', 'chickpea'], ['chick peas', 'chickpea'], ['red kidney bn', 'kidney bean'], ['kdny bean', 'kidney bean'], ['red bean', 'kidney bean'],
  ['black turtle bean', 'black bean'], ['white bean', 'cannellini bean'], ['navy bean', 'cannellini bean'], ['haricot bean', 'cannellini bean'], ['lima bean', 'butter bean'], ['borlotti bean', 'cannellini bean'], ['pinto bean', 'kidney bean'],
  ['chkpea', 'chickpea'], ['chick pea', 'chickpea'], ['lentil', 'lentil'], ['brown lentil', 'lentil'], ['green lentil', 'lentil'], ['puy lentil', 'lentil'], ['lentil red', 'red lentil'], ['red split lentil', 'red lentil'],
  ['toor dal', 'yellow lentil'], ['toor daal', 'yellow lentil'], ['arhar dal', 'yellow lentil'], ['moong dal', 'yellow lentil'], ['mung dal', 'yellow lentil'], ['yellow split pea', 'split pea'], ['green split pea', 'split pea'],
  ['urad dal', 'black lentil'], ['urad daal', 'black lentil'], ['mash dal', 'black lentil'], ['masoor daal', 'red lentil'], ['mung bean', 'mung bean'], ['moong', 'mung bean'], ['green gram', 'mung bean'],
  ['garden pea', 'pea'], ['green pea', 'pea'], ['baby pea', 'pea'], ['frozen pea', 'pea'], ['minted pea', 'pea'], ['chick pea', 'chickpea'], ['chana', 'chickpea'], ['dal', 'lentil'], ['daal', 'lentil'], ['masoor dal', 'red lentil'], ['rajma', 'kidney bean'],
  ['spaghetti', 'spaghetti'], ['lasagne', 'lasagne sheet'], ['lasagna', 'lasagne sheet'], ['rolled oat', 'oat'], ['porridge oat', 'oat'], ['quick oat', 'oat'],
  ['stock', 'chicken stock'], ['chicken broth', 'chicken stock'], ['beef broth', 'beef stock'], ['vegetable broth', 'vegetable stock'], ['veggie stock', 'vegetable stock'],
  ['soy', 'soy sauce'], ['soya sauce', 'soy sauce'], ['light soy sauce', 'soy sauce'], ['dark soy sauce', 'soy sauce'], ['kecap manis', 'soy sauce'],
  ['spud', 'potato'], ['kumara', 'sweet potato'], ['rockmelon', 'melon'], ['cantaloupe', 'melon'], ['kiwifruit', 'kiwi fruit'], ['kiwi', 'kiwi fruit'],
  ['bread crumb', 'breadcrumb'], ['panko', 'breadcrumb'], ['wrap', 'tortilla'], ['lebanese bread', 'pita bread'], ['pitta', 'pita bread'], ['naan', 'naan bread'], ['roti', 'tortilla'],
  ['filo', 'filo pastry'], ['sourdough', 'bread'], ['white bread', 'bread'], ['wholemeal bread', 'bread'], ['multigrain bread', 'bread'], ['toast bread', 'bread'], ['phyllo', 'filo pastry'], ['puff pastry sheet', 'puff pastry'], ['spring onion', 'spring onion'],
  ['lamb cutlet', 'lamb chop'], ['lamb loin chop', 'lamb chop'], ['beef chuck', 'stewing beef'], ['gravy beef', 'stewing beef'], ['diced beef', 'stewing beef'], ['beef stir fry', 'beef steak'],
  ['chicken thigh fillet', 'chicken thigh'], ['chicken breast fillet', 'chicken breast'], ['chicken tenderloin', 'chicken breast'], ['chicken maryland', 'chicken drumstick'], ['chicken leg', 'chicken drumstick'],
  ['snag', 'sausage'], ['chipolata', 'sausage'], ['streaky bacon', 'bacon'], ['short cut bacon', 'bacon'], ['bacon rasher', 'bacon'], ['prosciutto', 'ham'],
  ['tuna in oil', 'tuna'], ['tuna in springwater', 'tuna'], ['salmon fillet', 'salmon'], ['white fish fillet', 'white fish'], ['basa fillet', 'basa'], ['hake', 'white fish'], ['haddock', 'white fish'],
  ['egg yolk', 'egg'], ['egg white', 'egg'], ['free range egg', 'egg'], ['cage free egg', 'egg'],
  ['cumin', 'cumin'], ['jeera', 'cumin seed'], ['haldi', 'turmeric'], ['dhania', 'coriander'], ['methi', 'fenugreek'], ['elaichi', 'cardamom'], ['laung', 'clove'],
  ['ginger garlic paste', 'garlic'], ['garlic clove', 'garlic'], ['minced garlic', 'garlic'], ['crushed garlic', 'garlic'], ['fresh ginger', 'ginger'], ['ginger root', 'ginger'],
  // Ready-made foods that look like an ingredient: not used for recipes.
  ['garlic bread', ''], ['hot cross bun', ''], ['fish finger', ''], ['chicken nugget', ''], ['chicken kiev', ''], ['meat pie', ''], ['sausage roll', ''],
  ['extra virgin olive oil', 'olive oil'], ['evoo', 'olive oil'], ['canola oil', 'vegetable oil'], ['sunflower oil', 'vegetable oil'], ['rice bran oil', 'vegetable oil'],
];

/** Mixed products: one can or bag that holds several ingredients. */
export const COMBOS: [string, string[]][] = [
  ['four bean mix', ['kidney bean', 'chickpea', 'butter bean', 'cannellini bean']], ['4 bean mix', ['kidney bean', 'chickpea', 'butter bean', 'cannellini bean']],
  ['three bean mix', ['kidney bean', 'chickpea', 'cannellini bean']], ['3 bean mix', ['kidney bean', 'chickpea', 'cannellini bean']],
  ['mixed bean', ['kidney bean', 'chickpea', 'butter bean', 'cannellini bean']], ['bean mix', ['kidney bean', 'chickpea', 'butter bean', 'cannellini bean']],
  ['mixed vegetable', ['pea', 'carrot', 'sweetcorn', 'green bean']], ['peas and corn', ['pea', 'sweetcorn']], ['pea and corn', ['pea', 'sweetcorn']],
  ['stir fry vegetable', ['broccoli', 'carrot', 'bell pepper', 'snow pea']], ['soup mix', ['split pea', 'red lentil']],
];

/** Pantry basics most kitchens have: recipes ignore them when counting "Have X of Y" and when listing what's missing. */
export const BASICS = ['salt', 'sea salt', 'black pepper', 'pepper', 'ground black pepper', 'white pepper', 'oil', 'olive oil', 'vegetable oil', 'water', 'ice', 'cold water', 'hot water', 'boiling water'];

/**
 * Words that change what a thing is. "garlic" ≠ "garlic powder", "milk" ≠ "coconut milk", "strawberry" ≠ "strawberry yoghurt".
 * When two names differ only by other words ("chicken" vs "chicken breast"), they still match.
 */
const FORM_WORDS = new Set([
  'powder', 'paste', 'sauce', 'stock', 'oil', 'juice', 'extract', 'flake', 'seed', 'cube', 'puree', 'sour', 'cheese', 'milk', 'coconut',
  'almond', 'soy', 'oat', 'rice', 'condensed', 'evaporated', 'vinegar', 'wine', 'flour', 'noodle', 'syrup', 'jam', 'butter', 'ketchup',
  'biscuit', 'cookie', 'chip', 'crisp', 'bar', 'cake', 'drink', 'yoghurt', 'cracker', 'lolly', 'cereal', 'muesli', 'chocolate', 'ice',
  'cordial', 'soda', 'water', 'tea', 'coffee', 'essence', 'gravy', 'seasoning', 'mix', 'pie', 'pizza', 'soup', 'dip', 'spread',
  'cream', 'pastry', 'bread', 'wrap', 'pickle', 'chutney', 'relish', 'dressing', 'marinade', 'sweet', 'curry', 'masala', 'shampoo',
  'smoked', 'dried', 'nut', 'bean', 'sprout', 'spring', 'sugar', 'icing', 'stick', 'pod', 'skin', 'shell', 'bun', 'roll', 'sandwich',
]);
/** Extra words that never change the ingredient: "fresh", "chopped", "boneless"… */
const SOFT_WORDS = new Set(['fresh', 'chopped', 'diced', 'sliced', 'minced', 'boneless', 'skinless', 'large', 'small', 'medium', 'whole', 'raw', 'cooked', 'finely', 'roughly', 'baby', 'ripe', 'frozen', 'free', 'range', 'lean', 'extra']);

/** Words removed when cleaning a product name: stores, brands, pack and size words. */
const NOISE = [
  'woolworths', 'woolies', 'ww', 'coles', 'aldi', 'iga', 'costco', 'kirkland', 'signature', 'macro', 'homebrand', 'essentials', 'smart buy',
  'community co', 'farmdale', 'remano', 'bakers life', 'just organic', 'the market', 'simply', 'select', 'gold', 'finest', 'specially selected',
  'organic', 'australian', 'aust', 'aussie', 'premium', 'classic', 'original', 'natural', 'traditional', 'value', 'family', 'bulk', 'mega', 'jumbo',
  'pack', 'pk', 'bag', 'tray', 'punnet', 'bunch', 'each', 'ea', 'loose', 'prepacked', 'pre packed', 'approx', 'per kg', 'kg', 'net', 'tub', 'jar', 'bottle', 'tin', 'can', 'box', 'carton', 'sachet', 'pouch',
  'lite', 'light', 'low fat', 'reduced fat', 'no added salt', 'reduced salt', 'gluten free', 'imported', 'local', 'new', 'brand', 'fillets', 'fillet pieces',
];
const NOISE_RE = new RegExp(`\\b(?:${NOISE.map(w => w.replace(/ /g, '\\s+')).sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');
const SIZE_RE = /\b\d+(?:[.,]\d+)?\s*(?:x\s*\d+(?:[.,]\d+)?\s*)?(?:kg|g|gm|gms|grams?|mg|ml|l|lt|ltr|litres?|liters?|cl|pk|pack|ea|pc|pcs|pieces?|cm|%)?\b|\bx\s*\d+\b/g;

/** One word, singular: tomatoes → tomato, berries → berry, chillies → chilli. */
export function singular(w: string) {
  if (w.length <= 3 || /(ss|us|is)$/.test(w)) return w;
  if (w === 'chillies' || w === 'chilies') return 'chilli';
  if (w === 'leaves') return 'leaf';
  if (w === 'halves') return 'half';
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.endsWith('oes')) return w.slice(0, -2);
  if (/(ch|sh|x)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s')) return w.slice(0, -1);
  return w;
}
/** Lower case, letters only, singular words, single spaces. */
export function norm(s: string) {
  return s.toLowerCase().replace(/&/g, ' and ').replace(/[’']/g, '').replace(/[^a-z]+/g, ' ').trim().split(/\s+/).filter(Boolean).map(singular).join(' ');
}
const SYN = new Map(SYNONYMS.map(([a, b]) => [norm(a), norm(b)]));
const BASIC_SET = new Set(BASICS.map(norm));
/** Plain ingredient name, with Australian and other names swapped for the common one. */
export function canonical(s: string) {
  const n = norm(s);
  return SYN.get(n) ?? n;
}
/** Words that only ever describe salt, pepper, oil or water ("cooking oil", "salt to taste", "oil for frying"). */
const BASIC_WORDS = new Set(['salt', 'pepper', 'black', 'white', 'oil', 'olive', 'vegetable', 'cooking', 'neutral', 'canola', 'sunflower', 'rice', 'bran', 'water', 'to', 'taste', 'and', 'for', 'frying', 'sea', 'ground', 'cold', 'hot', 'boiling', 'warm', 'ice', 'pinch', 'of', 'extra', 'virgin', 'light', 'freshly', 'cracked', 'kosher', 'table', 'or', 'spray', 'as', 'needed', 'some', 'a', 'little', 'drizzle', 'splash', 'flaky']);
const BASIC_CORE = new Set(['salt', 'pepper', 'oil', 'water', 'ice']);
export const isBasic = (s: string) => {
  if (BASIC_SET.has(canonical(s)) || BASIC_SET.has(norm(s))) return true;
  const w = norm(s).split(' ').filter(Boolean);
  // "rice" alone is food, not a basic; only counts as a describing word next to oil ("rice bran oil").
  return w.length > 0 && w.some(x => BASIC_CORE.has(x)) && w.every(x => BASIC_WORDS.has(x)) && !(w.includes('rice') && !w.includes('oil'));
};

/** True when two plain ingredient names mean the same thing for cooking ("chicken" ~ "chicken breast", not "garlic" ~ "garlic powder"). */
export function related(a: string, b: string) { return relatedCanon(canonical(a), canonical(b)); }
/** Same as related(), for names already passed through canonical(). */
export function relatedCanon(x: string, y: string) {
  if (!x || !y) return false;
  if (x === y) return true;
  const wx = x.split(' '), wy = y.split(' ');
  const [small, big] = wx.length <= wy.length ? [wx, wy] : [wy, wx];
  if (!small.every(w => big.includes(w))) return false;
  const extra = big.filter(w => !small.includes(w));
  return extra.every(w => !FORM_WORDS.has(w));
}

/** Strip store, brand, size and pack words: "WW Beef Mince 500g" → "beef mince". */
export function cleanName(name: string) {
  let s = ` ${name.toLowerCase()} `.replace(/[’']/g, '').replace(/&/g, ' and ');
  s = s.replace(SIZE_RE, ' ').replace(/[^a-z]+/g, ' ');
  s = ` ${s} `.replace(NOISE_RE, ' ');
  return s.replace(/\s+/g, ' ').trim();
}
/** Key for remembered fixes: the cleaned name. */
export const fixKey = (name: string) => norm(cleanName(name)) || norm(name);

/** The built-in list, cleaned: what the item page offers and the AI may pick from. */
export const INGREDIENT_NAMES = [...new Set(INGREDIENTS.map(norm))];
const LIST = INGREDIENT_NAMES.map(n => ({ n, w: n.split(' ') }));

/** Best plain ingredient for a cleaned name, or null. Longest list entry whose words are all in the name wins. */
function matchList(clean: string): string | null {
  const n = canonical(clean);
  if (!n) return null;
  if (LIST.some(e => e.n === n)) return n;
  // Synonym phrases inside a longer name: "beef mince lean" → "minced beef lean".
  let words = ` ${n} `;
  for (const [from, to] of [...SYN].sort((a, b) => b[0].length - a[0].length)) {
    if (words.includes(` ${from} `)) words = words.replace(` ${from} `, ` ${to} `);
  }
  const ws = words.trim().split(' ');
  let best: string | null = null, bestLen = 0;
  for (const e of LIST) {
    if (!e.w.every(w => ws.includes(w))) continue;
    // Extra words in the product name must not change what it is ("garlic" in "garlic bread" → no).
    const extra = ws.filter(w => !e.w.includes(w));
    if (extra.some(w => FORM_WORDS.has(w))) continue;
    if (e.w.length > bestLen || (e.w.length === bestLen && e.n.length > (best?.length ?? 0))) { best = e.n; bestLen = e.w.length; }
  }
  return best;
}

/** Fixes saved by older versions hold one ingredient as a string. */
export type Fixes = Record<string, string[] | string>;
export const asList = (v: string[] | string | undefined): string[] => Array.isArray(v) ? v.filter(Boolean) : v ? [v] : [];
const COMBO_MAP = new Map(COMBOS.map(([k, v]) => [norm(k), v.map(norm)]));

/** Ingredients for one cleaned name: a known mix, one list entry, or several parts ("chickpeas & kidney beans"). */
function mapClean(clean: string): string[] {
  const n = norm(clean.replace(/\b4\b/g, 'four').replace(/\b3\b/g, 'three'));
  for (const [k, v] of COMBO_MAP) if (` ${n} `.includes(` ${k} `)) return [...v];
  // "Chickpeas and kidney beans": each part maps on its own → a mixed can.
  const parts = clean.split(/\s+(?:and|with)\s+/).map(x => x.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const out = [...new Set(parts.map(matchList).filter((x): x is string => !!x))];
    if (out.length >= 2) return out;
  }
  const one = matchList(clean);
  return one ? [one] : [];
}

/**
 * The plain ingredients for a pantry item: usually one, several for a mixed can, [] when it isn't used for recipes.
 * fixes: the user's own choices (fixKey → ingredients). generic: Open Food Facts' generic name, if any.
 */
export function mapIngredients(name: string, fixes: Fixes = {}, generic?: string, categoryId?: string): string[] {
  const key = fixKey(name);
  if (key in fixes) return asList(fixes[key]);
  if (categoryId === 'household') return [];
  if (generic) { const g = mapClean(cleanName(generic)); if (g.length) return g; }
  return mapClean(cleanName(name.replace(/&/g, ' and ').replace(/\+/g, ' and ')));
}
/** One ingredient (the first), or '' — kept for simple callers. */
export const mapIngredient = (name: string, fixes: Fixes = {}, generic?: string, categoryId?: string) => mapIngredients(name, fixes, generic, categoryId)[0] ?? '';
