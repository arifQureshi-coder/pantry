import { guessType, typeIngredients, typeById, FOOD_TYPES } from '../src/foodtypes.ts';
import { dietOk } from '../src/diets.ts';
import { parseChef, chefPrompt, salvageMeals, pantrySig, AI_TARGET } from '../src/aichef.ts';
import { cleanName, mapIngredient, mapIngredients, related, isBasic, fixKey, INGREDIENT_NAMES } from '../src/ingredients.ts';
import { parseMeal, scoreMeal, rankRegion, pickCards, allPicks, setCount, PER_SET, cookWith, regionOf, splitSteps, fetchAllMeals, neededIngredients, heroKind, isMain, type Meal, type PantryIng } from '../src/recipes.ts';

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

// ---------- more names and mixed cans ----------
const more: [string, string[]][] = [
  ['Edgell Red Kidney Beans 400g', ['kidney bean']], ['KIDNEY BNS 400G', ['kidney bean']], ['Black Beans', ['black bean']], ['Cannellini Beans', ['cannellini bean']],
  ['Chana Dal 1kg', ['split pea']], ['Toor Dal', ['yellow lentil']], ['Moong Dal 500g', ['yellow lentil']], ['Urad Dal', ['black lentil']], ['Masoor Dal', ['red lentil']],
  ['Brown Lentils 400g', ['lentil']], ['Garden Peas Frozen', ['pea']], ['Yellow Split Peas', ['split pea']], ['Chickpeas 400g', ['chickpea']],
  ['Four Bean Mix 400g', ['kidney bean', 'chickpea', 'butter bean', 'cannellini bean']], ['Coles 4 Bean Mix', ['kidney bean', 'chickpea', 'butter bean', 'cannellini bean']],
  ['Chickpeas & Kidney Beans 400g', ['chickpea', 'kidney bean']], ['Chickpeas and Red Kidney Beans', ['chickpea', 'kidney bean']], ['Peas & Corn 1kg', ['pea', 'sweetcorn']],
  ['Baked Beans', ['baked bean']], ['Green Beans', ['green bean']], ['Salt and Vinegar Chips', []], ['Fish and Chips', []],
];
for (const [name, want] of more) eq(mapIngredients(name), want, `map: ${name} → ${want.join(' + ') || '(not used)'}`);
eq(mapIngredients('Mystery Can', { [fixKey('Mystery Can')]: ['chickpea', 'kidney bean'] }), ['chickpea', 'kidney bean'], 'map: user tags remembered as a list');
eq(mapIngredients('Old Fix', { [fixKey('Old Fix')]: 'lamb mince' }), ['lamb mince'], 'map: fixes saved by the old version still work');

