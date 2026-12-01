/**
 * Playwright check for ingredient mapping (DB v5 → v6 migration, item page, remembered fixes) and Pantry Picks
 * (home banner, 4 region cards, 60% rule, rescue badge, recipe detail, shuffle limit, offline cache, key in Settings).
 * TheMealDB is faked, so no network is needed.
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
  meal('103', 'Greek Salad', 'Greek', [['Tomatoes', '4'], ['Cucumber', '1'], ['Feta', '200g'], ['Olives', '50g'], ['Red Onions', '1']], 'Side'),
  meal('104', 'Egg Fried Rice', 'Chinese', [['Rice', '2 cups'], ['Eggs', '2'], ['Peas', '1 cup'], ['Spring Onions', '3'], ['Soy Sauce', '2 tbsp'], ['Vegetable Oil', '1 tbsp']], 'Vegetarian'),
  meal('105', 'Chicken Karahi', 'Pakistani', [['Chicken', '1kg'], ['Tomatoes', '4'], ['Ginger', '1 tbsp'], ['Garlic', '1 tbsp'], ['Green Chilli', '4'], ['Yoghurt', '1 cup'], ['Garam Masala', '1 tsp']], 'Chicken'),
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
const cats = ['meat', 'produce', 'pantry', 'dairy', 'snacks', 'canned', 'frozen', 'other'].map(id => ({ id, name: id, icon: '📦', preset: true }));
const openItem = async name => {
  await page.locator('#q').fill(name);
  await page.locator('[data-jump-item]', { hasText: name }).first().click();
  await page.waitForSelector('#e-ing');
};

// ---------- 0. DB v6 → v7: the single ingredient becomes a list; user choices and fixes kept ----------
await wipe();
await makeOldDb(6, {
  categories: cats, collections: [{ id: 'regular', name: 'Regular', builtin: true, createdAt: 0 }], kv: [{ key: 'catsSeeded', value: true }, { key: 'ingredientFixes', value: { 'beef mince': 'lamb mince' } }],
  items: [item('Mince', { categoryId: 'meat', ingredient: 'lamb mince', ingredientBy: 'user', quantity: 2 }), item('Tim Tams', { ingredient: '', ingredientBy: 'auto' }), item('Never Mapped Chickpeas 400g')],
});
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.tile');
let m = await readDb();
const v6 = nm => m.items.find(i => i.name === nm);
check(m.version === 7, 'v6 database upgraded to v7', `got ${m.version}`);
check(JSON.stringify(v6('Mince')?.ingredients) === '["lamb mince"]' && v6('Mince').ingredientBy === 'user' && v6('Mince').quantity === 2 && !('ingredient' in v6('Mince')), 'v7: user choice kept as a list, other fields untouched');
check(JSON.stringify(v6('Tim Tams')?.ingredients) === '[]', 'v7: "not used for recipes" kept');
check(JSON.stringify(v6('Never Mapped Chickpeas 400g')?.ingredients) === '["chickpea"]', 'v7: unmapped items get mapped');

// ---------- 1. DB v5 → v7: existing items get their ingredients once, nothing lost ----------
n = 0;
await wipe();
const oldItems = [
  item('WW Beef Mince 500g', { categoryId: 'meat', expiry: day(1), price: 7.5, boughtOn: day(-2) }),
  item('Brown Onions 1kg', { categoryId: 'produce' }), item('Garlic', { categoryId: 'produce' }),
  item('Diced Tomatoes 400g', { categoryId: 'canned', quantity: 3 }), item('Spaghetti 500g', { categoryId: 'pantry' }),
  item('Free Range Eggs 12pk', { categoryId: 'dairy' }), item('Jasmine Rice 5kg', { categoryId: 'pantry' }),
  item('Frozen Peas 1kg', { categoryId: 'frozen' }), item('Spring Onions', { categoryId: 'produce' }),
  item('Tim Tams', { categoryId: 'snacks' }), item('Old Milk', { categoryId: 'dairy', status: 'used', finishedAt: 5000 }),
];
await makeOldDb(5, {
  categories: cats, collections: [{ id: 'regular', name: 'Regular', builtin: true, createdAt: 0 }],
  items: oldItems,
  purchases: [{ id: 'p1', itemId: 'i1', name: 'WW Beef Mince 500g', categoryId: 'meat', collectionId: 'regular', unitPrice: 7.5, quantity: 1, total: 7.5, at: 9000, boughtAt: 8000 }],
  kv: [{ key: 'catsSeeded', value: true }],
});
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.tile');
m = await readDb();
check(m.version === 7, 'v5 database upgraded to v7', `got ${m.version}`);
check(m.items.length === oldItems.length && m.purchases.length === 1, 'no items or spend lost', `${m.items.length} items`);
const byName = nm => m.items.find(i => i.name === nm);
const ingOf = nm => JSON.stringify(byName(nm)?.ingredients);
check(ingOf('WW Beef Mince 500g') === '["minced beef"]', 'migration: WW Beef Mince 500g → minced beef', ingOf('WW Beef Mince 500g'));
check(ingOf('Tim Tams') === '[]', 'migration: Tim Tams marked not used for recipes');
check(ingOf('Diced Tomatoes 400g') === '["chopped tomato"]' && byName('Diced Tomatoes 400g')?.quantity === 3, 'migration: other fields untouched');
const before = oldItems.find(i => i.name === 'WW Beef Mince 500g');
const after = byName('WW Beef Mince 500g');
check(Object.keys(before).every(k => JSON.stringify(before[k]) === JSON.stringify(after[k])), 'migration only adds the ingredient fields');

// ---------- 2. Home banner ----------
await page.waitForSelector('#picks-open');
await page.waitForFunction(() => /\d+ ideas? from what you have/.test(document.querySelector('#picks-open')?.textContent ?? ''), null, { timeout: 10000 });
const banner = await page.locator('#picks-open').innerText();
check(/What to cook today\?/.test(banner) && /2 ideas from what you have · 1 expiring soon/.test(banner), 'banner: "2 ideas from what you have · 1 expiring soon"', banner.replace(/\n/g, ' '));
check(apiUrls.length === 26 && apiUrls[0].includes('/api/json/v1/1/search.php?f=a'), 'recipes loaded once with the free test key', `${apiUrls.length} calls, ${apiUrls[0]}`);
const order = await page.evaluate(() => [...document.querySelector('.page').children].map(e => e.id || e.className).join(','));
check(order.indexOf('picks-banner') < order.indexOf('row-between'), 'banner sits above the toolbar');
await shot('1-home-banner');

// ---------- 3. Tab bar and Pantry Picks page ----------
const tabs = await page.locator('.tabbar > *').evaluateAll(els => els.map(e => e.dataset.tab || e.id));
check(JSON.stringify(tabs) === JSON.stringify(['items', 'picks', 'fab', 'shopping', 'stats']), 'tab bar: Items | Picks | ＋ | List | Stats', tabs.join(','));
check((await page.locator('header [data-settings]').count()) === 1, 'Settings is the ⚙️ in the top corner');
await page.locator('[data-tab=picks]').click();
await page.waitForSelector('.pick');
let cards = await page.locator('.pick').allInnerTexts();
check(cards.length === 4, 'one card per cuisine', cards.map(c => c.replace(/\n/g, ' ')).join(' | '));
check(/MEDITERRANEAN[\s\S]*Spaghetti Bolognese[\s\S]*Have 5 of 5[\s\S]*Uses 1 expiring/i.test(cards[0]), 'Mediterranean card: Spaghetti Bolognese, Have 5 of 5, rescue badge', cards[0]);
check(/AUSSIE[\s\S]*Cottage Pie[\s\S]*Not a good match/i.test(cards[1]), 'Aussie: nothing good, so the closest is shown and marked "Not a good match"', cards[1]);
check(/ASIAN[\s\S]*Egg Fried Rice[\s\S]*Have 4 of 5/i.test(cards[3]) && !/Not a good match/.test(cards[3]), 'Asian card: Egg Fried Rice, Have 4 of 5 (80%)', cards[3]);
check(!cards.some(c => /Greek Salad|Tacos|Hummus/.test(c)), 'sides, starters (hummus) and other cuisines are not shown');
const chips = await page.locator('.cook-with .chip').allInnerTexts();
check(JSON.stringify(chips) === JSON.stringify(['All', 'Egg', 'Minced Beef', 'Pea']), 'Cook with chips: your main ingredients', chips.join(','));
await page.locator('.cook-with .chip', { hasText: 'Egg' }).click();
cards = await page.locator('.pick').allInnerTexts();
check(cards.length >= 1 && cards.every(c => /Egg Fried Rice/.test(c)), 'Cook with Egg: only meals that use eggs', cards.join(' | '));
await page.locator('.cook-with .chip', { hasText: 'All' }).click();
check(await page.locator('.pick img').first().getAttribute('src') === 'https://www.themealdb.com/images/media/meals/101.jpg', 'card has the recipe photo');
await shot('2-picks');

// ---------- 4. Recipe detail ----------
await page.locator('.pick', { hasText: 'Egg Fried Rice' }).click();
await page.waitForSelector('#rc-add');
const ings = await page.locator('.recipe-ings li').evaluateAll(ls => ls.map(l => `${l.className}:${l.textContent.replace(/\s+/g, ' ').trim()}`));
check(ings.some(x => /^have:✓ ?Rice/.test(x)) && ings.some(x => /^need:○ ?Soy Sauce/.test(x)) && ings.some(x => /^basic:· ?Vegetable Oil/.test(x)), 'detail: ticks for what you have, basics greyed', ings.join(' | '));
check((await page.locator('.recipe-steps li').count()) === 2, 'detail: steps listed');
check(/Add missing to list \(1\)/.test(await page.locator('#rc-add').innerText()), 'detail: "Add missing to list (1)"');
await shot('3-recipe');
await page.locator('#rc-add').click(); await closed();
m = await readDb();
check(m.shopping.filter(s => s.name === 'Soy Sauce' && !s.done).length === 1, 'Soy Sauce added to the shopping list');
await page.locator('.pick', { hasText: 'Egg Fried Rice' }).click(); await page.waitForSelector('#rc-add');
await page.locator('#rc-add').click(); await closed();
m = await readDb();
check(m.shopping.filter(s => s.name === 'Soy Sauce').length === 1, 'adding again makes no duplicate');
await page.locator('.pick', { hasText: 'Spaghetti Bolognese' }).click(); await page.waitForSelector('#rc-add');
check(await page.locator('#rc-add').isDisabled() && /You have everything/.test(await page.locator('#rc-add').innerText()), 'nothing missing: button says "You have everything"');
await page.locator('.sheet-wrap.open [data-close]').first().click(); await closed();

// ---------- 5. Sets: up to 4 a day, back and forth, kept after reload ----------
check(/New set · 3 left/.test(await page.locator('#pk-shuffle').innerText()) && /Set 1 of 1/.test(await page.locator('.sets').innerText()), 'sets: Set 1 of 1, 3 new sets left today');
await page.locator('#pk-shuffle').click(); await page.waitForSelector('.sets:has-text("Set 2 of 2")');
cards = await page.locator('.pick').allInnerTexts();
check(/Beef Lasagne/.test(cards[0]), 'new set moves Mediterranean to its next option', cards[0]);
await shot('2b-set2');
await page.locator('#pk-prev').click(); await page.waitForSelector('.sets:has-text("Set 1 of 2")');
check(/Spaghetti Bolognese/.test(await page.locator('.pick').first().innerText()), 'back to set 1: the old picks are still there');
await page.locator('#pk-next').click(); await page.waitForSelector('.sets:has-text("Set 2 of 2")');
check(/Beef Lasagne/.test(await page.locator('.pick').first().innerText()), 'forward to set 2 again');
await page.locator('#pk-shuffle').click(); await page.waitForSelector('.sets:has-text("Set 3 of 3")');
await page.locator('#pk-shuffle').click(); await page.waitForSelector('.sets:has-text("Set 4 of 4")');
check(await page.locator('#pk-shuffle').isDisabled() && /No more today/.test(await page.locator('#pk-shuffle').innerText()), 'after 4 sets no more new ones today');
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-tab=picks]').click(); await page.waitForSelector('#pk-shuffle');
check(await page.locator('#pk-shuffle').isDisabled() && /Set 4 of 4/.test(await page.locator('.sets').innerText()), 'sets and the daily cap kept after reopening the app');
await page.locator('#pk-prev').click(); await page.waitForSelector('.sets:has-text("Set 3 of 4")');
await page.locator('[data-tab=items]').click(); await page.waitForSelector('#picks-open');

// ---------- 6. Item page: ingredient tags, filled in automatically, user choice remembered, rename re-maps ----------
const tagsNow = () => page.locator('#e-tags .tag').evaluateAll(ts => ts.map(t => t.firstChild.textContent.trim()));
await openItem('WW Beef Mince');
check(JSON.stringify(await tagsNow()) === '["minced beef"]', 'item page shows the ingredient as a tag');
await page.locator('#e-tags [data-untag="0"]').click();
await page.locator('#e-ing').fill('lamb mince'); await page.locator('#e-ing').press('Enter');
await page.locator('#e-ing').fill('beef'); await page.locator('#e-ing').press('Enter');
check(JSON.stringify(await tagsNow()) === '["lamb mince","beef"]', 'remove a tag with ✕, add tags with Enter');
await page.locator('#e-ing').scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
await shot('4-item-ingredient');
await page.locator('#e-tags [data-untag="1"]').click();
await page.locator('#e-save').click(); await closed();
m = await readDb();
const beef = m.items.find(i => i.name === 'WW Beef Mince 500g');
check(JSON.stringify(beef.ingredients) === '["lamb mince"]' && beef.ingredientBy === 'user', 'user choice saved on the item');
check(JSON.stringify(m.kv.find(k => k.key === 'ingredientFixes')?.value?.['beef mince']) === '["lamb mince"]', 'choice remembered for next time');
await page.locator('#q').fill('');
await page.locator('#fab').click(); await page.locator('[data-a=manual]').click();
await page.waitForSelector('#e-name');
await page.locator('#e-name').fill('Coles Beef Mince 1kg'); await page.locator('#e-name').press('Tab');
check(JSON.stringify(await tagsNow()) === '["lamb mince"]', 'same product from another store is filled in with the remembered choice');
await page.locator('#e-noexp').check();
await page.locator('#e-save').click(); await closed();
await page.locator('#fab').click(); await page.locator('[data-a=manual]').click();
await page.waitForSelector('#e-name');
await page.locator('#e-name').fill('Chickpeas & Kidney Beans 400g'); await page.locator('#e-name').press('Tab');
check(JSON.stringify(await tagsNow()) === '["chickpea","kidney bean"]', 'mixed can filled in automatically with both tags');
await page.locator('#e-noexp').check();
await page.locator('#e-save').click(); await closed();
await openItem('Brown Onions');
await page.locator('#e-name').fill('Red Capsicum'); await page.locator('#e-name').press('Tab');
check(JSON.stringify(await tagsNow()) === '["bell pepper"]', 'renaming updates the tags (capsicum → bell pepper)');
await page.locator('#e-save').click(); await closed();
await openItem('Tim Tams');
check((await tagsNow()).length === 0 && /Not used for recipes/.test(await page.locator('#e-tags').innerText()), 'unmatched item shows "Not used for recipes"');
await page.locator('.sheet-wrap.open .sheet-back').click(); await closed();
m = await readDb();
check(JSON.stringify(m.items.find(i => i.name === 'Red Capsicum')?.ingredients) === '["bell pepper"]', 'renamed item saved with its new ingredient');
check(JSON.stringify(m.items.find(i => i.name === 'Chickpeas & Kidney Beans 400g')?.ingredients) === '["chickpea","kidney bean"]', 'mixed can saved with both');

// ---------- 7. Offline: recipes come from the phone ----------
apiUp = false;
const callsBefore = apiUrls.length;
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-tab=picks]').click();
await page.waitForSelector('.pick');
check((await page.locator('.pick').count()) >= 1 && apiUrls.length === callsBefore, 'picks show from the saved recipes without calling TheMealDB');
apiUp = true;

// ---------- 8. Key in Settings ----------
await page.locator('[data-settings]').click();
await page.locator('#s-mealdb').fill('supporter123'); await page.locator('#s-mealdb').press('Tab');
await page.waitForTimeout(800);
check(apiUrls.some(u => u.includes('/api/json/v1/supporter123/search.php')), 'supporter key from Settings is used for recipe calls');
m = await readDb();
check(m.kv.find(k => k.key === 'settings')?.value?.mealdbKey === 'supporter123', 'key saved on the phone');

// ---------- 9. Receipt tip and empty pantry ----------
await page.goto(BASE + '?shot=receipt-parts', { waitUntil: 'networkidle' });
await page.waitForSelector('.receipt-tip');
check(/Long receipt\? Take 2–3 close-ups \(top, middle, bottom\) for better results\./.test(await page.locator('.receipt-tip').innerText()), 'receipt screen shows the photo tip');
await shot('5-receipt-tip');

// ---------- 10. Nothing good anywhere: closest meals shown, marked "Not a good match" ----------
await wipe();
n = 100;
await makeOldDb(5, {
  categories: cats, collections: [{ id: 'regular', name: 'Regular', builtin: true, createdAt: 0 }], kv: [{ key: 'catsSeeded', value: true }],
  items: [item('Brown Onions', { categoryId: 'produce' }), item('Garlic', { categoryId: 'produce' }), item('Diced Tomatoes', { categoryId: 'canned' })],
});
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => /if you buy a few things/.test(document.querySelector('#picks-open')?.textContent ?? ''), null, { timeout: 10000 });
pass('banner: "1 idea if you buy a few things"');
await page.locator('#picks-open').click();
await page.waitForSelector('.pick');
const weakCard = await page.locator('.pick').first().innerText();
check(/MEDITERRANEAN[\s\S]*Beef Lasagne[\s\S]*Have 3 of 5[\s\S]*Not a good match/i.test(weakCard), 'closest meal shown with "Not a good match"', weakCard.replace(/\n/g, ' '));
await shot('6-not-good');
await page.locator('.pick').first().click(); await page.waitForSelector('#rc-add');
check(/Not a good match/.test(await page.locator('.sheet-wrap.open .warn-box').innerText()) && /Add missing to list \(2\)/.test(await page.locator('#rc-add').innerText()), 'detail says it is not a good match and offers what to buy');
await page.locator('.sheet-wrap.open [data-close]').first().click(); await closed();

await wipe();
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.page');
check((await page.locator('#picks-open').count()) === 0, 'empty pantry: no banner');

check(!errors.length, 'no page errors', errors.join(' | '));
await browser.close();
if (!process.exitCode) console.log('All Pantry Picks checks passed');
