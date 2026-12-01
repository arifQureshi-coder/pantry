/**
 * AI Chef: personalised meals made from what's in the pantry. For now it uses the user's own AI key
 * (Settings); at launch it moves behind the small server and becomes the paid feature.
 * The AI only gets ingredient Types (no product names or prices). Its answer is checked here:
 * "have" is worked out again from the pantry, and meals that break a diet filter are dropped.
 */
import { canonical, isBasic, relatedCanon } from './ingredients.ts';
import { dietOk, DIETS } from './diets.ts';

export const AI_PER_DAY = 3; // taps a day, shared across all collections
export const MIN_TYPES = 3;  // fewer ingredients than this: not enough to cook from
/** Every tap asks for up to this many meals. Fewer back = that's all the good ideas for these groceries. */
export const AI_TARGET = 4;
/** The groceries (Types) and cuisines a set of AI meals was made from. When either changes, new ideas are possible. */
export const pantrySig = (pantry: ChefPantry[], cuisines: string[] = []) => `${pantry.map(p => p.type).sort().join('|')}#${[...cuisines].sort().join(',')}`;
export interface AiIngredient { name: string; qty: string; have: boolean; }
export interface AiMeal {
  id: string; name: string; cuisine: string; emoji: string; minutes: number;
  main: string; mainHave: boolean; ingredients: AiIngredient[]; buy: string[]; swaps: string[]; steps: string[];
}
export interface ChefPantry { type: string; ings: string[]; expiring: boolean; }

export function chefPrompt(pantry: ChefPantry[], o: { diets?: string[]; people?: number; spice?: string; avoid?: string[]; count?: number; cuisines?: string[] }) {
  const have = pantry.map(p => `${p.type}${p.expiring ? ' (use soon)' : ''}`);
  const diets = (o.diets ?? []).map(d => DIETS.find(x => x.id === d)?.name ?? d);
  return `You are a home cook helping an Australian family decide what to cook today.
Ingredients at home: ${[...new Set(have)].join(', ')}.
Assume they also have salt, pepper, oil and water.
Suggest ${o.count ?? 3} different complete main meals (not sides, snacks or desserts), each built around a main ingredient they HAVE (meat, fish, eggs, legumes, paneer or tofu if possible). If there isn't enough for that many good meals, return fewer.
Use ingredients marked "use soon" first. Improvise with what they have; keep anything they must buy to 3 items or fewer per meal.
Give simple swaps for anything missing where possible (e.g. "No cream? Use yoghurt").
Serves ${o.people ?? 2}. Spice: ${o.spice ?? 'medium'}.${diets.length ? ` Must be: ${diets.join(', ')}. Never use ingredients that break these.` : ''}${o.avoid?.length ? ` Do not repeat: ${o.avoid.join(', ')}.` : ''}
${o.cuisines?.length ? `Only these cuisines: ${o.cuisines.join(', ')}.` : 'Vary the cuisines (e.g. Aussie, Italian, Mediterranean/Middle Eastern, Indian/Pakistani, Chinese, Thai/Vietnamese, Japanese/Korean, Mexican).'}
Return JSON only: {"meals":[{"name":string,"cuisine":string,"emoji":string,"minutes":number,"main":string,"ingredients":[{"name":string,"qty":string}],"swaps":[string],"steps":[string]}]}
Keep steps short (5-8 steps). Ingredient names plain, e.g. "chickpeas", "onion". Plain English only, valid JSON, no extra text.`;
}

/** Is a recipe ingredient covered by something in the pantry? */
export function inPantry(name: string, pantry: ChefPantry[]) {
  const c = canonical(name);
  return !!c && pantry.some(p => p.ings.some(i => relatedCanon(canonical(i), c)));
}

/**
 * Pull whole meal objects out of a broken AI answer (one bad character shouldn't lose every recipe).
 * Walks the text, collects each balanced {...} that looks like a meal, and keeps the ones that parse.
 */
export function salvageMeals(raw: string): { meals: any[] } {
  const meals: any[] = [];
  const text = String(raw ?? '');
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue;
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let k = i; k < text.length; k++) {
      const ch = text[k];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = k; break; } }
    }
    if (end < 0) continue;
    const chunk = text.slice(i, end + 1);
    if (/"name"/.test(chunk) && /"ingredients"/.test(chunk) && /"steps"/.test(chunk) && !/"meals"/.test(chunk)) {
      try { meals.push(JSON.parse(chunk.replace(/,\s*([}\]])/g, '$1'))); i = end; } catch { /* look inside it */ }
    }
  }
  return { meals };
}

/** Check and tidy the AI's answer. Unusable or diet-breaking meals are dropped. */
export function parseChef(j: any, pantry: ChefPantry[], o: { diets?: string[]; max?: number } = {}): AiMeal[] {
  const out: AiMeal[] = [];
  for (const m of Array.isArray(j?.meals) ? j.meals : []) {
    const name = String(m?.name ?? '').trim().slice(0, 80);
    const ingredients: AiIngredient[] = (Array.isArray(m?.ingredients) ? m.ingredients : [])
      .map((i: any) => ({ name: String(i?.name ?? i ?? '').trim().slice(0, 60), qty: String(i?.qty ?? '').trim().slice(0, 30) }))
      .filter((i: { name: string }) => i.name)
      .map((i: { name: string; qty: string }) => ({ ...i, have: isBasic(i.name) || inPantry(i.name, pantry) }));
    const steps = (Array.isArray(m?.steps) ? m.steps : []).map((s: any) => String(s).trim()).filter(Boolean).slice(0, 12);
    if (!name || ingredients.length < 2 || !steps.length) continue;
    if (!dietOk(ingredients.map(i => i.name), o.diets)) continue;
    const main = String(m?.main ?? '').trim() || ingredients[0].name;
    out.push({
      id: `ai-${Date.now().toString(36)}-${out.length}`, name, cuisine: String(m?.cuisine ?? '').trim().slice(0, 30), emoji: String(m?.emoji ?? '🍽️').trim().slice(0, 4) || '🍽️',
      minutes: Math.max(5, Math.min(240, Math.round(+m?.minutes || 30))), main, mainHave: inPantry(main, pantry),
      ingredients, buy: ingredients.filter(i => !i.have).map(i => i.name),
      swaps: (Array.isArray(m?.swaps) ? m.swaps : []).map((s: any) => String(s).trim()).filter(Boolean).slice(0, 4), steps,
    });
  }
  // Meals built on what they have come first.
  return out.sort((a, b) => Number(b.mainHave) - Number(a.mainHave) || a.buy.length - b.buy.length).slice(0, o.max ?? 3);
}
