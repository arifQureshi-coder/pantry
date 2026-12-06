/**
 * Playwright check for food Types (DB upgrades, item page, Type picker, your own types, remembered choices) and
 * Pantry Picks (banner, tab, Cook from collection, main ingredient first, diets, sets, recipe detail, offline,
 * AI Chef with the magic button). TheMealDB and Gemini are faked, so no network is needed.
 * Run against a local preview: BASE=http://127.0.0.1:4173/ node scripts/test-picks.mjs
 */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
const req = createRequire(import.meta.url);
function loadPlaywright() {
  for (const spec of ['playwright-core', '/workspace/pantry-qa/node_modules/playwright-core']) {
    try { return req(spec); } catch { /* try next */ }
  }
  throw new Error('Install playwright-core (npm i -D playwright-core) to run this check');
}
const { chromium } = loadPlaywright();
const BASE = process.env.BASE || 'http://127.0.0.1:4173/';
const SHOTS = process.env.SHOTS; // folder to save screenshots in, if set
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
function fail(msg) { console.error('FAIL', msg); process.exitCode = 1; }
function pass(msg) { console.log('PASS', msg); }
const check = (ok, msg, detail = '') => ok ? pass(msg) : fail(`${msg}${detail ? ` (${detail})` : ''}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME || (existsSync('/opt/google/chrome/chrome') ? '/opt/google/chrome/chrome' : undefined), headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA, locale: 'en-AU', timezoneId: 'Australia/Sydney', serviceWorkers: 'block' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => d.accept());
const closed = () => page.waitForSelector('.sheet-wrap.open', { state: 'detached' });
const shot = async name => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };


// ---------- fake TheMealDB ----------
const meal = (id, name, area, ings, cat = 'Beef') => {
  const m = { idMeal: id, strMeal: name, strArea: area, strCategory: cat, strMealThumb: `https://www.themealdb.com/images/media/meals/${id}.jpg`, strInstructions: 'STEP 1\r\nBrown the mince with onion and garlic.\r\n\r\nSTEP 2\r\nAdd tomatoes and simmer 20 minutes.' };
  ings.forEach(([n, q], k) => { m[`strIngredient${k + 1}`] = n; m[`strMeasure${k + 1}`] = q; });
  return m;
};
const MEALS = [
  meal('101', 'Spaghetti Bolognese', 'Italian', [['Minced Beef', '500g'], ['Onions', '1'], ['Garlic Clove', '2'], ['Chopped Tomatoes', '400g'], ['Spaghetti', '400g'], ['Salt', 'pinch'], ['Olive Oil', '1 tbsp']]),
  meal('102', 'Beef Lasagne', 'Italian', [['Minced Beef', '500g'], ['Onions', '1'], ['Garlic', '2 cloves'], ['Chopped Tomatoes', '400g'], ['Lasagne Sheets', '9']]),
  meal('110', 'Beef Ragu', 'Italian', [['Minced Beef', '500g'], ['Onions', '1'], ['Garlic', '2'], ['Tomato Puree', '2 tbsp'], ['Spaghetti', '400g'], ['Red Wine', '1 cup']]),
  meal('103', 'Greek Salad', 'Greek', [['Tomatoes', '4'], ['Cucumber', '1'], ['Feta', '200g'], ['Olives', '50g'], ['Red Onions', '1']], 'Side'),
  meal('104', 'Egg Fried Rice', 'Chinese', [['Rice', '2 cups'], ['Eggs', '2'], ['Peas', '1 cup'], ['Spring Onions', '3'], ['Soy Sauce', '2 tbsp'], ['Vegetable Oil', '1 tbsp']], 'Vegetarian'),
  meal('105', 'Chicken Karahi', 'Pakistani', [['Chicken', '1kg'], ['Tomatoes', '4'], ['Ginger', '1 tbsp'], ['Garlic', '1 tbsp'], ['Green Chilli', '4'], ['Yoghurt', '1 cup'], ['Garam Masala', '1 tsp']], 'Chicken'),
  meal('111', 'Chana Masala', 'Indian', [['Chickpeas', '400g'], ['Onion', '1'], ['Chopped Tomatoes', '400g'], ['Garlic', '2'], ['Garam Masala', '1 tsp']], 'Vegetarian'),
  meal('106', 'Cottage Pie', 'British', [['Minced Beef', '500g'], ['Onions', '1'], ['Potatoes', '1kg'], ['Carrots', '2'], ['Beef Stock', '300ml'], ['Butter', '50g']]),
  meal('107', 'Beef Tacos', 'Mexican', [['Minced Beef', '500g'], ['Onions', '1']]),
  meal('108', 'Spag with Garlic', 'Italian', [['Spaghetti', '400g'], ['Garlic', '4 cloves'], ['Olive Oil', '3 tbsp']], 'Pasta'),
  meal('109', 'Hummus', 'Lebanese', [['Garlic', '2'], ['Spring Onions', '1'], ['Olive Oil', '2 tbsp']], 'Starter'),
];
const apiUrls = [];
let apiUp = true;
await ctx.route(/themealdb\.com\/api\//, route => {
  const u = route.request().url(); apiUrls.push(u);
  if (!apiUp) return route.abort();
  const l = new URL(u).searchParams.get('f');
  const list = MEALS.filter(m => m.strMeal[0].toLowerCase() === l);
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ meals: list.length ? list : null }) });
});
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
await ctx.route(/themealdb\.com\/images\//, route => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));

// ---------- fake Gemini (AI Chef) ----------
const aiPrompts = [];
let aiMode = 'ok';
const AI_MEALS = { meals: [
  { name: 'Keema Matar', cuisine: 'Pakistani', emoji: '🍛', minutes: 35, main: 'lamb mince', ingredients: [{ name: 'lamb mince', qty: '500g' }, { name: 'peas', qty: '1 cup' }, { name: 'onion', qty: '1' }, { name: 'tomatoes', qty: '2' }, { name: 'garam masala', qty: '1 tsp' }, { name: 'salt', qty: '' }], swaps: ['No garam masala? Use curry powder'], steps: ['Fry onion', 'Add mince and brown', 'Add tomatoes, peas and spices', 'Simmer 15 minutes'] },
  { name: 'Spaghetti Bolognese', cuisine: 'Italian', emoji: '🍝', minutes: 40, main: 'beef mince', ingredients: [{ name: 'beef mince', qty: '500g' }, { name: 'spaghetti', qty: '400g' }, { name: 'tomatoes', qty: '400g' }, { name: 'garlic', qty: '2 cloves' }], swaps: [], steps: ['Brown mince', 'Add sauce', 'Serve with pasta'] },
  { name: 'Pork Fried Rice', cuisine: 'Chinese', emoji: '🍚', minutes: 20, main: 'pork', ingredients: [{ name: 'pork', qty: '300g' }, { name: 'rice', qty: '2 cups' }, { name: 'eggs', qty: '2' }], swaps: [], steps: ['Fry', 'Serve'] },
] };
await ctx.route(/generativelanguage\.googleapis\.com/, route => {
  const body = JSON.parse(route.request().postData() || '{}');
  aiPrompts.push(body.contents?.[0]?.parts?.[0]?.text ?? '');
  if (aiMode === 'limit') return route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.6-flash. GenerateRequestsPerDayPerProjectPerModel-FreeTier' } }) });
  // aiMode: 'ok' = clean JSON; 'broken' = a stray character between meals (the real bug); 'garbage' = nothing usable.
  const six = { meals: [AI_MEALS.meals[0], ...['Lamb Karahi', 'Lamb Pulao', 'Lamb Kofta', 'Lamb Wraps', 'Lamb Pasta'].map(name => ({ ...AI_MEALS.meals[0], name }))] };
  const text = aiMode === 'six' ? JSON.stringify(six) : aiMode === 'garbage' ? 'Sorry 而 I cannot' : aiMode === 'broken'
    ? '{"meals":[' + JSON.stringify(AI_MEALS.meals[0]) + ',而' + JSON.stringify(AI_MEALS.meals[1]) + ']}' : JSON.stringify(AI_MEALS);
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) });
});