// ---------- recipes ----------
const raw = (id: string, name: string, area: string, ings: string[], cat = 'Beef') => {
  const m: any = { idMeal: id, strMeal: name, strArea: area, strCategory: cat, strMealThumb: `https://www.themealdb.com/images/media/meals/${id}.jpg`, strInstructions: 'STEP 1\r\nChop it.\r\n\r\nSTEP 2\r\nCook it.' };
  ings.forEach((x, k) => { m[`strIngredient${k + 1}`] = x; m[`strMeasure${k + 1}`] = '1 cup'; });
  for (let k = ings.length + 1; k <= 20; k++) { m[`strIngredient${k}`] = k % 2 ? '' : null; m[`strMeasure${k}`] = ' '; }
  return m;
};
const meals = [
  raw('1', 'Beef Lasagne', 'Italian', ['Minced Beef', 'Onions', 'Garlic Clove', 'Chopped Tomatoes', 'Lasagne Sheets', 'Salt', 'Olive Oil']),
  raw('2', 'Greek Salad', 'Greek', ['Tomatoes', 'Cucumber', 'Red Onions', 'Feta', 'Olives', 'Olive Oil'], 'Side'),
  raw('3', 'Chicken Karahi', 'Pakistani', ['Chicken', 'Tomatoes', 'Ginger', 'Garlic', 'Green Chilli', 'Yoghurt', 'Garam Masala', 'Salt', 'Oil'], 'Chicken'),
  raw('4', 'Dal', 'Indian', ['Red Lentils', 'Onion', 'Garlic', 'Turmeric', 'Cumin Seeds', 'Water'], 'Vegetarian'),
  raw('5', 'Fried Rice', 'Chinese', ['Rice', 'Eggs', 'Peas', 'Spring Onions', 'Soy Sauce', 'Vegetable Oil'], 'Vegetarian'),
  raw('6', 'Meat Pie', 'Australian', ['Minced Beef', 'Onion', 'Puff Pastry', 'Beef Stock', 'Plain Flour', 'Worcestershire Sauce']),
  raw('7', 'Tacos', 'Mexican', ['Minced Beef', 'Tortillas', 'Onion']),
  raw('8', 'Spag Bol', 'Italian', ['Minced Beef', 'Onions', 'Garlic', 'Chopped Tomatoes', 'Spaghetti']),
  raw('10', 'Hummus', 'Lebanese', ['Chickpeas', 'Garlic', 'Lemon', 'Tahini', 'Olive Oil'], 'Starter'),
  raw('11', 'Chicken Fried Rice', 'Chinese', ['Chicken', 'Rice', 'Eggs', 'Peas', 'Spring Onions', 'Garlic'], 'Chicken'),
  raw('12', 'Chana Masala', 'Indian', ['Chickpeas', 'Onion', 'Chopped Tomatoes', 'Garlic', 'Garam Masala'], 'Vegetarian'),
  raw('13', 'Vegetarian Chilli', 'British', ['Kidney Beans', 'Chopped Tomatoes', 'Onion', 'Red Pepper', 'Chilli Powder'], 'Vegetarian'),
  raw('14', 'Honey Lemon Chicken Wings', 'Chinese', ['Chicken Wings', 'Honey', 'Lemon', 'Soy Sauce'], 'Chicken'),
  raw('15', 'Rajma Chawal', 'Indian', ['Kidney Beans', 'Chickpeas', 'Onion', 'Rice'], 'Vegetarian'),
].map(parseMeal) as Meal[];
eq(meals[0].ingredients.length, 7, 'parse: empty and null ingredient slots dropped');
eq(neededIngredients(meals[0]).map(i => i.name), ['Minced Beef', 'Onions', 'Garlic Clove', 'Chopped Tomatoes', 'Lasagne Sheets'], 'needed: salt and olive oil ignored');
eq(regionOf('Pakistani'), 'desi', 'region: Pakistani → Indian / Pakistani');
eq(regionOf('Malaysian'), 'sea', 'region: Malaysian → South-East Asian');
eq(regionOf('Thai'), 'sea', 'region: Thai → South-East Asian');
eq(regionOf('Italian'), 'italian', 'region: Italian has its own group');
eq(regionOf('Korean'), 'jpkr', 'region: Korean → Japanese & Korean');
eq(regionOf('Mexican'), 'mexam', 'region: Mexican → Mexican & American');
eq(regionOf('Polish'), null, 'region: Polish is not in the 8 groups');
eq(splitSteps(meals[0].steps), ['Chop it.', 'Cook it.'], 'steps: STEP labels removed');
eq(splitSteps('Boil water. Add pasta. Drain.'), ['Boil water.', 'Add pasta.', 'Drain.'], 'steps: one paragraph split into sentences');
check(!isMain(meals.find(m => m.name === 'Hummus')!) && !isMain(meals.find(m => m.name === 'Greek Salad')!), 'mains only: hummus (starter) and salad (side) are not meals');
eq([heroKind('chicken'), heroKind('minced beef'), heroKind('egg'), heroKind('red lentil'), heroKind('kidney bean'), heroKind('split pea'), heroKind('spaghetti'), heroKind('rice'), heroKind('chicken stock'), heroKind('green bean'), heroKind('onion'), heroKind('pea')],
  ['protein', 'protein', 'protein', 'protein', 'protein', 'protein', 'base', 'base', null, null, null, null], 'hero: proteins, legumes and bases; not stock, green beans, onion or peas');

