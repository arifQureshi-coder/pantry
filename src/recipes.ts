/**
 * Pantry Picks: "what can I cook today?" from what's in the pantry. Recipes come from TheMealDB and are
 * kept on the phone after the first load, so picking works offline.
 */
import { canonical, isBasic, relatedCanon } from './ingredients.ts';

export interface Meal { id: string; name: string; area: string; thumb: string; steps: string; ingredients: { name: string; measure: string }[]; }
export type Region = 'med' | 'aussie' | 'desi' | 'asian';
export const REGIONS: { id: Region; name: string; areas: string[] }[] = [
  { id: 'med', name: 'Mediterranean', areas: ['Greek', 'Italian', 'Spanish', 'Portuguese', 'French', 'Croatian', 'Moroccan', 'Tunisian', 'Turkish', 'Egyptian', 'Syrian', 'Lebanese', 'Algerian', 'Libyan'] },
  { id: 'aussie', name: 'Aussie', areas: ['Australian', 'British', 'Irish'] },
  { id: 'desi', name: 'Indian / Pakistani', areas: ['Indian', 'Pakistani'] },
  { id: 'asian', name: 'Asian', areas: ['Chinese', 'Japanese', 'Malaysian'] },
];
export const regionOf = (area: string): Region | null => REGIONS.find(r => r.areas.some(a => a.toLowerCase() === area.trim().toLowerCase()))?.id ?? null;
export const regionName = (id: Region) => REGIONS.find(r => r.id === id)!.name;

export const MIN_MATCH = 0.6;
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
  return { id: String(m.idMeal), name: String(m.strMeal).trim(), area: String(m.strArea ?? '').trim(), thumb: String(m.strMealThumb ?? ''), steps: String(m.strInstructions ?? ''), ingredients };
}

/** Load every recipe in the 4 regions: one request per first letter (26 small requests), with the user's key or the free test key. */
export async function fetchAllMeals(key: string, fetcher: typeof fetch = fetch): Promise<Meal[]> {
  const base = API + encodeURIComponent(key.trim() || TEST_KEY) + '/search.php?f=';
  const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
  const out = new Map<string, Meal>();
  let ok = 0;
  // A few at a time: quick, without flooding the phone's connection.
  for (let i = 0; i < letters.length; i += 4) {
    const batch = await Promise.all(letters.slice(i, i + 4).map(async l => {
      const r = await fetcher(base + l);
      if (r.status === 401 || r.status === 403) throw new Error('TheMealDB key was not accepted. Check it in Settings.');
      if (!r.ok) throw new Error(`Recipes didn't load (HTTP ${r.status}). Try again later.`);
      const j = await r.json().catch(() => ({ meals: null }));
      return Array.isArray(j?.meals) ? j.meals : [];
    }));
    for (const list of batch) { ok++; for (const raw of list) { const m = parseMeal(raw); if (m && regionOf(m.area)) out.set(m.id, m); } }
  }
  if (!ok) throw new Error("Recipes didn't load");
  return [...out.values()];
}

export interface PantryIng { ingredient: string; expiring: boolean; name: string; }
export interface Scored { meal: Meal; region: Region; have: number; total: number; ratio: number; rescue: string[]; missing: string[]; }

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
type PreparedPantry = (PantryIng & { c: string })[];
const prep = (pantry: PantryIng[]): PreparedPantry => pantry.filter(p => p.ingredient).map(p => ({ ...p, c: canonical(p.ingredient) }));
/** The pantry item that covers a recipe ingredient, if any (an expiring one first, so it gets used up). */
export function haveIngredient(name: string, pantry: PantryIng[]) { return findIn(canonical(name), prep(pantry)); }
function findIn(c: string, pantry: PreparedPantry) {
  const hits = pantry.filter(p => relatedCanon(p.c, c));
  return hits.find(h => h.expiring) ?? hits[0];
}

export function scoreMeal(meal: Meal, pantry: PantryIng[] | PreparedPantry): Scored | null {
  const region = regionOf(meal.area);
  if (!region) return null;
  const need = neededIngredients(meal);
  if (!need.length) return null;
  const pp = (pantry.length && 'c' in pantry[0]) ? pantry as PreparedPantry : prep(pantry);
  let have = 0; const missing: string[] = []; const rescue = new Set<string>();
  for (const i of need) {
    const hit = findIn(i.c, pp);
    if (hit) { have++; if (hit.expiring) rescue.add(hit.name); } else missing.push(i.name);
  }
  return { meal, region, have, total: need.length, ratio: have / need.length, rescue: [...rescue], missing };
}

/** Good matches only (at least 60% of the ingredients), best first: recipes that use expiring food lead. */
export function rankRegion(meals: Meal[], pantry: PantryIng[], region: Region): Scored[] {
  const pp = prep(pantry);
  if (!pp.length) return [];
  return meals.filter(m => regionOf(m.area) === region).map(m => scoreMeal(m, pp))
    .filter((s): s is Scored => !!s && s.ratio >= MIN_MATCH)
    .sort((a, b) => b.rescue.length - a.rescue.length || b.ratio - a.ratio || b.have - a.have || a.meal.name.localeCompare(b.meal.name));
}

/** Today's cards: one per region (if it has a good match). Each shuffle moves every region to its next good match. */
export function pickCards(meals: Meal[], pantry: PantryIng[], offset = 0): Scored[] {
  const out: Scored[] = [];
  for (const r of REGIONS) {
    const list = rankRegion(meals, pantry, r.id);
    if (list.length) out.push(list[offset % list.length]);
  }
  return out;
}

/** Recipe steps as a list: TheMealDB uses line breaks and sometimes "STEP 1" labels. */
export function splitSteps(text: string): string[] {
  const lines = text.replace(/\r/g, '').split(/\n+/).map(s => s.replace(/^\s*(step\s*\d+[:.)]?|\d+[.)])\s*/i, '').trim()).filter(s => s && !/^step\s*\d*$/i.test(s));
  if (lines.length > 1) return lines;
  return text.split(/(?<=\.)\s+(?=[A-Z])/).map(s => s.trim()).filter(Boolean);
}