// ---------- helpers ----------
const wipe = async () => { await page.goto(BASE + 'manifest.webmanifest'); await page.evaluate(() => new Promise(res => { const r = indexedDB.deleteDatabase('pantry'); r.onsuccess = r.onerror = r.onblocked = () => res(); })); };
const readDb = () => page.evaluate(() => new Promise(res => {
  const r = indexedDB.open('pantry');
  r.onsuccess = () => {
    const db = r.result; const out = { version: db.version };
    const names = ['items', 'purchases', 'events', 'collections', 'categories', 'shopping', 'kv'];
    const tx = db.transaction(names);
    Promise.all(names.map(n => new Promise(ok => { const q = tx.objectStore(n).getAll(); q.onsuccess = () => ok(q.result); }))).then(rows => {
      names.forEach((n, k) => out[n] = rows[k]); db.close(); res(out);
    });
  };
}));
const makeOldDb = (version, rows) => page.evaluate(({ version, rows }) => new Promise((res, rej) => {
  const r = indexedDB.open('pantry', version);
  r.onupgradeneeded = () => {
    for (const s of ['items', 'categories', 'shopping', 'events', 'kv', 'expiryJobs', 'purchases', 'collections']) r.result.createObjectStore(s, { keyPath: s === 'kv' ? 'key' : 'id' });
    for (const [s, list] of Object.entries(rows)) for (const row of list) r.transaction.objectStore(s).put(row);
  };
  r.onsuccess = () => { r.result.close(); res(); };
  r.onerror = () => rej(r.error);
}), { version, rows });
const day = n => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
let n = 0;
const item = (name, extra = {}) => ({ id: `i${++n}`, name, categoryId: 'other', location: 'Pantry', quantity: 1, addedAt: 1000 + n, status: 'active', collectionId: 'regular', ...extra });
const cats = ['meat', 'produce', 'pantry', 'dairy', 'snacks', 'canned', 'frozen', 'spices', 'other'].map(id => ({ id, name: id[0].toUpperCase() + id.slice(1), icon: '📦', preset: true }));
const openItem = async name => {
  await page.locator('#q').fill(name);
  await page.locator('[data-jump-item]', { hasText: name }).first().click();
  await page.waitForSelector('#e-type');
};
const typeText = () => page.locator('#e-type').innerText();
const pickType = async (search, id) => {
  await page.locator('#e-type').click();
  await page.locator('#ts-q').fill(search);
  await page.locator(`[data-type="${id}"]`).click();
  await page.waitForSelector('#ts-q', { state: 'detached' });
};
const newItem = async name => {
  await page.locator('#fab').click(); await page.locator('[data-a=manual]').click();
  await page.waitForSelector('#e-name');
  await page.locator('#e-name').fill(name); await page.locator('#e-name').press('Tab');
  await page.waitForTimeout(100);
};
const saveNoExpiry = async () => { await page.locator('#e-noexp').check(); await page.locator('#e-save').click(); await closed(); };

// ---------- 0. DB v6 → v8: old ingredients become a Type; user choices kept ----------
await wipe();
await makeOldDb(6, {
  categories: cats, collections: [{ id: 'regular', name: 'Regular', builtin: true, createdAt: 0 }], kv: [{ key: 'catsSeeded', value: true }, { key: 'ingredientFixes', value: { 'chickpea': ['chickpea', 'kidney bean'] } }],
  items: [item('Mince', { categoryId: 'meat', ingredient: 'lamb mince', ingredientBy: 'user', quantity: 2 }), item('Tim Tams', { categoryId: 'snacks', ingredient: '', ingredientBy: 'auto' }), item('Chickpea Can', { categoryId: 'canned' }), item('Never Mapped Chickpeas 400g', { categoryId: 'canned' })],
});
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.tile');
let m = await readDb();
const v6 = nm => m.items.find(i => i.name === nm);
check(m.version === 8, 'v6 database upgraded to v8', `got ${m.version}`);
check(v6('Mince')?.typeId === 'lamb-mince' && v6('Mince').typeBy === 'user' && v6('Mince').quantity === 2 && v6('Mince').categoryId === 'meat' && !('ingredient' in v6('Mince')), 'v8: user choice kept as the Type; category and other fields untouched');
check(v6('Tim Tams')?.typeId === 'biscuits' && v6('Tim Tams').categoryId === 'snacks', 'v8: Tim Tams → Biscuits');
check(v6('Chickpea Can')?.typeId === 'mixed-beans', 'v8: old mixed-can choice → Mixed beans');
check(v6('Never Mapped Chickpeas 400g')?.typeId === 'chickpeas' && v6('Never Mapped Chickpeas 400g').categoryId === 'canned', 'v8: unmapped item gets a Type; its category stays');

