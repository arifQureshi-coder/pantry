/**
 * Pantry Picks: "what can I cook today?" from what's in the pantry. Recipes come from TheMealDB and are
 * kept on the phone after the first load, so picking works offline.
 */
import { canonical, isBasic, relatedCanon } from './ingredients.ts';
import { dietOk } from './diets.ts';

export interface Meal { id: string; name: string; area: string; category?: string; thumb: string; steps: string; ingredients: { name: string; measure: string }[]; }
/** Only main meals: no sides (hummus), starters, desserts or breakfasts. Pork is left out. */
export const MAIN_CATEGORIES = ['Beef', 'Chicken', 'Lamb', 'Pasta', 'Seafood', 'Vegetarian', 'Goat', 'Vegan'];
const MAINS = new Set(MAIN_CATEGORIES.map(c => c.toLowerCase()));
export const isMain = (m: Meal) => MAINS.has((m.category ?? '').trim().toLowerCase());
/** 8 cuisine groups that cover most Australian households. Each maps TheMealDB "area" values (and AI cuisine names). */
export type Region = 'aussie' | 'italian' | 'med' | 'desi' | 'chinese' | 'sea' | 'jpkr' | 'mexam';
export const REGIONS: { id: Region; name: string; icon: string; areas: string[] }[] = [
  { id: 'aussie', name: 'Aussie & British', icon: '🇦🇺', areas: ['Australian', 'British', 'Irish', 'English', 'Scottish', 'Welsh'] },
  { id: 'italian', name: 'Italian', icon: '🇮🇹', areas: ['Italian'] },
  { id: 'med', name: 'Mediterranean & Middle Eastern', icon: '🫒', areas: ['Greek', 'Spanish', 'Portuguese', 'French', 'Croatian', 'Moroccan', 'Tunisian', 'Turkish', 'Egyptian', 'Syrian', 'Lebanese', 'Algerian', 'Libyan', 'Saudi Arabian', 'Persian', 'Iranian', 'Israeli', 'Middle Eastern', 'Mediterranean'] },
  { id: 'desi', name: 'Indian & Pakistani', icon: '🇮🇳', areas: ['Indian', 'Pakistani', 'Bangladeshi', 'Sri Lankan', 'Nepali'] },
  { id: 'chinese', name: 'Chinese', icon: '🥢', areas: ['Chinese'] },
  { id: 'sea', name: 'South-East Asian', icon: '🌶️', areas: ['Thai', 'Vietnamese', 'Malaysian', 'Indonesian', 'Filipino', 'Singaporean', 'Burmese', 'Cambodian'] },
  { id: 'jpkr', name: 'Japanese & Korean', icon: '🍱', areas: ['Japanese', 'Korean'] },
  { id: 'mexam', name: 'Mexican & American', icon: '🌮', areas: ['Mexican', 'American', 'Canadian', 'Tex-Mex', 'Latin American'] },
];
export const regionOf = (area: string): Region | null => REGIONS.find(r => r.areas.some(a => a.toLowerCase() === area.trim().toLowerCase()))?.id ?? null;
export const regionName = (id: Region) => REGIONS.find(r => r.id === id)!.name;

export const MAX_SHUFFLES = 3;
export const TEST_KEY = '1';
const API = 'https://www.themealdb.com/api/json/v1/';

/** One TheMealDB meal (as the API sends it) → our compact shape. */
export function parseMeal(m: any): Meal | null {
  if (!m?.idMeal || !m.strMeal) return null;
  const ingredients: Meal['ingredients'] = [];
  for (let k = 1; k <= 20; k++) {
    const name = String(m[`strIngredient${k}`] ?? '').trim();
    if (name) ingredients.push({ name, measure: String(m[`strMeasure${k}`] ?? '').trim() });
  }
  return { id: String(m.idMeal), name: String(m.strMeal).trim(), area: String(m.strArea ?? '').trim(), category: String(m.strCategory ?? '').trim(), thumb: String(m.strMealThumb ?? ''), steps: String(m.strInstructions ?? ''), ingredients };
}