const P = (ingredients: string | string[], expiring = false, name = String(ingredients)): PantryIng => ({ ingredients: Array.isArray(ingredients) ? ingredients : ingredients ? [ingredients] : [], expiring, name });
const byName = (n: string) => meals.find(m => m.name === n)!;

// Tiers: 1 = main ingredient + 70%; 2 = 70% without the main ingredient; 3 = only when nothing better.
const pantry = [P('minced beef', true, 'Beef Mince 500g'), P('onion'), P('garlic'), P('chopped tomato'), P('spaghetti'), P('egg'), P('rice'), P('pea'), P('spring onion'), P(''), P('chicken', false, 'Chicken')];
const lasagne = scoreMeal(byName('Beef Lasagne'), pantry)!;
eq([lasagne.have, lasagne.total, lasagne.tier], [4, 5, 1], 'lasagne: Have 4 of 5 (80%) with the mince → ready');
eq(lasagne.missing, ['Lasagne Sheets'], 'lasagne: missing list');
eq(lasagne.rescue, ['Beef Mince 500g'], 'lasagne: uses the expiring mince');
check(lasagne.hits['minced beef']?.expiring === true && !lasagne.hits['lasagne sheet'], 'lasagne: ticks show which item covers each ingredient');
const noChicken = pantry.filter(p => p.name !== 'Chicken');
const cfr = scoreMeal(byName('Chicken Fried Rice'), noChicken)!;
eq([cfr.have, cfr.total, cfr.tier, cfr.hero], [5, 6, 2, 'Chicken'], 'Chicken Fried Rice without chicken: 5 of 6 → tier 2, buy Chicken');
const asian = rankRegion(meals, noChicken, 'chinese').map(s => `${s.meal.name}:${s.tier}`);
eq(asian.slice(0, 2), ['Fried Rice:1', 'Chicken Fried Rice:2'], 'ready meals before ones needing the main ingredient');
check(!asian.some(x => x.startsWith('Honey Lemon')), 'tier 3 hidden while the cuisine has better options');
const karahi = scoreMeal(byName('Chicken Karahi'), [P('chicken'), P('tomato'), P('ginger'), P('garlic'), P('green chilli')])!;
eq([karahi.have, karahi.total, karahi.tier], [5, 7, 1], 'karahi 5 of 7 (71%) passes the 70% rule');
const karahi4 = scoreMeal(byName('Chicken Karahi'), [P('chicken'), P('tomato'), P('ginger'), P('garlic')])!;
eq(karahi4.tier, 3, 'karahi 4 of 7 (57%) is below 70%');

// The user's case: legumes in stock, wings shouldn't win.
const legumes = [P('lentil', false, 'Lentils'), P('chickpea', false, 'Chickpeas'), P('kidney bean', false, 'Kidney Beans'), P('pea'), P('onion'), P('garlic'), P('chopped tomato'), P('lemon'), P('honey')];
const chilli = scoreMeal(byName('Vegetarian Chilli'), legumes)!;
check(!!chilli.hits['kidney bean'] && chilli.heroOk, 'veg chilli: kidney beans count as in stock (the main ingredient)', JSON.stringify(chilli.hits));
const legCards = pickCards(meals, [...legumes, P('bell pepper'), P('chilli powder')]).map(c => `${c.region}:${c.meal.name}:${c.tier}`);
eq(legCards, ['aussie:Vegetarian Chilli:1', 'desi:Chana Masala:1', 'desi:Rajma Chawal:1', 'desi:Dal:1'],
  'legumes in stock: chilli and chana masala (✓ main) first; lasagne without mince only because it is 60%; chicken wings (50%, no chicken) hidden');