// ---------- 1. DB v5 → v8: existing items get a Type once, nothing lost ----------
n = 0;
await wipe();
const oldItems = [
  item('WW Beef Mince 500g', { categoryId: 'meat', expiry: day(1), price: 7.5, boughtOn: day(-2) }),
  item('Brown Onions 1kg', { categoryId: 'produce' }), item('Garlic', { categoryId: 'produce' }),
  item('Diced Tomatoes 400g', { categoryId: 'canned', quantity: 3 }), item('Spaghetti 500g', { categoryId: 'pantry' }),
  item('Free Range Eggs 12pk', { categoryId: 'dairy' }), item('Jasmine Rice 5kg', { categoryId: 'pantry' }),
  item('Frozen Peas 1kg', { categoryId: 'frozen' }), item('Spring Onions', { categoryId: 'produce' }),
  item('Tim Tams', { categoryId: 'snacks' }), item('Old Milk', { categoryId: 'dairy', status: 'used', finishedAt: 5000 }),
  item('Chickpeas 400g', { categoryId: 'canned', collectionId: 'col-emerg' }), item('Garam Masala', { categoryId: 'spices', collectionId: 'col-emerg' }),
];
await makeOldDb(5, {
  categories: cats, collections: [{ id: 'regular', name: 'Regular', builtin: true, createdAt: 0 }, { id: 'col-emerg', name: 'Emergency', createdAt: 5 }],
  items: oldItems,
  purchases: [{ id: 'p1', itemId: 'i1', name: 'WW Beef Mince 500g', categoryId: 'meat', collectionId: 'regular', unitPrice: 7.5, quantity: 1, total: 7.5, at: 9000, boughtAt: 8000 }],
  kv: [{ key: 'catsSeeded', value: true }],
});
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.tile');
m = await readDb();
check(m.version === 8, 'v5 database upgraded to v8', `got ${m.version}`);
check(m.items.length === oldItems.length && m.purchases.length === 1, 'no items or spend lost', `${m.items.length} items`);
const byName = nm => m.items.find(i => i.name === nm);
const typeOfN = nm => byName(nm)?.typeId;
check(typeOfN('WW Beef Mince 500g') === 'beef-mince' && typeOfN('Diced Tomatoes 400g') === 'tomatoes' && typeOfN('Frozen Peas 1kg') === 'peas' && typeOfN('Tim Tams') === 'biscuits', 'migration: Types picked from names', ['WW Beef Mince 500g', 'Diced Tomatoes 400g', 'Frozen Peas 1kg', 'Tim Tams'].map(typeOfN).join(','));
const before = oldItems.find(i => i.name === 'Diced Tomatoes 400g');
const after = byName('Diced Tomatoes 400g');
check(Object.keys(before).every(k => JSON.stringify(before[k]) === JSON.stringify(after[k])), 'migration only adds the Type (category canned kept, quantity 3 kept)');

// ---------- 2. Home banner (Regular by default) ----------
check(await page.locator('#col-filter').inputValue() === 'regular', 'home shows Regular by default');
await page.waitForFunction(() => /\d+ ideas? from what you have/.test(document.querySelector('#picks-open')?.textContent ?? ''), null, { timeout: 10000 });
const banner = await page.locator('#picks-open').innerText();
check(/4 ideas from what you have · 1 expiring soon/.test(banner), 'banner: "4 ideas from what you have · 1 expiring soon"', banner.replace(/\n/g, ' '));
check(apiUrls.length === 26 && apiUrls[0].includes('/api/json/v1/1/search.php?f=a'), 'recipes loaded once with the free test key', `${apiUrls.length} calls`);
await shot('1-home-banner');

// ---------- 3. Tab bar, Cook from, main ingredient first ----------
const tabs = await page.locator('.tabbar > *').evaluateAll(els => els.map(e => e.dataset.tab || e.id));
check(JSON.stringify(tabs) === JSON.stringify(['items', 'picks', 'fab', 'shopping', 'stats']), 'tab bar: Items | Picks | ＋ | List | Stats', tabs.join(','));
await page.locator('[data-tab=picks]').click();
await page.waitForSelector('.pick');
check(await page.locator('#pk-col').inputValue() === 'regular' && (await page.locator('.cook-with').count()) === 0, 'Cook from: Regular by default; protein chips gone');
check(await page.locator('#ai-go').isVisible() && /Make my recipes/.test(await page.locator('#ai-go').innerText()), 'big "Make my recipes" magic button on top');
let cards = await page.locator('.pick').allInnerTexts();
const flat = c => c.replace(/\n/g, ' ');
check(cards.length === 4 && /8 recipes match/.test(await page.locator('.book-h').innerText()), '4 cards per set; "7 recipes match"', cards.map(flat).join(' | '));
check(/Beef Lasagne[\s\S]*✓ Main: Beef mince[\s\S]*Have 5 of 5[\s\S]*Uses 1 expiring/i.test(cards[0]), 'first: Beef Lasagne, "✓ Main: Beef mince", Have 5 of 5 (Pasta covers lasagne sheets), rescue badge', flat(cards[0]));
check(/MEXICAN & AMERICAN[\s\S]*Beef Tacos[\s\S]*✓ Main: Beef mince/i.test(cards[1]) && /Egg Fried Rice[\s\S]*✓ Main: Eggs[\s\S]*Have 4 of 5/i.test(cards[2]), 'then Tacos and Egg Fried Rice with ✓ Main', `${flat(cards[1])} | ${flat(cards[2])}`);
check(/Spaghetti Bolognese[\s\S]*✓ Main/i.test(cards[3]) && cards.every(c => /✓ Main/.test(c) && !/Not a good match/.test(c)), 'set 1 is all main ingredient + good match', flat(cards[3]));
check((await page.locator('.page').innerText()).indexOf('these come first') < 0, 'no explanation note under the recipes');
// Cuisine chips: pick Italian → only Italian; All → back.
check(await page.locator('.cuisine-chips .chip.on').innerText() === 'All' && (await page.locator('.cuisine-chips .chip').count()) === 9, 'cuisine chips: All + 8 groups, All by default');
await page.locator('[data-cuisine="italian"]').click();
await page.waitForSelector('[data-cuisine="italian"].on');
cards = await page.locator('.pick').allInnerTexts();
check(cards.length >= 1 && cards.every(c => /^ITALIAN/.test(c)), 'Italian chosen: only Italian recipes', cards.map(flat).join(' | '));
m = await readDb();
check(JSON.stringify(m.kv.find(k => k.key === 'settings')?.value?.cuisines) === '["italian"]', 'cuisine choice remembered');
await page.locator('[data-cuisine="chinese"]').click();
await page.waitForSelector('[data-cuisine="chinese"].on');
cards = await page.locator('.pick').allInnerTexts();
check(cards.some(c => /^CHINESE/.test(c)) && cards.every(c => /^(ITALIAN|CHINESE)/.test(c)), 'Italian + Chinese: both, nothing else', cards.map(flat).join(' | '));
await shot('2c-cuisines');
await page.locator('[data-cuisine=""]').click();
await page.waitForSelector('[data-cuisine=""].on');
cards = await page.locator('.pick').allInnerTexts();
check(!cards.some(c => /Karahi/.test(c)), 'without the main ingredient under 60% (karahi, 2 of 7): hidden');
await shot('2-picks');
await page.locator('#pk-col').selectOption('all');
await page.waitForSelector('.pick:has-text("✓ Main: Chickpeas")');
check(/Chana Masala[\s\S]*✓ Main: Chickpeas[\s\S]*Have 5 of 5/.test(await page.locator('.pick', { hasText: 'Chana Masala' }).innerText()), 'Cook from All collections: Chana Masala with ✓ Main: Chickpeas, 5 of 5');
await page.locator('#pk-col').selectOption('regular');