/** Every main meal in the 4 regions from one API address: one request per first letter (26 small requests). */
async function fetchFrom(base: string, fetcher: typeof fetch): Promise<Meal[]> {
  const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
  const out = new Map<string, Meal>();
  // A few at a time: quick, without flooding the phone's connection.
  for (let i = 0; i < letters.length; i += 4) {
    const batch = await Promise.all(letters.slice(i, i + 4).map(async l => {
      const r = await fetcher(base + l);
      if (r.status === 401 || r.status === 403) return [];
      if (!r.ok) throw new Error(`Recipes didn't load (HTTP ${r.status}). Try again later.`);
      const j = await r.json().catch(() => ({ meals: null }));
      return Array.isArray(j?.meals) ? j.meals : [];
    }));
    for (const list of batch) for (const raw of list) { const m = parseMeal(raw); if (m && regionOf(m.area) && isMain(m)) out.set(m.id, m); }
  }
  return [...out.values()];
}
/**
 * Load the recipes. With a supporter key: the premium (v2) address first, then v1, as TheMealDB lists premium
 * endpoints under v2. Without a key: the free test key "1". An empty result is returned as empty — the caller
 * never replaces saved recipes with it.
 */
export async function fetchAllMeals(key: string, fetcher: typeof fetch = fetch): Promise<Meal[]> {
  const k = key.trim();
  if (!k || k === TEST_KEY) return fetchFrom(`${API}${TEST_KEY}/search.php?f=`, fetcher);
  const v2 = await fetchFrom(`https://www.themealdb.com/api/json/v2/${encodeURIComponent(k)}/search.php?f=`, fetcher);
  if (v2.length) return v2;
  return fetchFrom(`${API}${encodeURIComponent(k)}/search.php?f=`, fetcher);
}

export interface PantryIng { ingredients: string[]; expiring: boolean; name: string; mix?: boolean; }
/**
 * tier 1: you have the main ingredient and 60%+ of the ingredients (a good match).
 * tier 2: 60%+ but the main ingredient must be bought (or the recipe has none).
 * tier 3: you have the main ingredient but under 60% — still shown, marked "not a good match".
 * Recipes without the main ingredient and under 60% are never shown.
 */
export interface Scored { meal: Meal; region: Region; have: number; total: number; ratio: number; rescue: string[]; missing: string[]; heroOk: boolean; hero?: string; tier: 1 | 2 | 3; hits: Record<string, { name: string; expiring: boolean }>; }

/**
 * The "hero" of a meal: its main protein (meat, fish, eggs, lentils, chickpeas, beans, paneer…) or, for meals without one,
 * its base (pasta, rice…). Onion and garlic alone don't make chicken curry.
 */
const NOT_HERO = new Set(['stock', 'sauce', 'paste', 'powder', 'cube', 'oil', 'gravy', 'flour', 'vinegar', 'extract', 'seasoning', 'green', 'jelly']);
const PROTEIN = new Set(['chicken', 'beef', 'lamb', 'goat', 'mutton', 'pork', 'veal', 'turkey', 'duck', 'mince', 'fish', 'salmon', 'tuna', 'cod', 'haddock', 'hake', 'prawn', 'mussel', 'squid', 'crab', 'scallop', 'sardine', 'mackerel', 'anchovy', 'barramundi', 'snapper', 'basa', 'trout', 'monkfish', 'clam', 'lobster', 'egg', 'lentil', 'chickpea', 'bean', 'dal', 'paneer', 'tofu', 'halloumi', 'sausage', 'bacon', 'ham', 'chorizo', 'meatball']);
const BASE = new Set(['pasta', 'spaghetti', 'penne', 'fusilli', 'macaroni', 'lasagne', 'linguine', 'tagliatelle', 'rigatoni', 'farfalle', 'noodle', 'vermicelli', 'rice', 'couscous', 'quinoa', 'potato', 'gnocchi']);
export function heroKind(c: string): 'protein' | 'base' | null {
  const w = c.split(' ');
  if (w.some(x => NOT_HERO.has(x))) return null;
  if (w.includes('split') && w.includes('pea')) return 'protein';
  if (w.some(x => BASE.has(x))) return 'base';
  if (w.some(x => PROTEIN.has(x))) return 'protein';
  return null;
}