// Rules: with the main ingredient a recipe always shows (under 60% = "not a good match"); without it only at 60%+.
const lowMain = scoreMeal(byName('Chicken Karahi'), [P('chicken'), P('garlic')])!;
eq([lowMain.heroOk, lowMain.tier], [true, 3], 'main ingredient in stock, 2 of 7: shown as "not a good match"');
check(rankRegion(meals, [P('chicken'), P('garlic')], 'desi').some(s => s.meal.name === 'Chicken Karahi'), 'so it appears in the cuisine list');
check(!rankRegion(meals, [P('tomato'), P('garlic'), P('ginger')], 'desi').some(s => s.meal.name === 'Chicken Karahi'), 'without chicken at 3 of 7 (43%) it is hidden');
eq(scoreMeal(byName('Chicken Karahi'), [P('tomato'), P('garlic'), P('ginger'), P('green chilli'), P('yoghurt')])!.tier, 2, 'without chicken at 5 of 7 (71%) it shows as "buy chicken"');
eq(rankRegion(meals, [P('chicken'), P('garlic'), P('tomato'), P('ginger'), P('green chilli'), P('yoghurt'), P('red lentil'), P('onion')], 'desi').map(s => s.meal.name)[0], 'Chicken Karahi', 'main-ingredient recipes come first');
const desi = rankRegion(meals, legumes, 'desi').map(s => s.meal.name);
check(desi[0] === 'Chana Masala' && !desi.some(n => /Karahi/.test(n)), 'Indian / Pakistani: built around chickpeas; karahi (needs chicken, 2 of 7) not shown', desi.join(', '));

// Mixed can: only for recipes that need all of it.
const mixed = [{ ...P(['chickpea', 'kidney bean'], false, 'Chickpea & Bean Can'), mix: true }, P('onion'), P('rice'), P('chopped tomato'), P('garlic'), P('garam masala')];
eq(scoreMeal(byName('Chana Masala'), mixed)!.hits['chickpea'], undefined, 'mixed can: not used for a chickpea-only recipe');
eq(scoreMeal(byName('Rajma Chawal'), mixed)!.have, 4, 'mixed can: used for a recipe with both chickpeas and kidney beans');
eq(scoreMeal(byName('Chana Masala'), [...mixed, P('chickpea', false, 'Chickpeas')])!.hits['chickpea']?.name, 'Chickpeas', 'mixed can: a separate can of chickpeas still counts');

// Cook with chips and filter.
eq(cookWith(legumes), ['chickpea', 'kidney bean', 'lentil', 'pea'], 'cook with: proteins and legumes in the pantry, plus peas');
eq(pickCards(meals, legumes, 0, 'lentil').map(c => c.meal.name), ['Dal'], 'cook with lentils: only meals that use lentils');
check(pickCards(meals, legumes, 0, 'pea').every(c => neededIngredients(c.meal).some(i => i.c === 'pea')), 'cook with peas: only meals that use peas');