// ---------- 4. Recipe detail ----------
await page.locator('.pick', { hasText: 'Egg Fried Rice' }).click();
await page.waitForSelector('#rc-add');
const ings = await page.locator('.recipe-ings li').evaluateAll(ls => ls.map(l => `${l.className}:${l.textContent.replace(/\s+/g, ' ').trim()}`));
check(ings.some(x => /^have:✓ ?Rice/.test(x)) && ings.some(x => /^need:○ ?Soy Sauce/.test(x)) && ings.some(x => /^basic:· ?Vegetable Oil/.test(x)), 'detail: ticks for what you have, basics greyed', ings.join(' | '));
check(/Add missing to list \(1\)/.test(await page.locator('#rc-add').innerText()), 'detail: "Add missing to list (1)"');
await page.locator('#rc-add').click(); await closed();
m = await readDb();
check(m.shopping.filter(s => s.name === 'Soy Sauce' && !s.done).length === 1, 'Soy Sauce added to the shopping list');

// ---------- 5. Sets: no daily cap; swipe or tap; order main+good → main+weaker → rest ----------
const swipe = dx => page.evaluate(dx => {
  const g = document.getElementById('pk-grid'); const r = g.getBoundingClientRect();
  const mk = x => new Touch({ identifier: 1, target: g, clientX: x, clientY: r.top + 40 });
  const x0 = r.left + r.width / 2;
  g.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(x0)], changedTouches: [mk(x0)], bubbles: true }));
  g.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(x0 + dx)], bubbles: true }));
}, dx);
check(await page.locator('#pk-shuffle').count() === 0 && /Set 1 of 2/.test(await page.locator('.sets').innerText()) && await page.locator('.sets .dots i').count() === 2, 'no "New set" button or daily cap: Set 1 of 2 with dots');
await swipe(-120);
await page.waitForSelector('.sets:has-text("Set 2 of 2")');
const set2 = await page.locator('.pick').allInnerTexts();
check(/Cottage Pie[\s\S]*✓ Main: Beef mince[\s\S]*Have 2 of 6[\s\S]*Not a good match/i.test(set2[2]), 'swipe left → set 2: main ingredient with a weaker match (Cottage Pie) after the good ones', set2.map(flat).join(' | '));
check(/Chana Masala[\s\S]*🛒 Buy Chickpeas[\s\S]*Have 3 of 5/i.test(set2[3]) && !/Not a good match/.test(set2[3]), 'then the rest at 60%+ last (Chana Masala, "🛒 Buy Chickpeas"; Emergency chickpeas not used)', flat(set2[3] ?? ''));
check(/That's all the recipes for what you have/.test(await page.locator('.page').innerText()), 'last set says that\'s all the recipes');
await shot('2b-set2');
await swipe(-120); await page.waitForTimeout(200);
check(/Set 2 of 2/.test(await page.locator('.sets').innerText()), 'swipe past the last set: stays (bounces)');
await swipe(120);
await page.waitForSelector('.sets:has-text("Set 1 of 2")');
check(/Beef Lasagne/.test(await page.locator('.pick').first().innerText()), 'swipe right → back to set 1, same recipes');
await page.locator('#pk-next').click(); await page.waitForSelector('.sets:has-text("Set 2 of 2")');
await page.locator('#pk-prev').click(); await page.waitForSelector('.sets:has-text("Set 1 of 2")');
pass('arrows still work');

