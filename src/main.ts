import './style.css';
import type { Item, Category, Collection, ShopItem, Settings, Location, WasteEvent, Purchase } from './types';
import * as db from './db';
import { guessCategory, defaultLocation, ICON_CHOICES } from './categories';
import { daysUntil, formatDate, parseExpiry } from './dates';
import { lookupBarcode } from './off';
import { askAI, extractReceipt, readExpiry, suggestCategory, suggestCategories, suggestIngredients, fileToJpeg, hasKey } from './ai';
import { fixKey, canonical, isBasic } from './ingredients';
import { allPicks, setCount, PER_SET, REGIONS, splitSteps, fetchAllMeals, scoreMeal, type Meal, type Scored, type PantryIng, type Region } from './recipes';
import { FOOD_TYPES, TYPE_SECTIONS, typeById, typeIngredients, guessType, type FoodType } from './foodtypes';
import { DIETS } from './diets';
import { chefPrompt, parseChef, salvageMeals, pantrySig, AI_PER_DAY, AI_TARGET, MIN_TYPES, type AiMeal, type ChefPantry } from './aichef';
import { ocrExpiry, ocrReceiptPhotos } from './ocr';
import { parseReceiptParts, receiptTotalCheck, shouldFallbackToAi } from './receipt';
import { toText, lineCount, layoutPages, buildPdf, pdfName, PAGE, SIZE, type ExportDoc, type ExportLine, type Op } from './exporter';
// Camera/barcode code (~400 KB) is loaded only when first needed.
const scanner = () => import('./scanner');

// ---------- state ----------
type Tab = 'items' | 'shopping' | 'stats' | 'settings' | 'picks';
type StatusFilter = 'all' | 'soon' | 'expired' | 'fresh' | 'none' | 'attention' | 'noexpiry';
/** Two home views: Grid (default) and List (grouped by category, headers folded until tapped). */
type ItemsView = 'grid' | 'list';
const expandedCats = new Set<string>();
function isItemsView(v: unknown): v is ItemsView { return v === 'list' || v === 'grid'; }
async function applyView(v: ItemsView) {
  S.view = v; S.cat = 'all'; expandedCats.clear();
  S.settings.homeView = v; await db.saveSettings(S.settings);
  render();
}

const S = {
  tab: 'items' as Tab,
  items: [] as Item[], cats: [] as Category[], cols: [] as Collection[], col: db.REGULAR_ID as string, shop: [] as ShopItem[], events: [] as WasteEvent[], purchases: [] as Purchase[],
  settings: db.DEFAULT_SETTINGS as Settings,
  shopCol: db.REGULAR_ID as string, q: '', shopQ: '', cat: 'all', loc: 'all' as 'all' | Location, sort: 'expiry' as 'expiry' | 'name' | 'added', view: 'grid' as ItemsView,
  status: 'all' as StatusFilter,
  typeFixes: {} as Record<string, string>, customTypes: [] as FoodType[],
};
const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const localDate = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
/** Shown when an item's category was deleted (or "Other" itself was deleted). */
const FALLBACK_CAT: Category = { id: 'other', name: 'Uncategorised', icon: '📦' };
const catOf = (id: string) => S.cats.find(c => c.id === id) ?? S.cats.find(c => c.id === 'other') ?? FALLBACK_CAT;
/** The category an item is shown under: its own, or the Other/Uncategorised fallback. */
const catKey = (id: string) => S.cats.some(c => c.id === id) ? id : 'other';
/** Categories to group by: the user's list, plus the fallback if items need it and Other was deleted. */
const displayCats = () => S.cats.some(c => c.id === 'other') ? S.cats : [...S.cats, FALLBACK_CAT];
const colId = (i: { collectionId?: string }) => S.cols.some(c => c.id === i.collectionId) ? i.collectionId! : db.REGULAR_ID;
const colOf = (id?: string) => S.cols.find(c => c.id === id) ?? S.cols.find(c => c.id === db.REGULAR_ID) ?? db.REGULAR;
const sortedCols = () => [...S.cols].sort((a, b) => (a.id === db.REGULAR_ID ? -1 : b.id === db.REGULAR_ID ? 1 : a.createdAt - b.createdAt));
const active = () => S.items.filter(i => i.status === 'active');
const money = (n: number) => new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(n);
const parseQty = (v: string) => Math.max(1, Math.round(+v || 1));
const parseMoney = (v: string) => {
  const t = v.replace(/[$,\s]/g, '');
  const n = t ? Number(t) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
};
function lastPaid(opts: { barcode?: string; name?: string }): number | undefined {
  const code = opts.barcode, name = opts.name?.trim().toLowerCase();
  const buys = S.purchases.filter(p => p.unitPrice > 0).sort((a, b) => b.at - a.at);
  if (code) { const hit = buys.find(p => p.barcode === code); if (hit) return hit.unitPrice; }
  if (name) { const hit = buys.find(p => p.name.toLowerCase() === name); if (hit) return hit.unitPrice; }
  const items = [...S.items].filter(i => i.price && i.price > 0).sort((a, b) => b.addedAt - a.addedAt);
  if (code) { const hit = items.find(i => i.barcode === code); if (hit) return hit.price; }
  if (name) { const hit = items.find(i => i.name.toLowerCase() === name); if (hit) return hit.price; }
}
async function recordPurchase(i: Item, quantity: number, unitPrice: number, at = Date.now(), total?: number) {
  if (!(unitPrice > 0) || quantity <= 0) return;
  const p: Purchase = { id: db.uid(), itemId: i.id, name: i.name, barcode: i.barcode, categoryId: i.categoryId, collectionId: colId(i), boughtAt: db.boughtTime(i), unitPrice, quantity, total: total ?? Math.round(unitPrice * quantity * 100) / 100, at };
  await db.put('purchases', p); S.purchases.push(p);
}

async function load() {
  S.cats = await db.ensureCategories();
  S.cols = await db.ensureCollections();
  if (S.col !== 'all' && !S.cols.some(c => c.id === S.col)) S.col = 'all';
  [S.items, S.shop, S.events, S.settings, S.purchases] = await Promise.all([db.getAll<Item>('items'), db.getAll<ShopItem>('shopping'), db.getAll<WasteEvent>('events'), db.getSettings(), db.getAll<Purchase>('purchases')]);
  S.view = isItemsView(S.settings.homeView) ? S.settings.homeView : 'grid';
  for (const i of S.items) if (!i.collectionId) i.collectionId = db.REGULAR_ID;
  [S.typeFixes, S.customTypes] = await Promise.all([db.getTypeFixes(), db.getCustomTypes()]);
  // Items restored from an older backup have no Type yet: pick one once.
  const oldFixes = await db.getIngredientFixes();
  for (const [k, i] of S.items.entries()) if (i.typeId === undefined) { S.items[k] = db.withType(i, oldFixes); await db.put('items', S.items[k]); }
}