// Sets: each shuffle is the next option per cuisine; going back gives the same cards again.
const s0 = pickCards(meals, pantry, 0).map(c => c.meal.name), s1 = pickCards(meals, pantry, 1).map(c => c.meal.name);
check(JSON.stringify(s0) !== JSON.stringify(s1) && JSON.stringify(pickCards(meals, pantry, 0).map(c => c.meal.name)) === JSON.stringify(s0), 'sets: set 2 differs and set 1 comes back the same', `${s0} | ${s1}`);
eq(pickCards(meals, []), [], 'cards: empty pantry, no cards');
// Sets: up to 4 cards, each cuisine's best first, then filled from any cuisine; no empty or repeated sets.
const all = allPicks(meals, pantry);
check(all.length > PER_SET && pickCards(meals, pantry, 0).length === PER_SET, 'a set has 4 cards when there are enough recipes', String(all.length));
// Order: main + good, then main + weaker, then the rest (60%+). Cuisines take turns inside each group.
const grp = (c: { heroOk: boolean; ratio: number }) => c.heroOk ? (c.ratio >= 0.6 ? 1 : 2) : 3;
check(all.every((c, k) => k === 0 || grp(all[k - 1]) <= grp(c)), 'order: main+good, then main+weaker, then the rest', all.map(c => `${c.meal.name}:${grp(c)}`).join(', '));
const g1 = all.filter(c => grp(c) === 1);
const firstRound = g1.slice(0, new Set(g1.map(c => c.region)).size);
check(new Set(firstRound.map(c => c.region)).size === firstRound.length, 'inside a group, each cuisine gets a turn before any repeats');
const legAll = allPicks(meals, [...legumes, P('bell pepper'), P('chilli powder')]);
check(legAll.findIndex(c => c.meal.name === 'Beef Lasagne') > legAll.findIndex(c => c.meal.name === 'Dal'), 'without the main ingredient (lasagne, 60%) comes after all main-ingredient recipes');
eq(setCount(all), Math.ceil(all.length / PER_SET), 'number of sets = recipes ÷ 4 (no repeats)');
eq(setCount(all, 2), 2, 'sets capped at the daily limit');
const onlyMed = allPicks(meals, [P('minced beef'), P('spaghetti'), P('onion')]);
check(onlyMed.every(c => ['italian', 'aussie', 'mexam'].includes(c.region)) && pickCards(meals, [P('minced beef'), P('spaghetti'), P('onion')], 0).length === Math.min(4, onlyMed.length), 'one or two cuisines: the set is still filled from them', onlyMed.map(c => c.meal.name).join(','));
eq(pickCards(meals, pantry, 99), [], 'past the last set: nothing (no repeats)');
// Daily rotation: same day = same order; another day = a different order after the best ones; best ones stay first.
const many: Meal[] = Array.from({ length: 12 }, (_, k) => parseMeal(raw(`r${k}`, `Rotini ${k}`, 'Italian', ['Spaghetti', 'Garlic', 'Onion', `Herb ${k}`], 'Pasta'))!);
const pp = [P('spaghetti'), P('garlic'), P('onion')];
const d1 = allPicks(many, pp, undefined, [], [], '2026-12-01').map(c => c.meal.name);
const d1b = allPicks(many, pp, undefined, [], [], '2026-12-01').map(c => c.meal.name);
const d2 = allPicks(many, pp, undefined, [], [], '2026-12-02').map(c => c.meal.name);
check(JSON.stringify(d1) === JSON.stringify(d1b), 'same day: same order (going back and forth is stable)');
check(JSON.stringify(d1) !== JSON.stringify(d2) && d1[0] === d2[0], 'new day: a different order, but the best recipe still leads', `${d1.slice(0, 4)} | ${d2.slice(0, 4)}`);
check(d1.length === 12 && setCount(allPicks(many, pp)) === 3, 'no daily cap: all 12 matching recipes, in 3 sets of 4');
// Cuisine choice: only the chosen groups (none = all).
eq([...new Set(allPicks(meals, pantry, undefined, [], ['italian']).map(c => c.region))], ['italian'], 'cuisine Italian: only Italian recipes');
check(allPicks(meals, pantry, undefined, [], ['italian', 'chinese']).every(c => c.region === 'italian' || c.region === 'chinese') && allPicks(meals, pantry, undefined, [], ['italian', 'chinese']).some(c => c.region === 'chinese'), 'two cuisines: both, nothing else');
eq(allPicks(meals, pantry).length, allPicks(meals, pantry, undefined, [], []).length, 'no cuisine chosen = all');
check(pickCards(meals, pantry, 0, undefined, [], ['italian']).length === Math.min(4, allPicks(meals, pantry, undefined, [], ['italian']).length), 'one cuisine: its set is still filled up to 4');
eq(pickCards(meals, [P('salt')]), [], 'cards: nothing in common, no cards');

