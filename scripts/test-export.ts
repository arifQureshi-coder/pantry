// Checks the export text and printable page builders. Run: npm run test:export
import { toText, lineCount, layoutPages, buildPdf, pdfName, fit, PAGE, type ExportDoc } from '../src/exporter.ts';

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

// Layout with a fake measurer: 0.5 px per character per font px.
const measure = (t: string, size: number) => t.length * size * 0.5;
const pages = layoutPages(doc, measure);
check(pages.length === 1, 'short export fits one page');
check(pages[0][0].kind === 'title' && pages[0][0].text === 'Pantry – Regular', 'page starts with the title');
check(pages[0].filter(o => o.kind === 'heading').map(o => o.text).join('|') === '🥛 Dairy|🥩 Meat', 'headings for non-empty sections only');
check(pages[0].filter(o => o.box).length === 3, 'one tick box per line');
check(pages[0].at(-1)!.kind === 'footer' && pages[0].at(-1)!.text.endsWith('page 1 of 1'), 'footer with page number');
const all = pages.flat();
check(all.every(o => o.y > 0 && o.y <= PAGE.h), 'everything inside the page');
const long: ExportDoc = { title: 'Pantry – All collections', sections: [{ heading: 'Other', lines: Array.from({ length: 120 }, (_, k) => ({ text: `Item ${k + 1}`, detail: 'Pantry · expires 1 Jan 2027' })) }] };
const lp = layoutPages(long, measure);
check(lp.length >= 3, 'long export spreads over pages', String(lp.length));
check(lp.flat().filter(o => o.kind === 'line').length === 120, 'no line lost across pages');
check(lp.every(p => p.filter(o => o.kind !== 'footer').every(o => o.y <= PAGE.h - PAGE.m)), 'no line runs into the footer');
check(lp.at(-1)!.at(-1)!.text.endsWith(`page ${lp.length} of ${lp.length}`), 'last footer says page N of N');
const wide = layoutPages({ title: 'T', sections: [{ lines: [{ text: 'A very long product name '.repeat(8), detail: 'Fridge · Guests · expires 12 Dec 2026' }] }] }, measure);
const wl = wide[0].find(o => o.kind === 'line')!, wd = wide[0].find(o => o.kind === 'detail')!;
check(wl.text.endsWith('…') && measure(wl.text, 29) <= PAGE.w - 2 * PAGE.m - 42, 'long names are shortened to fit', wl.text);
check(wd.y > wl.y && !wd.right, 'detail moves under a long name');
check(fit('Short', 1000, 20, false, measure) === 'Short', 'fit leaves short text alone');
check(layoutPages(shop, measure)[0].some(o => o.kind === 'line' && o.done && o.text === 'Bread'), 'ticked items keep their tick in the PDF');

// PDF file structure
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const pdf = buildPdf([{ data: jpeg, w: 1240, h: 1754 }, { data: jpeg, w: 1240, h: 1754 }]);
const latin = new TextDecoder('latin1').decode(pdf);
check(latin.startsWith('%PDF-1.4\n') && latin.trimEnd().endsWith('%%EOF'), 'PDF header and end');
check(/\/Count 2 /.test(latin), 'PDF has 2 pages');
const sx = Number(latin.match(/startxref\n(\d+)/)![1]);
check(latin.slice(sx, sx + 4) === 'xref', 'startxref points at the xref table');
const offs = [...latin.slice(sx).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
check(offs.length === 8 && offs.every((o, k) => latin.slice(o).startsWith(`${k + 1} 0 obj`)), 'every xref offset points at its object');
check(latin.includes('/Filter /DCTDecode /Length 9 '), 'image length matches the JPEG');
check(pdfName('Shopping list – Guests/Party', '6 Dec 2026') === 'Shopping list – Guests-Party – 6 Dec 2026.pdf', 'file name is safe and readable');

if (fails) { console.error(`\n${fails} failed`); process.exit(1); }
console.log('\nAll export checks passed');
