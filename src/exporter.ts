/** Export of what's on screen (pantry items or the shopping list) as plain text or a PDF. Pure: no DOM. */
export interface ExportLine { text: string; detail?: string; done?: boolean }
export interface ExportSection { heading?: string; lines: ExportLine[] }
export interface ExportDoc { title: string; subtitle?: string; sections: ExportSection[] }

export const lineCount = (d: ExportDoc) => d.sections.reduce((n, s) => n + s.lines.length, 0);

/** Text for sharing or copying, e.g. into WhatsApp or Notes. */
export function toText(d: ExportDoc): string {
  const out = [d.title];
  if (d.subtitle) out.push(d.subtitle);
  for (const s of d.sections) {
    if (!s.lines.length) continue;
    out.push('');
    if (s.heading) out.push(s.heading);
    for (const l of s.lines) out.push(`${l.done ? '✓' : '•'} ${l.text}${l.detail ? ` – ${l.detail}` : ''}`);
  }
  return out.join('\n');
}

/** A4 page at 150 dpi, in pixels. */
export const PAGE = { w: 1240, h: 1754, m: 90 };
export const SIZE = { title: 46, sub: 26, heading: 32, line: 29, detail: 24, footer: 20 };
export type OpKind = 'title' | 'sub' | 'heading' | 'line' | 'detail' | 'footer';
/** One thing to draw: text at a baseline (x, y). `box` draws a tick box before a line; `right` right-aligns at x. */
export interface Op { kind: OpKind; text: string; x: number; y: number; done?: boolean; box?: boolean; right?: boolean }
export type Measure = (text: string, size: number, bold: boolean) => number;

/** Cut text to fit a width, ending with "…". */
export function fit(text: string, max: number, size: number, bold: boolean, measure: Measure) {
  if (measure(text, size, bold) <= max) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (measure(text.slice(0, mid) + '…', size, bold) <= max) lo = mid; else hi = mid - 1; }
  return text.slice(0, lo).trimEnd() + '…';
}

/** Lay the export out on A4 pages. Pure: the caller gives the text measurer (canvas measureText in the app). */
export function layoutPages(d: ExportDoc, measure: Measure): Op[][] {
  const { w, h, m } = PAGE, bottom = h - m - 40, width = w - 2 * m;
  const pages: Op[][] = [[]];
  let y = m;
  const page = () => pages[pages.length - 1];
  const newPage = () => { pages.push([]); y = m; };
  page().push({ kind: 'title', text: fit(d.title, width, SIZE.title, true, measure), x: m, y: y + SIZE.title });
  y += SIZE.title + 22;
  if (d.subtitle) { page().push({ kind: 'sub', text: fit(d.subtitle, width, SIZE.sub, false, measure), x: m, y: y + SIZE.sub }); y += SIZE.sub + 14; }
  y += 18;
  const textX = m + 42, avail = w - m - textX;
  for (const s of d.sections) {
    if (!s.lines.length) continue;
    if (s.heading) {
      if (y + 52 + 46 > bottom) newPage();
      y += 10;
      page().push({ kind: 'heading', text: fit(s.heading, width, SIZE.heading, true, measure), x: m, y: y + SIZE.heading });
      y += SIZE.heading + 18;
    }
    for (const l of s.lines) {
      const tw = measure(l.text, SIZE.line, false), dw = l.detail ? measure(l.detail, SIZE.detail, false) : 0;
      const beside = !l.detail || tw + dw + 36 <= avail;
      const rowH = beside ? 46 : 46 + 34;
      if (y + rowH > bottom) newPage();
      const base = y + SIZE.line + 4;
      page().push({ kind: 'line', text: fit(l.text, avail, SIZE.line, false, measure), x: textX, y: base, done: l.done, box: true });
      if (l.detail) page().push(beside
        ? { kind: 'detail', text: l.detail, x: w - m, y: base, right: true }
        : { kind: 'detail', text: fit(l.detail, avail, SIZE.detail, false, measure), x: textX, y: base + 34 });
      y += rowH;
    }
  }
  const n = pages.length;
  pages.forEach((p, i) => p.push({ kind: 'footer', text: `${d.title} · page ${i + 1} of ${n}`, x: m, y: h - m + 20 }));
  return pages;
}

/** A safe file name, e.g. "Pantry – Regular – 6 Dec 2026.pdf". */
export const pdfName = (title: string, date: string) => `${title} – ${date}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() + '.pdf';

/** Minimal PDF: one full-page JPEG per A4 page (keeps every language and emoji exactly as drawn). */
export function buildPdf(jpegs: { data: Uint8Array; w: number; h: number }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const add = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (id: number, body: (string | Uint8Array)[]) => { offsets[id] = len; add(`${id} 0 obj\n`); body.forEach(add); add('\nendobj\n'); };
  const PW = 595.28, PH = 841.89;
  add('%PDF-1.4\n');
  const n = jpegs.length;
  const pageId = (i: number) => 3 + i * 3;
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2, [`<< /Type /Pages /Count ${n} /Kids [${jpegs.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`]);
  jpegs.forEach((j, i) => {
    const p = pageId(i), c = p + 1, im = p + 2;
    obj(p, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im${i} ${im} 0 R >> >> /Contents ${c} 0 R >>`]);
    const cs = `q ${PW} 0 0 ${PH} 0 0 cm /Im${i} Do Q`;
    obj(c, [`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`]);
    obj(im, [`<< /Type /XObject /Subtype /Image /Width ${j.w} /Height ${j.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.data.length} >>\nstream\n`, j.data, '\nendstream']);
  });
  const total = 3 + n * 3;
  const xref = len;
  add(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let id = 1; id < total; id++) add(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len); let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out;
}