// ---------- expiry helpers ----------
type Fresh = 'fresh' | 'soon' | 'expired' | 'none';
function freshness(i: Item): Fresh {
  if (i.noExpiry || !i.expiry || i.expiryStatus === 'reading' || i.expiryStatus === 'failed') return 'none';
  const d = daysUntil(i.expiry);
  return d < 0 ? 'expired' : d <= S.settings.leadDays ? 'soon' : 'fresh';
}
function dateLabel(i: Item) {
  if (i.noExpiry) return '— No expiry';
  if (!i.expiry) return 'No date';
  const d = daysUntil(i.expiry);
  if (d < 0) return d === -1 ? 'Expired yesterday' : `Expired ${-d}d ago`;
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d <= 30) return `${d} days`;
  return i.expiryMonthOnly ? localDate(i.expiry).toLocaleDateString('en-AU', { month: 'short', year: 'numeric' }) : formatDate(i.expiry);
}
function expiryLabel(i: Item) {
  if (i.noExpiry) return '— No expiry';
  if (i.expiryStatus === 'reading') return 'Reading…';
  if (i.expiryStatus === 'failed') return "Couldn't read, tap to enter";
  if (i.expiryStatus === 'pending' && i.expiry) return dateLabel(i) + '?';
  return dateLabel(i);
}
const isFinalDate = (i: Item) => !i.noExpiry && !!i.expiry && !i.expiryStatus;
const datesToCheck = () => active().filter(i => !i.noExpiry && (i.expiryStatus === 'pending' || i.expiryStatus === 'failed')).sort((a, b) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999'));
const expiringSoon = () => active().filter(i => isFinalDate(i) && ['soon', 'expired'].includes(freshness(i))).sort((a, b) => a.expiry!.localeCompare(b.expiry!));

// ---------- toast / sheet ----------
function toast(msg: string) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2400);
}
function sheet(html: string, opts: { full?: boolean; title?: string; lead?: string; beforeClose?: () => boolean | Promise<boolean> } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  const lead = opts.lead ? `<img class="ed-img" src="${esc(opts.lead)}" alt="">` : '';
  const title = `<h2 class="sheet-title">${esc(opts.title ?? '')}</h2>`;
  wrap.innerHTML = `<div class="sheet ${opts.full ? 'full' : ''}"><div class="grabber" aria-hidden="true"></div>
    <div class="sheet-bar"><button type="button" class="sheet-back" aria-label="Back">←</button>${lead}${title}</div>${html}</div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  const el = wrap.querySelector('.sheet') as HTMLElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('open');
    setTimeout(() => wrap.remove(), 250);
  };
  const requestClose = async (): Promise<boolean> => {
    if (closed) return true;
    if (opts.beforeClose && (await opts.beforeClose()) === false) return false;
    close();
    return true;
  };
  wrap.addEventListener('click', e => { if (e.target === wrap) requestClose(); });
  wrap.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => requestClose()));
  $('.sheet-back', wrap).addEventListener('click', () => requestClose());
  enableSwipeClose(el, requestClose);
  return { el, close, requestClose };
}
function enableSwipeClose(sheetEl: HTMLElement, requestClose: () => Promise<boolean>) {
  const wrap = sheetEl.parentElement!;
  let startY = 0, startX = 0, dragging = false, active = false, dy = 0, fromHandle = false;
  const reset = () => {
    sheetEl.classList.remove('dragging');
    sheetEl.style.transform = '';
    wrap.style.background = '';
  };
  const onStart = (e: TouchEvent) => {
    if (e.touches.length !== 1 || !wrap.classList.contains('open')) return;
    const t = e.touches[0];
    const target = t.target as Element;
    fromHandle = !!target.closest('.grabber, .sheet-bar');
    if (!fromHandle && sheetEl.scrollTop > 0) return;
    startY = t.clientY; startX = t.clientX;
    dragging = true; active = false; dy = 0;
  };
  const onMove = (e: TouchEvent) => {
    if (!dragging) return;
    const t = e.touches[0];
    const raw = t.clientY - startY;
    const dx = t.clientX - startX;
    if (!active) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > raw) { dragging = false; return; }
      if (raw < 10) return;
      if (!fromHandle && sheetEl.scrollTop > 0) { dragging = false; return; }
      active = true;
      sheetEl.classList.add('dragging');
    }
    dy = Math.max(0, raw);
    sheetEl.style.transform = `translateY(${dy}px)`;
    wrap.style.background = `rgba(0,0,0,${0.4 * (1 - Math.min(dy / 420, 1))})`;
    if (e.cancelable) e.preventDefault();
  };
  const onEnd = async () => {
    if (!dragging) return;
    dragging = false;
    const shouldClose = active && dy > 100;
    reset();
    if (shouldClose) await requestClose();
  };
  sheetEl.addEventListener('touchstart', onStart, { passive: true });
  sheetEl.addEventListener('touchmove', onMove, { passive: false });
  sheetEl.addEventListener('touchend', onEnd);
  sheetEl.addEventListener('touchcancel', onEnd);
}
function askDiscard(): Promise<boolean> {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'confirm-wrap';
    wrap.innerHTML = `<div class="confirm-box" role="dialog" aria-modal="true" aria-labelledby="discard-title">
      <h3 id="discard-title">Discard changes?</h3>
      <div class="confirm-actions">
        <button type="button" class="btn ghost" data-a="keep">Keep editing</button>
        <button type="button" class="btn danger-fill" data-a="discard">Discard</button>
      </div>
    </div>`;
    document.body.appendChild(wrap);
    const done = (v: boolean) => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', e => { if (e.target === wrap) done(false); });
    wrap.querySelector('[data-a=keep]')!.addEventListener('click', () => done(false));
    wrap.querySelector('[data-a=discard]')!.addEventListener('click', () => done(true));
  });
}
function busy(msg: string) {
  const el = document.createElement('div'); el.className = 'busy';
  el.innerHTML = `<div class="spinner"></div><p>${esc(msg)}</p>`;
  document.body.appendChild(el);
  return () => el.remove();
}

// ---------- render ----------
function render() {
  const app = $('#app');
  app.innerHTML = `
    <main class="page">${S.tab === 'items' ? itemsView() : S.tab === 'shopping' ? shoppingView() : S.tab === 'stats' ? statsView() : S.tab === 'picks' ? picksView() : settingsView()}</main>
    <nav class="tabbar">
      ${tabBtn('items', '🏠', 'Items')}${tabBtn('picks', '🍳', 'Picks')}
      <button class="fab" id="fab" aria-label="Add item">＋</button>
      ${tabBtn('shopping', '🛒', 'List', S.shop.filter(s => !s.done).length)}${tabBtn('stats', '📊', 'Stats')}
    </nav>`;
  app.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.onclick = () => { S.tab = b.dataset.tab as Tab; if (S.tab !== 'items') { selecting = false; selected.clear(); } render(); window.scrollTo(0, 0); });
  // Settings lives behind the ⚙️ in the top corner of each page; its ← goes back to where you were.
  app.querySelectorAll<HTMLElement>('[data-settings]').forEach(b => b.onclick = () => { settingsFrom = S.tab === 'settings' ? settingsFrom : S.tab; S.tab = 'settings'; selecting = false; selected.clear(); render(); window.scrollTo(0, 0); });
  $('#settings-back')?.addEventListener('click', () => { S.tab = settingsFrom; render(); window.scrollTo(0, 0); });
  $('#fab').onclick = addMenu;
  ({ items: bindItems, shopping: bindShopping, stats: bindStats, settings: bindSettings, picks: bindPicks })[S.tab]();
}
let settingsFrom: Tab = 'items';
const gearBtn = () => '<button class="icon-btn gear" data-settings aria-label="Settings">⚙️</button>';
const tabBtn = (t: Tab, icon: string, label: string, badge = 0) =>
  `<button class="tab ${S.tab === t ? 'on' : ''}" data-tab="${t}"><span class="ti">${icon}${badge ? `<b class="badge">${badge}</b>` : ''}</span><span>${label}</span></button>`;

function itemsView() {
  const soon = expiringSoon();
  const n = activeFilterCount();
  return `
    <header class="hdr"><h1>Pantry</h1>
      <div class="hdr-right"><div class="seg small" role="tablist">
        <button data-view="grid" class="${S.view === 'grid' ? 'on' : ''}" aria-label="Category grid">Grid</button>
        <button data-view="list" class="${S.view === 'list' ? 'on' : ''}" aria-label="List by category">List</button>
      </div>${active().length ? '<button class="icon-btn" id="export-btn" aria-label="Export" title="Export">⤴</button>' : ''}${gearBtn()}</div>
    </header>
    ${(() => { const check = datesToCheck(); return check.length ? `<button class="banner check" id="dates-check">
        <span>📅</span><span><b>${check.length} date${check.length > 1 ? 's' : ''} to check</b><br><small>${esc(check.slice(0, 3).map(i => i.name).join(', '))}${check.length > 3 ? '…' : ''}</small></span><span>›</span></button>` : ''; })()}
    ${soon.length ? `<button class="banner ${soon.some(i => freshness(i) === 'expired') ? 'red' : ''}" id="soon">
        <span>⏰</span><span><b>${soon.length} item${soon.length > 1 ? 's' : ''} expiring soon</b><br><small>${esc(soon.slice(0, 3).map(i => i.name).join(', '))}${soon.length > 3 ? '…' : ''}</small></span><span>›</span></button>` : ''}
    <div id="picks-banner">${picksBannerHtml()}</div>
    <div class="search"><span>🔎</span><input id="q" type="search" placeholder="Search ${esc(S.col === 'all' ? 'your pantry' : colOf(S.col).name)}" value="${esc(S.q)}" autocomplete="off"></div>
    <div class="row-between">
      <div class="tb-left"><button class="btn-filter ${n ? 'on' : ''}" id="filter-btn" aria-label="${n ? `Filter, ${n} active` : 'Filter'}">Filter${n ? `<b class="fbadge">${n}</b>` : ''}</button>
      <button class="btn-filter ${selecting ? 'on' : ''}" id="sel-btn">${selecting ? 'Cancel' : 'Select'}</button></div>
      <div class="tb-right"><select id="sort" class="sort" aria-label="Sort">
        <option value="expiry" ${S.sort === 'expiry' ? 'selected' : ''}>⇅ Expiry</option>
        <option value="name" ${S.sort === 'name' ? 'selected' : ''}>⇅ A–Z</option>
        <option value="added" ${S.sort === 'added' ? 'selected' : ''}>⇅ Newest</option>
      </select>
      ${collectionSelect()}</div>
    </div>
    ${activeFilterChips()}
    <div id="results">${resultsHtml()}</div>
    ${selecting ? selBarHtml() : ''}`;
}
function collectionSelect() {
  return `<select id="col-filter" class="sort col-filter" aria-label="Collection">
    <option value="all" ${S.col === 'all' ? 'selected' : ''}>All collections</option>
    ${sortedCols().map(c => `<option value="${esc(c.id)}" ${S.col === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
}
function resultsHtml() {
  const list = filtered();
  if (S.q.trim() && !selecting) return searchResults() + (list.length ? clearButton(list.length) : '');
  if (S.view === 'grid' && S.cat === 'all' && !S.q && !selecting) return gridView();
  if (!list.length) return emptyState();
  return groupedView(list) + (selecting ? '' : clearButton(list.length));
}

// ---------- search: pantry items in the current collection and filters (the shopping list has its own search) ----------
function searchResults() {
  const items = filtered();
  const narrowed = S.col !== 'all' || S.cat !== 'all' || S.loc !== 'all' || S.status !== 'all';
  if (!items.length) return `<div class="empty"><div class="empty-icon">🔎</div><h3>No matches</h3><p>Nothing in ${esc(S.col === 'all' ? 'your pantry' : colOf(S.col).name)}${narrowed && (S.cat !== 'all' || S.loc !== 'all' || S.status !== 'all') ? ' with these filters' : ''} matches “${esc(S.q.trim())}”.</p>
    ${narrowed ? '<button class="btn tonal" id="search-all">Search all collections, no filters</button>' : ''}</div>`;
  const row = (attr: string, icon: string, name: string, sub: string) =>
    `<li class="item sr" ${attr}><div class="thumb">${icon}</div><div class="meta"><div class="name">${esc(name)}</div><div class="sub">${esc(sub)}</div></div><span class="sr-go" aria-hidden="true">›</span></li>`;
  return `<h3 class="filter-h">Search results · ${items.length}</h3><ul class="list" id="search-results">
    ${items.map(i => { const c = catOf(i.categoryId); return row(`data-jump-item="${i.id}"`, c.icon, i.name, `${c.name} · ${colOf(colId(i)).name}${i.quantity > 1 ? ` · ×${i.quantity}` : ''}`); }).join('')}</ul>`;
}
function flash(sel: string) {
  const el = document.querySelector<HTMLElement>(sel); if (!el) return;
  el.scrollIntoView({ block: 'center' });
  el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2200);
}
function jumpToShop(id: string) {
  const si = S.shop.find(s => s.id === id); if (!si) return;
  S.tab = 'shopping'; S.q = '';
  if (S.shopCol !== 'all' && colId(si) !== S.shopCol) S.shopCol = 'all';
  render(); flash(`[data-sid="${id}"]`);
}

// ---------- multi-select ----------
let selecting = false;
const selected = new Set<string>();
const selectedItems = () => active().filter(i => selected.has(i.id));
function selBarHtml() {
  const n = selected.size;
  return `<div class="sel-bar" id="sel-bar"><div class="sel-top"><b>${n} selected</b>
      <button type="button" class="link" id="sel-all">Select all</button><button type="button" class="link" id="sel-done">Done</button></div>
    <div class="sel-actions">
      <button type="button" class="btn tonal" id="sel-noexp" ${n ? '' : 'disabled'}>➖ No expiry</button>
      <button type="button" class="btn tonal" id="sel-cat" ${n ? '' : 'disabled'}>🏷️ Category</button>
      <button type="button" class="btn ghost danger" id="sel-del" ${n ? '' : 'disabled'}>🗑️ Delete</button></div></div>`;
}
function startSelect() { selecting = true; selected.clear(); render(); }
function endSelect() { selecting = false; selected.clear(); render(); }
function paintSelection() {
  $('#results').innerHTML = resultsHtml(); bindResults();
  $('#sel-bar')?.replaceWith(Object.assign(document.createElement('div'), { innerHTML: selBarHtml() }).firstElementChild!);
  bindSelBar();
}
function bindSelBar() {
  $('#sel-done')?.addEventListener('click', endSelect);
  $('#sel-all')?.addEventListener('click', () => { for (const i of filtered()) selected.add(i.id); paintSelection(); });
  $('#sel-noexp')?.addEventListener('click', async () => {
    const list = selectedItems(); if (!list.length) return;
    await setItemsNoExpiry(list);
    toast(`${list.length} item${list.length === 1 ? '' : 's'} marked No expiry`); endSelect();
  });
  $('#sel-cat')?.addEventListener('click', () => {
    const list = selectedItems(); if (!list.length) return;
    const cats = new Set(list.map(i => catKey(i.categoryId)));
    openCategorySheet(cats.size === 1 ? [...cats][0] : '', async id => {
      for (const it of list) await saveItem({ ...it, categoryId: id });
      toast(`Moved ${list.length} item${list.length === 1 ? '' : 's'} to ${catOf(id).name}`); endSelect();
    });
  });
  $('#sel-del')?.addEventListener('click', async () => {
    const list = selectedItems(); if (!list.length) return;
    if (!confirm(`Delete ${list.length} item${list.length === 1 ? '' : 's'}?`)) return;
    for (const it of list) { await cancelExpiryJobs(it.id); await db.del('items', it.id); }
    const ids = new Set(list.map(i => i.id));
    S.items = S.items.filter(x => !ids.has(x.id));
    toast(`Deleted ${list.length} item${list.length === 1 ? '' : 's'}`); endSelect();
  });
}
function groupedView(list: Item[]) {
  const byId = new Map<string, Item[]>();
  for (const i of list) {
    const id = catKey(i.categoryId);
    const arr = byId.get(id) ?? []; arr.push(i); byId.set(id, arr);
  }
  const groups = displayCats().map(c => ({ c, items: byId.get(c.id) ?? [] })).filter(g => g.items.length);
  // Folded by default; open while searching or when only one category is shown.
  const openAll = selecting || !!S.q.trim() || groups.length === 1;
  return groups.map(({ c, items }) => {
    const closed = !openAll && !expandedCats.has(c.id);
    const levels = items.map(freshness);
    const alert = levels.includes('expired') ? 'expired' : levels.includes('soon') ? 'soon' : '';
    return `<section class="cat-group${closed ? ' closed' : ''}">
      <button type="button" class="cat-h" data-toggle="${c.id}" aria-expanded="${!closed}">
        <span class="cat-h-icon">${c.icon}</span>
        <span class="cat-h-name">${esc(c.name)}</span>
        ${alert ? `<i class="dot ${alert}" aria-hidden="true"></i>` : ''}
        <span class="cat-h-n">${items.length}</span>
        <span class="cat-h-chevron" aria-hidden="true">▾</span>
      </button>
      ${closed ? '' : `<ul class="list">${items.map(i => itemRow(i, true)).join('')}</ul>`}
    </section>`;
  }).join('');
}
function gridView() {
  const counts = displayCats().map(c => {
    const its = itemsMatching({ cat: c.id });
    return { c, n: its.length, alert: its.some(i => ['soon', 'expired'].includes(freshness(i))) };
  }).filter(x => x.n);
  if (!counts.length) return emptyState();
  const shown = itemsMatching().length;
  return clearButton(shown, `<div class="grid">${counts.map(({ c, n, alert }) => `
    <button class="tile" data-cat="${c.id}">${alert ? '<i class="dot"></i>' : ''}<span class="tile-icon">${c.icon}</span><span class="tile-name">${esc(c.name)}</span><span class="tile-n">${n} item${n > 1 ? 's' : ''}</span></button>`).join('')}</div>`);
}
function clearButton(n: number, before = '') {
  return `${before}<div class="clear-wrap"><button type="button" class="btn ghost danger" id="clear-pantry">🗑️ Clear pantry (${n})</button></div>`;
}

function emptyState() {
  if (!active().length) return `<div class="empty"><div class="empty-icon">🧺</div><h3>Your pantry is empty</h3><p>Tap <b>＋</b> to scan a barcode or a receipt.</p></div>`;
  const copy: Record<StatusFilter, { icon: string; title: string; body: string }> = {
    all: { icon: '🔎', title: 'No matching items', body: 'Try a different search or filter.' },
    soon: { icon: '⏰', title: 'No items expiring soon', body: 'Nothing is due within your reminder window.' },
    expired: { icon: '⚠️', title: 'No expired items', body: 'Nothing in your pantry is past its date.' },
    fresh: { icon: '✨', title: 'No fresh items', body: 'Nothing currently matches this filter.' },
    none: { icon: '📅', title: 'No items without a date', body: 'Every item here has an expiry date.' },
    noexpiry: { icon: '➖', title: 'No items marked no expiry', body: 'Nothing is marked as not expiring.' },
    attention: { icon: '✅', title: 'Nothing needs attention', body: 'No items are expired or expiring soon.' },
  };
  const m = copy[S.status];
  const narrowed = S.q || S.cat !== 'all' || S.loc !== 'all' || S.col !== 'all';
  return `<div class="empty"><div class="empty-icon">${m.icon}</div><h3>${m.title}</h3><p>${narrowed && S.status !== 'all' ? 'Try clearing search, category or location.' : m.body}</p></div>`;
}
function itemRow(i: Item, hideCat = false) {
  const c = catOf(i.categoryId); const f = freshness(i);
  const pill = i.noExpiry ? 'noexpiry' : i.expiryStatus === 'reading' ? 'reading' : i.expiryStatus === 'failed' ? 'failed' : f + (i.expiryStatus === 'pending' ? ' pending' : '');
  const body = i.expiryStatus === 'reading' && !i.noExpiry
    ? `<i class="spin-sm" aria-hidden="true"></i> Reading…`
    : esc(expiryLabel(i));
  const col = S.col === 'all' && colId(i) !== db.REGULAR_ID ? colOf(colId(i)).name : '';
  const bits = [hideCat ? '' : c.name, i.location, col, i.quantity > 1 ? `×${i.quantity}` : '', i.opened ? 'opened' : ''].filter(Boolean);
  const pick = selecting ? `<span class="check sel-check">${selected.has(i.id) ? '✓' : ''}</span>` : '';
  return `<li class="item${selecting && selected.has(i.id) ? ' picked' : ''}" data-id="${i.id}">${pick}
    <div class="thumb">${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy" onerror="this.replaceWith(document.createTextNode('${c.icon}'))">` : c.icon}</div>
    <div class="meta"><div class="name">${esc(i.name)}</div><div class="sub">${esc(bits.join(' · '))}</div></div>
    <span class="pill ${pill}">${body}</span></li>`;
}
const STATUS_CHIPS: [StatusFilter, string, string][] = [
  ['all', 'All', ''],
  ['soon', 'Expiring soon', 'soon'],
  ['expired', 'Expired', 'expired'],
  ['fresh', 'Fresh', 'fresh'],
  ['none', 'No date', 'none'],
  ['noexpiry', 'No expiry', 'none'],
];
const STATUS_LABEL: Record<StatusFilter, string> = {
  all: 'All', soon: 'Expiring soon', expired: 'Expired', fresh: 'Fresh', none: 'No date', noexpiry: 'No expiry', attention: 'Needs attention',
};
type FilterSet = { status: StatusFilter; cat: string; loc: 'all' | Location; q: string; col: string };
const currentFilters = (): FilterSet => ({ status: S.status, cat: S.cat, loc: S.loc, q: S.q, col: S.col });
function activeFilterCount(f: FilterSet = currentFilters()) {
  return (f.status !== 'all' ? 1 : 0) + (f.cat !== 'all' ? 1 : 0) + (f.loc !== 'all' ? 1 : 0);
}
function itemsMatching(over: Partial<FilterSet> = {}) {
  const f = { ...currentFilters(), ...over };
  const q = f.q.trim().toLowerCase();
  return active().filter(i => (f.col === 'all' || colId(i) === f.col) && (f.cat === 'all' || catKey(i.categoryId) === f.cat) && (f.loc === 'all' || i.location === f.loc) &&
    (!q || `${i.name} ${i.brand ?? ''} ${catOf(i.categoryId).name} ${typeOf(i)?.name ?? ''}`.toLowerCase().includes(q)) &&
    matchesStatus(i, f.status));
}
function matchesStatus(i: Item, status: StatusFilter = S.status) {
  if (i.noExpiry) return status === 'all' || status === 'noexpiry';
  if (status === 'noexpiry') return false;
  const f = freshness(i);
  if (status === 'all') return true;
  if (status === 'attention') return f === 'soon' || f === 'expired';
  return f === status;
}
function statusOn(id: StatusFilter, status: StatusFilter = S.status) {
  return status === id || (status === 'attention' && (id === 'soon' || id === 'expired'));
}
function statusCounts(f: FilterSet) {
  const list = itemsMatching({ ...f, status: 'all' });
  const n = (fresh: Fresh) => list.filter(i => !i.noExpiry && freshness(i) === fresh).length;
  return { all: list.length, soon: n('soon'), expired: n('expired'), fresh: n('fresh'), none: n('none'), noexpiry: list.filter(i => i.noExpiry).length };
}
function activeFilterChips() {
  const chips: { key: 'status' | 'cat' | 'loc'; label: string; cls: string }[] = [];
  if (S.status !== 'all') chips.push({ key: 'status', label: STATUS_LABEL[S.status], cls: S.status === 'attention' ? 'soon' : S.status });
  if (S.cat !== 'all') { const c = catOf(S.cat); chips.push({ key: 'cat', label: `${c.icon} ${c.name}`, cls: '' }); }
  if (S.loc !== 'all') chips.push({ key: 'loc', label: S.loc, cls: '' });
  if (!chips.length) return '';
  return `<div class="chips active-filters">${chips.map(c =>
    `<button class="chip rem ${c.cls}" data-clear="${c.key}">${esc(c.label)} <span class="x" aria-hidden="true">✕</span></button>`).join('')}</div>`;
}
function filtered() {
  const list = itemsMatching();
  const by = { expiry: (a: Item, b: Item) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999'), name: (a: Item, b: Item) => a.name.localeCompare(b.name), added: (a: Item, b: Item) => b.addedAt - a.addedAt };
  return list.sort(by[S.sort]);
}
function bindItems() {
  bindPicksBanner();
  const q = $<HTMLInputElement>('#q');
  // Only re-render the results while typing so the iOS keyboard stays open.
  q?.addEventListener('input', () => { S.q = q.value; $('#results').innerHTML = resultsHtml(); bindResults(); });
  document.querySelectorAll<HTMLElement>('[data-view]').forEach(b => b.onclick = () => applyView(b.dataset.view as ItemsView));
  $<HTMLSelectElement>('#col-filter')?.addEventListener('change', e => { S.col = (e.target as HTMLSelectElement).value; render(); });
  $('#soon')?.addEventListener('click', () => showStatus('attention'));
  $('#dates-check')?.addEventListener('click', openDatesSheet);
  $('#filter-btn')?.addEventListener('click', openFilterSheet);
  $('#sel-btn')?.addEventListener('click', () => selecting ? endSelect() : startSelect());
  $('#export-btn')?.addEventListener('click', () => openExportSheet(itemsExportDoc, 'items'));
  bindSelBar();
  $<HTMLSelectElement>('#sort')?.addEventListener('change', e => { S.sort = (e.target as HTMLSelectElement).value as any; render(); });
  document.querySelectorAll<HTMLElement>('[data-clear]').forEach(b => b.onclick = () => {
    const k = b.dataset.clear;
    if (k === 'status') S.status = 'all';
    else if (k === 'cat') S.cat = 'all';
    else S.loc = 'all';
    render();
  });
  bindResults();
}
function showStatus(status: StatusFilter) {
  S.tab = 'items'; if (S.view === 'grid') S.view = 'list'; S.cat = 'all'; S.loc = 'all'; S.col = 'all'; S.q = ''; S.sort = 'expiry'; S.status = status;
  render(); window.scrollTo(0, 0);
}
function openFilterSheet() {
  const draft: FilterSet = currentFilters();
  const s = sheet(`<div id="filter-body">${filterSheetHtml(draft)}</div>`, { title: 'Filter' });
  const paint = () => { $('#filter-body', s.el).innerHTML = filterSheetHtml(draft); bind(); };
  const bind = () => {
    s.el.querySelectorAll<HTMLElement>('[data-status]').forEach(b => b.onclick = () => { draft.status = b.dataset.status as StatusFilter; paint(); });
    s.el.querySelectorAll<HTMLElement>('[data-cat]').forEach(b => b.onclick = () => { draft.cat = b.dataset.cat!; paint(); });
    s.el.querySelectorAll<HTMLElement>('[data-loc]').forEach(b => b.onclick = () => { draft.loc = b.dataset.loc as FilterSet['loc']; paint(); });
    $('#f-clear', s.el).onclick = () => { draft.status = 'all'; draft.cat = 'all'; draft.loc = 'all'; paint(); };
    $('#f-apply', s.el).onclick = () => {
      S.status = draft.status; S.cat = draft.cat; S.loc = draft.loc;
      if (S.view === 'grid' && (S.cat !== 'all' || S.status !== 'all' || S.loc !== 'all')) S.view = 'list';
      s.close(); render();
    };
  };
  bind();
}
function filterSheetHtml(f: FilterSet) {
  const sc = statusCounts(f);
  const n = itemsMatching(f).length;
  const usedCats = displayCats().filter(c => active().some(i => catKey(i.categoryId) === c.id));
  const catCount = (id: string) => itemsMatching({ ...f, cat: id }).length;
  const locCount = (loc: FilterSet['loc']) => itemsMatching({ ...f, loc }).length;
  const chip = (on: boolean, extra: string, attrs: string, label: string, count: number) =>
    `<button class="chip ${extra} ${on ? 'on' : ''}" ${attrs}>${label} <span class="n">${count}</span></button>`;
  return `
    <h3 class="filter-h">Status</h3>
    <div class="chips wrap">${STATUS_CHIPS.map(([id, label, cls]) =>
      chip(statusOn(id, f.status), cls, `data-status="${id}"`, label, id === 'all' ? sc.all : id === 'noexpiry' ? sc.noexpiry : sc[id as Fresh])).join('')}</div>
    <h3 class="filter-h">Category</h3>
    <div class="chips wrap">${chip(f.cat === 'all', '', 'data-cat="all"', 'All', itemsMatching({ ...f, cat: 'all' }).length)}
      ${usedCats.map(c => chip(f.cat === c.id, '', `data-cat="${c.id}"`, `${c.icon} ${esc(c.name)}`, catCount(c.id))).join('')}</div>
    <h3 class="filter-h">Location</h3>
    <div class="chips wrap">${(['all', 'Fridge', 'Freezer', 'Pantry'] as const).map(l =>
      chip(f.loc === l, '', `data-loc="${l}"`, l === 'all' ? 'All' : l, locCount(l))).join('')}</div>
    <div class="sheet-foot">
      <button class="btn ghost" id="f-clear" ${activeFilterCount(f) ? '' : 'disabled'}>Clear all</button>
      <button class="btn primary" id="f-apply">Show ${n} item${n === 1 ? '' : 's'}</button>
    </div>`;
}
function bindResults() {
  document.querySelectorAll<HTMLElement>('[data-cat]').forEach(b => b.onclick = () => { S.cat = b.dataset.cat!; if (S.view === 'grid') S.view = 'list'; render(); });
  document.querySelectorAll<HTMLElement>('[data-toggle]').forEach(b => b.onclick = () => {
    const id = b.dataset.toggle!;
    if (expandedCats.has(id)) expandedCats.delete(id); else expandedCats.add(id);
    $('#results').innerHTML = resultsHtml(); bindResults();
  });
  $('#clear-pantry')?.addEventListener('click', openClearPantry);
  document.querySelectorAll<HTMLElement>('.item[data-id]').forEach(li => li.onclick = () => {
    const id = li.dataset.id!;
    if (selecting) { if (selected.has(id)) selected.delete(id); else selected.add(id); paintSelection(); return; }
    editItem(S.items.find(i => i.id === id)!);
  });
  document.querySelectorAll<HTMLElement>('[data-jump-item]').forEach(li => li.onclick = () => { const it = S.items.find(i => i.id === li.dataset.jumpItem); if (it) editItem(it); });
  document.querySelectorAll<HTMLElement>('[data-jump-shop]').forEach(li => li.onclick = () => jumpToShop(li.dataset.jumpShop!));
  $('#search-all')?.addEventListener('click', () => { S.col = 'all'; S.cat = 'all'; S.loc = 'all'; S.status = 'all'; render(); });
}

// ---------- clear pantry ----------
function filterScopeText() {
  const bits: string[] = [S.col === 'all' ? 'all collections' : `the “${colOf(S.col).name}” collection`];
  if (S.cat !== 'all') bits.push(`category ${catOf(S.cat).name}`);
  if (S.loc !== 'all') bits.push(`stored in ${S.loc}`);
  if (S.status !== 'all') bits.push(STATUS_LABEL[S.status].toLowerCase());
  if (S.q.trim()) bits.push(`matching “${S.q.trim()}”`);
  return bits.join(', ');
}
/** Delete every item shown under the current filters, plus all its spend and used/binned history. */
async function clearItems(ids: Set<string>) {
  for (const id of ids) { await cancelExpiryJobs(id); await db.del('items', id); }
  const purchases = S.purchases.filter(p => p.itemId && ids.has(p.itemId));
  for (const p of purchases) await db.del('purchases', p.id);
  const events = S.events.filter(e => e.itemId && ids.has(e.itemId));
  for (const e of events) await db.del('events', e.id);
  S.items = S.items.filter(i => !ids.has(i.id));
  S.purchases = S.purchases.filter(p => !(p.itemId && ids.has(p.itemId)));
  S.events = S.events.filter(e => !(e.itemId && ids.has(e.itemId)));
  return { purchases: purchases.length, events: events.length };
}
function openClearPantry() {
  const list = itemsMatching();
  const n = list.length;
  if (!n) return toast('Nothing to clear');
  const units = list.reduce((t, i) => t + i.quantity, 0);
  const s = sheet(`<div class="warn-box">
      <p><b>This permanently deletes ${n} item${n === 1 ? '' : 's'}</b>${units !== n ? ` (quantity ${units})` : ''} from ${esc(filterScopeText())}.</p>
      <p>Their spending and used/binned history are deleted too, so they also disappear from Stats. This can't be undone.</p>
    </div>
    <p class="muted">Tip: export a backup in Settings first if you might want them back.</p>
    <div class="sheet-foot"><button class="btn ghost" data-close>Cancel</button><button class="btn danger-fill" id="clear-yes">Delete ${n} item${n === 1 ? '' : 's'}</button></div>`, { title: 'Clear pantry?' });
  $('#clear-yes', s.el).onclick = async () => {
    if (!confirm(`Delete ${n} item${n === 1 ? '' : 's'} and all their history? This can't be undone.`)) return;
    await clearItems(new Set(list.map(i => i.id)));
    s.close(); render(); toast(`Deleted ${n} item${n === 1 ? '' : 's'}`);
  };
}

// ---------- add flows ----------
function addMenu() {
  const s = sheet(`
    <button class="action" data-a="barcode"><span>📷</span><span><b>Scan barcode</b><small>Looks up the product for you</small></span></button>
    <button class="action" data-a="receipt"><span>🧾</span><span><b>Scan receipt</b><small>Adds a whole shop at once</small></span></button>
    <button class="action" data-a="manual"><span>✏️</span><span><b>Add manually</b><small>Type it in</small></span></button>`, { title: 'Add items' });
  s.el.querySelectorAll<HTMLElement>('[data-a]').forEach(b => b.onclick = () => {
    s.close();
    ({ barcode: barcodeFlow, receipt: receiptFlow, manual: () => editItem(null, {}, false, 'menu') } as any)[b.dataset.a!]();
  });
}

async function barcodeFlow() {
  const code = await (await scanner()).scanBarcode();
  if (!code) return;
  if (code === 'manual') return editItem(null, {}, false, 'barcode');
  const done = busy('Looking up product…');
  const p = await lookupBarcode(code);
  done();
  // Same barcode already in stock? Offer a quick +1 instead of a duplicate.
  const existing = active().find(i => i.barcode === code);
  if (existing && confirm(`You already have ${existing.name} (×${existing.quantity}) in ${colOf(colId(existing)).name}. Add 1 to its quantity?\n\nCancel adds it as a separate item (e.g. a different expiry).`)) {
    const nxt = { ...existing, quantity: existing.quantity + 1 };
    await saveItem(nxt);
    if (nxt.price) await recordPurchase(nxt, 1, nxt.price);
    render(); return toast(`${existing.name}: ×${nxt.quantity}`);
  }
  if (!p) toast('Product not found. Enter the details.');
  const name = p ? [p.name, p.quantity].filter(Boolean).join(' ') : '';
  const catId0 = name ? catKey(guessCategory(`${name} ${p?.categoriesText ?? ''}`)) : 'other';
  const paid = lastPaid({ barcode: code, name });
  // Open Food Facts' generic name ("Minced beef") is a better guide to the Type than a brand name, unless the user fixed this product before.
  const t = name ? guessType(name, S.typeFixes, S.customTypes, p?.generic) : undefined;
  const catId = t ? catKey(t.group) : catId0;
  editItem(null, { name, brand: p?.brand, image: p?.image, barcode: code, categoryId: catId, location: defaultLocation(catId), price: paid, ...(t ? { typeId: t.id, typeBy: 'auto' as const } : {}) }, true, 'barcode');
}

const MAX_RECEIPT_PARTS = 6;
function collectReceiptParts(initial: Blob[]): Promise<Blob[] | null> {
  const parts = [...initial];
  const urls: string[] = [];
  const urlFor = (b: Blob) => { const u = URL.createObjectURL(b); urls.push(u); return u; };
  const revoke = () => { for (const u of urls) URL.revokeObjectURL(u); urls.length = 0; };
  return new Promise(resolve => {
    let settled = false;
    const s = sheet(`<p class="muted receipt-tip">💡 Long receipt? Take 2–3 close-ups (top, middle, bottom) for better results. One photo is fine for a short one. Up to ${MAX_RECEIPT_PARTS} parts.</p>
      <div id="rp-body"></div>
      <div class="sheet-foot" id="rp-foot"></div>`, { title: 'Receipt photos', full: true, beforeClose: () => { finish(null); return true; } });
    const finish = (v: Blob[] | null) => {
      if (settled) return;
      settled = true;
      revoke();
      resolve(v);
    };
    const paint = () => {
      $('#rp-body', s.el).innerHTML = `<ul class="receipt-parts">${parts.map((b, i) => `<li>
        <img src="${urlFor(b)}" alt="Part ${i + 1}">
        <div class="rp-meta"><div class="name">Part ${i + 1}</div>
          <button type="button" class="btn ghost" data-remove="${i}">Remove</button></div></li>`).join('')}</ul>`;
      $('#rp-foot', s.el).innerHTML = `${parts.length < MAX_RECEIPT_PARTS ? '<button type="button" class="btn tonal" id="rp-add">Add another part</button>' : ''}
        <button type="button" class="btn primary" id="rp-done" ${parts.length ? '' : 'disabled'}>Done, read receipt</button>`;
      s.el.querySelectorAll<HTMLElement>('[data-remove]').forEach(b => b.onclick = () => {
        parts.splice(+b.dataset.remove!, 1);
        revoke();
        paint();
      });
      $('#rp-add', s.el)?.addEventListener('click', async () => {
        if (parts.length >= MAX_RECEIPT_PARTS) return;
        const n = parts.length + 1;
        const blob = await (await scanner()).capturePhoto('Scan receipt', `Part ${n} of ${MAX_RECEIPT_PARTS} — overlap slightly with the last photo`);
        if (!blob) return;
        parts.push(blob);
        revoke();
        paint();
      });
      $('#rp-done', s.el).onclick = () => {
        if (!parts.length) return;
        const out = [...parts];
        s.close();
        finish(out);
      };
    };
    paint();
  });
}

async function receiptFlow() {
  const first = await (await scanner()).capturePhoto('Scan receipt', 'Flat and well lit. Long receipt? Take 2–3 close-ups (top, middle, bottom) for better results.');
  if (!first) return;
  const parts = await collectReceiptParts([first]);
  if (!parts?.length) return;
  const done = busy(parts.length > 1 ? `Reading ${parts.length} receipt parts…` : 'Reading receipt…');
  let lines: { name: string; quantity: number; categoryId: string; price?: number }[] = [];
  let date: string | null = null;
  let method: 'ocr' | 'ai' = 'ocr';
  let warning = '';
  try {
    const learned = await db.getReceiptCats();
    const ocr = parseReceiptParts(await ocrReceiptPhotos(parts), S.cats, learned);
    lines = ocr.lines; date = ocr.date; warning = ocr.warning ?? '';
    const aiOn = S.settings.useAiScan !== false;
    if (shouldFallbackToAi(ocr, aiOn, hasKey(S.settings))) {
      const ai = await extractReceipt(S.settings, await Promise.all(parts.map(b => fileToJpeg(b, 1600, 0.85))), S.cats);
      if (ai.lines.length >= 2 || ai.lines.length > ocr.lines.length) {
        method = 'ai';
        lines = ai.lines;
        date = ai.date ?? ocr.date;
        const sum = Math.round(lines.reduce((n, l) => n + (l.price ?? 0), 0) * 100) / 100;
        warning = receiptTotalCheck(sum, ocr.total).warning ?? '';
      }
    } else if (aiOn && hasKey(S.settings)) {
      const unknown = lines.filter(l => l.categoryId === 'other').map(l => l.name);
      if (unknown.length) {
        try {
          const sug = await suggestCategories(S.settings, unknown, S.cats);
          for (const l of lines) {
            const id = sug[l.name.toLowerCase()];
            if (l.categoryId === 'other' && id) l.categoryId = id;
          }
        } catch { /* keep keyword / Other */ }
      }
    }
  } catch (e: any) { done(); return alert(e.message); }
  done();
  if (!lines.length) return toast('No items found on that receipt');
  // Each line gets a Type picked from its name; the user can change it here.
  const guessed = lines.map(l => guessType(l.name, S.typeFixes, S.customTypes));
  const s = sheet(`${warning ? `<div class="warn-box"><p>${esc(warning)}</p></div>` : ''}
    <div class="two">
      <div class="field"><span>Add to collection</span><select id="rv-col">${collectionOptions(db.REGULAR_ID)}</select></div>
      <label class="field"><span>Bought on</span><input id="rv-date" type="date" value="${date ?? ''}" max="${todayISO()}"><small class="muted">${date ? 'Read from the receipt' : 'Optional'}</small></label>
    </div>
    <p class="muted">${method === 'ai' ? 'Read by AI' : 'Read on your phone'}. Untick anything you don't want. Tap a name to edit it.</p>
    <ul class="review">${lines.map((l, n) => `<li data-n="${n}">
      <input type="checkbox" checked aria-label="Include">
      <div class="rv-main"><input class="rv-name" value="${esc(l.name)}"><div class="rv-sub">
        <select class="rv-type" aria-label="Type">${typeOptions(guessed[n]?.id)}</select>
        <input class="rv-qty" type="number" min="1" inputmode="numeric" value="${l.quantity}" aria-label="Quantity">
        <input class="rv-price" type="number" min="0" step="0.01" inputmode="decimal" value="${l.price ?? ''}" placeholder="$" aria-label="Line price"></div></div></li>`).join('')}</ul>
    <div class="sheet-foot"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="rv-add">Add items</button></div>`, { full: true, title: 'Review receipt' });
  bindCollectionSelect($<HTMLSelectElement>('#rv-col', s.el));
  $('#rv-add', s.el).onclick = async () => {
    let n = 0; const added: Item[] = [];
    const collectionId = pickedCollection($<HTMLSelectElement>('#rv-col', s.el).value);
    const boughtOn = $<HTMLInputElement>('#rv-date', s.el).value || undefined;
    for (const li of s.el.querySelectorAll<HTMLElement>('.review li')) {
      if (!$<HTMLInputElement>('input[type=checkbox]', li).checked) continue;
      const name = $<HTMLInputElement>('.rv-name', li).value.trim(); if (!name) continue;
      const typeSel = $<HTMLSelectElement>('.rv-type', li);
      const t = typeById(typeSel.value, S.customTypes);
      const categoryId = t ? catKey(t.group) : catKey(lines[+li.dataset.n!].categoryId);
      const quantity = parseQty($<HTMLInputElement>('.rv-qty', li).value);
      const linePrice = parseMoney($<HTMLInputElement>('.rv-price', li).value);
      const price = linePrice != null ? Math.round(linePrice / quantity * 100) / 100 : undefined;
      const changed = typeSel.value !== (guessed[+li.dataset.n!]?.id ?? '');
      const it: Item = { ...blank(), name, categoryId, location: defaultLocation(categoryId), quantity, price, collectionId, boughtOn, typeId: t?.id ?? '', typeBy: changed ? 'user' : 'auto' };
      await saveItem(it); added.push(it);
      void db.rememberReceiptCat(name, categoryId);
      if (changed) await rememberType(name, it.typeId!);
      if (price) await recordPurchase(it, quantity, price, purchaseTime(boughtOn), linePrice);
      n++;
    }
    s.close(); S.tab = 'items'; render(); toast(`Added ${n} item${n === 1 ? '' : 's'} to ${colOf(collectionId).name}. Tap one to add its expiry.`);
    void aiTypes(added);
  };
}

/** Purchases are dated on the bought-on day (midday, local) when one is given. */
function purchaseTime(boughtOn?: string) {
  if (!boughtOn || boughtOn === todayISO()) return Date.now();
  const d = localDate(boughtOn); d.setHours(12);
  return d.getTime();
}

// ---------- collections ----------
const NEW_COL = '__new__';
const pickedCollection = (v: string) => S.cols.some(c => c.id === v) ? v : db.REGULAR_ID;
function collectionOptions(sel: string) {
  return sortedCols().map(c => `<option value="${esc(c.id)}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')
    + `<option value="${NEW_COL}">＋ New collection…</option>`;
}
/** A collection <select>; choosing "+ New collection…" asks for a name, then selects it. */
function bindCollectionSelect(sel: HTMLSelectElement, onChange?: (id: string) => void) {
  let prev = sel.value;
  sel.addEventListener('change', () => {
    if (sel.value !== NEW_COL) { prev = sel.value; onChange?.(prev); return; }
    sel.value = prev;
    openCollectionEditor(null, c => {
      sel.innerHTML = collectionOptions(c.id); sel.value = c.id; prev = c.id; onChange?.(c.id);
    });
  });
}
function openCollectionEditor(existing: Collection | null, onSaved?: (c: Collection) => void) {
  const s = sheet(`<label class="field"><span>Name</span><input id="col-name" value="${esc(existing?.name ?? '')}" placeholder="e.g. Guests – Dec" autocomplete="off"></label>
    <p class="muted">A collection is one grocery run, like a stock-up or a shop for guests.</p>
    <div class="sheet-foot"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="col-save">${existing ? 'Save' : 'Add'}</button></div>`, { title: existing ? 'Rename collection' : 'New collection' });
  $('#col-save', s.el).onclick = async () => {
    const name = $<HTMLInputElement>('#col-name', s.el).value.trim(); if (!name) return toast('Give it a name');
    if (S.cols.some(c => c.id !== existing?.id && c.name.toLowerCase() === name.toLowerCase())) return toast('You already have a collection with that name');
    const c: Collection = existing ? { ...existing, name } : { id: 'col-' + db.uid().slice(0, 8), name, createdAt: Date.now() };
    await db.put('collections', c);
    const k = S.cols.findIndex(x => x.id === c.id); if (k >= 0) S.cols[k] = c; else S.cols.push(c);
    s.close();
    if (onSaved) onSaved(c); else render();
  };
  setTimeout(() => $<HTMLInputElement>('#col-name', s.el).focus(), 300);
}
/** Delete a collection: its items and history move to Regular. Regular can't be deleted. */
async function deleteCollection(id: string) {
  if (id === db.REGULAR_ID) return;
  for (const i of S.items.filter(i => i.collectionId === id)) { i.collectionId = db.REGULAR_ID; await db.put('items', i); }
  for (const p of S.purchases.filter(p => p.collectionId === id)) { p.collectionId = db.REGULAR_ID; await db.put('purchases', p); }
  for (const e of S.events.filter(e => e.collectionId === id)) { e.collectionId = db.REGULAR_ID; await db.put('events', e); }
  await db.del('collections', id);
  S.cols = S.cols.filter(c => c.id !== id);
  if (S.col === id) S.col = 'all';
}

const blank = (): Item => ({ id: db.uid(), name: '', categoryId: 'other', collectionId: db.REGULAR_ID, location: 'Pantry', quantity: 1, addedAt: Date.now(), status: 'active' });
async function saveItem(i: Item) {
  const prev = S.items.find(x => x.id === i.id);
  const prevCat = prev?.categoryId;
  const prevCol = prev ? colId(prev) : undefined;
  if (!i.collectionId) i.collectionId = db.REGULAR_ID;
  // Type: picked automatically once when added, and again only if the item is renamed (a user's own choice stays).
  const renamed = !!prev && prev.name.trim().toLowerCase() !== i.name.trim().toLowerCase();
  if (i.typeId === undefined || (renamed && i.typeBy !== 'user' && i.typeId === prev!.typeId)) {
    const t = guessType(i.name, S.typeFixes, S.customTypes);
    i.typeId = t?.id ?? ''; i.typeBy = 'auto';
    if (t && !prev && (!i.categoryId || i.categoryId === 'other')) i.categoryId = catKey(t.group);
  }
  await db.put('items', i);
  const k = S.items.findIndex(x => x.id === i.id);
  if (k >= 0) S.items[k] = i; else S.items.push(i);
  // Keep spend totals in the same category as the item the user picked.
  if (prevCat && prevCat !== i.categoryId) {
    for (const p of S.purchases.filter(x => x.itemId === i.id && x.categoryId === prevCat)) {
      p.categoryId = i.categoryId; await db.put('purchases', p);
    }
  }
  // Bought-on date changed: keep the stored date on its records in step (used if the item is deleted later).
  if (prev && prev.boughtOn !== i.boughtOn) {
    const at = db.boughtTime(i);
    for (const p of S.purchases.filter(x => x.itemId === i.id)) { p.boughtAt = at; await db.put('purchases', p); }
    for (const e of S.events.filter(x => x.itemId === i.id)) { e.boughtAt = at; await db.put('events', e); }
  }
  // Moved to another collection: its spend and used/binned history move with it.
  if (prevCol && prevCol !== i.collectionId) {
    for (const p of S.purchases.filter(x => x.itemId === i.id)) { p.collectionId = i.collectionId; await db.put('purchases', p); }
    for (const e of S.events.filter(x => x.itemId === i.id)) { e.collectionId = i.collectionId; await db.put('events', e); }
  }
  // Bought it again: tick it off the shopping list
  const same = (s: ShopItem) => !s.done && s.name.toLowerCase() === i.name.toLowerCase();
  const match = S.shop.find(s => same(s) && colId(s) === colId(i)) ?? S.shop.find(same);
  if (match && k < 0) { match.done = true; await db.put('shopping', match); }
}

function frequentCategories(exclude: string[], limit: number): Category[] {
  const stats = new Map<string, { n: number; recent: number }>();
  for (const i of active()) {
    const cur = stats.get(i.categoryId) ?? { n: 0, recent: 0 };
    cur.n++; cur.recent = Math.max(cur.recent, i.addedAt);
    stats.set(i.categoryId, cur);
  }
  const order = new Map(S.cats.map((c, i) => [c.id, i]));
  return S.cats
    .filter(c => !exclude.includes(c.id))
    .sort((a, b) => {
      const as = stats.get(a.id) ?? { n: 0, recent: 0 }, bs = stats.get(b.id) ?? { n: 0, recent: 0 };
      return bs.n - as.n || bs.recent - as.recent || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
    })
    .slice(0, limit);
}
function catQuickChips(selectedId: string) {
  const current = catOf(selectedId);
  const rest = frequentCategories([selectedId], 7);
  return [current, ...rest].map(c => `<button type="button" class="chip ${c.id === selectedId ? 'on' : ''}" data-c="${c.id}">${c.icon} ${esc(c.name)}</button>`).join('')
    + `<button type="button" class="chip more" data-cat-more>More…</button>`;
}
function openNewCategory(onCreated?: (c: Category) => void) { openCategoryEditor(null, onCreated); }
function openCategoryEditor(existing: Category | null, onSaved?: (c: Category) => void) {
  const start = existing?.icon ?? ICON_CHOICES[0];
  let icon = start;
  const custom = existing && !ICON_CHOICES.includes(start) ? start : '';
  const s = sheet(`<label class="field"><span>Name</span><input id="c-name" value="${esc(existing?.name ?? '')}" placeholder="e.g. Baby food"></label>
    <div class="field"><span>Icon</span><div class="icons">${ICON_CHOICES.map(i => `<button class="${i === start ? 'on' : ''}" data-i="${i}">${i}</button>`).join('')}</div>
    <input id="c-custom" placeholder="…or type any emoji" maxlength="4" value="${esc(custom)}"></div>
    <div class="sheet-foot"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="c-save">${existing ? 'Save' : 'Add'}</button></div>`, { title: existing ? 'Edit category' : 'New category' });
  s.el.querySelectorAll<HTMLElement>('[data-i]').forEach(b => b.onclick = () => { icon = b.dataset.i!; $<HTMLInputElement>('#c-custom', s.el).value = ''; s.el.querySelectorAll('[data-i]').forEach(x => x.classList.toggle('on', x === b)); });
  $('#c-save', s.el).onclick = async () => {
    const name = $<HTMLInputElement>('#c-name', s.el).value.trim(); if (!name) return toast('Give it a name');
    const chosen = $<HTMLInputElement>('#c-custom', s.el).value.trim() || icon;
    const c: Category = existing ? { ...existing, name, icon: chosen } : { id: 'c-' + db.uid().slice(0, 8), name, icon: chosen };
    await db.put('categories', c);
    const k = S.cats.findIndex(x => x.id === c.id); if (k >= 0) S.cats[k] = c; else S.cats.push(c);
    s.close();
    if (onSaved) onSaved(c); else render();
  };
  setTimeout(() => $<HTMLInputElement>('#c-name', s.el).focus(), 300);
}
/** Delete any category, built-in ones too. Its items and history move to Other (or Uncategorised if Other is gone). */
async function deleteCategory(id: string) {
  const to = 'other';
  if (id !== to) {
    for (const i of S.items.filter(i => i.categoryId === id)) { i.categoryId = to; await db.put('items', i); }
    for (const p of S.purchases.filter(p => p.categoryId === id)) { p.categoryId = to; await db.put('purchases', p); }
    for (const e of S.events.filter(e => e.categoryId === id)) { e.categoryId = to; await db.put('events', e); }
  }
  await db.del('categories', id);
  S.cats = S.cats.filter(c => c.id !== id);
  expandedCats.delete(id);
  if (S.cat === id) S.cat = 'all';
}
function openCategorySheet(selectedId: string, onPick: (id: string) => void) {
  let current = selectedId;
  const s = sheet(`<div class="search"><span>🔎</span><input id="cat-q" type="search" placeholder="Search categories" autocomplete="off"></div>
    <div id="cat-list"></div>
    <div class="sheet-foot"><button type="button" class="btn tonal" id="cat-new">＋ New category</button></div>`, { title: 'Category', full: true });
  const paint = () => {
    const q = $<HTMLInputElement>('#cat-q', s.el).value.trim().toLowerCase();
    const cats = [...S.cats].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
      .filter(c => !q || c.name.toLowerCase().includes(q) || c.icon.includes(q));
    $('#cat-list', s.el).innerHTML = cats.length
      ? `<ul class="cat-sheet">${cats.map(c => `<li><button type="button" class="cat-row ${c.id === current ? 'on' : ''}" data-c="${c.id}"><span class="cat-row-icon">${c.icon}</span><span class="cat-row-name">${esc(c.name)}</span>${c.id === current ? '<span class="cat-row-check">✓</span>' : ''}</button></li>`).join('')}</ul>`
      : `<div class="empty"><p>No categories match that search.</p></div>`;
    s.el.querySelectorAll<HTMLElement>('.cat-row').forEach(b => b.onclick = () => { onPick(b.dataset.c!); s.close(); });
  };
  $('#cat-q', s.el).addEventListener('input', paint);
  $('#cat-new', s.el).onclick = () => openNewCategory(c => { current = c.id; onPick(c.id); s.close(); });
  paint();
  setTimeout(() => $<HTMLInputElement>('#cat-q', s.el).focus(), 300);
}

// ---------- item editor ----------
// ---------- Pantry Picks: "what can I cook today?" ----------
const R = {
  meals: null as Meal[] | null, fetchedAt: 0, loading: false, error: '',
  day: { date: '', shuffles: 0, offset: 0 } as db.PicksDay, // offset = the set being viewed; back to set 1 each day
  col: db.REGULAR_ID as string, // "Cook from" collection; Regular by default so emergency stock stays untouched
  chipScroll: 0, // keeps the cuisine row where it was after a tap
  memo: { key: '', all: [] as Scored[] },
};
const RECIPES_MAX_AGE = 7 * 864e5;
const cookItems = (col = R.col) => active().filter(i => col === 'all' || colId(i) === col);
/** Pantry for recipes: each item's Type (every form of that food), from the chosen collection. */
const pantryIngredients = (col = R.col): PantryIng[] => cookItems(col).map(i => ({ i, t: typeOf(i) })).filter(x => x.t)
  .map(({ i, t }) => ({ ingredients: typeIngredients(t, S.customTypes), expiring: freshness(i) === 'soon', name: t!.name, mix: t!.mix }))
  .filter(p => p.ingredients.length);
const diets = () => S.settings.diets ?? [];
const cuisines = () => (S.settings.cuisines ?? []).filter(c => REGIONS.some(r => r.id === c));
const cuisineNames = () => cuisines().map(c => REGIONS.find(r => r.id === c)!.name);
/** Every recipe worth showing, in set order. Worked out again only when the pantry, recipes, collection or diets change. */
function bookPicks(col = R.col): Scored[] {
  if (!R.meals) return [];
  const pantry = pantryIngredients(col);
  const day = todayISO(); // the order after the best recipes rotates daily
  const key = `${day}|${R.fetchedAt}|${col}|${diets().join(',')}|${cuisines().join(',')}|${pantry.map(p => `${p.ingredients.join('+')}:${p.expiring ? 1 : 0}`).sort().join(',')}`;
  if (R.memo.key !== key) R.memo = { key, all: allPicks(R.meals, pantry, undefined, diets(), cuisines(), day) };
  return R.memo.all;
}
/** Every matching recipe, 4 per set: no daily cap. */
const setsAvailable = () => setCount(bookPicks());
const viewSet = () => Math.min(R.day.offset, setsAvailable() - 1);
/** The cards in the set being viewed (up to 4). */
function todaysCards(col = R.col): Scored[] {
  const all = bookPicks(col);
  const view = viewSet();
  return all.slice(view * PER_SET, view * PER_SET + PER_SET);
}
async function loadPicksState() {
  const c = await db.getRecipeCache();
  if (c) { R.meals = c.meals; R.fetchedAt = c.fetchedAt; }
  R.day = await db.getPicksDay(todayISO());
  A.day = await db.getAiDay(todayISO());
  F.list = await db.getFavs();
}
/** Recipes are loaded once and kept on the phone; refreshed weekly when online. */
async function ensureRecipes(force = false) {
  if (R.loading) return;
  // Recipes saved before meal types were kept can't be filtered to mains: load them again.
  // An empty saved list (from the old key bug) is never "fresh": load again.
  const fresh = !!R.meals?.length && Date.now() - R.fetchedAt < RECIPES_MAX_AGE && R.meals.every(m => m.category !== undefined);
  if (!force && (fresh || (R.meals?.length && !navigator.onLine))) return;
  R.loading = true; R.error = ''; repaintPicks();
  try {
    const meals = await fetchAllMeals(S.settings.mealdbKey ?? '');
    // Never swap saved recipes for an empty answer.
    if (!meals.length) throw new Error(S.settings.mealdbKey ? "TheMealDB key isn't working. Check it in Settings." : "Recipes didn't load. Try again later.");
    R.meals = meals; R.fetchedAt = Date.now();
    await db.saveRecipeCache({ fetchedAt: R.fetchedAt, meals });
  } catch (e: any) {
    R.error = !navigator.onLine ? "You're offline. Recipes load the first time you're online." : (e?.message || "Recipes didn't load");
  } finally { R.loading = false; repaintPicks(); }
}
function repaintPicks() { if (S.tab === 'items') paintPicksBanner(); else if (S.tab === 'picks') render(); }
function paintPicksBanner() { const el = document.getElementById('picks-banner'); if (el) { el.innerHTML = picksBannerHtml(); bindPicksBanner(); } }
function picksBannerHtml() {
  if (!cookItems().length) return '';
  let line: string;
  if (!R.meals) line = R.loading ? 'Finding ideas from what you have…' : 'Ideas from what you have';
  else {
    const all = bookPicks().slice(0, PER_SET);
    const ready = all.filter(c => c.tier === 1);
    const expiring = new Set(ready.flatMap(c => c.rescue)).size;
    line = ready.length ? `${ready.length} idea${ready.length === 1 ? '' : 's'} from what you have${expiring ? ` · ${expiring} expiring soon` : ''}`
      : all.length ? `${all.length} idea${all.length === 1 ? '' : 's'} if you buy a few things` : 'No ideas yet: add a few groceries';
  }
  return `<button class="banner picks" id="picks-open"><span>🍳</span><span><b>What to cook today?</b><br><small>${esc(line)}</small></span><span>›</span></button>`;
}
function bindPicksBanner() { $('#picks-open')?.addEventListener('click', () => { S.tab = 'picks'; render(); window.scrollTo(0, 0); }); }

/** "✓ Main: Chickpeas" when the main ingredient is in the pantry; "🛒 Buy chicken" when it isn't. */
const regionName = (id: Region) => REGIONS.find(r => r.id === id)?.name ?? '';
function mainLine(c: Scored) {
  if (!c.hero) return '';
  const hit = c.hits[canonical(c.hero)];
  return hit ? `<span class="main-ok">✓ Main: ${esc(hit.name)}</span>` : `<span class="shop-for">🛒 Buy ${esc(c.hero)}</span>`;
}
function pickCardHtml(c: Scored) {
  return `<div class="card-wrap">${heartBtn(favId('book', c.meal.id))}<button class="pick${c.tier === 3 ? ' is-weak' : ''}" data-meal="${esc(c.meal.id)}">
    <img src="${esc(c.meal.thumb)}" alt="" loading="lazy">
    <span class="pick-body"><span class="pick-region">${esc(regionName(c.region))}</span><b class="pick-name">${esc(c.meal.name)}</b>
    ${mainLine(c)}<span class="pick-have">Have ${c.have} of ${c.total}</span>${c.tier === 3 ? '<span class="weak">⚠️ Not a good match</span>' : ''}${c.rescue.length ? `<span class="rescue">⏰ Uses ${c.rescue.length} expiring</span>` : ''}</span></button></div>`;
}
function cookFromSelect() {
  return `<label class="cook-from"><span class="muted small">Cook from</span><select id="pk-col" class="sort col-filter" aria-label="Cook from collection">
    ${sortedCols().map(c => `<option value="${esc(c.id)}" ${R.col === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    <option value="all" ${R.col === 'all' ? 'selected' : ''}>All collections</option></select></label>`;
}
function picksView() {
  if (R.col !== 'all' && !S.cols.some(c => c.id === R.col)) R.col = db.REGULAR_ID;
  const cards = todaysCards();
  const sets = setsAvailable();
  const view = viewSet();
  const total = bookPicks().length;
  const dietNote = diets().length ? `<p class="muted small">Diet: ${esc(diets().map(d => DIETS.find(x => x.id === d)?.name ?? d).join(', '))} · <button class="link" data-settings>change</button></p>` : '';
  let body: string;
  if (!R.meals && R.loading) body = '<div class="empty"><div class="spinner"></div><p>Loading recipes… This happens once; after that they work offline.</p></div>';
  else if (!R.meals) body = `<div class="empty"><div class="empty-icon">🍳</div><h3>Recipes didn't load</h3><p>${esc(R.error || 'Connect to the internet to load recipes the first time.')}</p><button class="btn tonal" id="pk-retry">Try again</button></div>`;
  else if (!cookItems().length) body = `<div class="empty"><div class="empty-icon">🥕</div><h3>Nothing in ${esc(R.col === 'all' ? 'your pantry' : colOf(R.col).name)}</h3><p>Add groceries, or cook from another collection.</p></div>`;
  else if (!cards.length) body = '<div class="empty"><div class="empty-icon">🥕</div><h3>No ideas yet</h3><p>None of the recipes use what you have. Add a few more groceries, or check the Type on your items.</p></div>';
  else body = `<div class="picks-grid" id="pk-grid">${cards.map(pickCardHtml).join('')}</div>
    ${view === sets - 1 && sets > 1 ? `<p class="muted small center">That's all the recipes for what you have.</p>` : ''}`;
  // Sets: swipe or tap ‹ ›. Dots for a few sets, "Set 3 of 18" for many.
  const dots = sets <= 8 ? `<span class="dots" aria-hidden="true">${Array.from({ length: sets }, (_, k) => `<i class="${k === view ? 'on' : ''}"></i>`).join('')}</span>` : '';
  const nav = R.meals && cards.length && sets > 1 ? `<div class="sets">
      <button class="icon-btn" id="pk-prev" aria-label="Previous set" ${view > 0 ? '' : 'disabled'}>‹</button>
      <span class="set-label">Set ${view + 1} of ${sets}${dots}</span>
      <button class="icon-btn" id="pk-next" aria-label="Next set" ${view < sets - 1 ? '' : 'disabled'}>›</button></div>` : '';
  return `<header class="hdr"><h1>Pantry Picks</h1>${gearBtn()}</header>
    <div class="row-between picks-top">${cookFromSelect()}<button class="btn-filter ${F.list.length ? 'on' : ''}" id="pk-saved">❤️ Saved${F.list.length ? ` (${F.list.length})` : ''}</button></div>
    <div class="chips cuisine-chips" role="group" aria-label="Cuisine"><span class="muted small">Cuisine:</span>
      <button class="chip ${cuisines().length ? '' : 'on'}" data-cuisine="">All</button>${REGIONS.map(r => `<button class="chip ${cuisines().includes(r.id) ? 'on' : ''}" data-cuisine="${r.id}">${r.icon} ${esc(r.name)}</button>`).join('')}</div>
    ${dietNote}
    ${aiChefHtml()}
    <h3 class="book-h">📖 From the recipe book${R.meals && total ? ` <small class="muted book-count">${total} recipe${total === 1 ? '' : 's'} match</small>` : ''}</h3>
    ${nav}
    ${body}
    ${R.error && R.meals ? `<p class="muted center">${esc(R.error)}</p>` : ''}
    <p class="muted center small">Recipes from TheMealDB</p>`;
}
function bindPicks() {
  $('#pk-retry')?.addEventListener('click', () => ensureRecipes(true));
  $<HTMLSelectElement>('#pk-col')?.addEventListener('change', e => { R.col = (e.target as HTMLSelectElement).value; A.error = ''; render(); });
  const row = document.querySelector<HTMLElement>('.cuisine-chips');
  if (row) { row.scrollLeft = R.chipScroll; row.addEventListener('scroll', () => { R.chipScroll = row.scrollLeft; }, { passive: true }); }
  // Cuisine: pick one or several, or All. Remembered for next time; the recipe book starts again at set 1.
  document.querySelectorAll<HTMLElement>('[data-cuisine]').forEach(b => b.onclick = async () => {
    const id = b.dataset.cuisine!;
    const set = new Set(cuisines());
    if (!id) set.clear(); else if (set.has(id)) set.delete(id); else set.add(id);
    S.settings.cuisines = REGIONS.map(r => r.id).filter(r => set.has(r));
    if (S.settings.cuisines.length === REGIONS.length) S.settings.cuisines = [];
    await db.saveSettings(S.settings);
    R.day = { ...R.day, offset: 0 }; await db.savePicksDay(R.day);
    const x = window.scrollY; render(); window.scrollTo(0, x);
  });
  const go = async (offset: number) => {
    const x = window.scrollY;
    R.day = { ...R.day, offset }; await db.savePicksDay(R.day); render(); window.scrollTo(0, x);
  };
  const step = (d: number) => { const n = viewSet() + d; if (n >= 0 && n < setsAvailable()) void go(n); else bounce(d); };
  $('#pk-prev')?.addEventListener('click', () => step(-1));
  $('#pk-next')?.addEventListener('click', () => step(1));
  // Swipe left for the next set, right to go back (a clear sideways swipe, so scrolling the page still works).
  const grid = document.getElementById('pk-grid');
  const bounce = (d: number) => { if (!grid) return; grid.classList.remove('bounce-l', 'bounce-r'); void grid.offsetWidth; grid.classList.add(d > 0 ? 'bounce-l' : 'bounce-r'); };
  if (grid) {
    let x0 = 0, y0 = 0, t0 = 0;
    grid.addEventListener('touchstart', e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; t0 = Date.now(); }, { passive: true });
    grid.addEventListener('touchend', e => {
      const t = e.changedTouches[0]; const dx = t.clientX - x0, dy = t.clientY - y0;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - t0 < 800) step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }
  document.querySelectorAll<HTMLElement>('[data-meal]').forEach(b => b.onclick = () => { const c = todaysCards().find(x => x.meal.id === b.dataset.meal); if (c) openRecipe(c); });
  bindHearts(document.getElementById('pk-grid'), () => { const x = window.scrollY; render(); window.scrollTo(0, x); });
  $('#pk-saved')?.addEventListener('click', openSavedSheet);
  bindAiChef();
  void ensureRecipes();
}
async function addToShopping(names: string[]) {
  let n = 0;
  for (const name of names) {
    if (S.shop.some(x => !x.done && x.name.trim().toLowerCase() === name.trim().toLowerCase())) continue;
    const si: ShopItem = { id: db.uid(), name, done: false, addedAt: Date.now(), collectionId: db.REGULAR_ID };
    await db.put('shopping', si); S.shop.push(si); n++;
  }
  toast(n ? `Added ${n} to your shopping list` : 'Already on your shopping list');
}
function openRecipe(c: Scored) {
  const rows = c.meal.ingredients.map(i => {
    const basic = isBasic(i.name);
    const hit = basic ? undefined : c.hits[canonical(i.name)];
    return `<li class="${basic ? 'basic' : hit ? 'have' : 'need'}"><span class="tick">${basic ? '·' : hit ? '✓' : '○'}</span><span>${esc(i.name)}${i.measure ? ` <small class="muted">${esc(i.measure)}</small>` : ''}${hit?.expiring ? ' <small class="rescue">expiring</small>' : ''}</span></li>`;
  }).join('');
  const missing = c.missing;
  const note = c.tier === 3 ? `<div class="warn-box"><p>⚠️ Not a good match: you have ${c.have} of ${c.total} ingredients.</p></div>`
    : !c.heroOk ? `<div class="warn-box"><p>🛒 You don't have the main ingredient (${esc(c.hero ?? '')}).</p></div>` : '';
  const s = sheet(`<img class="recipe-img" src="${esc(c.meal.thumb)}" alt="">
    <div class="fav-row" data-favrow="${favId('book', c.meal.id)}"></div>
    ${note}
    <p class="muted">${esc(regionName(c.region))} · ${esc(c.meal.area)} · Have ${c.have} of ${c.total}${c.rescue.length ? ` · uses ${esc(c.rescue.join(', '))}` : ''}</p>
    <h3>Ingredients</h3><ul class="plain recipe-ings">${rows}</ul>
    <p class="muted small">Salt, pepper, oil and water aren't counted.</p>
    <h3>Steps</h3><ol class="recipe-steps">${splitSteps(c.meal.steps).map(t => `<li>${esc(t)}</li>`).join('')}</ol>
    <div class="sheet-foot"><button class="btn ghost" data-close>Close</button><button class="btn primary" id="rc-add" ${missing.length ? '' : 'disabled'}>${missing.length ? `Add missing to list (${missing.length})` : 'You have everything'}</button></div>`, { full: true, title: c.meal.name });
  $('#rc-add', s.el).onclick = async () => { await addToShopping(missing); s.close(); render(); };
  paintFavRow(s.el);
}

// ---------- AI Chef: personalised meals (own AI key for now; paid feature at launch) ----------
// 3 taps a day shared across collections; a tap only counts when it works. Each collection keeps its own meals.
const A = { day: { date: '', uses: 0, byCol: {} } as db.AiDay, loading: false, error: '', sheet: null as null | { el: HTMLElement; close: () => void } };
const CUISINE_COLOURS: [RegExp, string][] = [[/indian|pakistan|desi/i, '#f59e0b,#ef4444'], [/ital|greek|medit|spanish|french|turk|leban|middle/i, '#22c55e,#0ea5e9'], [/chin|japan|malay|thai|asia|korea|viet/i, '#ef4444,#ec4899'], [/aus|brit|irish|american/i, '#6366f1,#22c55e'], [/mexic/i, '#f97316,#84cc16']];
const cuisineGradient = (c: string) => (CUISINE_COLOURS.find(([re]) => re.test(c))?.[1] ?? '#8b5cf6,#ec4899');
const aiEmoji = (m: AiMeal, big = false) => `<div class="${big ? 'recipe-img' : 'ai-img'} ai-illu" style="background:linear-gradient(135deg,${cuisineGradient(m.cuisine)})"><span>${esc(m.emoji)}</span></div>`;
const aiCol = () => A.day.byCol[R.col];
const colLabel = () => R.col === 'all' ? 'all collections' : colOf(R.col).name;
/** What AI Chef may cook with in the chosen collection: one entry per Type used for recipes. */
function chefPantry(): ChefPantry[] {
  const seen = new Map<string, ChefPantry>();
  for (const i of cookItems()) {
    const t = typeOf(i); const ings = typeIngredients(t, S.customTypes);
    if (!t || !ings.length) continue;
    const prev = seen.get(t.id);
    seen.set(t.id, { type: t.name, ings, expiring: (prev?.expiring ?? false) || freshness(i) === 'soon' });
  }
  return [...seen.values()];
}
/** On Pantry Picks: just the magic button. AI meals open in their own neon pop-up. */
function aiChefHtml() {
  const left = Math.max(0, AI_PER_DAY - A.day.uses);
  const enough = chefPantry().length >= MIN_TYPES;
  const c = aiCol();
  const saved = c?.sets.flat().length ?? 0;
  const keyNote = hasKey(S.settings) ? '' : '<p class="muted small center">Uses your AI key: add a free Gemini key in ⚙️ Settings.</p>';
  const title = saved ? `See your AI recipes (${saved})` : 'Make my recipes';
  const sub = saved ? `${c!.day && c!.day !== todayISO() ? `From ${esc(shortDay(c!.day))}` : 'Today'} for ${esc(colLabel())} · tap to open` : !enough ? `Not enough ingredients in ${esc(colLabel())} yet` : `Personalised meals from your ${esc(colLabel())} groceries`;
  return `<button class="magic" id="ai-go" ${!saved && (!left || !enough) ? 'disabled' : ''}>
      <span class="magic-icon">✨🪄</span><span class="magic-text"><b>${title}</b><small>${sub}</small></span></button>
    <p class="muted small center ai-left">${left ? `${left} of ${AI_PER_DAY} left today` : 'No AI recipes left today'} · shared across all collections</p>
    ${keyNote}${!A.sheet && A.error ? `<p class="muted center">${esc(A.error)}</p>` : ''}`;
}
function bindAiChef() {
  $('#ai-go')?.addEventListener('click', () => { const c = aiCol(); if (c?.sets.length) openAiSheet(); else void startAiRecipes(); });
}
/** The AI Chef pop-up: its own screen with a neon border, sets, "make more" and a close button. */
function openAiSheet() {
  if (A.sheet) return paintAiSheet();
  const s = sheet('<div id="ai-body"></div>', { full: true, title: `✨ AI Chef · ${colLabel()}`, beforeClose: () => { A.sheet = null; A.error = ''; if (S.tab === 'picks') render(); return true; } });
  s.el.classList.add('neon');
  A.sheet = s;
  paintAiSheet();
}
function paintAiSheet() {
  const body = A.sheet?.el.querySelector<HTMLElement>('#ai-body');
  if (!body) return;
  const left = Math.max(0, AI_PER_DAY - A.day.uses);
  const enough = chefPantry().length >= MIN_TYPES;
  const c = aiCol();
  const pantry = chefPantry();
  const old = !!c?.sets.length && c.day !== todayISO(); // ideas from an earlier day: kept until new ones are made
  const usedUp = !!c && !old && c.full === false && c.sig === pantrySig(pantry, cuisines());
  const lastSet = c?.sets[c.sets.length - 1] ?? [];
  const card = (m: AiMeal) => `<div class="card-wrap">${heartBtn(favId('ai', m.id))}<button class="ai-card" data-ai="${esc(m.id)}">${aiEmoji(m)}
      <span class="ai-body"><span class="pick-region">✨ AI · ${esc(m.cuisine || 'Home style')} · ${m.minutes} min</span><b class="pick-name">${esc(m.name)}</b>
      ${m.mainHave ? `<span class="main-ok">✓ Main: ${esc(m.main)}</span>` : `<span class="shop-for">🛒 Buy ${esc(m.main)}</span>`}
      <span class="pick-have">Have ${m.ingredients.filter(i => i.have).length} of ${m.ingredients.length}${m.buy.length ? ` · Buy: ${esc(m.buy.slice(0, 3).join(' + '))}` : ''}</span>
      ${m.swaps[0] ? `<span class="muted small">🔁 ${esc(m.swaps[0])}</span>` : ''}</span></button></div>`;
  // One list, newest tap first; the latest tap's meals under "New".
  const older = (c?.sets.slice(0, -1) ?? []).slice().reverse().flat();
  const cards = !lastSet.length ? '' : old
    ? `<h4 class="ai-h">From ${esc(shortDay(c!.day))}</h4>${[...lastSet, ...older].map(card).join('')}`
    : `${c!.sets.length > 1 ? '<h4 class="ai-h">✨ New</h4>' : ''}${lastSet.map(card).join('')}${older.length ? `<h4 class="ai-h">Earlier</h4>${older.map(card).join('')}` : ''}`;
  const fewer = c && !old && c.full === false && lastSet.length ? `<p class="muted small center">Only ${lastSet.length} good idea${lastSet.length === 1 ? '' : 's'} from what you have in ${esc(colLabel())}${usedUp ? '' : '. Add a few groceries for more'}.</p>` : '';
  body.innerHTML = `<p class="muted small center ai-left">${left ? `${left} of ${AI_PER_DAY} left today` : 'No AI recipes left today'} · shared across all collections</p>
    ${A.loading ? '<div class="ai-loading"><div class="ai-wand">🪄</div><b>Cooking up ideas…</b><p class="muted">Mixing what you have into something tasty</p></div>' : ''}
    ${A.error ? `<div class="warn-box"><p>${esc(A.error)}</p></div>` : ''}
    ${!A.loading && fewer ? fewer : ''}
    ${!A.loading ? `<button class="magic small-magic" id="ai-more" ${!left || !enough || usedUp ? 'disabled' : ''}><span class="magic-icon">✨</span><span class="magic-text"><b>${old ? 'Make today’s recipes' : lastSet.length ? 'Make more recipes' : 'Make my recipes'}</b><small>${!enough ? `Not enough ingredients in ${esc(colLabel())}` : usedUp ? `That's all the good ideas for what's in ${esc(colLabel())} right now. Add groceries to get new ones.` : left ? `${left} left today` : 'No more today'}</small></span></button>` : ''}
    <p class="ai-info">ⓘ Ideas stay until you make new ones on another day. Tap ♡ to keep one forever in <b>❤️ Saved</b>.</p>
    ${!A.loading && cards ? `<div class="ai-list">${cards}</div>` : ''}
    <p class="muted small center">Made by AI from your groceries. Check allergens and labels yourself.</p>`;
  body.querySelector('#ai-more')?.addEventListener('click', () => void startAiRecipes());
  body.querySelectorAll<HTMLElement>('[data-ai]').forEach(b => b.onclick = () => { const m = aiCol()?.sets.flat().find(x => x.id === b.dataset.ai); if (m) openAiRecipe(m); });
  bindHearts(body, paintAiSheet);
}
/** On the last tap of the day, check first: "Use it for Regular?" */
async function startAiRecipes() {
  if (A.loading) return;
  if (A.day.date !== todayISO()) A.day = await db.getAiDay(todayISO());
  if (A.day.uses >= AI_PER_DAY) return toast('No more AI recipes today');
  if (!hasKey(S.settings)) { A.sheet?.close(); A.sheet = null; toast('Add your AI key in Settings first'); S.tab = 'settings'; render(); return; }
  if (chefPantry().length < MIN_TYPES) { A.error = `Not enough ingredients in ${colLabel()} yet. Add a few groceries first.`; if (A.sheet) paintAiSheet(); else render(); return; }
  const cc = aiCol();
  const stale = !!cc?.sets.length && cc.day !== todayISO();
  if (cc && !stale && cc.full === false && cc.sig === pantrySig(chefPantry(), cuisines())) { openAiSheet(); return; } // all good ideas already made for these groceries
  // First tap on a new day clears the earlier ideas (saved ones stay): check first if any aren't saved.
  const unsaved = stale ? cc!.sets.flat().filter(m => !isFav(favId('ai', m.id))).length : 0;
  if (unsaved) {
    const last = A.day.uses === AI_PER_DAY - 1;
    const s = sheet(`<p>This clears <b>${unsaved} idea${unsaved === 1 ? '' : 's'}</b> from ${esc(shortDay(cc!.day))} that you haven't saved.</p>
      <p>Tap ♡ on any you want to keep. Saved recipes stay in <b>❤️ Saved</b>.</p>
      ${last ? `<p class="muted">This is also your last AI try today, for <b>${esc(colLabel())}</b>.</p>` : ''}
      <div class="exp-actions"><button class="btn tonal" id="ai-review">Review &amp; save first</button><button class="btn primary" id="ai-clear">Clear &amp; make new</button></div>`, { title: 'Make today’s ideas?' });
    $('#ai-review', s.el).onclick = () => { s.close(); openAiSheet(); };
    $('#ai-clear', s.el).onclick = () => { s.close(); openAiSheet(); void makeAiRecipes(); };
    return;
  }
  if (A.day.uses === AI_PER_DAY - 1) {
    const s = sheet(`<p>This is your last AI try today. Use it for <b>${esc(colLabel())}</b>?</p>
      <div class="sheet-foot"><button class="btn ghost" data-close>Not now</button><button class="btn primary" id="ai-last">Yes, make recipes</button></div>`, { title: 'Last AI try today' });
    $('#ai-last', s.el).onclick = () => { s.close(); openAiSheet(); void makeAiRecipes(); };
    return;
  }
  openAiSheet();
  await makeAiRecipes();
}
async function makeAiRecipes() {
  const col = R.col;
  const pantry = chefPantry();
  const count = AI_TARGET;
  A.loading = true; A.error = ''; paintAiSheet();
  const before = A.day.byCol[col];
  const prev = before?.day === todayISO() ? before : undefined; // earlier days' ideas are cleared by this tap
  const cleared = !prev && !!before?.sets.length;
  // Don't repeat today's ideas or saved ones (recent saves only, so the request stays small).
  const avoid = [...new Set([...(prev?.sets ?? []).flat().map(m => m.name), ...F.list.filter(f => f.ai).slice(-30).map(f => f.ai!.name)])];
  const ask = async () => {
    const prompt = chefPrompt(pantry, { diets: diets(), people: S.settings.people ?? 2, spice: S.settings.spice ?? 'medium', avoid, count, cuisines: cuisineNames() });
    let j: any;
    try { j = await askAI(S.settings, prompt, undefined, 0.5); }
    catch (e: any) { if (e?.raw) j = salvageMeals(e.raw); else throw e; } // broken text: keep the recipes that can be read
    return parseChef(j, pantry, { diets: diets(), max: count });
  };
  try {
    let meals: AiMeal[] = [];
    // One quiet retry if nothing usable came back. A tap only counts when it works.
    for (let attempt = 0; attempt < 2 && !meals.length; attempt++) {
      try { meals = await ask(); } catch (e: any) { if (e?.limit || attempt === 1) throw e; } // AI limit: retrying would only waste a request
    }
    if (!meals.length) throw new Error('no meals');
    const sets = [...(prev?.sets ?? []), meals];
    const full = meals.length >= AI_TARGET;
    A.day = { ...A.day, date: todayISO(), uses: A.day.uses + 1, byCol: { ...A.day.byCol, [col]: { sets, view: sets.length - 1, full, day: todayISO(), ...(full ? {} : { sig: pantrySig(pantry, cuisines()) }) } } };
    await db.saveAiDay(A.day);
    if (cleared) { const n = F.list.length; toast(n ? `Earlier ideas cleared. Your ${n} saved recipe${n === 1 ? ' is' : 's are'} in ❤️ Saved.` : 'Earlier ideas cleared. Tap ♡ to keep ones you like.'); }
  } catch (e: any) {
    A.error = !navigator.onLine ? "You're offline. AI recipes need the internet."
      : e?.limit ? `${e.message} (This didn't use a try.)` : 'Something went wrong. Please try again. (This didn\'t use a try.)';
  } finally { A.loading = false; paintAiSheet(); if (S.tab === 'picks') render(); }
}
function openAiRecipe(m: AiMeal) {
  const rows = m.ingredients.map(i => {
    const basic = isBasic(i.name);
    return `<li class="${basic ? 'basic' : i.have ? 'have' : 'need'}"><span class="tick">${basic ? '·' : i.have ? '✓' : '○'}</span><span>${esc(i.name)}${i.qty ? ` <small class="muted">${esc(i.qty)}</small>` : ''}</span></li>`;
  }).join('');
  const s = sheet(`${aiEmoji(m, true)}
    <div class="fav-row" data-favrow="${favId('ai', m.id)}"></div>
    <p class="muted">✨ AI Chef · ${esc(m.cuisine)} · ${m.minutes} min · ${m.mainHave ? `✓ Main: ${esc(m.main)}` : `🛒 Buy ${esc(m.main)}`}</p>
    <h3>Ingredients</h3><ul class="plain recipe-ings">${rows}</ul>
    ${m.swaps.length ? `<h3>Swaps</h3><ul class="plain swaps">${m.swaps.map(x => `<li>🔁 ${esc(x)}</li>`).join('')}</ul>` : ''}
    <h3>Steps</h3><ol class="recipe-steps">${m.steps.map(t => `<li>${esc(t)}</li>`).join('')}</ol>
    <p class="muted small">Made by AI from your groceries. Check allergens and labels yourself.</p>
    <div class="sheet-foot"><button class="btn ghost" data-close>Close</button><button class="btn primary" id="ai-add" ${m.buy.length ? '' : 'disabled'}>${m.buy.length ? `Add missing to list (${m.buy.length})` : 'You have everything'}</button></div>`, { full: true, title: m.name });
  $('#ai-add', s.el).onclick = async () => { await addToShopping(m.buy); s.close(); render(); paintAiSheet(); };
  paintFavRow(s.el);
}

// ---------- ❤️ Saved recipes: AI and recipe book in one list, kept until un-saved ----------
const F = { list: [] as db.Fav[] };
const favId = (kind: db.Fav['kind'], id: string) => `${kind}:${id}`;
const isFav = (id: string) => F.list.some(f => f.id === id);
const shortDay = (iso?: string) => iso ? new Date(`${iso}T00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) : 'earlier';
const heartBtn = (id: string) => `<button class="heart ${isFav(id) ? 'on' : ''}" data-fav="${esc(id)}" aria-pressed="${isFav(id)}" aria-label="${isFav(id) ? 'Remove from saved' : 'Save recipe'}">${isFav(id) ? '❤️' : '♡'}</button>`;
/** Save or un-save. Finds the recipe on screen (today's AI ideas or the recipe book) or in the saved list. */
async function toggleFav(id: string) {
  if (isFav(id)) {
    F.list = F.list.filter(f => f.id !== id); await db.saveFavs(F.list);
    toast('Removed from ❤️ Saved'); return;
  }
  const [kind, rid] = [id.slice(0, id.indexOf(':')) as db.Fav['kind'], id.slice(id.indexOf(':') + 1)];
  const ai = kind === 'ai' ? Object.values(A.day.byCol).flatMap(c => c.sets.flat()).find(m => m.id === rid) : undefined;
  const meal = kind === 'book' ? R.meals?.find(m => m.id === rid) : undefined;
  if (!ai && !meal) return;
  F.list = [...F.list, { id, kind, savedAt: Date.now(), ...(ai ? { ai } : { meal }) }]; await db.saveFavs(F.list);
  toast('Saved to ❤️ Saved');
}
function bindHearts(root: ParentNode | null, repaint: () => void) {
  root?.querySelectorAll<HTMLElement>('[data-fav]').forEach(b => b.onclick = async e => { e.stopPropagation(); await toggleFav(b.dataset.fav!); repaint(); });
}
/** The save row on a recipe page; AI ideas also say when they'd be cleared. */
function paintFavRow(root: HTMLElement) {
  const row = root.querySelector<HTMLElement>('[data-favrow]'); if (!row) return;
  const id = row.dataset.favrow!, on = isFav(id);
  row.innerHTML = `<button class="btn ${on ? 'tonal' : 'ghost'} fav-btn" id="fav-toggle">${on ? '❤️ Saved' : '♡ Save recipe'}</button>
    <small class="muted">${on ? 'Kept in ❤️ Saved until you remove it' : id.startsWith('ai:') ? 'Not saved · clears when you make new ideas on another day' : 'Save it to find it again in ❤️ Saved'}</small>`;
  $('#fav-toggle', row).onclick = async () => { await toggleFav(id); paintFavRow(root); if (A.sheet) paintAiSheet(); if (S.tab === 'picks' && !A.sheet) { const x = window.scrollY; render(); window.scrollTo(0, x); } };
}
/** A saved recipe book recipe, scored against what's in the current collection now. */
function scoredFor(meal: Meal): Scored {
  return bookPicks().find(c => c.meal.id === meal.id) ?? scoreMeal(meal, pantryIngredients(R.col)) ?? {
    meal, region: '' as Region, have: 0, total: meal.ingredients.length, ratio: 0, rescue: [], heroOk: true, tier: 1, hits: {},
    missing: meal.ingredients.map(i => i.name).filter(n => !isBasic(n)),
  };
}
function openSavedSheet() {
  const s = sheet('<div id="sv-body"></div>', { full: true, title: '❤️ Saved recipes' });
  const paint = () => {
    const list = F.list.slice().reverse();
    $('#sv-body', s.el).innerHTML = list.length ? `<p class="muted small">Kept until you remove them. Tap ♡ to remove.</p><div class="ai-list">${list.map(f => {
      const name = f.ai?.name ?? f.meal?.name ?? '';
      const pic = f.ai ? aiEmoji(f.ai) : `<img class="ai-img" src="${esc(f.meal!.thumb)}" alt="" loading="lazy">`;
      const sub = f.ai ? `✨ AI · ${esc(f.ai.cuisine || 'Home style')} · ${f.ai.minutes} min` : `📖 ${esc(f.meal!.area)}`;
      return `<div class="card-wrap">${heartBtn(f.id)}<button class="ai-card" data-open="${esc(f.id)}">${pic}<span class="ai-body"><span class="pick-region">${sub}</span><b class="pick-name">${esc(name)}</b><span class="muted small">Saved ${esc(new Date(f.savedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }))}</span></span></button></div>`;
    }).join('')}</div>` : '<div class="empty"><div class="empty-icon">❤️</div><h3>No saved recipes yet</h3><p>Tap ♡ on any recipe, from AI Chef or the recipe book, to keep it here.</p></div>';
    bindHearts(s.el, () => { paint(); if (S.tab === 'picks') render(); });
    s.el.querySelectorAll<HTMLElement>('[data-open]').forEach(b => b.onclick = () => {
      const f = F.list.find(x => x.id === b.dataset.open); if (!f) return;
      if (f.ai) openAiRecipe(f.ai); else if (f.meal) openRecipe(scoredFor(f.meal));
    });
  };
  paint();
}

// ---------- food Types ----------
const typeOf = (i: { typeId?: string }) => typeById(i.typeId, S.customTypes);
const allTypes = () => [...FOOD_TYPES, ...S.customTypes];
function typeLabel(t?: FoodType) { return t ? `${t.icon} ${t.name}` : 'Choose a type'; }
/** The user's choice is remembered for this product name, like learned receipt categories. */
async function rememberType(name: string, typeId: string) {
  const key = fixKey(name);
  if (!key || S.typeFixes[key] === typeId) return;
  S.typeFixes[key] = typeId;
  await db.saveTypeFixes(S.typeFixes);
}
/** Items the app couldn't place get a Type from AI straight away (only with the AI toggle on and a key). */
async function aiTypes(items: Item[]) {
  if (S.settings.useAiScan === false || !hasKey(S.settings)) return;
  const todo = items.filter(i => !i.typeId && i.typeBy !== 'user' && !(fixKey(i.name) in S.typeFixes));
  if (!todo.length) return;
  try {
    const names = allTypes().map(t => t.name.toLowerCase());
    const sug = await suggestIngredients(S.settings, todo.map(i => i.name), names);
    let changed = false;
    for (const i of todo) {
      const pick = sug[i.name.trim().toLowerCase()];
      const t = allTypes().find(x => x.name.toLowerCase() === pick);
      const live = S.items.find(x => x.id === i.id);
      if (!t || !live || live.typeId || live.typeBy === 'user') continue;
      live.typeId = t.id; live.typeBy = 'ai'; live.categoryId = catKey(t.group); await db.put('items', live); changed = true;
    }
    if (changed && S.tab === 'items') render();
  } catch { /* stays without a type */ }
}
/** Pick a Type: search, grouped list, your own types, or add a new one. */
function openTypeSheet(currentId: string | undefined, onPick: (t: FoodType | null) => void) {
  const s = sheet(`<div class="search"><span>🔎</span><input id="ts-q" placeholder="Search types, e.g. tomatoes" autocomplete="off"></div>
    <div id="ts-list"></div>
    <div class="sheet-foot"><button class="btn ghost" id="ts-none">No type</button><button class="btn tonal" id="ts-new">＋ New type</button></div>`, { full: true, title: 'Choose type' });
  const paint = () => {
    const q = canonical($<HTMLInputElement>('#ts-q', s.el).value);
    const match = (t: FoodType) => !q || canonical(t.name).includes(q) || t.ings.some(i => canonical(i).includes(q));
    const btn = (t: FoodType) => `<button class="chip type-chip ${t.id === currentId ? 'on' : ''}" data-type="${esc(t.id)}">${t.icon} ${esc(t.name)}</button>`;
    const secs = [...TYPE_SECTIONS.map(([title, ids]) => [title, ids.map(id => typeById(id)!)] as [string, FoodType[]]), ['⭐ Your types', S.customTypes] as [string, FoodType[]]]
      .map(([title, list]) => [title, list.filter(match)] as [string, FoodType[]]).filter(([, list]) => list.length);
    $('#ts-list', s.el).innerHTML = secs.length ? secs.map(([title, list]) => `<h4 class="ts-h">${esc(title)}</h4><div class="chips wrap">${list.map(btn).join('')}</div>`).join('')
      : `<p class="muted">No type called “${esc($<HTMLInputElement>('#ts-q', s.el).value)}”. Add it as a new type.</p>`;
    s.el.querySelectorAll<HTMLElement>('[data-type]').forEach(b => b.onclick = () => { s.close(); onPick(typeById(b.dataset.type, S.customTypes) ?? null); });
  };
  $('#ts-q', s.el).addEventListener('input', paint);
  $('#ts-none', s.el).onclick = () => { s.close(); onPick(null); };
  $('#ts-new', s.el).onclick = () => openNewType($<HTMLInputElement>('#ts-q', s.el).value.trim(), t => { s.close(); onPick(t); });
  paint();
}
/** A type of the user's own. Its name is matched against recipe ingredients; "works like" adds a built-in type's ones. */
function openNewType(name: string, onCreated: (t: FoodType) => void) {
  const s = sheet(`<label class="field"><span>Name</span><input id="nt-name" value="${esc(name)}" placeholder="e.g. Halloumi" autocomplete="off"></label>
    <label class="field"><span>Group</span><select id="nt-group">${displayCats().map(c => `<option value="${esc(c.id)}">${c.icon} ${esc(c.name)}</option>`).join('')}</select></label>
    <label class="field"><span>Works like <small class="muted">optional, for recipes</small></span><select id="nt-like"><option value="">— none —</option>
      ${TYPE_SECTIONS.map(([title, ids]) => `<optgroup label="${esc(title)}">${ids.map(id => typeById(id)!).filter(t => t.ings.length).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>
    <p class="muted">Recipes that use its name count it. “Works like” makes it count wherever that type would.</p>
    <div class="sheet-foot"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="nt-save">Add type</button></div>`, { title: 'New type' });
  $('#nt-save', s.el).onclick = async () => {
    const n = $<HTMLInputElement>('#nt-name', s.el).value.trim(); if (!n) return toast('Give it a name');
    if (allTypes().some(t => t.name.toLowerCase() === n.toLowerCase())) return toast('That type already exists');
    const like = $<HTMLSelectElement>('#nt-like', s.el).value;
    const t: FoodType = { id: 'ct-' + db.uid().slice(0, 8), name: n, icon: '⭐', group: $<HTMLSelectElement>('#nt-group', s.el).value, ings: [], custom: true, ...(like ? { worksLike: like } : {}) };
    S.customTypes.push(t); await db.saveCustomTypes(S.customTypes);
    s.close(); onCreated(t);
  };
  setTimeout(() => $<HTMLInputElement>('#nt-name', s.el).focus(), 300);
}
/** <option>s for a Type select (receipt review). */
function typeOptions(sel?: string) {
  return `<option value="">— type —</option>${TYPE_SECTIONS.map(([title, ids]) => `<optgroup label="${esc(title)}">${ids.map(id => typeById(id)!).map(t => `<option value="${esc(t.id)}" ${t.id === sel ? 'selected' : ''}>${t.icon} ${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}
    ${S.customTypes.length ? `<optgroup label="⭐ Your types">${S.customTypes.map(t => `<option value="${esc(t.id)}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>` : ''}`;
}

function editItem(existing: Item | null, prefill: Partial<Item> = {}, autoCat = false, nextAdd: 'barcode' | 'menu' | 'none' | null = null) {
  const it: Item = existing ? { ...existing } : { ...blank(), ...prefill };
  let dirty = false;
  const markDirty = () => { dirty = true; };
  const s = sheet(`
    ${existing ? `<div class="finish"><button class="btn used" id="e-used">✅ Used it</button><button class="btn binned" id="e-binned">🗑️ Binned it</button></div>
      <button type="button" class="btn tonal dup-btn" id="e-dup">⧉ Duplicate</button>` : ''}
    <label class="field"><span>Name</span><input id="e-name" value="${esc(it.name)}" placeholder="e.g. Greek yoghurt" autocomplete="off"></label>
    <div class="field"><span>Expiry date</span>
      <div class="date-row"><input id="e-exp" type="date" value="${it.noExpiry || it.expiryStatus === 'reading' || it.expiryStatus === 'failed' ? '' : (it.expiry ?? '')}" ${it.noExpiry ? 'disabled' : ''}><button class="btn tonal" id="e-scan">📷 Scan</button><button type="button" class="btn ghost" id="e-clear">Clear</button></div>
      <label class="toggle"><input type="checkbox" id="e-noexp" ${it.noExpiry ? 'checked' : ''}> No expiry</label>
      <small class="muted" id="e-exp-note">${expiryNote(it)}</small></div>
    <div class="field"><span>Type <small class="muted" id="e-type-ai"></small></span>
      <button type="button" class="type-pick" id="e-type"></button>
      <small class="muted" id="e-type-note"></small></div>
    <div class="two">
      <div class="field"><span>Quantity</span><div class="stepper"><button data-q="-1">−</button><input id="e-qty" type="number" min="1" inputmode="numeric" value="${it.quantity}"><button data-q="1">＋</button></div></div>
      <label class="field"><span>Price (AUD)</span><input id="e-price" type="number" min="0" step="0.01" inputmode="decimal" value="${it.price ?? ''}" placeholder="Optional"><small class="muted" id="e-price-note"></small></label>
    </div>
    <details class="more" id="e-more"><summary>More <small class="muted" id="e-more-sum"></small></summary>
      <div class="two">
        <div class="field"><span>Collection</span><select id="e-col">${collectionOptions(colId(it))}</select></div>
        <label class="field"><span>Bought on</span><input id="e-bought" type="date" value="${it.boughtOn ?? ''}" max="${todayISO()}"><small class="muted">Optional</small></label>
      </div>
      <div class="field"><span>Stored in</span><div class="seg" id="e-loc">${(['Fridge', 'Freezer', 'Pantry'] as Location[]).map(l => `<button data-l="${l}" class="${it.location === l ? 'on' : ''}">${{ Fridge: '❄️', Freezer: '🧊', Pantry: '🗄️' }[l]} ${l}</button>`).join('')}</div></div>
      <label class="field"><span>Opened on</span><input id="e-open" type="date" value="${it.opened ?? ''}"></label>
      <label class="field"><span>Brand</span><input id="e-brand" value="${esc(it.brand ?? '')}"></label>${it.barcode ? `<p class="muted">Barcode ${esc(it.barcode)}</p>` : ''}
    </details>
    <div class="sheet-foot">${existing ? '<button class="btn ghost danger" id="e-del">Delete</button>' : '<button class="btn ghost" data-close>Cancel</button>'}<button class="btn primary" id="e-save">Save</button></div>`, { full: true, title: existing ? 'Edit item' : 'New item', lead: it.image, beforeClose: async () => !dirty || await askDiscard() });
  const el = s.el;
  if (!existing) {
    const paid = it.price ?? lastPaid({ barcode: it.barcode, name: it.name });
    if (it.price == null && paid != null) { it.price = paid; $<HTMLInputElement>('#e-price', el).value = String(paid); }
    if (paid != null && it.price === paid) $('#e-price-note', el).textContent = `Last paid ${money(paid)}`;
  }
  let noExpiryTouched = !!(existing || it.noExpiry || it.expiry);
  let noExpirySuggested = !!(!existing && it.noExpiry);
  const paintExpiry = () => {
    const exp = $<HTMLInputElement>('#e-exp', el);
    const tog = $<HTMLInputElement>('#e-noexp', el);
    tog.checked = !!it.noExpiry;
    exp.disabled = !!it.noExpiry;
    if (it.noExpiry) exp.value = '';
    $('#e-exp-note', el).textContent = expiryNote(it);
  };
  const clearDate = () => {
    it.expiry = undefined; it.expiryMonthOnly = undefined; it.expiryRaw = undefined;
    if (it.expiryStatus === 'reading' || it.expiryStatus === 'pending' || it.expiryStatus === 'failed') it.expiryStatus = undefined;
    $<HTMLInputElement>('#e-exp', el).value = '';
  };
  const setNoExpiry = (on: boolean, suggested = false) => {
    it.noExpiry = on || undefined;
    if (on) {
      clearDate();
      if (existing) void cancelExpiryJobs(it.id);
    }
    if (!suggested) noExpiryTouched = true;
    else noExpirySuggested = on;
    paintExpiry();
  };
  const maybeSuggestNoExpiry = (id: string) => {
    if (existing || noExpiryTouched || $<HTMLInputElement>('#e-exp', el).value) return;
    if (id === 'household') setNoExpiry(true, true);
    else if (noExpirySuggested) setNoExpiry(false, true);
  };
  const setLocFor = (id: string) => { if (existing) return; it.location = defaultLocation(id); el.querySelectorAll<HTMLElement>('[data-l]').forEach(x => x.classList.toggle('on', x.dataset.l === it.location)); };
  el.querySelectorAll<HTMLElement>('[data-l]').forEach(b => b.onclick = () => { markDirty(); it.location = b.dataset.l as Location; el.querySelectorAll<HTMLElement>('[data-l]').forEach(x => x.classList.toggle('on', x === b)); });
  bindCollectionSelect($<HTMLSelectElement>('#e-col', el), markDirty);
  const qty = $<HTMLInputElement>('#e-qty', el);
  el.querySelectorAll<HTMLElement>('[data-q]').forEach(b => b.onclick = () => { markDirty(); qty.value = String(Math.max(1, parseQty(qty.value) + +b.dataset.q!)); });
  el.querySelectorAll('input, select, textarea').forEach(n => {
    n.addEventListener('input', markDirty);
    n.addEventListener('change', markDirty);
  });

  // Type: picked automatically from the name (its group, storage and "no expiry" follow it). Tap to change it.
  let typeTouched = false;
  const paintMoreSum = () => { $('#e-more-sum', el).textContent = `· ${colOf(pickedCollection($<HTMLSelectElement>('#e-col', el).value)).name} · ${it.location}`; };
  const paintType = () => {
    const t = typeOf(it);
    $('#e-type', el).innerHTML = `<span class="tp-name">${esc(typeLabel(t))}</span><span class="muted small">${t ? esc(catOf(it.categoryId).name) : esc(catOf(it.categoryId).name)} · Change ›</span>`;
    $('#e-type-note', el).textContent = !t ? 'Not used for recipes until you choose a type.'
      : it.typeBy === 'user' ? 'Your choice. Remembered for this product.'
      : it.typeBy === 'ai' ? 'Picked by AI. Tap to change.' : 'Picked from the name. Tap to change.';
    paintMoreSum();
  };
  const setType = (t: FoodType | null | undefined, by: 'auto' | 'ai' | 'user') => {
    it.typeId = t?.id ?? ''; it.typeBy = by;
    if (t) { it.categoryId = catKey(t.group); setLocFor(t.group); maybeSuggestNoExpiry(t.group); }
    paintType();
  };
  const autoType = async () => {
    const name = $<HTMLInputElement>('#e-name', el).value.trim();
    if (!name || typeTouched || (existing && existing.typeBy === 'user' && existing.name === name)) return;
    const t = guessType(name, S.typeFixes, S.customTypes);
    if (t) { setType(t, 'auto'); $('#e-type-ai', el).textContent = ''; return; }
    if (!existing) { const g = catKey(guessCategory(name)); it.categoryId = g; setLocFor(g); maybeSuggestNoExpiry(g); }
    setType(null, 'auto');
    // No AI while typing (saves the free AI allowance): if it's still unknown, AI is asked once after saving.
    if (S.settings.useAiScan !== false && hasKey(S.settings)) $('#e-type-note', el).textContent = 'Not recognised yet. AI will pick a type after you save (you can change it).';
  };
  $('#e-type', el).onclick = () => openTypeSheet(it.typeId, t => { typeTouched = true; markDirty(); setType(t, 'user'); });
  $('#e-name', el).addEventListener('change', autoType);
  $<HTMLSelectElement>('#e-col', el).addEventListener('change', paintMoreSum);
  el.querySelectorAll<HTMLElement>('[data-l]').forEach(b => b.addEventListener('click', paintMoreSum));
  paintType();
  if (it.typeId === undefined || (autoCat && !it.typeId)) void autoType();
  if (!existing) maybeSuggestNoExpiry(it.categoryId);
  $('#e-exp', el).addEventListener('change', () => {
    dateTouched = true;
    it.expiryMonthOnly = false; it.expiryStatus = undefined; it.expiryRaw = undefined;
    if ($<HTMLInputElement>('#e-exp', el).value) setNoExpiry(false);
    else $('#e-exp-note', el).textContent = '';
  });
  // Set once the user clears, types or sets "No expiry": then a waiting/failed scan must not come back on save.
  let dateTouched = false;
  $('#e-clear', el).onclick = () => { markDirty(); dateTouched = true; it.noExpiry = undefined; noExpiryTouched = true; noExpirySuggested = false; clearDate(); if (existing) void cancelExpiryJobs(it.id); paintExpiry(); };
  $('#e-noexp', el).onchange = () => { markDirty(); dateTouched = true; setNoExpiry($<HTMLInputElement>('#e-noexp', el).checked); };

  const readForm = () => {
    const live = existing && S.items.find(x => x.id === it.id);
    if (live && !it.noExpiry && !dateTouched) {
      it.expiry = live.expiry; it.expiryMonthOnly = live.expiryMonthOnly; it.expiryRaw = live.expiryRaw; it.expiryStatus = live.expiryStatus; it.noExpiry = live.noExpiry;
    }
    it.name = $<HTMLInputElement>('#e-name', el).value.trim();
    it.noExpiry = $<HTMLInputElement>('#e-noexp', el).checked || undefined;
    if (it.noExpiry) { clearDate(); }
    else {
      const typed = $<HTMLInputElement>('#e-exp', el).value || undefined;
      if (typed) { it.expiry = typed; it.expiryStatus = undefined; it.expiryRaw = undefined; it.noExpiry = undefined; }
      else if (dateTouched) { it.expiry = undefined; it.expiryMonthOnly = undefined; it.expiryRaw = undefined; it.expiryStatus = undefined; }
      else if (it.expiryStatus !== 'reading' && it.expiryStatus !== 'pending') { it.expiry = undefined; }
    }
    it.opened = $<HTMLInputElement>('#e-open', el).value || undefined;
    it.quantity = parseQty(qty.value);
    it.price = parseMoney($<HTMLInputElement>('#e-price', el).value);
    it.brand = $<HTMLInputElement>('#e-brand', el).value.trim() || undefined;
    it.collectionId = pickedCollection($<HTMLSelectElement>('#e-col', el).value);
    it.boughtOn = $<HTMLInputElement>('#e-bought', el).value || undefined;
  };
  $('#e-scan', el).onclick = async () => {
    readForm();
    if (!it.name) { $<HTMLInputElement>('#e-name', el).focus(); return toast('Give it a name first'); }
    const blob = await captureExpiryPhoto();
    if (!blob) return;
    await startExpiryRead(it, blob);
    s.close(); S.tab = 'items'; render();
    await afterNewItem(it, existing ? null : (nextAdd ?? 'menu'), true);
  };
  $('#e-save', el).onclick = async () => {
    readForm();
    if (!it.name) { $<HTMLInputElement>('#e-name', el).focus(); return toast('Give it a name'); }
    if (it.expiry && it.expiryStatus !== 'pending') { it.expiryStatus = undefined; it.expiryRaw = undefined; }
    const added = existing ? Math.max(0, it.quantity - existing.quantity) : it.quantity;
    if (it.noExpiry) { it.expiry = undefined; it.expiryMonthOnly = undefined; it.expiryRaw = undefined; it.expiryStatus = undefined; await cancelExpiryJobs(it.id); }
    await saveItem(it);
    if (typeTouched) await rememberType(it.name, it.typeId ?? '');
    else if (!it.typeId && (!existing || existing.name !== it.name)) void aiTypes([it]); // one AI request, only for unknown items
    if (it.price && added) await recordPurchase(it, added, it.price, existing ? Date.now() : purchaseTime(it.boughtOn));
    s.close(); S.tab = 'items';
    if (!existing) await afterNewItem(it, nextAdd ?? 'menu', it.expiryStatus === 'reading');
    else { render(); toast('Saved'); }
  };
  $('#e-del', el)?.addEventListener('click', async () => {
    if (!confirm(`Delete ${it.name}?`)) return;
    await cancelExpiryJobs(it.id);
    await db.del('items', it.id); S.items = S.items.filter(x => x.id !== it.id); s.close(); render();
  });
  const finish = async (type: 'used' | 'binned') => {
    const ev: WasteEvent = { id: db.uid(), itemId: existing!.id, name: existing!.name, categoryId: existing!.categoryId, collectionId: colId(S.items.find(x => x.id === existing!.id) ?? existing!), boughtAt: db.boughtTime(existing!), type, at: Date.now(), unitPrice: existing!.price, quantity: 1 };
    await db.put('events', ev); S.events.push(ev);
    const cur = { ...(S.items.find(x => x.id === existing!.id) ?? existing!) };
    const partial = cur.quantity > 1;
    if (partial) { cur.quantity--; await saveItem(cur); }
    else { cur.status = type; cur.finishedAt = Date.now(); await cancelExpiryJobs(cur.id); await saveItem(cur); }
    // Every used/binned one goes on the shopping list under the item's collection; an open entry is kept as it is.
    const onList = S.shop.some(x => !x.done && colId(x) === colId(cur) && (x.fromItemId === cur.id || x.name.toLowerCase() === cur.name.toLowerCase()));
    if (!onList) {
      const si: ShopItem = { id: db.uid(), name: cur.name, done: false, addedAt: Date.now(), fromItemId: cur.id, collectionId: colId(cur) };
      await db.put('shopping', si); S.shop.push(si);
    }
    const what = `${type === 'used' ? 'Used' : 'Binned'} one`;
    toast(partial ? `${what}. ${cur.quantity} left · ${onList ? 'already on' : 'added to'} your shopping list` : `${cur.name} ${onList ? 'is on' : 'added to'} your shopping list`);
    s.close(); render();
  };
  // Duplicate: a new item with the same details (quantity 1), opened so he can change it before saving.
  $('#e-dup', el)?.addEventListener('click', async () => {
    if (!(await s.requestClose())) return;
    const src = S.items.find(x => x.id === existing!.id) ?? existing!;
    const final = !src.noExpiry && src.expiry && !src.expiryStatus;
    editItem(null, {
      name: src.name, brand: src.brand, image: src.image, barcode: src.barcode, categoryId: src.categoryId, collectionId: colId(src),
      location: src.location, unit: src.unit, price: src.price, boughtOn: src.boughtOn, quantity: 1, typeId: src.typeId, typeBy: src.typeBy,
      noExpiry: src.noExpiry, expiry: final ? src.expiry : undefined, expiryMonthOnly: final ? src.expiryMonthOnly : undefined,
    }, false, 'none');
  });
  $('#e-used', el)?.addEventListener('click', () => finish('used'));
  $('#e-binned', el)?.addEventListener('click', () => finish('binned'));
  if (!existing && !it.name) setTimeout(() => $<HTMLInputElement>('#e-name', el).focus(), 300);
}

function expiryNote(it: Item) {
  if (it.noExpiry) return 'This item does not expire.';
  if (it.expiryStatus === 'reading') return 'Reading the date in the background…';
  if (it.expiryStatus === 'failed') return "Couldn't read a date. Scan again or enter it here.";
  if (it.expiryStatus === 'pending') return 'Suggested date — confirm it from Dates to check, or edit it here.';
  if (it.expiryMonthOnly) return 'Month-only date: set to end of month';
  return '';
}
function prettyDate(iso: string, monthOnly?: boolean) {
  return monthOnly ? localDate(iso).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' }) : formatDate(iso);
}

const captureExpiryPhoto = () => scanner().then(m => m.capturePhoto('Scan expiry date', 'Fill the box with the date, e.g. “BB 12/03/26”'));

async function startExpiryRead(item: Item, blob: Blob) {
  cancelledExpiryItems.delete(item.id);
  item.noExpiry = undefined; item.expiry = undefined; item.expiryMonthOnly = undefined; item.expiryRaw = undefined; item.expiryStatus = 'reading';
  await saveItem(item);
  const job: db.ExpiryJob = { id: db.uid(), itemId: item.id, photo: blob, addedAt: Date.now(), attempts: 0 };
  await db.put('expiryJobs', job);
  pumpExpiryJobs();
}
const cancelledExpiryItems = new Set<string>();
async function cancelExpiryJobs(itemId: string) {
  cancelledExpiryItems.add(itemId);
  for (const j of (await db.getAll<db.ExpiryJob>('expiryJobs')).filter(j => j.itemId === itemId)) await db.del('expiryJobs', j.id);
}

async function afterNewItem(item: Item, nextAdd: 'barcode' | 'menu' | 'none' | null, alreadyScanning: boolean) {
  render();
  if (alreadyScanning) {
    toast('Reading date… you can add another item');
    if (nextAdd === 'barcode') await barcodeFlow();
    else if (nextAdd === 'menu') addMenu();
    return;
  }
  if (item.noExpiry || (item.expiry && !item.expiryStatus)) { toast('Added'); return; }
  const choice = await offerScanExpiry(item);
  render();
  if (choice === 'done') { toast('Added'); return; }
  if (choice === 'scanned') toast('Reading date… you can add another item');
  if (nextAdd === 'barcode') await barcodeFlow();
  else if (nextAdd === 'menu') addMenu();
}
function offerScanExpiry(item: Item): Promise<'scanned' | 'skip' | 'done'> {
  return new Promise(resolve => {
    let settled = false;
    const s = sheet(`
      <p>Add a date for <b>${esc(item.name)}</b>. You can keep adding while it reads in the background.</p>
      <div class="sheet-foot"><button class="btn ghost" id="sx-skip">Not now</button><button class="btn primary" id="sx-scan">📷 Scan expiry</button></div>`, {
      title: 'Scan expiry?',
      beforeClose: () => { if (!settled) { settled = true; resolve('done'); } return true; },
    });
    const out = (v: 'scanned' | 'skip' | 'done') => { if (!settled) { settled = true; s.close(); resolve(v); } };
    $('#sx-skip', s.el).onclick = () => out('skip');
    $('#sx-scan', s.el).onclick = async () => {
      const blob = await captureExpiryPhoto();
      if (!blob) { out('skip'); return; }
      await startExpiryRead(item, blob);
      out('scanned');
    };
  });
}

async function readExpiryPhoto(blob: Blob): Promise<{ iso: string | null; monthOnly: boolean; raw: string; method?: 'ocr' | 'ai' }> {
  // 1. On-device OCR + deterministic parser.
  let raw = '';
  try {
    const o = await ocrExpiry(blob);
    raw = o.raw || o.text;
    if (o.iso) return { iso: o.iso, monthOnly: o.monthOnly, raw: o.raw, method: 'ocr' };
  } catch (e) {
    raw = String((e as Error)?.message ?? '');
  }
  // 2. AI only if no confident date, the toggle is on, and a key is set. Receipts are unchanged.
  const aiOn = S.settings.useAiScan !== false;
  if (aiOn && hasKey(S.settings)) {
    const r = await readExpiry(S.settings, await fileToJpeg(blob, 1280));
    const p = parseExpiry(r.raw);
    if (p) return { iso: p.iso, monthOnly: p.monthOnly, raw: p.raw, method: 'ai' };
    if (r.date) return { iso: r.date, monthOnly: r.monthOnly, raw: r.raw || raw, method: 'ai' };
    raw = r.raw || raw;
  }
  return { iso: null, monthOnly: false, raw, method: 'ocr' };
}
function isTransient(e: unknown) {
  if ([408, 429, 500, 502, 503, 504].includes((e as any)?.status)) return true;
  return /fail(ed)? to fetch|network|timeout|429|500|502|503|504|unavailable|overloaded|rate.?limit|temporar|offline|abort/i.test(String((e as any)?.message ?? e ?? ''));
}

const JOB_CONCURRENCY = 2;
const runningJobs = new Set<string>();
async function pumpExpiryJobs() {
  const jobs = (await db.getAll<db.ExpiryJob>('expiryJobs')).sort((a, b) => a.addedAt - b.addedAt);
  for (const job of jobs) {
    if (runningJobs.size >= JOB_CONCURRENCY) break;
    if (runningJobs.has(job.id)) continue;
    runningJobs.add(job.id);
    void runExpiryJob(job).finally(() => { runningJobs.delete(job.id); pumpExpiryJobs(); });
  }
}
async function runExpiryJob(job: db.ExpiryJob) {
  const still = () => {
    const it = S.items.find(i => i.id === job.itemId);
    return it && it.status === 'active' && it.expiryStatus === 'reading' && !it.noExpiry && !cancelledExpiryItems.has(job.itemId) ? it : null;
  };
  if (!still()) { await db.del('expiryJobs', job.id); return; }
  job.attempts++;
  await db.put('expiryJobs', job);
  try {
    const r = await readExpiryPhoto(job.photo);
    const cur = still();
    if (!cur) { await db.del('expiryJobs', job.id); return; }
    if (r.iso) { cur.expiry = r.iso; cur.expiryMonthOnly = r.monthOnly; cur.expiryRaw = r.raw || undefined; cur.expiryStatus = 'pending'; cur.expiryMethod = r.method; }
    else { cur.expiry = undefined; cur.expiryMonthOnly = undefined; cur.expiryRaw = r.raw || undefined; cur.expiryStatus = 'failed'; cur.expiryMethod = r.method; }
    await saveItem(cur);
    await db.del('expiryJobs', job.id);
    render();
    toast(r.iso ? `${cur.name}: date ready to check` : `${cur.name}: couldn't read the date`);
  } catch (e) {
    if (job.attempts < 3 && isTransient(e)) {
      await new Promise(ok => setTimeout(ok, 1500 * job.attempts));
      return;
    }
    const cur = still();
    if (cur) { cur.expiryStatus = 'failed'; await saveItem(cur); render(); }
    await db.del('expiryJobs', job.id);
  }
}
async function resumeExpiryJobs() {
  const jobs = await db.getAll<db.ExpiryJob>('expiryJobs');
  const ids = new Set(jobs.map(j => j.itemId));
  for (const it of S.items) {
    if (it.expiryStatus === 'reading' && !ids.has(it.id)) { it.expiryStatus = 'failed'; await saveItem(it); }
  }
  for (const j of jobs) {
    const it = S.items.find(i => i.id === j.itemId);
    if (!it || it.status !== 'active') await db.del('expiryJobs', j.id);
  }
  pumpExpiryJobs();
}

function openDatesSheet() {
  const s = sheet(`<div id="dates-body">${datesSheetHtml()}</div>`, { title: 'Dates to check', full: true });
  const paint = () => {
    if (!datesToCheck().length) { s.close(); render(); return; }
    $('#dates-body', s.el).innerHTML = datesSheetHtml();
    bind();
  };
  const apply = async (id: string, iso: string, monthOnly: boolean) => {
    const it = S.items.find(x => x.id === id); if (!it) return;
    it.expiry = iso; it.expiryMonthOnly = monthOnly; it.expiryStatus = undefined; it.expiryRaw = undefined; it.expiryMethod = undefined;
    await saveItem(it); render(); paint();
  };
  const bind = () => {
    s.el.querySelectorAll<HTMLElement>('[data-confirm]').forEach(b => b.onclick = () => {
      const it = S.items.find(x => x.id === b.dataset.confirm); if (!it?.expiry) return toast('Pick a date first');
      apply(it.id, it.expiry, !!it.expiryMonthOnly);
    });
    s.el.querySelectorAll<HTMLElement>('[data-edit]').forEach(b => b.onclick = () => {
      const row = b.closest('li')!; const box = $('.edit-date', row);
      box.hidden = !box.hidden; if (!box.hidden) $<HTMLInputElement>('input', box).focus();
    });
    s.el.querySelectorAll<HTMLElement>('[data-use]').forEach(b => b.onclick = () => {
      const v = $<HTMLInputElement>('input', b.closest('.edit-date')!).value; if (!v) return toast('Pick a date');
      apply(b.dataset.use!, v, false);
    });
    s.el.querySelectorAll<HTMLElement>('[data-noexp]').forEach(b => b.onclick = async () => {
      const it = S.items.find(x => x.id === b.dataset.noexp); if (!it) return;
      await setItemsNoExpiry([it]); render(); paint();
    });
    s.el.querySelectorAll<HTMLElement>('[data-retake]').forEach(b => b.onclick = async () => {
      const it = S.items.find(x => x.id === b.dataset.retake); if (!it) return;
      const blob = await captureExpiryPhoto(); if (!blob) return;
      await startExpiryRead(it, blob); render();
      if (!datesToCheck().length) { s.close(); return; }
      paint();
    });
  };
  bind();
}
/** Mark items as not expiring; also takes them out of Dates to check and stops any date read. */
async function setItemsNoExpiry(items: Item[]) {
  for (const it of items) {
    await cancelExpiryJobs(it.id);
    Object.assign(it, { noExpiry: true, expiry: undefined, expiryMonthOnly: undefined, expiryRaw: undefined, expiryStatus: undefined });
    await saveItem(it);
  }
}
function datesSheetHtml() {
  const rows = datesToCheck();
  return `<p class="muted">These dates are not final until you confirm them.</p>
    <ul class="dates-list">${rows.map(i => {
      const c = catOf(i.categoryId);
      const ok = i.expiryStatus === 'pending' && i.expiry;
      return `<li>
        <div class="thumb">${i.image ? `<img src="${esc(i.image)}" alt="">` : c.icon}</div>
        <div class="meta">
          <div class="name">${esc(i.name)}</div>
          <div class="sub">${ok ? prettyDate(i.expiry!, i.expiryMonthOnly) : "Couldn't read a date"}</div>
          ${i.expiryRaw ? `<div class="sub">Read: “${esc(i.expiryRaw.slice(0, 80))}”</div>` : ''}${i.expiryMethod ? `<div class="sub">${i.expiryMethod === 'ai' ? 'Read by AI' : 'Read on your phone'}</div>` : ''}
          <div class="edit-date" hidden><input type="date" value="${i.expiry ?? ''}"><button class="btn tonal" data-use="${i.id}">Use date</button></div>
          <div class="date-actions">
            ${ok ? `<button class="btn primary" data-confirm="${i.id}">Confirm</button>` : ''}
            <button class="btn ghost" data-edit="${i.id}">${ok ? 'Edit' : 'Enter date'}</button>
            <button class="btn ghost" data-retake="${i.id}">Retake</button>
            <button class="btn ghost" data-noexp="${i.id}">No expiry</button>
          </div>
        </div>
      </li>`;
    }).join('')}</ul>`;
}


// ---------- shopping ----------
function shopRow(s: ShopItem) {
  const src = s.fromItemId ? S.items.find(x => x.id === s.fromItemId) : undefined;
  const c = src ? catOf(src.categoryId) : undefined;
  return `<li class="item ${s.done ? 'done' : ''}" data-sid="${s.id}"><span class="check">${s.done ? '✓' : ''}</span><div class="meta"><div class="name">${esc(s.name)}</div>${c ? `<div class="sub">${c.icon} ${esc(c.name)}</div>` : ''}</div><button class="icon-btn" data-rm="${s.id}" aria-label="Remove">✕</button></li>`;
}
function shoppingView() {
  if (S.shopCol !== 'all' && !S.cols.some(c => c.id === S.shopCol)) S.shopCol = 'all';
  const sq = S.shopQ.trim().toLowerCase();
  const inCol = S.shop.filter(s => (S.shopCol === 'all' || colId(s) === S.shopCol) && (!sq || s.name.toLowerCase().includes(sq)));
  const open = inCol.filter(s => !s.done).sort((a, b) => b.addedAt - a.addedAt);
  const done = inCol.filter(s => s.done);
  const all = [...open, ...done];
  // Grouped by collection under "All collections"; one plain list when a collection is picked.
  const groups = S.shopCol === 'all' ? sortedCols().map(c => ({ c, rows: all.filter(s => colId(s) === c.id) })).filter(g => g.rows.length) : [];
  return `<header class="hdr"><h1>Shopping list</h1><div class="hdr-right">${done.length ? '<button class="link" id="clear-done">Clear ticked</button>' : ''}${gearBtn()}</div></header>
    <div class="row-between"><div class="tb-left"><span class="muted">${open.length} to buy</span>${all.length ? '<button class="btn-filter" id="shop-export" aria-label="Export">⤴ Export</button>' : ''}</div>
      <select id="shop-col" class="sort col-filter" aria-label="Collection"><option value="all" ${S.shopCol === 'all' ? 'selected' : ''}>All collections</option>
      ${sortedCols().map(c => `<option value="${esc(c.id)}" ${S.shopCol === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
    <form class="search" id="add-shop"><span>＋</span><input id="shop-in" placeholder="Add to ${esc(S.shopCol === 'all' ? colOf(db.REGULAR_ID).name : colOf(S.shopCol).name)}" autocomplete="off" enterkeyhint="done"></form>
    <div class="search"><span>🔎</span><input id="shop-q" type="search" placeholder="Search ${esc(S.shopCol === 'all' ? 'shopping list' : colOf(S.shopCol).name + ' list')}" value="${esc(S.shopQ)}" autocomplete="off"></div>
    ${all.length ? (S.shopCol === 'all'
      ? groups.map(g => `<section class="shop-group" data-shopcol="${esc(g.c.id)}"><h3 class="filter-h">${esc(g.c.name)} <span class="muted">${g.rows.filter(s => !s.done).length}</span></h3><ul class="list shop">${g.rows.map(shopRow).join('')}</ul></section>`).join('')
      : `<ul class="list shop">${all.map(shopRow).join('')}</ul>`)
      : sq ? `<div class="empty"><div class="empty-icon">🔎</div><h3>No matches</h3><p>Nothing on this list matches “${esc(S.shopQ.trim())}”.</p></div>`
      : `<div class="empty"><div class="empty-icon">🛒</div><h3>Nothing to buy</h3><p>Items you finish are added here automatically.</p></div>`}`;
}
function bindShopping() {
  $<HTMLSelectElement>('#shop-col')?.addEventListener('change', e => { S.shopCol = (e.target as HTMLSelectElement).value; render(); });
  $('#shop-export')?.addEventListener('click', () => openExportSheet(shopExportDoc, 'shop'));
  const sq = $<HTMLInputElement>('#shop-q');
  sq.addEventListener('input', () => { S.shopQ = sq.value; const at = sq.selectionStart; render(); const n = $<HTMLInputElement>('#shop-q'); n.focus(); n.setSelectionRange(at, at); });
  $('#add-shop').onsubmit = async e => {
    e.preventDefault(); const v = $<HTMLInputElement>('#shop-in').value.trim(); if (!v) return;
    const si: ShopItem = { id: db.uid(), name: v, done: false, addedAt: Date.now(), collectionId: S.shopCol === 'all' ? db.REGULAR_ID : S.shopCol };
    await db.put('shopping', si); S.shop.push(si); render(); $<HTMLInputElement>('#shop-in').focus();
  };
  document.querySelectorAll<HTMLElement>('[data-sid]').forEach(li => li.onclick = async e => {
    if ((e.target as HTMLElement).closest('[data-rm]')) return;
    const si = S.shop.find(x => x.id === li.dataset.sid)!; si.done = !si.done; await db.put('shopping', si); render();
  });
  document.querySelectorAll<HTMLElement>('[data-rm]').forEach(b => b.onclick = async () => { await db.del('shopping', b.dataset.rm!); S.shop = S.shop.filter(x => x.id !== b.dataset.rm); render(); });
  $('#clear-done')?.addEventListener('click', async () => { const gone = S.shop.filter(x => x.done && (S.shopCol === 'all' || colId(x) === S.shopCol)); for (const s of gone) await db.del('shopping', s.id); S.shop = S.shop.filter(x => !gone.includes(x)); render(); });
}

// ---------- export (share / copy / save as PDF) ----------
// Exports exactly what the screen shows: the Items screen's collection, filters and search; the shopping list's collection and search.
const todayLabel = () => new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
function itemsExportDoc(): ExportDoc {
  const list = filtered();
  const narrow = [S.cat !== 'all' ? catOf(S.cat).name : '', S.loc !== 'all' ? S.loc : '', S.status !== 'all' ? STATUS_LABEL[S.status] : '', S.q.trim() ? `“${S.q.trim()}”` : ''].filter(Boolean);
  const byCat = new Map<string, Item[]>();
  for (const i of list) { const k = catKey(i.categoryId); byCat.set(k, [...(byCat.get(k) ?? []), i]); }
  const line = (i: Item): ExportLine => ({
    text: `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`,
    detail: [i.location, S.col === 'all' ? colOf(colId(i)).name : '',
      i.noExpiry ? 'no expiry' : isFinalDate(i) ? `expires ${prettyDate(i.expiry!, i.expiryMonthOnly)}` : i.expiry ? 'date not confirmed' : ''].filter(Boolean).join(' · '),
  });
  return {
    title: `Pantry – ${S.col === 'all' ? 'All collections' : colOf(S.col).name}`,
    subtitle: [...narrow, `${list.length} item${list.length === 1 ? '' : 's'}`, todayLabel()].join(' · '),
    sections: displayCats().filter(c => byCat.has(c.id)).map(c => ({ heading: `${c.icon} ${c.name}`, lines: byCat.get(c.id)!.map(line) })),
  };
}
function shopExportDoc(withTicked = false): ExportDoc {
  const sq = S.shopQ.trim().toLowerCase();
  const rows = S.shop.filter(s => (S.shopCol === 'all' || colId(s) === S.shopCol) && (!sq || s.name.toLowerCase().includes(sq)) && (withTicked || !s.done))
    .sort((a, b) => Number(a.done) - Number(b.done) || b.addedAt - a.addedAt);
  const line = (s: ShopItem): ExportLine => ({ text: s.name, done: s.done });
  const toBuy = rows.filter(s => !s.done).length;
  return {
    title: `Shopping list – ${S.shopCol === 'all' ? 'All collections' : colOf(S.shopCol).name}`,
    subtitle: [S.shopQ.trim() ? `“${S.shopQ.trim()}”` : '', `${toBuy} to buy`, todayLabel()].filter(Boolean).join(' · '),
    sections: S.shopCol === 'all'
      ? sortedCols().map(c => ({ heading: c.name, lines: rows.filter(s => colId(s) === c.id).map(line) })).filter(g => g.lines.length)
      : [{ lines: rows.map(line) }],
  };
}
async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* older browsers */ }
  const ta = Object.assign(document.createElement('textarea'), { value: text });
  ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(ta); ta.select();
  const ok = document.execCommand('copy'); ta.remove(); return ok;
}
const PDF_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
/** Draw the export on A4 canvases and turn them into a PDF file. */
async function makePdf(d: ExportDoc): Promise<File> {
  const cv = document.createElement('canvas'); cv.width = PAGE.w; cv.height = PAGE.h;
  const ctx = cv.getContext('2d')!;
  const font = (size: number, bold: boolean) => `${bold ? '700' : '400'} ${size}px ${PDF_FONT}`;
  const measure = (t: string, size: number, bold: boolean) => { ctx.font = font(size, bold); return ctx.measureText(t).width; };
  const pages = layoutPages(d, measure);
  const style: Record<Op['kind'], [number, boolean, string]> = {
    title: [SIZE.title, true, '#111'], sub: [SIZE.sub, false, '#666'], heading: [SIZE.heading, true, '#111'],
    line: [SIZE.line, false, '#111'], detail: [SIZE.detail, false, '#666'], footer: [SIZE.footer, false, '#999'],
  };
  const jpegs: { data: Uint8Array; w: number; h: number }[] = [];
  for (const ops of pages) {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PAGE.w, PAGE.h);
    for (const o of ops) {
      const [size, bold, color] = style[o.kind];
      ctx.font = font(size, bold); ctx.fillStyle = o.done ? '#999' : color; ctx.textAlign = o.right ? 'right' : 'left';
      ctx.fillText(o.text, o.x, o.y);
      if (o.kind === 'heading') { ctx.fillStyle = '#ddd'; ctx.fillRect(PAGE.m, o.y + 12, PAGE.w - 2 * PAGE.m, 2); }
      if (o.box) {
        const bx = PAGE.m, by = o.y - 23;
        ctx.strokeStyle = '#777'; ctx.lineWidth = 2; ctx.strokeRect(bx, by, 24, 24);
        if (o.done) {
          ctx.beginPath(); ctx.moveTo(bx + 5, by + 12); ctx.lineTo(bx + 10, by + 18); ctx.lineTo(bx + 20, by + 6); ctx.strokeStyle = '#1a9e4b'; ctx.lineWidth = 3; ctx.stroke();
          ctx.fillStyle = '#999'; ctx.fillRect(o.x, o.y - 9, ctx.measureText(o.text).width, 2); // strike through
        }
      }
    }
    const blob = await new Promise<Blob>((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('Could not draw the PDF')), 'image/jpeg', 0.9));
    jpegs.push({ data: new Uint8Array(await blob.arrayBuffer()), w: PAGE.w, h: PAGE.h });
  }
  return new File([buildPdf(jpegs) as BlobPart], pdfName(d.title, todayLabel()), { type: 'application/pdf' });
}
/** Share the PDF (Save to Files, AirDrop, WhatsApp…); where sharing files isn't possible, download it. */
async function sharePdf(file: File): Promise<'shared' | 'cancelled' | 'downloaded' | 'needs-tap'> {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; } // file only: iPhone saves any title as an extra text file
    catch (e) { const n = (e as Error)?.name; if (n === 'AbortError') return 'cancelled'; if (n === 'NotAllowedError') return 'needs-tap'; throw e; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return 'downloaded';
}
async function savePdf(d: ExportDoc) {
  const file = await makePdf(d);
  const after = (r: Awaited<ReturnType<typeof sharePdf>>) => {
    if (r === 'shared') toast(`Done – ${file.name}`);
    else if (r === 'downloaded') toast(`Saved to Downloads: ${file.name}`);
  };
  const r = await sharePdf(file);
  if (r !== 'needs-tap') return after(r);
  // The phone wants a fresh tap before sharing (making the PDF took a moment).
  const s = sheet(`<p>Your PDF is ready:</p><p><b id="pdf-name">${esc(file.name)}</b></p>
    <div class="exp-actions"><button class="btn primary" id="pdf-go">📄 Save or share PDF</button></div>
    <p class="muted"><small>Choose <b>Save to Files</b> to keep it on your phone.</small></p>`, { title: 'PDF ready' });
  $('#pdf-go', s.el).onclick = async () => { const r2 = await sharePdf(file); if (r2 !== 'cancelled') s.close(); after(r2); };
}
function openExportSheet(build: (withTicked?: boolean) => ExportDoc, kind: 'items' | 'shop') {
  let withTicked = false;
  const hasTicked = kind === 'shop' && S.shop.some(s => s.done && (S.shopCol === 'all' || colId(s) === S.shopCol));
  const s = sheet('<div id="exp-body"></div>', { title: 'Export' });
  const paint = () => {
    const d = build(withTicked), n = lineCount(d);
    $('#exp-body', s.el).innerHTML = `<p class="muted" id="exp-scope">${esc(d.title)}<br><small>${esc(d.subtitle ?? '')}</small></p>
      ${hasTicked ? `<label class="toggle"><input type="checkbox" id="exp-ticked" ${withTicked ? 'checked' : ''}> Include ticked items</label>` : ''}
      ${n ? `<div class="exp-actions">
        <button class="btn primary" id="exp-share">📤 Share as text</button>
        <button class="btn tonal" id="exp-copy">📋 Copy</button>
        <button class="btn tonal" id="exp-pdf">📄 Save as PDF</button></div>
        <p class="muted" id="exp-pdfname"><small>PDF name: ${esc(pdfName(d.title, todayLabel()))}</small></p>`
      : '<p>Nothing to export with this view.</p>'}`;
    $<HTMLInputElement>('#exp-ticked', s.el)?.addEventListener('change', e => { withTicked = (e.target as HTMLInputElement).checked; paint(); });
    $('#exp-share', s.el)?.addEventListener('click', async () => {
      const text = toText(build(withTicked));
      if (navigator.share) {
        try { await navigator.share({ title: d.title, text }); s.close(); } catch (e) { if ((e as Error)?.name !== 'AbortError') { await copyText(text); toast('Copied – paste it anywhere'); } }
        return;
      }
      toast(await copyText(text) ? 'Sharing isn’t available here – copied instead' : 'Couldn’t share');
    });
    $('#exp-copy', s.el)?.addEventListener('click', async () => { toast(await copyText(toText(build(withTicked))) ? 'Copied' : 'Couldn’t copy'); s.close(); });
    $('#exp-pdf', s.el)?.addEventListener('click', async e => {
      const b = e.currentTarget as HTMLButtonElement; b.disabled = true; b.textContent = 'Making PDF…';
      try { await savePdf(build(withTicked)); s.close(); }
      catch { toast('Couldn’t make the PDF – please try again'); b.disabled = false; b.textContent = '📄 Save as PDF'; }
    });
  };
  paint();
}

// ---------- stats ----------
// Every figure is tied to when the groceries were BOUGHT (bought-on date, else the day they were added),
// so "Oct 2026" means groceries bought in October: their spend, how much was used or binned, and what is left now.
type Period = 'week' | 'month' | 'all' | string; // string = 'YYYY-MM'
const ST = { col: db.REGULAR_ID as string, cat: 'all', period: 'all' as Period, from: '', to: '' }; // from/to: yyyy-mm-dd for Custom
function startOfWeek(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = x.getDay();
  x.setDate(x.getDate() - (day === 0 ? 6 : day - 1));
  return x.getTime();
}
function startOfMonth(d = new Date()) { return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); }
const monthKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const monthLabel = (k: string) => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-AU', { month: 'short', year: 'numeric' }); };
function inPeriod(t: number, period: Period) {
  if (period === 'all') return true;
  if (period === 'week') return t >= startOfWeek();
  if (period === 'month') return t >= startOfMonth();
  if (period === 'lastmonth') { const n = new Date(); return t >= startOfMonth(new Date(n.getFullYear(), n.getMonth() - 1, 1)) && t < startOfMonth(); }
  if (period === '3m') { const n = new Date(); return t >= new Date(n.getFullYear(), n.getMonth() - 3, n.getDate()).getTime(); }
  if (period === 'custom') { // inclusive of both days; a blank end is open-ended
    const from = ST.from ? localDate(ST.from).getTime() : -Infinity;
    const to = ST.to ? localDate(ST.to).getTime() + 864e5 : Infinity;
    return t >= from && t < to;
  }
  return monthKey(t) === period;
}
type Rec = { itemId?: string; categoryId: string; collectionId?: string; at: number; boughtAt?: number };
/** A spend or used/binned record's item, category, collection and bought time (live item first, else what the record kept). */
function recInfo(r: Rec) {
  const item = r.itemId ? S.items.find(i => i.id === r.itemId) : undefined;
  return {
    cat: catKey(item?.categoryId ?? r.categoryId),
    col: colId(item ?? r),
    bought: item ? db.boughtTime(item) : r.boughtAt ?? r.at,
  };
}
type StatSel = { col: string; cat: string; period: Period };
function matchesSel(x: { cat: string; col: string; bought: number }, sel: StatSel) {
  return (sel.col === 'all' || x.col === sel.col) && (sel.cat === 'all' || x.cat === sel.cat) && inPeriod(x.bought, sel.period);
}
function statFigures(sel: StatSel) {
  const purchases = S.purchases.filter(p => matchesSel(recInfo(p), sel));
  const events = S.events.filter(e => matchesSel(recInfo(e), sel));
  const items = active().filter(i => matchesSel({ cat: catKey(i.categoryId), col: colId(i), bought: db.boughtTime(i) }, sel));
  const evSum = (type: 'used' | 'binned') => {
    const es = events.filter(e => e.type === type);
    return { n: es.reduce((t, e) => t + (e.quantity ?? 1), 0), value: es.reduce((t, e) => t + (e.unitPrice ?? 0) * (e.quantity ?? 1), 0) };
  };
  const itemSum = (list: Item[]) => ({ n: list.length, units: list.reduce((t, i) => t + i.quantity, 0), value: list.reduce((t, i) => t + (i.price ?? 0) * i.quantity, 0) });
  const byCat = new Map<string, number>();
  for (const p of purchases) { const k = recInfo(p).cat; byCat.set(k, (byCat.get(k) ?? 0) + p.total); }
  const binnedNames = new Map<string, number>();
  for (const e of events.filter(e => e.type === 'binned')) binnedNames.set(e.name, (binnedNames.get(e.name) ?? 0) + (e.quantity ?? 1));
  return {
    spent: purchases.reduce((t, p) => t + p.total, 0),
    used: evSum('used'), wasted: evSum('binned'),
    left: itemSum(items),
    soon: itemSum(items.filter(i => freshness(i) === 'soon')),
    expired: itemSum(items.filter(i => freshness(i) === 'expired')),
    byCat: [...byCat.entries()].sort((a, b) => b[1] - a[1]),
    topBinned: [...binnedNames.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
  };
}
/** Earlier months (before this one) that have any groceries bought in them, newest first. */
function dataMonths() {
  const keys = new Set<string>();
  for (const i of S.items) keys.add(monthKey(db.boughtTime(i)));
  for (const r of [...S.purchases, ...S.events]) keys.add(monthKey(recInfo(r).bought));
  const now = monthKey(Date.now());
  return [...keys].filter(k => k < now).sort().reverse();
}
function statsView() {
  const months = dataMonths();
  if (!['week', 'month', 'lastmonth', '3m', 'custom', 'all', ...months].includes(ST.period)) ST.period = 'all';
  if (ST.col !== 'all' && !S.cols.some(c => c.id === ST.col)) ST.col = 'all';
  if (ST.cat !== 'all' && !displayCats().some(c => c.id === ST.cat)) ST.cat = 'all';
  const f = statFigures(ST);
  const opt = (v: string, label: string, cur: string) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  const finished = f.used.n + f.wasted.n;
  const pct = finished ? Math.round((f.wasted.n / finished) * 100) : 0;
  const catMax = f.byCat[0]?.[1] ?? 0;
  const card = (cls: string, label: string, n: number, value: number, jump = '') =>
    `<${jump ? `button data-jump="${jump}"` : 'div'} class="card ${cls}"><b>${n}</b><span>${label}</span><small>${money(value)}</small></${jump ? 'button' : 'div'}>`;
  return `<header class="hdr"><h1>Stats</h1>${gearBtn()}</header>
    <div class="stat-filters">
      <select id="st-col" class="sort" aria-label="Collection">${opt('all', 'All collections', ST.col)}${sortedCols().map(c => opt(c.id, c.name, ST.col)).join('')}</select>
      <select id="st-cat" class="sort" aria-label="Category">${opt('all', 'All categories', ST.cat)}${displayCats().map(c => opt(c.id, `${c.icon} ${c.name}`, ST.cat)).join('')}</select>
      <select id="st-period" class="sort" aria-label="Period">${opt('week', 'This week', ST.period)}${opt('month', 'This month', ST.period)}${opt('lastmonth', 'Last month', ST.period)}${opt('3m', 'Last 3 months', ST.period)}${months.map(m => opt(m, monthLabel(m), ST.period)).join('')}${opt('all', 'All time', ST.period)}${opt('custom', 'Custom…', ST.period)}</select>
    </div>
    ${ST.period === 'custom' ? `<div class="two stat-custom">
      <label class="field"><span>From</span><input id="st-from" type="date" value="${ST.from}"></label>
      <label class="field"><span>To</span><input id="st-to" type="date" value="${ST.to}"></label></div>` : ''}
    <p class="muted stat-note">Groceries bought in this period (by bought-on date, or the day added).</p>
    <section class="panel"><h3>Spent</h3><p class="big-money" id="st-spent">${money(f.spent)}</p>
      ${ST.cat === 'all' ? (f.byCat.length ? `<h4 class="sub-h">By category</h4>
        <ul class="spend-list">${f.byCat.map(([id, n]) => { const c = catOf(id); return `<li><span>${c.icon} ${esc(c.name)}</span><b>${money(n)}</b><i class="sbar" style="width:${catMax ? Math.max(4, (n / catMax) * 100) : 0}%"></i></li>`; }).join('')}</ul>`
        : '<p class="muted">Add a price when you save an item, or scan a receipt, to start tracking spend.</p>') : ''}
    </section>
    <div class="cards three" id="st-cards">
      ${card('', 'Used', f.used.n, f.used.value)}
      ${card('red', 'Wasted', f.wasted.n, f.wasted.value)}
      ${card('', 'Still in stock', f.left.n, f.left.value)}
      ${card('amber', 'Expiring soon', f.soon.n, f.soon.value, 'soon')}
      ${card('red', 'Expired', f.expired.n, f.expired.value, 'expired')}
    </div>
    <section class="panel"><h3>Used vs wasted</h3>
      <div class="bar"><i style="width:${finished ? 100 - pct : 100}%"></i></div>
      <p class="muted">${finished ? `You binned ${pct}% of what you finished from these groceries.` : 'Tap “Used it” or “Binned it” on an item to start tracking waste.'}</p></section>
    ${f.topBinned.length ? `<section class="panel"><h3>Most often binned</h3><ul class="plain">${f.topBinned.map(([n, c]) => `<li><span>${esc(n)}</span><b>${c}×</b></li>`).join('')}</ul></section>` : ''}`;
}
function bindStats() {
  const on = (id: string, k: keyof typeof ST) => $<HTMLSelectElement>(id)?.addEventListener('change', e => { ST[k] = (e.target as HTMLSelectElement).value; render(); });
  on('#st-col', 'col'); on('#st-cat', 'cat'); on('#st-period', 'period');
  for (const k of ['from', 'to'] as const) $<HTMLInputElement>(`#st-${k}`)?.addEventListener('change', e => { ST[k] = (e.target as HTMLInputElement).value; render(); });
  document.querySelectorAll<HTMLElement>('[data-jump]').forEach(b => b.onclick = () => {
    showStatus(b.dataset.jump as StatusFilter);
    S.col = ST.col; S.cat = ST.cat; render();
  });
}

// ---------- settings ----------
function settingsView() {
  const st = S.settings; const g = st.provider === 'gemini';
  const notif = 'Notification' in window ? Notification.permission : 'unsupported';
  return `<header class="hdr"><button class="sheet-back hdr-back" id="settings-back" aria-label="Back">←</button><h1>Settings</h1></header>
    <section class="panel"><h3>AI for receipts, dates and categories</h3>
      <div class="seg" id="prov"><button data-p="gemini" class="${g ? 'on' : ''}">Google Gemini (free)</button><button data-p="openai" class="${!g ? 'on' : ''}">OpenAI</button></div>
      ${g ? `<label class="field"><span>Gemini API key</span><input id="s-key" type="password" autocomplete="off" placeholder="AIza…" value="${esc(st.geminiKey)}"></label>
        <p class="muted">Get a free key at <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener">aistudio.google.com/app/apikey</a>. On the free tier Google may use what you send to improve its products.</p>
        <label class="field"><span>Model</span><select id="s-model">${['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'].map(m => `<option ${m === st.geminiModel ? 'selected' : ''}>${m}</option>`).join('')}</select></label>`
      : `<label class="field"><span>OpenAI API key</span><input id="s-key" type="password" autocomplete="off" placeholder="sk-…" value="${esc(st.openaiKey)}"></label>
        <p class="muted">Create one at <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">platform.openai.com/api-keys</a>. Paid per use, usually a few cents a month.</p>
        <label class="field"><span>Model</span><input id="s-model" value="${esc(st.openaiModel)}"></label>`}
      <p class="note">🔒 Your key is saved only on this phone. It is sent only to ${g ? 'Google' : 'OpenAI'} when you scan, and is never included in backups.</p>
      <button class="btn tonal" id="s-test">Test key</button>
      <label class="toggle"><input type="checkbox" id="s-ai-scan" ${st.useAiScan !== false ? 'checked' : ''}> Use AI for scanning</label>
      <p class="muted">Expiry photos and receipts are read on your phone first (works offline after the first scan). If a date can't be read, or a receipt looks incomplete, and this is on, your AI key is used as a backup.</p>
    </section>
    <section class="panel"><h3>Recipes (Pantry Picks)</h3>
      <label class="field"><span>TheMealDB key</span><input id="s-mealdb" type="password" autocomplete="off" placeholder="Optional" value="${esc(st.mealdbKey ?? '')}"></label>
      <p class="muted">Leave empty to use TheMealDB's free test key. 🔒 Your key is saved only on this phone and is never included in backups.</p>
      <p class="muted small" id="s-recipes-count">${R.meals ? `${R.meals.length} recipes saved on this phone · updated ${R.fetchedAt ? new Date(R.fetchedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : 'never'}` : 'No recipes saved yet. They load the first time you open Picks online.'}</p>
      <div class="field"><span>Diet</span><div class="chips wrap" id="s-diets">${DIETS.map(d => `<button class="chip ${(st.diets ?? []).includes(d.id) ? 'on' : ''}" data-diet="${d.id}">${d.icon} ${esc(d.name)}</button>`).join('')}</div>
        <small class="muted">Used for both recipe-book and AI recipes. It checks ingredient names only, so it can't certify a product as halal or kosher: check the label.</small></div>
      <div class="two">
        <label class="field"><span>AI Chef cooks for</span><div class="stepper"><button data-people="-1">−</button><input id="s-people" type="number" min="1" max="12" value="${st.people ?? 2}"><button data-people="1">＋</button></div></label>
        <div class="field"><span>Spice</span><div class="seg small" id="s-spice">${(['mild', 'medium', 'hot'] as const).map(x => `<button data-spice="${x}" class="${(st.spice ?? 'medium') === x ? 'on' : ''}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div></div>
      </div>
    </section>
    <section class="panel"><h3>Reminders</h3>
      <label class="field"><span>Warn me this many days before expiry</span><div class="stepper"><button data-d="-1">−</button><input id="s-days" type="number" min="0" max="30" value="${st.leadDays}"><button data-d="1">＋</button></div></label>
      <p class="muted">Notifications: <b>${({ granted: 'On', denied: 'Blocked (turn on in iPhone Settings › Notifications › Pantry)', default: 'Off', unsupported: 'Not available here. Open the app from your Home Screen.' } as Record<string, string>)[notif]}</b>. They appear when you open the app. On iPhone this needs iOS 16.4+ and the app added to your Home Screen.</p>
      ${notif === 'default' ? '<button class="btn tonal" id="s-notif">Turn on notifications</button>' : ''}
    </section>
    <section class="panel"><h3>Collections</h3>
      <p class="muted">Group items by grocery run, like a stock-up or a shop for guests. New items go to Regular unless you pick another.</p>
      <ul class="plain cats">${sortedCols().map(c => `<li><span>${esc(c.name)} <small class="muted">${active().filter(i => colId(i) === c.id).length}</small></span><span class="row-btns">
        <button class="icon-btn" data-editcol="${esc(c.id)}" aria-label="Rename ${esc(c.name)}">✎</button>
        ${c.id === db.REGULAR_ID ? '<span class="icon-btn" aria-hidden="true"></span>' : `<button class="icon-btn" data-delcol="${esc(c.id)}" aria-label="Delete ${esc(c.name)}">✕</button>`}</span></li>`).join('')}</ul>
      <button class="btn tonal" id="s-addcol">＋ New collection</button>
      <button class="btn ghost" id="s-ai-reset">Reset today's AI tries (testing)</button>
    </section>
    ${S.customTypes.length ? `<section class="panel"><h3>Your types</h3>
      <ul class="plain cats">${S.customTypes.map(t => `<li><span>⭐ ${esc(t.name)} <small class="muted">${esc(catOf(t.group).name)}${t.worksLike ? ` · works like ${esc(typeById(t.worksLike)?.name ?? '')}` : ''}</small></span>
        <button class="icon-btn" data-deltype="${esc(t.id)}" aria-label="Delete ${esc(t.name)}">✕</button></li>`).join('')}</ul></section>` : ''}
    <section class="panel"><h3>Groups</h3>
      <p class="muted">Each item's Type sits in a group. Groups make the grid, filters and stats.</p>
      <ul class="plain cats">${S.cats.map(c => `<li><span>${c.icon} ${esc(c.name)}</span><span class="row-btns">
        <button class="icon-btn" data-editcat="${c.id}" aria-label="Edit ${esc(c.name)}">✎</button>
        <button class="icon-btn" data-delcat="${c.id}" aria-label="Delete ${esc(c.name)}">✕</button></span></li>`).join('')}</ul>
      <button class="btn tonal" id="s-addcat">＋ New category</button>
    </section>
    <section class="panel"><h3>Backup</h3>
      <div class="two"><button class="btn tonal" id="s-export">Export</button><label class="btn tonal">Import<input type="file" id="s-import" accept="application/json,.json" hidden></label></div>
      <p class="muted">Data lives only on this phone. Export now and then so you don't lose it if you change phones.</p>
    </section>
    <p class="muted center">Pantry · everything stays on your device</p>`;
}
function bindSettings() {
  const st = S.settings;
  const save = async () => { await db.saveSettings(st); };
  document.querySelectorAll<HTMLElement>('[data-p]').forEach(b => b.onclick = async () => { st.provider = b.dataset.p as any; await save(); render(); });
  $<HTMLInputElement>('#s-key').addEventListener('change', async e => { const v = (e.target as HTMLInputElement).value.trim(); if (st.provider === 'gemini') st.geminiKey = v; else st.openaiKey = v; await save(); toast('Key saved on this phone'); });
  $<HTMLInputElement>('#s-model').addEventListener('change', async e => { const v = (e.target as HTMLInputElement).value.trim(); if (st.provider === 'gemini') st.geminiModel = v; else st.openaiModel = v || 'gpt-4o-mini'; await save(); });
  document.querySelectorAll<HTMLElement>('[data-diet]').forEach(b => b.onclick = async () => {
    const id = b.dataset.diet!; const set = new Set(st.diets ?? []);
    if (set.has(id)) set.delete(id); else set.add(id);
    st.diets = DIETS.map(d => d.id).filter(d => set.has(d)); await save(); b.classList.toggle('on', set.has(id));
  });
  const people = $<HTMLInputElement>('#s-people');
  const setPeople = async (n: number) => { st.people = Math.min(12, Math.max(1, n || 2)); people.value = String(st.people); await save(); };
  people.addEventListener('change', () => setPeople(+people.value));
  document.querySelectorAll<HTMLElement>('[data-people]').forEach(b => b.onclick = () => setPeople((st.people ?? 2) + +b.dataset.people!));
  document.querySelectorAll<HTMLElement>('[data-spice]').forEach(b => b.onclick = async () => { st.spice = b.dataset.spice as any; await save(); document.querySelectorAll('[data-spice]').forEach(x => x.classList.toggle('on', x === b)); });
  document.querySelectorAll<HTMLElement>('[data-deltype]').forEach(b => b.onclick = async () => {
    const t = S.customTypes.find(x => x.id === b.dataset.deltype); if (!t) return;
    const n = S.items.filter(i => i.typeId === t.id).length;
    if (!confirm(`Delete the type “${t.name}”?${n ? ` ${n} item${n === 1 ? '' : 's'} will have no type.` : ''}`)) return;
    for (const i of S.items.filter(i => i.typeId === t.id)) { i.typeId = ''; i.typeBy = 'user'; await db.put('items', i); }
    S.customTypes = S.customTypes.filter(x => x.id !== t.id); await db.saveCustomTypes(S.customTypes); render();
  });
  $('#s-ai-reset').onclick = async () => { A.day = await db.getAiDay(todayISO()); A.day.uses = 0; await db.saveAiDay(A.day); toast(`AI tries reset: ${AI_PER_DAY} of ${AI_PER_DAY} left today`); };
  $<HTMLInputElement>('#s-mealdb').addEventListener('change', async e => { st.mealdbKey = (e.target as HTMLInputElement).value.trim(); await save(); toast('Recipe key saved on this phone'); void ensureRecipes(true); });
  $('#s-ai-scan')?.addEventListener('change', async e => { st.useAiScan = (e.target as HTMLInputElement).checked; await save(); toast(st.useAiScan ? 'AI backup for expiry and receipt scans is on' : 'Expiry and receipt scans stay on your phone'); });
  $('#s-test').onclick = async () => {
    const k = $<HTMLInputElement>('#s-key').value.trim(); if (st.provider === 'gemini') st.geminiKey = k; else st.openaiKey = k; await save();
    const done = busy('Testing…');
    try { await askAI(st, 'Reply with JSON {"ok": true}'); done(); toast('✅ Key works'); } catch (e: any) { done(); alert(e.message); }
  };
  const days = $<HTMLInputElement>('#s-days');
  const setDays = async (n: number) => { st.leadDays = Math.min(30, Math.max(0, n)); days.value = String(st.leadDays); await save(); };
  days.addEventListener('change', () => setDays(+days.value || 0));
  document.querySelectorAll<HTMLElement>('[data-d]').forEach(b => b.onclick = () => setDays(st.leadDays + +b.dataset.d!));
  $('#s-notif')?.addEventListener('click', async () => { await Notification.requestPermission(); render(); checkReminders(true); });
  document.querySelectorAll<HTMLElement>('[data-editcat]').forEach(b => b.onclick = () => { const c = S.cats.find(x => x.id === b.dataset.editcat); if (c) openCategoryEditor(c); });
  document.querySelectorAll<HTMLElement>('[data-delcat]').forEach(b => b.onclick = async () => {
    const id = b.dataset.delcat!; const c = S.cats.find(x => x.id === id); if (!c) return;
    const n = active().filter(i => i.categoryId === id).length;
    const dest = id === 'other' || !S.cats.some(x => x.id === 'other') ? FALLBACK_CAT.name : catOf('other').name;
    if (!confirm(`Delete “${c.name}”?${n ? ` ${n} item${n === 1 ? '' : 's'} will move to ${dest}.` : ''}`)) return;
    await deleteCategory(id); render(); toast(`Deleted ${c.name}`);
  });
  document.querySelectorAll<HTMLElement>('[data-editcol]').forEach(b => b.onclick = () => { const c = S.cols.find(x => x.id === b.dataset.editcol); if (c) openCollectionEditor(c); });
  document.querySelectorAll<HTMLElement>('[data-delcol]').forEach(b => b.onclick = async () => {
    const id = b.dataset.delcol!; const c = S.cols.find(x => x.id === id); if (!c) return;
    const n = S.items.filter(i => i.collectionId === id).length;
    if (!confirm(`Delete “${c.name}”?${n ? ` Its ${n} item${n === 1 ? '' : 's'} and spending will move to Regular.` : ''}`)) return;
    await deleteCollection(id); render(); toast(`Deleted ${c.name}`);
  });
  $('#s-addcol').onclick = () => openCollectionEditor(null);
  $('#s-addcat').onclick = () => openNewCategory();
  $('#s-export').onclick = async () => {
    const data = JSON.stringify(await db.exportData(), null, 2);
    const file = new File([data], `pantry-backup-${todayISO()}.json`, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Pantry backup' }); return; } catch { /* cancelled */ return; } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  };
  $<HTMLInputElement>('#s-import').addEventListener('change', async e => {
    const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
    if (!confirm('Replace everything in the app with this backup?')) return;
    try { await db.importData(JSON.parse(await f.text())); await load(); await resumeExpiryJobs(); render(); toast('Backup restored'); } catch (err: any) { alert(err.message); }
  });
}

// ---------- reminders ----------
async function checkReminders(force = false) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const today = todayISO();
  if (!force && S.settings.lastNotified === today) return;  // at most once a day
  const soon = expiringSoon(); if (!soon.length) return;
  const body = soon.slice(0, 5).map(i => `${i.name}: ${expiryLabel(i).toLowerCase()}`).join('\n') + (soon.length > 5 ? `\n+${soon.length - 5} more` : '');
  const title = `${soon.length} item${soon.length > 1 ? 's' : ''} expiring soon`;
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (reg) await reg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'expiry' });
    else new Notification(title, { body });
    S.settings.lastNotified = today; await db.saveSettings(S.settings);
  } catch { /* ignore */ }
}

// ---------- boot ----------
// ---------- Something went wrong ----------
// Any unexpected error anywhere: a friendly pop-up instead of a broken screen or technical text. The app keeps going.
const HARMLESS = /ResizeObserver loop|AbortError|NotAllowedError|The play\(\) request was interrupted|^Script error\.?$/i;
let oopsShown = false;
function showOops() {
  if (oopsShown) return;
  oopsShown = true;
  const el = document.createElement('div');
  el.className = 'oops'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-label', 'Something went wrong');
  el.innerHTML = '<div class="oops-box"><div class="oops-icon">😕</div><p><b>Something went wrong.</b><br>Please try again.</p><button class="btn primary" id="oops-ok">OK</button></div>';
  document.body.appendChild(el);
  el.querySelector('#oops-ok')!.addEventListener('click', () => { el.remove(); oopsShown = false; });
}
window.addEventListener('error', e => { if (!HARMLESS.test(String(e.message ?? ''))) showOops(); });
window.addEventListener('unhandledrejection', e => { const r: any = e.reason; if (!HARMLESS.test(`${r?.name ?? ''} ${r?.message ?? r ?? ''}`)) showOops(); });

(async () => {
  await load();
  const params = new URLSearchParams(location.search);
  if (params.has('demo') && !S.items.length) await seedDemo();
  await resumeExpiryJobs();
  await loadPicksState();
  const shot = params.get('shot');
  if (shot === 'reading' || shot === 'dates') await seedShot(shot);
  render();
  if (shot === 'receipt-parts') void showReceiptPartsShot();
  checkReminders();
  document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible') { if (R.day.date !== todayISO()) R.day = await db.getPicksDay(todayISO()); render(); checkReminders(); } });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  setTimeout(() => scanner().catch(() => {}), 3000); // warm the cache so scanning works offline
  setTimeout(() => { if (active().length) void ensureRecipes(); }, 1500); // recipes for the "What to cook today?" banner
})();

/** ?demo in the URL fills an empty app with sample items (used for screenshots). */
async function seedDemo() {
  const d = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const rows: [string, string, Location, number, number | null, number, number][] = [
    ['Full Cream Milk 2L', 'dairy', 'Fridge', 1, 2, 3.2, 2],
    ['Greek Yoghurt', 'dairy', 'Fridge', 1, -1, 5.5, 1],
    ['Baby Spinach', 'produce', 'Fridge', 1, 1, 3, 1],
    ['Chicken Thighs 500g', 'meat', 'Fridge', 1, 4, 8.5, 3],
    ['Sourdough Loaf', 'bakery', 'Pantry', 1, 6, 6, 4],
    ['Frozen Peas 1kg', 'frozen', 'Freezer', 1, 120, 3.8, 2],
    ['Spaghetti 500g', 'pantry', 'Pantry', 2, 300, 1.8, 10],
    ['Diced Tomatoes 400g', 'canned', 'Pantry', 3, 420, 1.2, 12],
    ['Tim Tams', 'snacks', 'Pantry', 1, 45, 4.5, 0],
  ];
  for (const [name, categoryId, location, quantity, days, price, boughtAgo] of rows) {
    const it = { ...blank(), name, categoryId, location, quantity, price, expiry: days === null ? undefined : d(days) };
    await saveItem(it);
    await recordPurchase(it, quantity, price, Date.now() - boughtAgo * 864e5);
  }
  const guests: Collection = { id: 'col-guests', name: 'Guests – Dec', createdAt: Date.now() };
  await db.put('collections', guests); if (!S.cols.some(c => c.id === guests.id)) S.cols.push(guests);
  for (const [name, categoryId, location, quantity, days, price] of [['Sparkling Water 10pk', 'drinks', 'Pantry', 2, 200, 7.5], ['Frozen Prawns 1kg', 'frozen', 'Freezer', 1, 90, 24]] as const) {
    const it: Item = { ...blank(), name, categoryId, location, quantity, price, expiry: d(days), collectionId: guests.id, boughtOn: todayISO() };
    await saveItem(it);
    await recordPurchase(it, quantity, price);
  }
  const salad: Purchase = { id: db.uid(), name: 'Bagged Salad', categoryId: 'produce', collectionId: db.REGULAR_ID, unitPrice: 3.5, quantity: 1, total: 3.5, at: Date.now() - 3 * 864e5 };
  await db.put('purchases', salad); S.purchases.push(salad);
  const ev: WasteEvent = { id: db.uid(), name: 'Bagged Salad', categoryId: 'produce', collectionId: db.REGULAR_ID, type: 'binned', at: Date.now() - 3 * 864e5, unitPrice: 3.5, quantity: 1 };
  await db.put('events', ev); S.events.push(ev);
  const used: WasteEvent = { id: db.uid(), name: 'Full Cream Milk 2L', categoryId: 'dairy', collectionId: db.REGULAR_ID, type: 'used', at: Date.now() - 5 * 864e5, unitPrice: 3.2, quantity: 1 };
  await db.put('events', used); S.events.push(used);
  const si: ShopItem = { id: db.uid(), name: 'Eggs', done: false, addedAt: Date.now() }; await db.put('shopping', si); S.shop.push(si);
}

async function fakeReceiptPart(label: string, lines: string[]): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = 480; c.height = 640;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f7f4ee'; g.fillRect(0, 0, 480, 640);
  g.fillStyle = '#111';
  g.font = 'bold 22px ui-monospace, monospace';
  g.fillText('WOOLWORTHS', 40, 48);
  g.font = '15px ui-monospace, monospace';
  g.fillText(label, 40, 78);
  lines.forEach((line, i) => g.fillText(line, 40, 130 + i * 28));
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('blob')), 'image/jpeg', 0.85));
}
async function showReceiptPartsShot() {
  if (!S.items.length) { await seedDemo(); render(); }
  const parts = await Promise.all([
    fakeReceiptPart('Part 1 of 3', ['Milk 2L            3.20', 'Greek Yoghurt      5.50', 'Baby Spinach       3.00']),
    fakeReceiptPart('Part 2 of 3', ['Baby Spinach       3.00', 'Chicken Thighs     8.50', 'Sourdough          6.00']),
    fakeReceiptPart('Part 3 of 3', ['Sourdough          6.00', 'Frozen Peas        3.80', 'Tim Tams           4.50']),
  ]);
  collectReceiptParts(parts);
}

/** ?demo&shot=reading|dates sets sample expiry-read states for screenshots. */
async function seedShot(shot: 'reading' | 'dates') {
  if (!S.items.length) await seedDemo();
  const milk = S.items.find(i => /milk/i.test(i.name)) ?? S.items[0];
  const yog = S.items.find(i => /yoghurt|yogurt/i.test(i.name)) ?? S.items[1];
  if (shot === 'reading') {
    Object.assign(milk, { expiry: undefined, expiryMonthOnly: undefined, expiryRaw: undefined, expiryStatus: 'reading' });
    await saveItem(milk);
  } else {
    const d = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    Object.assign(milk, { expiry: d(2), expiryMonthOnly: false, expiryRaw: 'BB 17/11/26', expiryStatus: 'pending' });
    Object.assign(yog, { expiry: undefined, expiryMonthOnly: undefined, expiryRaw: '', expiryStatus: 'failed' });
    const spin = S.items.find(i => /spinach/i.test(i.name));
    if (spin) { Object.assign(spin, { expiry: d(1), expiryMonthOnly: false, expiryRaw: 'USE BY 16 NOV 26', expiryStatus: 'pending' }); await saveItem(spin); }
    await saveItem(milk); await saveItem(yog);
  }
}