// ---------- 6. Item page: Type picked automatically, change it, your own type, remembered ----------
await page.locator('[data-tab=items]').click(); await page.waitForSelector('#picks-open');
await openItem('WW Beef Mince');
check(/Beef mince/.test(await typeText()) && (await page.locator('#e-cats').count()) === 0 && (await page.locator('#e-tags').count()) === 0, 'item page: one Type field (no Category or Ingredient fields)', await typeText());
check(await page.locator('#e-col').isHidden() && await page.locator('#e-loc').isHidden(), 'collection and storage tucked under More');
await page.locator('#e-type').scrollIntoViewIfNeeded(); await shot('4-item-type');
await pickType('lamb', 'lamb-mince');
check(/Lamb mince/.test(await typeText()), 'changed Type shows');
await page.locator('#e-save').click(); await closed();
m = await readDb();
check(byName('WW Beef Mince 500g') && m.items.find(i => i.name === 'WW Beef Mince 500g').typeId === 'lamb-mince' && m.items.find(i => i.name === 'WW Beef Mince 500g').typeBy === 'user', 'user choice saved');
check(m.kv.find(k => k.key === 'typeFixes')?.value?.['beef mince'] === 'lamb-mince', 'choice remembered for this product');
await page.locator('#q').fill('');
await newItem('Coles Beef Mince 1kg');
check(/Lamb mince/.test(await typeText()), 'same product from another store gets the remembered Type');
await saveNoExpiry();
await newItem('Mission Wraps 8pk');
check(/Wraps & tortillas/.test(await typeText()) && /bakery|Bakery|Other/i.test(await typeText()), 'wraps → "Wraps & tortillas" automatically', await typeText());
await saveNoExpiry();
await newItem('Chickpeas & Kidney Beans 400g');
check(/Mixed beans/.test(await typeText()), 'mixed can → Mixed beans');
await saveNoExpiry();
await openItem('Brown Onions');
await page.locator('#e-name').fill('Red Capsicum'); await page.locator('#e-name').press('Tab');
check(/Capsicum/.test(await typeText()), 'renaming re-picks the Type (onions → capsicum)');
await page.locator('#e-save').click(); await closed();
// Your own type: not in the list → add it; then it's picked for that product by name.
await newItem("Za'atar 100g");
check(/Choose a type/.test(await typeText()), 'unknown product: "Choose a type"');
await page.locator('#e-type').click();
await page.locator('#ts-q').fill('Zaatar');
check(/No type called/.test(await page.locator('#ts-list').innerText()), 'type search: nothing found offers a new type');
await page.locator('#ts-new').click();
await page.waitForSelector('#nt-name');
await page.locator('#nt-group').selectOption('spices');
await page.locator('#nt-like').selectOption('dried-herbs');
await page.locator('#nt-save').click();
await page.waitForSelector('#nt-name', { state: 'detached' });
check(/Zaatar/.test(await typeText()), 'new type created and picked');
await saveNoExpiry();
await newItem('Zaatar Mix');
check(/Zaatar/.test(await typeText()), 'your own type is picked automatically next time');
await saveNoExpiry();
m = await readDb();
const custom = m.kv.find(k => k.key === 'customTypes')?.value ?? [];
check(custom.length === 1 && custom[0].name === 'Zaatar' && custom[0].group === 'spices' && custom[0].worksLike === 'dried-herbs', 'your type saved with its group and "works like"', JSON.stringify(custom));

// ---------- 7. Diet filters ----------
await page.locator('header [data-settings]').click();
await page.locator('[data-diet="halal"]').click();
await page.waitForTimeout(200);
m = await readDb();
check(JSON.stringify(m.kv.find(k => k.key === 'settings')?.value?.diets) === '["halal"]', 'Settings: Halal diet saved');
await page.locator('#s-key').fill('AIzaFAKEKEY'); await page.locator('#s-key').press('Tab');
await page.locator('[data-tab=picks]').click(); await page.waitForSelector('.pick');
check(/Diet: Halal/.test(await page.locator('.page').innerText()), 'Picks shows the diet in use');
const seen = [];
seen.push(...await page.locator('.pick .pick-name').allInnerTexts());
if (await page.locator('.sets:not(.ai-sets)').count()) {
  while (await page.locator('#pk-prev').isEnabled()) await page.locator('#pk-prev').click();
  while (await page.locator('#pk-next').isEnabled()) { await page.locator('#pk-next').click(); seen.push(...await page.locator('.pick .pick-name').allInnerTexts()); }
}
check(!seen.includes('Beef Ragu'), 'Halal: Beef Ragu (red wine) is not shown', seen.join(', '));

// ---------- 8. AI Chef (its own neon pop-up) ----------
const aiSheet = '.sheet-wrap.open .sheet.neon';
const openAi = async () => { await page.locator('#ai-go').click(); await page.waitForSelector(`${aiSheet} #ai-more`); };
const closeAi = async () => { await page.locator(`${aiSheet} .sheet-back`).click(); await closed(); };
check(/3 of 3 left today · shared across all collections/.test(await page.locator('.ai-left').innerText()) && /Make my recipes/.test(await page.locator('#ai-go').innerText()), 'Picks shows only the magic button and the shared taps');
await page.locator('#ai-go').click();
await page.waitForSelector(`${aiSheet} .ai-card`);
check(/AI Chef · Regular/.test(await page.locator(`${aiSheet} .sheet-title`).innerText()), 'AI recipes open in their own neon pop-up');
let aiCards = await page.locator(`${aiSheet} .ai-card`).allInnerTexts();
check(aiCards.length === 2, 'AI Chef: 2 meals (the pork one is dropped by the Halal filter)', aiCards.map(flat).join(' | '));
check(/Keema Matar[\s\S]*✓ Main: lamb mince[\s\S]*Buy: onion \+ garam masala/i.test(aiCards[0]), 'AI card: ✓ main ingredient, what to buy; meals built on what you have come first', flat(aiCards[0]));
check(/Spaghetti Bolognese[\s\S]*🛒 Buy beef mince/i.test(aiCards[1]), 'AI card: the app checks the pantry itself (beef mince not in stock → buy)', flat(aiCards[1]));
check(await page.locator(`${aiSheet} .ai-card .ai-illu`).count() === 2 && await page.locator(`${aiSheet} .ai-card img`).count() === 0, 'AI meals use emoji cards, no photos');
check(/2 of 3 left today/.test(await page.locator(`${aiSheet} .ai-left`).innerText()), 'AI Chef: 2 of 3 left today');
const sent = aiPrompts[0] ?? '';
check(/Suggest 4 different/.test(sent) && /Lamb mince \(use soon\)/.test(sent) && /Must be: Halal/.test(sent) && !/Chickpeas/.test(sent) && !/WW|7\.5|\$/.test(sent), 'AI asked for up to 4, Types from Regular only (no names, prices, emergency stock), expiring first, diet', sent.slice(0, 200));
// Fewer than 6 back: that's all the good ideas for these groceries; Make more is off (no tap wasted).
check(/Only 2 good ideas from what you have in Regular/.test(await page.locator(aiSheet).innerText()), 'fewer than 6: says only 2 good ideas from what you have');
check(await page.locator('#ai-more').isDisabled() && /That's all the good ideas for what's in Regular right now/.test(await page.locator('#ai-more').innerText()), '"Make more" off until the groceries change');
check(await page.locator('.page .pick').count() > 0 && await page.locator('.page .ai-card').count() === 0, 'the recipe book stays on Picks, separate from AI');
await shot('3-ai-chef');
await page.locator(`${aiSheet} .ai-card`, { hasText: 'Keema' }).click();
await page.waitForSelector('#ai-add');
check(/Swaps[\s\S]*curry powder/.test(await page.locator('.sheet-wrap.open:last-of-type').innerText()), 'AI recipe shows swaps');
await page.locator('#ai-add').click();
await page.waitForSelector('#ai-add', { state: 'detached' });
m = await readDb();
check(m.shopping.some(s => s.name === 'garam masala'), 'AI recipe: missing item added to the shopping list');
await closeAi();
check(/See your AI recipes \(2\)/.test(await page.locator('#ai-go').innerText()), 'closed: the button now says "See your AI recipes (2)"');

