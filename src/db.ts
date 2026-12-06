import type { Item, Category, Collection, ShopItem, Settings, WasteEvent, Purchase } from './types';
import { PRESET_CATEGORIES } from './categories';
import type { Fixes } from './ingredients';
import { typeFromOld, type FoodType } from './foodtypes';

/** Tiny promise wrapper around IndexedDB. Everything lives on this device only. */
const DB_NAME = 'pantry';
const STORES = ['items', 'categories', 'shopping', 'events', 'kv', 'expiryJobs', 'purchases', 'collections'] as const;
const DB_VERSION = 8;
export const REGULAR_ID = 'regular';
export const REGULAR: Collection = { id: REGULAR_ID, name: 'Regular', builtin: true, createdAt: 0 };
type StoreName = typeof STORES[number];
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = e => {
      const db = r.result;
      const tx = r.transaction!;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === 'kv' ? 'key' : 'id' });
      // v4: collections. Existing items, purchases and used/binned history join Regular. Nothing is deleted.
      if (e.oldVersion < 4) {
        tx.objectStore('collections').put(REGULAR);
        if (e.oldVersion > 0) {
          for (const name of ['items', 'purchases', 'events'] as const) {
            tx.objectStore(name).openCursor().onsuccess = ev => {
              const cur = (ev.target as IDBRequest<IDBCursorWithValue | null>).result;
              if (!cur) return;
              // Items also get their recipe ingredients here, in the same write (two cursors on one row would overwrite each other).
              if (name === 'items') cur.update(withType({ ...cur.value, collectionId: cur.value.collectionId || REGULAR_ID }));
              else if (!cur.value.collectionId) cur.update({ ...cur.value, collectionId: REGULAR_ID });
              cur.continue();
            };
          }
          // Existing phones already have categories: never re-add presets the user deleted.
          tx.objectStore('kv').put({ key: 'catsSeeded', value: true });
        }
      }
      // v5: spend and used/binned records remember when the groceries were bought, so Stats can
      // show "bought in October". Old used/binned records get linked to their item by name when that is unambiguous.
      if (e.oldVersion > 0 && e.oldVersion < 5) {
        tx.objectStore('items').getAll().onsuccess = ev => {
          const items = (ev.target as IDBRequest<Item[]>).result;
          const byId = new Map(items.map(i => [i.id, i]));
          const byName = new Map<string, Item[]>();
          for (const i of items) { const k = i.name.trim().toLowerCase(); byName.set(k, [...(byName.get(k) ?? []), i]); }
          for (const name of ['purchases', 'events'] as const) {
            tx.objectStore(name).openCursor().onsuccess = ce => {
              const cur = (ce.target as IDBRequest<IDBCursorWithValue | null>).result;
              if (!cur) return;
              const row = { ...cur.value };
              if (!row.itemId) { const same = byName.get(String(row.name ?? '').trim().toLowerCase()); if (same?.length === 1) row.itemId = same[0].id; }
              const item = row.itemId ? byId.get(row.itemId) : undefined;
              if (row.boughtAt == null) row.boughtAt = item ? boughtTime(item) : row.at;
              cur.update(row);
              cur.continue();
            };
          }
        };
      }
      // v6: every pantry item gets its plain recipe ingredient ("WW Beef Mince 500g" → "minced beef"), once. Nothing else changes.
      // v8: each item gets one food Type (from its old v6/v7 recipe ingredients and the user's fixes, else from its name).
      // Its category, collection and everything else stay as they are. (Databases older than v4 got this in the v4 step above.)
      if (e.oldVersion >= 4 && e.oldVersion < 8) {
        tx.objectStore('kv').get('ingredientFixes').onsuccess = fe => {
          const fixes = ((fe.target as IDBRequest).result?.value ?? {}) as Fixes;
          tx.objectStore('items').openCursor().onsuccess = ev => {
            const cur = (ev.target as IDBRequest<IDBCursorWithValue | null>).result;
            if (!cur) return;
            if ((cur.value as Item).typeId === undefined) cur.update(withType(cur.value, fixes));
            cur.continue();
          };
        };
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
/** Older items → a food Type. The old recipe-ingredient fields go; nothing else on the item changes. */
export function withType(it: Item, oldFixes: Fixes = {}): Item {
  if (it.typeId !== undefined) return it;
  const { ingredient, ingredients, ingredientBy, ...rest } = it;
  const old = Array.isArray(ingredients) ? ingredients : ingredient ? [ingredient] : undefined;
  const t = typeFromOld(it.name ?? '', old, oldFixes);
  return { ...rest, typeId: t?.id ?? '', typeBy: ingredientBy === 'user' ? 'user' : 'auto' };
}
const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function store(name: StoreName, mode: IDBTransactionMode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}
export async function getAll<T>(name: StoreName): Promise<T[]> { return req((await store(name)).getAll()) as Promise<T[]>; }
export async function get<T>(name: StoreName, id: string): Promise<T | undefined> { return req((await store(name)).get(id)) as Promise<T | undefined>; }
export async function put<T>(name: StoreName, v: T) { await req((await store(name, 'readwrite')).put(v)); }
export async function del(name: StoreName, id: string) { await req((await store(name, 'readwrite')).delete(id)); }
export async function clear(name: StoreName) { await req((await store(name, 'readwrite')).clear()); }

export interface ExpiryJob { id: string; itemId: string; photo: Blob; addedAt: number; attempts: number; }

export const DEFAULT_SETTINGS: Settings = {
  provider: 'gemini', geminiKey: '', geminiModel: 'gemini-3.6-flash',
  openaiKey: '', openaiModel: 'gpt-4o-mini', leadDays: 3, homeView: 'grid', useAiScan: true,
};
export async function getSettings(): Promise<Settings> {
  const row = await req((await store('kv')).get('settings')) as { key: string; value: Settings } | undefined;
  return { ...DEFAULT_SETTINGS, ...(row?.value ?? {}) };
}
export async function saveSettings(s: Settings) { await put('kv', { key: 'settings', value: s }); }

export async function ensureCategories(): Promise<Category[]> {
  const cats = await getAll<Category>('categories');
  const seeded = await get<{ key: string; value: boolean }>('kv', 'catsSeeded');
  if (cats.length || seeded?.value) {
    if (!seeded?.value) await put('kv', { key: 'catsSeeded', value: true });
    return cats;
  }
  for (const c of PRESET_CATEGORIES) await put('categories', c);
  await put('kv', { key: 'catsSeeded', value: true });
  return [...PRESET_CATEGORIES];
}
export async function ensureCollections(): Promise<Collection[]> {
  const cols = await getAll<Collection>('collections');
  if (!cols.some(c => c.id === REGULAR_ID)) { await put('collections', REGULAR); cols.push(REGULAR); }
  return cols;
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export interface Backup { app: 'pantry'; version: 1 | 2 | 3; exportedAt: string; items: Item[]; categories: Category[]; collections?: Collection[]; shopping: ShopItem[]; events: WasteEvent[]; purchases?: Purchase[]; favourites?: Fav[]; settings: Omit<Settings, 'geminiKey' | 'openaiKey' | 'mealdbKey'>; }
export async function exportData(): Promise<Backup> {
  const { geminiKey, openaiKey, mealdbKey, ...settings } = await getSettings();
  void geminiKey; void openaiKey; void mealdbKey;
  return { app: 'pantry', version: 3, exportedAt: new Date().toISOString(), items: await getAll('items'), categories: await getAll('categories'), collections: await getAll('collections'), shopping: await getAll('shopping'), events: await getAll('events'), purchases: await getAll('purchases'), favourites: await getFavs(), settings };
}
export async function importData(b: Backup) {
  if (b?.app !== 'pantry' || !Array.isArray(b.items)) throw new Error('Not a Pantry backup file');
  for (const s of ['items', 'categories', 'collections', 'shopping', 'events', 'purchases'] as const) {
    await clear(s);
    for (const row of (b as any)[s] ?? []) await put(s, withCollection(s, row));
  }
  await put('kv', { key: 'catsSeeded', value: true });
  if (Array.isArray(b.favourites)) await saveFavs(b.favourites);
  await ensureCollections();
  if (b.settings) await saveSettings({ ...(await getSettings()), ...b.settings });
}

/** Older backups have no collections: their rows join Regular. */
export function withCollection(store: string, row: any) {
  if ((store === 'items' || store === 'purchases' || store === 'events') && row && !row.collectionId) return { ...row, collectionId: REGULAR_ID };
  return row;
}

/** When an item was bought: its bought-on date (midday, local time), else when it was added to the app. */
export function boughtTime(i: { boughtOn?: string; addedAt: number }) {
  if (i.boughtOn && /^\d{4}-\d{2}-\d{2}$/.test(i.boughtOn)) { const [y, m, d] = i.boughtOn.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); }
  return i.addedAt;
}

/** Product-name → category, learned from receipt review corrections. Lives on this device only. */
export async function getReceiptCats(): Promise<Record<string, string>> {
  const row = await get<{ key: string; value: Record<string, string> }>('kv', 'receiptCats');
  return row?.value && typeof row.value === 'object' ? { ...row.value } : {};
}
export async function rememberReceiptCat(name: string, categoryId: string) {
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!key || !categoryId) return;
  const map = await getReceiptCats();
  if (map[key] === categoryId) return;
  map[key] = categoryId;
  await put('kv', { key: 'receiptCats', value: map });
}

