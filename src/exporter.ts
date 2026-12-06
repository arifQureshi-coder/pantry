/** Export of what's on screen (pantry items or the shopping list) as plain text or a printable page. Pure: no DOM. */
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

const escHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Body of the printable page (Save as PDF). Styled by the #print-area rules in style.css. */
export function toPrintHtml(d: ExportDoc): string {
  const sections = d.sections.filter(s => s.lines.length).map(s => `<section>${s.heading ? `<h2>${escHtml(s.heading)}</h2>` : ''}<ul>${s.lines.map(l =>
    `<li class="${l.done ? 'done' : ''}"><span class="box">${l.done ? '✓' : ''}</span><span class="t">${escHtml(l.text)}</span>${l.detail ? `<span class="d">${escHtml(l.detail)}</span>` : ''}</li>`).join('')}</ul></section>`).join('');
  return `<h1>${escHtml(d.title)}</h1>${d.subtitle ? `<p class="sub">${escHtml(d.subtitle)}</p>` : ''}${sections}`;
}
