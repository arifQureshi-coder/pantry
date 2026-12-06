// Checks the export text and printable page builders. Run: npm run test:export
import { toText, toPrintHtml, lineCount, type ExportDoc } from '../src/exporter.ts';

let fails = 0;
const check = (ok: boolean, msg: string, detail = '') => { if (ok) console.log('PASS', msg); else { fails++; console.error('FAIL', msg, detail); } };

const doc: ExportDoc = {
  title: 'Pantry – Regular',
  subtitle: 'Fridge · 3 items · 6 Dec 2026',
  sections: [
    { heading: '🥛 Dairy', lines: [{ text: 'Milk ×2', detail: 'Fridge · expires 9 Dec 2026' }, { text: 'Butter' }] },
    { heading: 'Empty', lines: [] },
    { heading: '🥩 Meat', lines: [{ text: 'Chicken <thigh> & "wings"', detail: 'Freezer' }] },
  ],
};
const t = toText(doc);
check(t.startsWith('Pantry – Regular\nFridge · 3 items · 6 Dec 2026\n'), 'text starts with title and subtitle');
check(t.includes('🥛 Dairy\n• Milk ×2 – Fridge · expires 9 Dec 2026\n• Butter'), 'text lists lines under their heading', t);
check(!t.includes('Empty'), 'empty sections are left out');
check(lineCount(doc) === 3, 'line count');
check(!t.endsWith('\n'), 'no trailing blank line');

const shop: ExportDoc = { title: 'Shopping list – Regular', sections: [{ lines: [{ text: 'Eggs' }, { text: 'Bread', done: true }] }] };
const st = toText(shop);
check(st === 'Shopping list – Regular\n\n• Eggs\n✓ Bread', 'shopping text: ticked items marked ✓, no heading for one list', JSON.stringify(st));

const h = toPrintHtml(doc);
check(h.includes('<h1>Pantry – Regular</h1>'), 'print page has the title');
check(h.includes('Chicken &lt;thigh&gt; &amp; &quot;wings&quot;'), 'print page escapes names');
check(!h.includes('Empty'), 'print page leaves out empty sections');
check(toPrintHtml(shop).includes('<li class="done">'), 'print page marks ticked items');

if (fails) { console.error(`\n${fails} failed`); process.exit(1); }
console.log('\nAll export checks passed');