/** The user's ingredient fixes: cleaned product name → ingredients ([] = not used for recipes). Lives on this device only. */
export async function getIngredientFixes(): Promise<Fixes> {
  const row = await get<{ key: string; value: Fixes }>('kv', 'ingredientFixes');
  return row?.value && typeof row.value === 'object' ? { ...row.value } : {};
}
export async function saveIngredientFixes(map: Fixes) { await put('kv', { key: 'ingredientFixes', value: map }); }

/** Recipes kept on the phone so Pantry Picks works offline. */
export interface RecipeCache { fetchedAt: number; meals: import('./recipes').Meal[]; }
export async function getRecipeCache(): Promise<RecipeCache | null> {
  const row = await get<{ key: string; value: RecipeCache }>('kv', 'recipes');
  return row?.value && Array.isArray(row.value.meals) ? row.value : null;
}
export async function saveRecipeCache(c: RecipeCache) { await put('kv', { key: 'recipes', value: c }); }
/** Shuffles used today, and how far each region has moved on. */
export interface PicksDay { date: string; shuffles: number; offset: number; }
export async function getPicksDay(today: string): Promise<PicksDay> {
  const row = await get<{ key: string; value: PicksDay }>('kv', 'picksDay');
  return row?.value?.date === today ? row.value : { date: today, shuffles: 0, offset: 0 };
}
export async function savePicksDay(p: PicksDay) { await put('kv', { key: 'picksDay', value: p }); }

