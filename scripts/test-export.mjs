/**
 * Playwright check for Export (share / copy / save as PDF) on the Items screen and the shopping list.
 * Run against a local preview: BASE=http://127.0.0.1:4173/ node scripts/test-export.mjs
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
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
function fail(msg) { console.error('FAIL', msg); process.exitCode = 1; }
function pass(msg) { console.log('PASS', msg); }
const check = (ok, msg, detail = '') => ok ? pass(msg) : fail(`${msg}${detail ? ` (${detail})` : ''}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME || (existsSync('/opt/google/chrome/chrome') ? '/opt/google/chrome/chrome' : undefined), headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA, locale: 'en-AU', timezoneId: 'Australia/Sydney', serviceWorkers: 'block' });
// Record share / copy / print instead of opening the phone's sheets.
await ctx.addInitScript(() => {
  window.__exp = { shared: [], copied: [], printed: [] };
  window.__exp.denyNext = false;
  navigator.canShare = d => !!d;
  navigator.share = async d => {
    if (d.files && window.__exp.denyNext) { window.__exp.denyNext = false; throw Object.assign(new Error('needs a tap'), { name: 'NotAllowedError' }); }
    if (d.files) { const f = d.files[0]; const head = new TextDecoder('latin1').decode(new Uint8Array(await f.arrayBuffer())); window.__exp.shared.push({ extra: Object.keys(d).filter(k => k !== 'files'), file: f.name, type: f.type, size: f.size, head: head.slice(0, 9), pages: (head.match(/\/Count (\d+)/) || [])[1], eof: head.trimEnd().endsWith('%%EOF') }); return; }
    window.__exp.shared.push(d);
  };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.__exp.copied.push(t); } }, configurable: true });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => d.accept());
const closed = () => page.waitForSelector('.sheet-wrap.open', { state: 'detached' });
const exp = () => page.evaluate(() => window.__exp);

await page.goto(BASE + 'manifest.webmanifest');
await page.evaluate(() => new Promise(res => { const r = indexedDB.deleteDatabase('pantry'); r.onsuccess = r.onerror = r.onblocked = () => res(); }));
const day = n => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
let n = 0;
const item = (name, extra = {}) => ({ id: `i${++n}`, name, categoryId: 'dairy', location: 'Fridge', quantity: 1, addedAt: 1000 + n, status: 'active', collectionId: 'regular', typeId: '', ...extra });
const cats = ['meat', 'produce', 'pantry', 'dairy', 'snacks', 'canned', 'frozen', 'spices', 'other'].map(id => ({ id, name: id[0].toUpperCase() + id.slice(1), icon: '📦', preset: true }));
await page.evaluate(({ rows }) => new Promise((res, rej) => {
  const r = indexedDB.open('pantry', 8);
  r.onupgradeneeded = () => {
    for (const s of ['items', 'categories', 'shopping', 'events', 'kv', 'expiryJobs', 'purchases', 'collections']) r.result.createObjectStore(s, { keyPath: s === 'kv' ? 'key' : 'id' });
    for (const [s, list] of Object.entries(rows)) for (const row of list) r.transaction.objectStore(s).put(row);
  };
  r.onsuccess = () => { r.result.close(); res(); };
  r.onerror = () => rej(r.error);
}), { rows: {
  categories: cats,
  collections: [{ id: 'regular', name: 'Regular', builtin: true, createdAt: 1 }, { id: 'guests', name: 'Guests', createdAt: 2 }],
  items: [
    item('Milk', { quantity: 2, expiry: day(3) }),
    item('Greek yoghurt', { expiry: day(10) }),
    item('Rice', { categoryId: 'pantry', location: 'Pantry', noExpiry: true }),
    item('Party cheese', { collectionId: 'guests', expiry: day(5) }),
    item('Used milk', { status: 'used' }),
  ],
  shopping: [
    { id: 's1', name: 'Eggs', done: false, addedAt: 3, collectionId: 'regular' },
    { id: 's2', name: 'Bread', done: true, addedAt: 2, collectionId: 'regular' },
    { id: 's3', name: 'Chips', done: false, addedAt: 1, collectionId: 'guests' },
  ],
} });
await page.goto(BASE);
await page.waitForSelector('#export-btn');

// ---------- Items: export follows collection, filters and search ----------
await page.locator('#col-filter').selectOption('regular');
await page.locator('#export-btn').click();
await page.waitForSelector('#exp-share');
check((await page.locator('.exp-actions .btn').allInnerTexts()).join('|') === '📤 Share as text|📋 Copy|📄 Save as PDF', 'export menu has Share, Copy, Save as PDF (no CSV)');
await page.locator('#exp-copy').click(); await closed();
let e = await exp();
let t = e.copied.at(-1) ?? '';
check(t.startsWith('Pantry – Regular'), 'copy: title names the collection', t.split('\n')[0]);
check(t.includes('• Milk ×2 – Fridge · expires') && t.includes('• Greek yoghurt') && t.includes('• Rice – Pantry · no expiry'), 'copy: items with quantity, storage and expiry', t);
check(!t.includes('Party cheese'), 'copy: other collections left out');
check(!t.includes('Used milk'), 'copy: used-up items left out');
check(t.includes('3 items'), 'copy: item count in the subtitle', t.split('\n')[1]);

await page.locator('#q').fill('milk');
await page.locator('#export-btn').click(); await page.waitForSelector('#exp-share');
await page.locator('#exp-share').click(); await closed();
e = await exp();
const sh = e.shared.at(-1);
check(!!sh && sh.text.includes('• Milk') && !sh.text.includes('Greek yoghurt') && sh.text.includes('“milk”'), 'share: follows the search', sh?.text);
await page.locator('#q').fill('');

// Filter: Pantry storage only, all collections.
await page.locator('#col-filter').selectOption('all');
await page.locator('#filter-btn').click(); await page.locator('[data-loc="Fridge"]').click(); await page.locator('#f-apply').click(); await closed();
await page.locator('#export-btn').click(); await page.waitForSelector('#exp-pdf');
check((await page.locator('#exp-pdfname').innerText()).includes('Pantry – All collections – '), 'sheet shows the PDF name before saving', await page.locator('#exp-pdfname').innerText());
await page.locator('#exp-pdf').click(); await closed();
e = await exp();
const pf = e.shared.at(-1);
check(!!pf && pf.type === 'application/pdf' && /^Pantry – All collections – \d{1,2} \w{3} \d{4}\.pdf$/.test(pf.file), 'PDF: shared as a named .pdf file', pf?.file);
check(!!pf && pf.extra.length === 0, 'PDF: shares the file only (no title, so no extra text file)', JSON.stringify(pf?.extra));
check(!!pf && pf.head === '%PDF-1.4\n' && pf.eof && pf.pages === '1' && pf.size > 5000, 'PDF: a real one-page PDF', JSON.stringify(pf));
check(await page.locator('.toast', { hasText: 'Done – Pantry – All collections' }).count() === 1, 'PDF: message names the file after sharing');
// When the phone wants a fresh tap, a "PDF ready" sheet offers the button.
await page.evaluate(() => { window.__exp.denyNext = true; });
await page.locator('#export-btn').click(); await page.waitForSelector('#exp-pdf');
await page.locator('#exp-pdf').click();
await page.waitForSelector('#pdf-go');
check((await page.locator('#pdf-name').innerText()).endsWith('.pdf'), 'PDF ready sheet shows the file name');
const before = (await exp()).shared.length;
await page.locator('#pdf-go').click(); await closed();
check((await exp()).shared.length === before + 1, 'PDF ready: tapping shares the file');

// ---------- Shopping list ----------
await page.locator('[data-tab=shopping]').click(); await page.waitForSelector('#shop-export');
check(await page.locator('#shop-col').inputValue() === 'regular', 'shopping: Regular is the default list');
await page.locator('#shop-col').selectOption('all');
await page.locator('#shop-export').click(); await page.waitForSelector('#exp-copy');
await page.locator('#exp-copy').click(); await closed();
t = (await exp()).copied.at(-1) ?? '';
check(t.includes('Regular\n• Eggs') && t.includes('Guests\n• Chips'), 'shopping: grouped by collection under All collections', t);
check(!t.includes('Bread'), 'shopping: ticked items left out by default');
await page.locator('#shop-export').click(); await page.waitForSelector('#exp-ticked');
await page.locator('#exp-ticked').check();
if (process.env.SHOT) { await page.waitForTimeout(400); await page.screenshot({ path: '/tmp/exp-shop.png' }); }
await page.locator('#exp-copy').click(); await closed();
t = (await exp()).copied.at(-1) ?? '';
check(t.includes('✓ Bread'), 'shopping: ticked items included when chosen', t);
await page.locator('#shop-col').selectOption('guests');
await page.locator('#shop-export').click(); await page.waitForSelector('#exp-copy');
check(await page.locator('#exp-ticked').count() === 0, 'shopping: no ticked toggle when this list has none ticked');
await page.locator('#exp-copy').click(); await closed();
t = (await exp()).copied.at(-1) ?? '';
check(t.startsWith('Shopping list – Guests') && t.includes('• Chips') && !t.includes('Eggs'), 'shopping: follows the chosen collection', t);
await page.locator('#shop-col').selectOption('all');
await page.locator('#shop-q').fill('egg');
await page.locator('#shop-export').click(); await page.waitForSelector('#exp-copy');
await page.locator('#exp-copy').click(); await closed();
t = (await exp()).copied.at(-1) ?? '';
check(t.includes('• Eggs') && !t.includes('Chips'), 'shopping: follows the search', t);

check(!errors.length, 'no page errors', errors.join(' | '));
await browser.close();
