import { cleanName, mapIngredient, related, isBasic, fixKey, INGREDIENT_NAMES } from '../src/ingredients.ts';
import { parseMeal, scoreMeal, rankRegion, pickCards, regionOf, splitSteps, fetchAllMeals, neededIngredients, type Meal, type PantryIng } from '../src/recipes.ts';

let fail = 0, pass = 0;
function check(ok: boolean, msg: string, detail = '') {
  if (ok) { pass++; console.log('PASS', msg); }
  else { fail++; console.error('FAIL', msg + (detail ? ` (${detail})` : '')); }
}
const eq = (got: unknown, want: unknown, msg: string) => check(JSON.stringify(got) === JSON.stringify(want), msg, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// ---------- cleaning ----------
eq(cleanName('WW Beef Mince 500g'), 'beef mince', 'clean: store and size removed');
eq(cleanName('Coles Australian Chicken Breast Fillets 1kg'), 'chicken breast', 'clean: store, origin, pack words removed');
eq(cleanName('Kirkland Signature Basmati Rice 10kg'), 'basmati rice', 'clean: Costco brand removed');
eq(cleanName("Baker's Life Wholemeal Bread 700g"), 'wholemeal bread', "clean: Aldi brand with apostrophe");
eq(cleanName('Tomatoes Truss Loose per kg'), 'tomatoes truss', 'clean: loose / per kg removed');

// ---------- mapping (receipt, barcode, manual names) ----------
const cases: [string, string][] = [
  ['WW Beef Mince 500g', 'minced beef'], ['Mince', 'minced beef'], ['Lamb Mince 500g', 'lamb mince'], ['Chicken Mince', 'chicken mince'],
  ['Red Capsicum each', 'bell pepper'], ['Capsicum Green', 'bell pepper'],
  ['Full Cream Milk 2L', 'milk'], ['Pauls Full Cream Milk 3L', 'milk'], ['Coconut Milk 400ml', 'coconut milk'], ['Lite Milk 2L', 'milk'],
  ['Greek Yoghurt', 'greek yoghurt'], ['Strawberry Yoghurt 1kg', 'yoghurt'],
  ['Baby Spinach 120g', 'spinach'], ['Chicken Thighs 500g', 'chicken thigh'], ['Chicken Breast Fillets', 'chicken breast'],
  ['Sourdough Loaf', 'bread'], ['Frozen Peas 1kg', 'pea'], ['Spaghetti 500g', 'spaghetti'], ['Diced Tomatoes 400g', 'chopped tomato'],
  ['Frozen Prawns 1kg', 'prawn'], ['Garlic Powder 50g', 'garlic powder'], ['Garlic', 'garlic'], ['Brown Onions 1kg', 'onion'],
  ['Red Onion', 'red onion'], ['Spring Onions bunch', 'spring onion'], ['Potatoes Washed 2kg', 'potato'], ['Sweet Potato', 'sweet potato'],
  ['Thickened Cream 300ml', 'cream'], ['Sour Cream', 'sour cream'], ['Philadelphia Cream Cheese', 'cream cheese'], ['Tasty Cheese 500g', 'cheddar cheese'],
  ['Free Range Eggs 12pk', 'egg'], ['Peanut Butter Smooth', 'peanut butter'], ['Jasmine Rice 5kg', 'jasmine rice'], ['Plain Flour 1kg', 'plain flour'],
  ['Self Raising Flour', 'self raising flour'], ['Coriander bunch', 'coriander'], ['Zucchini', 'zucchini'], ['Eggplant', 'eggplant'],
  ['Bananas Cavendish', 'banana'], ['Lemons', 'lemon'], ['Chickpeas 400g', 'chickpea'], ['Red Lentils', 'red lentil'],
  ['Salmon Fillets 2pk', 'salmon'], ['Tuna in Springwater 95g', 'tuna'], ['Butter Salted 250g', 'butter'], ['Soy Sauce', 'soy sauce'],
  ['Chicken Stock 1L', 'chicken stock'], ['Lamb Leg Roast', 'lamb leg'], ['Paneer 200g', 'paneer'], ['Garam Masala', 'garam masala'],
  // not used for recipes
  ['Tim Tams', ''], ['Sparkling Water 10pk', ''], ['Coca Cola 1.25L', ''], ['Chocolate Biscuits', ''], ['Garlic Bread', ''], ['Orange Juice 2L', ''],
  ['Chicken Noodle Soup', ''], ['Potato Chips 175g', ''], ['Toilet Paper 24pk', ''],
];
for (const [name, want] of cases) eq(mapIngredient(name), want, `map: ${name} → ${want || '(not used)'}`);
eq(mapIngredient('Dishwashing Liquid Lemon', {}, undefined, 'household'), '', 'map: household items are never ingredients');
eq(mapIngredient('Fancy Brand Thing 500g', {}, 'Minced beef'), 'minced beef', 'map: barcode uses Open Food Facts generic name');
eq(mapIngredient('Fancy Brand Thing 500g', {}, 'Snack'), '', 'map: generic name with no match falls back to the name');
const fixes = { [fixKey('WW Beef Mince 500g')]: 'lamb mince', [fixKey('Mystery Pack')]: '' };
eq(mapIngredient('WW Beef Mince 500g', fixes), 'lamb mince', 'map: user fix wins');
eq(mapIngredient('Coles Beef Mince 1kg', fixes), 'lamb mince', 'map: user fix applies to the same product from another store');
eq(mapIngredient('Mystery Pack', fixes), '', 'map: user can mark "not used for recipes"');
check(INGREDIENT_NAMES.length > 250, 'built-in list has the common ingredients', String(INGREDIENT_NAMES.length));

// ---------- matching recipe ingredients with the pantry ----------
const rel: [string, string, boolean][] = [
  ['minced beef', 'Minced Beef', true], ['minced beef', 'Beef', true], ['chicken breast', 'Chicken', true], ['chicken', 'Chicken Breasts', true],
  ['bell pepper', 'Red Pepper', true], ['bell pepper', 'Green Pepper', true], ['coriander', 'Cilantro', true], ['zucchini', 'Courgettes', true],
  ['spring onion', 'Spring Onions', true], ['garlic', 'Garlic Clove', true], ['onion', 'Onions', true], ['egg', 'Eggs', true], ['tomato', 'Tomatoes', true],
  ['cream', 'Double Cream', true], ['plain flour', 'Plain Flour', true], ['prawn', 'King Prawns', true], ['chilli', 'Green Chilli', true],
  ['garlic', 'Garlic Powder', false], ['milk', 'Coconut Milk', false], ['coconut milk', 'Milk', false], ['chicken', 'Chicken Stock', false],
  ['cream', 'Sour Cream', false], ['cheese', 'Cream Cheese', false], ['tomato', 'Tomato Puree', false], ['potato', 'Sweet Potato', false],
  ['onion', 'Onion Powder', false], ['bell pepper', 'Red Pepper Flakes', false], ['sugar', 'Icing Sugar', false], ['rice', 'Rice Vinegar', false],
];
for (const [a, b, want] of rel) check(related(a, b) === want, `match: ${a} ${want ? '~' : '≠'} ${b}`);
for (const b of ['Salt', 'Black Pepper', 'Olive Oil', 'Vegetable Oil', 'Water', 'Pepper']) check(isBasic(b), `basic ignored: ${b}`);
check(!isBasic('Bell Pepper') && !isBasic('Red Pepper') && !isBasic('Sesame Oil'), 'not basics: peppers (vegetable), sesame oil');

// ---------- recipes ----------
const raw = (id: string, name: string, area: string, ings: string[]) => {
  const m: any = { idMeal: id, strMeal: name, strArea: area, strMealThumb: `https://www.themealdb.com/images/media/meals/${id}.jpg`, strInstructions: 'STEP 1\r\nChop it.\r\n\r\nSTEP 2\r\nCook it.' };
  ings.forEach((x, k) => { m[`strIngredient${k + 1}`] = x; m[`strMeasure${k + 1}`] = '1 cup'; });
  for (let k = ings.length + 1; k <= 20; k++) { m[`strIngredient${k}`] = k % 2 ? '' : null; m[`strMeasure${k}`] = ' '; }
  return m;
};
const meals = [
  raw('1', 'Beef Lasagne', 'Italian', ['Minced Beef', 'Onions', 'Garlic Clove', 'Chopped Tomatoes', 'Lasagne Sheets', 'Salt', 'Olive Oil']),
  raw('2', 'Greek Salad', 'Greek', ['Tomatoes', 'Cucumber', 'Red Onions', 'Feta', 'Olives', 'Olive Oil']),
  raw('3', 'Chicken Karahi', 'Pakistani', ['Chicken', 'Tomatoes', 'Ginger', 'Garlic', 'Green Chilli', 'Yoghurt', 'Garam Masala', 'Salt', 'Oil']),
  raw('4', 'Dal', 'Indian', ['Red Lentils', 'Onion', 'Garlic', 'Turmeric', 'Cumin Seeds', 'Water']),
  raw('5', 'Fried Rice', 'Chinese', ['Rice', 'Eggs', 'Peas', 'Spring Onions', 'Soy Sauce', 'Vegetable Oil']),
  raw('6', 'Meat Pie', 'Australian', ['Minced Beef', 'Onion', 'Puff Pastry', 'Beef Stock', 'Plain Flour', 'Worcestershire Sauce']),
  raw('7', 'Tacos', 'Mexican', ['Minced Beef', 'Tortillas', 'Onion']),
  raw('8', 'Spag Bol', 'Italian', ['Minced Beef', 'Onions', 'Garlic', 'Chopped Tomatoes', 'Spaghetti']),
].map(parseMeal) as Meal[];
eq(meals[0].ingredients.length, 7, 'parse: empty and null ingredient slots dropped');
eq(neededIngredients(meals[0]).map(i => i.name), ['Minced Beef', 'Onions', 'Garlic Clove', 'Chopped Tomatoes', 'Lasagne Sheets'], 'needed: salt and olive oil ignored');
eq(regionOf('Pakistani'), 'desi', 'region: Pakistani → Indian / Pakistani');
eq(regionOf('Malaysian'), 'asian', 'region: Malaysian → Asian');
eq(regionOf('Mexican'), null, 'region: Mexican is not one of the 4');
eq(splitSteps(meals[0].steps), ['Chop it.', 'Cook it.'], 'steps: STEP labels removed');
eq(splitSteps('Boil water. Add pasta. Drain.'), ['Boil water.', 'Add pasta.', 'Drain.'], 'steps: one paragraph split into sentences');

const P = (ingredient: string, expiring = false, name = ingredient): PantryIng => ({ ingredient, expiring, name });
const pantry = [P('minced beef', true, 'Beef Mince 500g'), P('onion'), P('garlic'), P('chopped tomato'), P('spaghetti'), P('egg'), P('rice'), P('pea'), P('spring onion'), P(''), P('chicken', false, 'Chicken')];
const lasagne = scoreMeal(meals[0], pantry)!;
eq([lasagne.have, lasagne.total], [4, 5], 'score: lasagne Have 4 of 5');
eq(lasagne.missing, ['Lasagne Sheets'], 'score: missing list');
eq(lasagne.rescue, ['Beef Mince 500g'], 'score: uses the expiring mince');
const med = rankRegion(meals, pantry, 'med');
eq(med.map(s => s.meal.name), ['Spag Bol', 'Beef Lasagne'], 'rank: 100% before 80%; Greek salad (20%) left out');
check(med.every(s => s.ratio >= 0.6), 'rank: only recipes with at least 60%');
const cards = pickCards(meals, pantry);
eq(cards.map(c => c.region), ['med', 'asian'], 'cards: one per region, fewer cards when a region has no good match');
eq(cards[1].meal.name, 'Fried Rice', 'cards: Asian pick');
eq(pickCards(meals, pantry, 1).map(c => c.meal.name), ['Beef Lasagne', 'Fried Rice'], 'shuffle: moves to the next good match');
const withChicken = [...pantry, P('tomato', true, 'Tomatoes'), P('ginger'), P('green chilli'), P('yoghurt')];
const desi = rankRegion(meals, withChicken, 'desi');
eq(desi[0]?.meal.name, 'Chicken Karahi', 'rank: karahi shows with 6 of 7');
const rescueFirst = rankRegion([...meals, parseMeal(raw('9', 'Plain Pasta', 'Italian', ['Spaghetti', 'Garlic']))!], pantry, 'med');
eq(rescueFirst[0].meal.name, 'Spag Bol', 'rank: recipe using expiring food ranks above a 100% match without it');
eq(pickCards(meals, []), [], 'cards: empty pantry, no cards');

// ---------- loading recipes ----------
const urls: string[] = [];
const fake = (async (u: string) => {
  urls.push(u);
  const l = u.slice(-1);
  const list = l === 'b' ? [meals[0], meals[6]].map(m => ({ idMeal: m.id, strMeal: m.name, strArea: m.area, strMealThumb: m.thumb, strInstructions: m.steps, strIngredient1: 'Minced Beef' })) : l === 'c' ? [{ idMeal: '3', strMeal: 'Chicken Karahi', strArea: 'Pakistani', strIngredient1: 'Chicken' }] : null;
  return new Response(JSON.stringify({ meals: list }), { status: 200 });
}) as typeof fetch;
const loaded = await fetchAllMeals('', fake);
eq(urls.length, 26, 'load: one request per letter');
check(urls[0] === 'https://www.themealdb.com/api/json/v1/1/search.php?f=a', 'load: free test key 1 when no key is set', urls[0]);
eq(loaded.map(m => m.name).sort(), ['Beef Lasagne', 'Chicken Karahi'], 'load: only the 4 regions are kept (Tacos dropped)');
urls.length = 0;
await fetchAllMeals('  ab12cd ', fake);
check(urls[0].includes('/v1/ab12cd/search.php'), 'load: supporter key from Settings goes in the URL', urls[0]);
let err = '';
try { await fetchAllMeals('bad', (async () => new Response('', { status: 403 })) as typeof fetch); } catch (e: any) { err = e.message; }
check(/key was not accepted/.test(err), 'load: bad key gives a clear message', err);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