/** Product name → Type id the user picked (remembered like learned receipt categories). */
export async function getTypeFixes(): Promise<Record<string, string>> {
  const row = await get<{ key: string; value: Record<string, string> }>('kv', 'typeFixes');
  return row?.value && typeof row.value === 'object' ? { ...row.value } : {};
}
export async function saveTypeFixes(map: Record<string, string>) { await put('kv', { key: 'typeFixes', value: map }); }
/** Types the user added themselves. */
export async function getCustomTypes(): Promise<FoodType[]> {
  const row = await get<{ key: string; value: FoodType[] }>('kv', 'customTypes');
  return Array.isArray(row?.value) ? row!.value.map(t => ({ ...t, custom: true })) : [];
}
export async function saveCustomTypes(list: FoodType[]) { await put('kv', { key: 'customTypes', value: list.map(({ kw, ...t }) => (void kw, t)) }); }

/** AI Chef: today's taps (shared across collections) and each collection's saved meals, so reopening costs nothing and works offline. */
/** sets: one per tap, oldest first. full: the last tap got the whole 6; if not, sig = the groceries it was made from. */
/** day: the date these ideas were made. They stay until new ideas are made on a later day (saved ones live in favourites). */
export interface AiCol { sets: import('./aichef').AiMeal[][]; view: number; full?: boolean; sig?: string; day?: string; }
export interface AiDay { date: string; uses: number; byCol: Record<string, AiCol>; }
export async function getAiDay(today: string): Promise<AiDay> {
  const row = await get<{ key: string; value: any }>('kv', 'aiChef');
  const v = row?.value;
  // Older saves kept one list of sets (always Regular): move them under Regular.
  const byCol: Record<string, AiCol> = v?.byCol ?? (Array.isArray(v?.sets) && v.sets.length ? { [REGULAR_ID]: { sets: v.sets, view: Math.min(v.view ?? 0, v.sets.length - 1) } } : {});
  // Ideas saved before each collection kept its own day: they were made on the last day AI Chef was used.
  for (const c of Object.values(byCol)) if (!c.day && v?.date) c.day = v.date;
  return v?.date === today ? { date: today, uses: v.uses ?? 0, byCol } : { date: today, uses: 0, byCol };
}
export async function saveAiDay(d: AiDay) { await put('kv', { key: 'aiChef', value: d }); }

/** A saved (❤️) recipe: kept until the user un-saves it. AI recipes and recipe book recipes share one list. */
export interface Fav { id: string; kind: 'ai' | 'book'; savedAt: number; ai?: import('./aichef').AiMeal; meal?: import('./recipes').Meal; }
export async function getFavs(): Promise<Fav[]> {
  const row = await get<{ key: string; value: Fav[] }>('kv', 'favourites');
  return Array.isArray(row?.value) ? row!.value : [];
}
export async function saveFavs(f: Fav[]) { await put('kv', { key: 'favourites', value: f }); }