// Changing collection: that collection's button; Regular's meals come back for free.
await page.locator('#pk-col').selectOption('col-emerg');
await page.waitForSelector('#ai-go');
check(/Not enough ingredients in Emergency/.test(await page.locator('#ai-go').innerText()) && await page.locator('#ai-go').isDisabled(), 'Emergency (2 types): "not enough ingredients", no tap used');
await page.locator('#pk-col').selectOption('regular');

// New groceries → Make more is back on. Broken AI text: readable meals are kept; nothing breaks.
await page.locator('[data-tab=items]').click();
await newItem('Red Lentils 1kg'); await saveNoExpiry();
await page.locator('[data-tab=picks]').click();
await openAi();
check(await page.locator('#ai-more').isEnabled() && aiPrompts.length === 1, 'new Type in Regular: "Make more" is on again; opening saved meals made no AI call');
aiMode = 'broken';
await page.locator('#ai-more').click();
await page.waitForSelector(`${aiSheet} .ai-h:has-text("New")`);
const heads = await page.locator(`${aiSheet} .ai-h`).allInnerTexts();
check(heads.join('|') === '✨ New|Earlier' && await page.locator(`${aiSheet} .ai-card`).count() === 4 && await page.locator(`${aiSheet} .ai-sets`).count() === 0, 'one list, newest first ("New", then "Earlier"), no pages', heads.join('|'));
check(await page.locator('.oops').count() === 0 && /1 of 3 left today/.test(await page.locator(`${aiSheet} .ai-left`).innerText()), 'broken AI answer (stray 而): meals salvaged, no error; 1 of 3 left');
await closeAi();
check(/See your AI recipes \(4\)/.test(await page.locator('#ai-go').innerText()), 'button shows the total: "See your AI recipes (4)"');