// ---------- Types: picked from the name ----------
const types: [string, string | undefined][] = [
  ['WW Beef Mince 500g', 'beef-mince'], ['Chicken Wings 1kg', 'chicken'], ['Mission Wraps 8pk', 'wraps'], ['Diced Tomatoes 400g', 'tomatoes'], ['Tomato Paste 140g', 'tomatoes'],
  ['Chickpeas & Kidney Beans 400g', 'mixed-beans'], ['Four Bean Mix', 'mixed-beans'], ['KIDNEY BNS 400G', 'kidney-beans'], ['Masoor Dal', 'lentils'], ['Toor Dal', 'dal'],
  ['Tim Tams', 'biscuits'], ['Coca Cola 1.25L', 'soft-drinks'], ['Sparkling Water 10pk', 'water'], ['Orange Juice 2L', 'juice'], ['Toilet Paper 24pk', 'paper'],
  ['Dishwashing Liquid', 'cleaning'], ['Frozen Peas 1kg', 'peas'], ['Baby Spinach', 'greens'], ['Full Cream Milk 2L', 'milk'], ['Sourdough Loaf', 'bread'],
  ['Potato Chips 175g', 'chips'], ['Chicken Noodle Soup', 'soup'], ['Garlic Bread', 'ready-meals'], ['Naan Bread', 'flatbread'], ['Hummus 200g', 'dips'],
  ['Pork Chops', 'pork'], ['Halloumi', 'soft-cheese'], ['Ice Cream 2L', 'ice-cream'], ['Croissants 4pk', 'cakes'], ['Mixed Vegetables Frozen', 'mixed-veg'], ['Weet-Bix', 'cereal'],
  ['Mystery Thing', undefined],
];
for (const [n, want] of types) eq(guessType(n)?.id, want, `type: ${n} → ${want ?? '(none)'}`);
check(FOOD_TYPES.length >= 140 && new Set(FOOD_TYPES.map(t => t.id)).size === FOOD_TYPES.length, 'type list: about 140 types, no duplicates', String(FOOD_TYPES.length));
eq(guessType('WW Beef Mince 500g', { [fixKey('WW Beef Mince 500g')]: 'lamb-mince' })?.id, 'lamb-mince', 'type: user choice remembered for the product');
const halloumi = { id: 'ct-1', name: 'Halloumi', icon: '⭐', group: 'dairy', ings: [], custom: true };
eq(guessType('Lemnos Halloumi 180g', {}, [halloumi])?.id, 'ct-1', 'type: your own type is picked by name');
eq(typeIngredients(halloumi), ['halloumi'], 'your own type: its name is used for recipes');
eq(typeIngredients({ ...halloumi, name: 'Smoked Paprika', worksLike: 'chilli-powder' }), ['smoked paprika', 'chilli powder', 'paprika', 'cayenne pepper', 'chilli flake'], 'your own type: "works like" adds that type\'s ingredients');
const tomPantry: PantryIng[] = [{ ingredients: typeById('tomatoes')!.ings, expiring: false, name: 'Tomatoes' }, P('minced beef'), P('onion'), P('garlic'), P('spaghetti')];
eq(scoreMeal(byName('Spag Bol'), tomPantry)!.have, 5, 'Tomatoes type covers chopped tomatoes in a recipe');

// ---------- diet filters ----------
check(!dietOk(['Bacon', 'Eggs'], ['halal']) && !dietOk(['Beef', 'Red Wine'], ['halal']) && dietOk(['Chicken', 'White Wine Vinegar'], ['halal']), 'halal: no pork or alcohol (wine vinegar is fine)');
check(!dietOk(['Prawns'], ['kosher']) && !dietOk(['Beef', 'Butter'], ['kosher']) && dietOk(['Beef', 'Onion'], ['kosher']) && dietOk(['Beef', 'Butter Beans'], ['kosher']), 'kosher: no shellfish, no meat with dairy');
check(!dietOk(['Chicken Stock', 'Rice'], ['vegetarian']) && dietOk(['Kidney Beans', 'Rice'], ['vegetarian']), 'vegetarian: no meat or meat stock; kidney beans are fine');
check(!dietOk(['Eggs', 'Rice'], ['vegan']) && !dietOk(['Honey', 'Oats'], ['vegan']) && dietOk(['Coconut Milk', 'Chickpeas'], ['vegan']), 'vegan: no eggs, dairy or honey; coconut milk is fine');
check(!dietOk(['Cashew Nuts'], ['nut-free']) && dietOk(['Butternut Squash', 'Nutmeg', 'Coconut'], ['nut-free']), 'nut-free: no nuts; butternut, nutmeg, coconut are fine');
check(!dietOk(['Plain Flour'], ['gluten-free']) && !dietOk(['Spaghetti'], ['gluten-free']) && dietOk(['Cornflour', 'Rice Noodles', 'Tamari'], ['gluten-free']), 'gluten-free: no flour or pasta; cornflour and rice noodles are fine');
check(!dietOk(['Butter'], ['dairy-free']) && dietOk(['Peanut Butter', 'Coconut Cream'], ['dairy-free']), 'dairy-free: no butter; peanut butter and coconut cream are fine');
check(rankRegion(meals, pantry, 'med', undefined, ['vegetarian']).every(s => !/Beef/.test(s.meal.name)), 'diet filter applies to recipe-book picks');