/** Ingredients the recipe really needs: no basics (salt, pepper, oil, water), no repeats. c = plain name for matching. */
const needCache = new WeakMap<Meal, { name: string; measure: string; c: string }[]>();
export function neededIngredients(meal: Meal) {
  let out = needCache.get(meal);
  if (out) return out;
  const seen = new Set<string>();
  out = [];
  for (const i of meal.ingredients) {
    if (isBasic(i.name)) continue;
    const c = canonical(i.name);
    if (!c || seen.has(c)) continue;
    seen.add(c); out.push({ ...i, c });
  }
  needCache.set(meal, out);
  return out;
}
type Prepared = { tags: string[]; expiring: boolean; name: string; mix?: boolean }[];
export const prep = (pantry: PantryIng[] | Prepared): Prepared => (pantry as any[]).map(p => 'tags' in p ? p : ({ tags: (p as PantryIng).ingredients.map(canonical).filter(Boolean), expiring: p.expiring, name: p.name, mix: (p as PantryIng).mix })).filter(p => p.tags.length);

export const GOOD_MATCH = 0.6;

export function scoreMeal(meal: Meal, pantry: PantryIng[] | Prepared): Scored | null {
  const region = regionOf(meal.area);
  if (!region) return null;
  const need = neededIngredients(meal);
  if (!need.length) return null;
  // A mixed product (four bean mix) can't be split: it only counts for a recipe that uses at least 2 of what's in it.
  // A normal Type covers every form of one food (tomatoes: whole, tinned, paste…), so any one form counts.
  const usable = prep(pantry).filter(p => !p.mix || p.tags.filter(t => need.some(i => relatedCanon(t, i.c))).length >= 2);
  let have = 0; const missing: string[] = []; const rescue = new Set<string>(); const hits: Scored['hits'] = {};
  for (const i of need) {
    const all = usable.filter(p => p.tags.some(t => relatedCanon(t, i.c)));
    const hit = all.find(h => h.expiring) ?? all[0];
    if (hit) { have++; hits[i.c] = { name: hit.name, expiring: hit.expiring }; if (hit.expiring) rescue.add(hit.name); } else missing.push(i.name);
  }
  // The hero is the first protein the recipe lists, else its first base. A recipe with neither counts as "without main".
  const hero = need.find(i => heroKind(i.c) === 'protein') ?? need.find(i => heroKind(i.c) === 'base');
  const heroOk = !!hero && !!hits[hero.c];
  const ratio = have / need.length;
  const tier = heroOk ? (ratio >= GOOD_MATCH ? 1 : 3) : 2;
  return { meal, region, have, total: need.length, ratio, rescue: [...rescue], missing, heroOk, hero: hero?.name, tier, hits };
}

/** Does this recipe use the ingredient (a "Cook with" chip)? */
const uses = (meal: Meal, chip: string) => neededIngredients(meal).some(i => relatedCanon(i.c, canonical(chip)));

/**
 * All options for one cuisine, best first: recipes with the main ingredient in the pantry (good matches, then
 * "not a good match"), then good matches without it. Expiring food leads within each group.
 */
export function rankRegion(meals: Meal[], pantry: PantryIng[], region: Region, chip?: string, diets: string[] = []): Scored[] {
  const pp = prep(pantry);
  if (!pp.length) return [];
  const all = meals.filter(m => isMain(m) && regionOf(m.area) === region && (!chip || uses(m, chip)) && dietOk(m.ingredients.map(i => i.name), diets))
    .map(m => scoreMeal(m, pp)).filter((s): s is Scored => !!s && s.have > 0 && (s.heroOk || s.ratio >= GOOD_MATCH));
  const good = (s: Scored) => Number(s.ratio >= GOOD_MATCH);
  const order = (a: Scored, b: Scored) => Number(b.heroOk) - Number(a.heroOk) || good(b) - good(a) || b.rescue.length - a.rescue.length || b.ratio - a.ratio || b.have - a.have || a.meal.name.localeCompare(b.meal.name);
  return all.sort(order);
}