// Last tap: confirm first. Garbage answer: one quiet retry, then a friendly message; the tap is not used.
await page.locator('[data-tab=items]').click();
await newItem('Paneer 200g'); await saveNoExpiry();
await page.locator('[data-tab=picks]').click();
await openAi();
aiMode = 'garbage';
const callsNow = aiPrompts.length;
await page.locator('#ai-more').click();
await page.waitForSelector('#ai-last');
check(/last AI try today[\s\S]*Regular/i.test(await page.locator('.sheet-wrap.open', { has: page.locator('#ai-last') }).innerText()), 'last tap: "This is your last AI try today. Use it for Regular?"');
await shot('5-last-try');
await page.locator('.sheet-wrap.open', { has: page.locator('#ai-last') }).locator('[data-close]').first().click();
await page.waitForSelector('#ai-last', { state: 'detached' });
check(aiPrompts.length === callsNow, '"Not now": no AI call made');
await page.locator('#ai-more').click();
await page.locator('#ai-last').click();
await page.waitForFunction(() => /Something went wrong/.test(document.querySelector('.sheet.neon')?.textContent ?? ''), null, { timeout: 10000 });
check(aiPrompts.length === callsNow + 2, 'garbage answer: retried once quietly', String(aiPrompts.length - callsNow));
check(/1 of 3 left today/.test(await page.locator(`${aiSheet} .ai-left`).innerText()) && /didn't use a try/.test(await page.locator(aiSheet).innerText()), 'failed AI run says "Something went wrong" and does not use the tap');
// Free AI limit reached: clear message, no retry, the tap is not used.
aiMode = 'limit';
const callsLimit = aiPrompts.length;
await page.locator('#ai-more').click();
await page.locator('#ai-last').click();
await page.waitForFunction(() => /free AI limit is used up/.test(document.querySelector('.sheet.neon')?.textContent ?? ''), null, { timeout: 10000 });
const limitText = await page.locator(aiSheet).innerText();
check(/Your free AI limit is used up for now\. It resets around \d{1,2}:\d{2}\s?[ap]m\. Your saved recipes still work/i.test(limitText) && /didn't use a try/.test(limitText), 'AI limit reached: "free AI limit is used up… resets around 7:00 pm", no try used', limitText.slice(0, 300));
check(aiPrompts.length === callsLimit + 1, 'AI limit reached: no pointless retry', String(aiPrompts.length - callsLimit));
await shot('7-ai-limit');
// A full 6: Make more stays available (until the day's tries run out).
aiMode = 'six';
await page.locator('#ai-more').click();
await page.locator('#ai-last').click();
await page.waitForFunction(() => document.querySelectorAll('.sheet.neon .ai-card').length >= 8, null, { timeout: 10000 });
check(!/Only \d good idea/.test(await page.locator(aiSheet).innerText()) && /No more today/.test(await page.locator('#ai-more').innerText()), '4 back: no "only" note; Make more stops only because the tries are used up');
await closeAi();
// Unknown item: no AI while typing the name; AI asked once, after saving.
await page.locator('[data-tab=items]').click();
const callsType = aiPrompts.length;
await newItem('Mystery Sauce XYZ');
await page.locator('#e-name').fill('Mystery Sauce XYZW'); await page.locator('#e-name').press('Tab'); await page.waitForTimeout(150);
check(aiPrompts.length === callsType && /AI will pick a type after you save/.test(await page.locator('#e-type-note').innerText()), 'typing an unknown name makes no AI calls');
await saveNoExpiry();
await page.waitForFunction(n => window.__aiCalls === undefined, null).catch(() => {});
await page.waitForTimeout(300);
check(aiPrompts.length === callsType + 1, 'one AI request after saving the unknown item', String(aiPrompts.length - callsType));
await page.locator('[data-tab=picks]').click();
// Testing helper: reset today's tries.
await page.locator('header [data-settings]').click();
await page.locator('#s-ai-reset').click();
await page.locator('[data-tab=picks]').click();
check(/3 of 3 left today/.test(await page.locator('.ai-left').innerText()), 'Settings → "Reset today\'s AI tries" gives 3 again (for testing)');
await openAi();
check(await page.locator('#ai-more').isEnabled(), 'after a full 4 and a reset, Make more is on');
await closeAi();
aiMode = 'ok';
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-tab=picks]').click();
check(/See your AI recipes \(8\)/.test(await page.locator('#ai-go').innerText()), 'AI meals kept after reopening (total 8)', await page.locator('#ai-go').innerText());

// Any unexpected error anywhere: friendly pop-up, app keeps working.
await page.evaluate(() => setTimeout(() => { throw new Error('test boom'); }));
await page.waitForSelector('.oops');
check(/Something went wrong\.[\s\S]*Please try again/.test(await page.locator('.oops').innerText()), 'unexpected error: "Something went wrong. Please try again." pop-up');
await shot('6-oops');
await page.locator('#oops-ok').click();
check(await page.locator('.oops').count() === 0 && await page.locator('[data-tab=items]').isEnabled(), 'pop-up closes and the app keeps working');
errors.splice(0, errors.length, ...errors.filter(e => !/test boom/.test(e)));

// ---------- 8c. ❤️ Saved recipes; AI ideas stay until new ones are made on another day ----------
const favs = async () => (await readDb()).kv.find(r => r.key === 'favourites')?.value ?? [];
await openAi();
check(/Ideas stay until you make new ones on another day\. Tap ♡ to keep one forever/.test(await page.locator(`${aiSheet} .ai-info`).innerText()), 'AI Chef says ideas stay until new ones are made another day, ♡ keeps one');
check(await page.locator(`${aiSheet} .card-wrap .heart`).count() === await page.locator(`${aiSheet} .ai-card`).count(), 'every AI card has a ♡');
const keemaWrap = page.locator(`${aiSheet} .card-wrap`, { hasText: 'Keema Matar' }).first();
await keemaWrap.locator('.heart').click();
await page.waitForSelector('.toast:has-text("Saved to ❤️ Saved")');
let fv = await favs();
check(fv.length === 1 && fv[0].kind === 'ai' && fv[0].ai.name === 'Keema Matar' && fv[0].ai.steps.length > 0, 'tap ♡ on an AI idea: saved with the whole recipe', JSON.stringify(fv.map(f => f.id)));
check(await keemaWrap.locator('.heart').innerText() === '❤️' && await page.locator('.sheet-wrap.open').count() === 1, '♡ turns ❤️ and doesn\'t open the recipe');
await page.locator(`${aiSheet} .ai-card`, { hasText: 'Spaghetti Bolognese' }).first().click();
await page.waitForSelector('#fav-toggle');
check(/♡ Save recipe[\s\S]*Not saved · clears when you make new ideas on another day/.test(await page.locator('.sheet-wrap.open:last-of-type .fav-row').innerText()), 'unsaved AI recipe page: "Not saved · clears when you make new ideas on another day"');
await page.locator('.sheet-wrap.open:last-of-type .sheet-back').click(); await page.waitForFunction(() => document.querySelectorAll('.sheet-wrap.open').length === 1);
await page.locator(`${aiSheet} .ai-card`, { hasText: 'Keema Matar' }).first().click();
await page.waitForSelector('#fav-toggle');
check(/❤️ Saved[\s\S]*Kept in ❤️ Saved until you remove it/.test(await page.locator('.sheet-wrap.open:last-of-type .fav-row').innerText()), 'saved AI recipe page: "❤️ Saved · kept until you remove it"');
await page.locator('.sheet-wrap.open:last-of-type .sheet-back').click(); await page.waitForFunction(() => document.querySelectorAll('.sheet-wrap.open').length === 1);
await closeAi();
// Recipe book: ♡ on the card and on the recipe page.
check(await page.locator('#pk-grid .card-wrap .heart').count() === await page.locator('#pk-grid .pick').count(), 'every recipe book card has a ♡');
const bookName = (await page.locator('#pk-grid .pick .pick-name').first().innerText()).trim();
await page.locator('#pk-grid .card-wrap .heart').first().click();
await page.waitForFunction(() => /Saved \(2\)/.test(document.querySelector('#pk-saved')?.textContent ?? ''));
fv = await favs();
check(fv.length === 2 && fv[1].kind === 'book' && fv[1].meal.name === bookName && fv[1].meal.ingredients.length > 0, 'tap ♡ on a recipe book card: saved with the recipe', bookName);
check(await page.locator('.sheet-wrap.open').count() === 0, '♡ on a book card doesn\'t open the recipe');
// One Saved list for both.
await page.locator('#pk-saved').click();
await page.waitForSelector('[data-open]');
const savedNames = await page.locator('.sheet-wrap.open [data-open] .pick-name').allInnerTexts();
check(savedNames.join('|') === `${bookName}|Keema Matar`, '❤️ Saved lists AI and recipe book recipes together, newest first', savedNames.join('|'));
await shot('8-saved');
await page.locator('.sheet-wrap.open [data-open]', { hasText: bookName }).click();
await page.waitForSelector('#rc-add');
check(/❤️ Saved/.test(await page.locator('.sheet-wrap.open:last-of-type .fav-row').innerText()), 'saved book recipe opens with its ingredients and ❤️ Saved');
await page.locator('.sheet-wrap.open:last-of-type .sheet-back').click(); await page.waitForFunction(() => document.querySelectorAll('.sheet-wrap.open').length === 1);
await page.locator('.sheet-wrap.open .sheet-back').click(); await closed();

// Next day: yesterday's ideas are still there; the first tap asks before clearing the unsaved ones.
const isoDay = off => page.evaluate(off => { const d = new Date(); d.setDate(d.getDate() + off); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, off);
const yday = await isoDay(-1);
await page.evaluate(yday => new Promise(res => {
  const r = indexedDB.open('pantry');
  r.onsuccess = () => {
    const tx = r.result.transaction('kv', 'readwrite'); const st = tx.objectStore('kv'); const q = st.get('aiChef');
    q.onsuccess = () => { const v = q.result.value; v.date = yday; v.uses = 3; for (const c of Object.values(v.byCol)) c.day = yday; st.put({ key: 'aiChef', value: v }); };
    tx.oncomplete = () => { r.result.close(); res(); };
  };
}), yday);
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-tab=picks]').click();
const goText = await page.locator('#ai-go').innerText();
check(/See your AI recipes \(8\)/.test(goText) && /From \w{3},? \d{1,2} \w{3}/.test(goText) && /3 of 3 left today/.test(await page.locator('.ai-left').innerText()), 'next day: yesterday\'s 8 ideas still there ("From <date>"), 3 new tries', flat(goText));
await openAi();
check(/^From /.test(await page.locator(`${aiSheet} .ai-h`).first().innerText()) && /Make today’s recipes/.test(await page.locator('#ai-more').innerText()) && await page.locator('#ai-more').isEnabled(), 'AI Chef shows "From <date>" and "Make today’s recipes"');
const callsDay = aiPrompts.length;
await page.locator('#ai-more').click();
await page.waitForSelector('#ai-clear');
const warnText = await page.locator('.sheet-wrap.open', { has: page.locator('#ai-clear') }).innerText();
check(/Make today’s ideas\?[\s\S]*clears 7 ideas from[\s\S]*that you haven't saved[\s\S]*Tap ♡ on any you want to keep/.test(warnText), 'first tap of the day: "This clears 7 ideas from <date> that you haven\'t saved. Tap ♡…"', flat(warnText));
await shot('9-new-day');
await page.locator('#ai-review').click();
await page.waitForSelector('#ai-clear', { state: 'detached' });
check(aiPrompts.length === callsDay && await page.locator(`${aiSheet} .ai-card`).count() === 8, '"Review & save first": nothing cleared, no AI call');
await page.locator('#ai-more').click();
await page.locator('#ai-clear').click();
await page.waitForFunction(() => !document.querySelector('.sheet.neon .ai-loading') && !/^From/.test(document.querySelector('.sheet.neon .ai-h')?.textContent ?? 'x'), null, { timeout: 10000 });
const sentDay = aiPrompts.at(-1) ?? '';
check(aiPrompts.length === callsDay + 1 && /Do not repeat: Keema Matar\./.test(sentDay), 'cleared & made new: saved recipes are not repeated; cleared ideas aren\'t sent', (sentDay.match(/Do not repeat:[^\n]*/) ?? [''])[0]);
check(await page.locator(`${aiSheet} .ai-card`).count() === 2 && await page.locator(`${aiSheet} .ai-h`).count() === 0, 'yesterday\'s unsaved ideas are gone; only today\'s are shown');
check(await page.locator('.toast:has-text("Earlier ideas cleared. Your 2 saved recipes are in ❤️ Saved.")').count() === 1, 'message: "Earlier ideas cleared. Your 2 saved recipes are in ❤️ Saved."');
m = await readDb();
const ai = m.kv.find(r => r.key === 'aiChef').value;
check(ai.byCol.regular.day === await isoDay(0) && ai.byCol.regular.sets.length === 1 && ai.uses === 1, 'saved: today\'s ideas only, 1 try used');
check((await favs()).length === 2, 'saved recipes kept');
await closeAi();
// More taps the same day don't ask again.
await page.locator('[data-tab=items]').click();
await newItem('Tofu 300g'); await saveNoExpiry();
await page.locator('[data-tab=picks]').click();
await openAi();
await page.locator('#ai-more').click();
await page.waitForFunction(() => document.querySelectorAll('.sheet.neon .ai-card').length >= 4, null, { timeout: 10000 });
check(await page.locator('#ai-clear').count() === 0 && /✨ New/.test(await page.locator(`${aiSheet} .ai-h`).first().innerText()), 'second tap the same day: no question, ideas are added');
await closeAi();
// Un-save from the Saved list.
await page.locator('#pk-saved').click(); await page.waitForSelector('[data-open]');
await page.locator('.sheet-wrap.open .card-wrap', { hasText: bookName }).locator('.heart').click();
await page.waitForFunction(() => document.querySelectorAll('.sheet-wrap.open [data-open]').length === 1);
check((await favs()).length === 1, 'tap ❤️ in Saved: removed');
await page.locator('.sheet-wrap.open .sheet-back').click(); await closed();
check(/❤️ Saved \(1\)/.test(await page.locator('#pk-saved').innerText()), 'Saved button count updates');

// ---------- 8b. An empty saved recipe list (old key bug) is loaded again ----------
await page.evaluate(() => new Promise(res => { const r = indexedDB.open('pantry'); r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put({ key: 'recipes', value: { fetchedAt: Date.now(), meals: [] } }); t.oncomplete = () => { r.result.close(); res(); }; }; }));
const before8b = apiUrls.length;
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-tab=picks]').click();
await page.waitForSelector('.pick');
check(apiUrls.length > before8b, 'empty saved recipes are loaded again (not kept for a week)');

// ---------- 9. Offline recipe book, receipt tip, empty pantry ----------
apiUp = false;
const callsBefore = apiUrls.length;
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-tab=picks]').click();
await page.waitForSelector('.pick');
check(apiUrls.length === callsBefore, 'recipe book works from the phone without calling TheMealDB');
apiUp = true;
await page.goto(BASE + '?shot=receipt-parts', { waitUntil: 'networkidle' });
await page.waitForSelector('.receipt-tip');
check(/Long receipt\? Take 2–3 close-ups/.test(await page.locator('.receipt-tip').innerText()), 'receipt screen shows the photo tip');
await wipe();
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.page');
check((await page.locator('#picks-open').count()) === 0, 'empty pantry: no banner');

check(!errors.length, 'no page errors', errors.join(' | '));
await browser.close();
if (!process.exitCode) console.log('All Pantry Picks checks passed');