// ---------- AI Chef ----------
const chefPantry = [{ type: 'Chickpeas', ings: ['chickpea'], expiring: true }, { type: 'Onions', ings: ['onion'], expiring: false }, { type: 'Tomatoes', ings: typeById('tomatoes')!.ings, expiring: false }];
const prompt = chefPrompt(chefPantry, { diets: ['halal'], people: 4, spice: 'hot' });
check(/Chickpeas \(use soon\)/.test(prompt) && /Must be: Halal/.test(prompt) && /Serves 4/.test(prompt) && !/\$|price/i.test(prompt), 'AI prompt: types only, expiring first, diet, servings; no prices');
const aiAnswer = { meals: [
  { name: 'Chana Masala', cuisine: 'Indian', emoji: '🍛', minutes: 30, main: 'chickpeas', ingredients: [{ name: 'chickpeas', qty: '400g' }, { name: 'onion', qty: '1' }, { name: 'tomatoes', qty: '2' }, { name: 'coriander', qty: 'handful' }, { name: 'salt', qty: '' }], swaps: ['No coriander? Use parsley'], steps: ['Fry onion', 'Add rest'] },
  { name: 'Pork Stew', cuisine: 'British', emoji: '🍲', minutes: 60, main: 'pork', ingredients: [{ name: 'pork', qty: '1kg' }, { name: 'onion', qty: '1' }], steps: ['Cook'] },
  { name: 'Broken', ingredients: [] },
] };
const parsed = parseChef(aiAnswer, chefPantry, { diets: ['halal'] });
eq(parsed.map(m => m.name), ['Chana Masala'], 'AI answer: diet-breaking (pork) and broken meals are dropped');
eq([parsed[0].mainHave, parsed[0].buy], [true, ['coriander']], 'AI answer: "have" worked out from the pantry, not trusted from AI; basics not to buy');
check(!('thumb' in parsed[0]), 'AI meals have no photo (emoji card)');
eq(AI_TARGET, 4, 'every tap asks for up to 4 meals');
check(/Only these cuisines: Italian, Chinese/.test(chefPrompt(chefPantry, { cuisines: ['Italian', 'Chinese'] })) && /Vary the cuisines/.test(chefPrompt(chefPantry, {})), 'AI prompt: chosen cuisines only, or a mix when All');
check(pantrySig(chefPantry, ['italian']) !== pantrySig(chefPantry, ['desi']), 'changing cuisine = new ideas possible (Make more back on)');
check(pantrySig(chefPantry) === pantrySig([...chefPantry].reverse()) && pantrySig(chefPantry) !== pantrySig([...chefPantry, { type: 'Lentils', ings: ['lentil'], expiring: false }]), 'grocery signature: same groceries = same; a new Type = different (Make more turns back on)');
check(/Suggest 6 different/.test(chefPrompt(chefPantry, { count: 6 })) && /return fewer/.test(chefPrompt(chefPantry, { count: 6 })), 'prompt asks for the right number, fewer if not enough');
// The real error: a stray character outside the JSON strings. Readable meals are kept; the app doesn't break.
const broken = '{"meals":[' + JSON.stringify(aiAnswer.meals[0]) + ',而' + JSON.stringify(aiAnswer.meals[1]) + ']}';
let threw = false; try { JSON.parse(broken); } catch { threw = true; }
check(threw, 'test setup: the broken answer is not valid JSON');
eq(salvageMeals(broken).meals.map((m: any) => m.name), ['Chana Masala', 'Pork Stew'], 'broken AI answer: whole meals are salvaged');
eq(parseChef(salvageMeals(broken), chefPantry, { diets: ['halal'] }).map(m => m.name), ['Chana Masala'], 'salvaged meals still pass the checks (pork dropped for halal)');
eq(salvageMeals('nonsense 而 {').meals, [], 'garbage answer: nothing salvaged, no crash');
eq(parseChef('not an object', chefPantry), [], 'odd answer shape: no meals, no crash');
eq(parseChef({ meals: [{ name: 'X', ingredients: 'oops', steps: 'go' }] }, chefPantry), [], 'odd meal fields: skipped, no crash');