export const PER_SET = 4;
/** A stable number from text: used to rotate the order once a day. */
function hash(t: string) { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/**
 * Every recipe worth showing, in order:
 *   1. main ingredient in the pantry + good match (60%+)
 *   2. main ingredient in the pantry, weaker match
 *   3. the rest with at least 60% of their ingredients
 * Within each group the cuisines take turns for variety. Each cuisine's best recipe leads its group; after that the
 * order rotates every day (day = any text, e.g. "2026-12-01"), so a new day shows different recipes first.
 */
export function allPicks(meals: Meal[], pantry: PantryIng[], chip?: string, diets: string[] = [], cuisines: string[] = [], day = ''): Scored[] {
  // Chosen cuisines only (none chosen = all).
  const lists = REGIONS.filter(r => !cuisines.length || cuisines.includes(r.id)).map(r => rankRegion(meals, pantry, r.id, chip, diets));
  const groups: ((s: Scored) => boolean)[] = [s => s.heroOk && s.ratio >= GOOD_MATCH, s => s.heroOk && s.ratio < GOOD_MATCH, s => !s.heroOk];
  const quality = (a: Scored, b: Scored) => b.rescue.length - a.rescue.length || b.ratio - a.ratio || b.have - a.have || a.meal.name.localeCompare(b.meal.name);
  const out: Scored[] = [];
  for (const inGroup of groups) {
    const per = lists.map(l => {
      const g = l.filter(inGroup).sort(quality);
      // Best first (and anything using expiring food); the rest rotate daily.
      const lead = g.filter((s, k) => k === 0 || s.rescue.length > 0);
      const rest = g.filter(s => !lead.includes(s)).sort((a, b) => hash(day + a.meal.id) - hash(day + b.meal.id));
      return [...lead, ...rest];
    });
    for (let round = 0; per.some(l => l.length > round); round++) out.push(...per.map(l => l[round]).filter((x): x is Scored => !!x).sort(quality));
  }
  return out;
}
/** How many sets the recipes fill (each up to PER_SET cards), capped at max. */
export const setCount = (picks: Scored[], max = Infinity) => Math.max(1, Math.min(max, Math.ceil(picks.length / PER_SET)));
/** The cards for one set (offset = which set). */
export function pickCards(meals: Meal[], pantry: PantryIng[], offset = 0, chip?: string, diets: string[] = [], cuisines: string[] = [], day = ''): Scored[] {
  const all = allPicks(meals, pantry, chip, diets, cuisines, day);
  return all.slice(offset * PER_SET, offset * PER_SET + PER_SET);
}

/** "Cook with" chips: the main-type ingredients in the pantry (proteins and legumes, plus peas). */
export function cookWith(pantry: PantryIng[]): string[] {
  const seen = new Map<string, number>();
  for (const p of prep(pantry)) for (const t of p.tags) if (heroKind(t) === 'protein' || t === 'pea') seen.set(t, (seen.get(t) ?? 0) + 1);
  return [...seen.keys()].sort();
}

/** Recipe steps as a list: TheMealDB uses line breaks and sometimes "STEP 1" labels. */
export function splitSteps(text: string): string[] {
  const lines = text.replace(/\r/g, '').split(/\n+/).map(s => s.replace(/^\s*(step\s*\d+[:.)]?|\d+[.)])\s*/i, '').trim()).filter(s => s && !/^step\s*\d*$/i.test(s));
  if (lines.length > 1) return lines;
  return text.split(/(?<=\.)\s+(?=[A-Z])/).map(s => s.trim()).filter(Boolean);
}