// ---------- loading recipes ----------
const urls: string[] = [];
const fake = (async (u: string) => {
  urls.push(u);
  const l = u.slice(-1);
  const list = l === 'b' ? [meals[0], meals[6]].map(m => ({ idMeal: m.id, strMeal: m.name, strArea: m.area, strMealThumb: m.thumb, strInstructions: m.steps, strCategory: 'Beef', strIngredient1: 'Minced Beef' })) : l === 'c' ? [{ idMeal: '3', strMeal: 'Chicken Karahi', strArea: 'Pakistani', strCategory: 'Chicken', strIngredient1: 'Chicken' }, { idMeal: '10', strMeal: 'Hummus', strArea: 'Lebanese', strCategory: 'Starter', strIngredient1: 'Chickpeas' }] : null;
  return new Response(JSON.stringify({ meals: list }), { status: 200 });
}) as typeof fetch;
const loaded = await fetchAllMeals('', fake);
eq(urls.length, 26, 'load: one request per letter');
check(urls[0] === 'https://www.themealdb.com/api/json/v1/1/search.php?f=a', 'load: free test key 1 when no key is set', urls[0]);
eq(loaded.map(m => m.name).sort(), ['Beef Lasagne', 'Chicken Karahi', 'Tacos'], 'load: main meals in the 8 cuisine groups are kept (Hummus, a starter, dropped)');
urls.length = 0;
await fetchAllMeals('  ab12cd ', fake);
check(urls[0] === 'https://www.themealdb.com/api/json/v2/ab12cd/search.php?f=a' && urls.length === 26, 'load: supporter key goes to the premium (v2) address; found recipes, so v1 not needed', `${urls[0]} ×${urls.length}`);
// The bug: v1 with a supporter key answered "no recipes". Now v2 is tried first, then v1, and empty stays empty.
urls.length = 0;
const v1only = (async (u: string) => u.includes('/v2/') ? new Response(JSON.stringify({ meals: null })) : fake(u)) as typeof fetch;
eq((await fetchAllMeals('ab12cd', v1only)).length, 3, 'load: if v2 finds nothing, v1 is tried with the key');
check(urls.length === 26 && urls.every(u => u.includes('/v1/ab12cd/')), 'load: v1 with the key after v2 found nothing', String(urls.length));
eq(await fetchAllMeals('bad', (async () => new Response('', { status: 403 })) as typeof fetch), [], 'load: a key that does not work gives no recipes (the app keeps the saved ones)');

// ---------- basics are never "to buy" ----------
for (const b of ['Cooking oil', 'cooking oil', 'Oil for frying', 'Salt to taste', 'Salt and pepper', 'Freshly cracked black pepper', 'Extra virgin olive oil', 'Rice bran oil', 'Warm water', 'Neutral oil']) check(isBasic(b), `basic: ${b}`);
for (const f of ['Sesame oil', 'Bell pepper', 'Red pepper', 'Rice', 'Black beans', 'Ground beef', 'Coconut water', 'Peppercorns']) check(!isBasic(f), `not a basic: ${f}`);
eq(parseChef({ meals: [{ name: 'Tuna Curry', cuisine: 'Indian', main: 'tuna', ingredients: [{ name: 'tuna' }, { name: 'cooking oil' }, { name: 'onion' }], steps: ['Cook'] }] }, [{ type: 'Tuna', ings: ['tuna'], expiring: false }])[0].buy, ['onion'], 'AI recipe: cooking oil not listed under Buy');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
