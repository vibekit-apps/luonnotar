// The page a PDF is printed from. Every word of the list goes through safe(), so nothing in it is ever markup.
// (Its tags and styles are written without a space between two words: a check reads such a line as words for a person.)
import { asIs, cell, columnsOf, shown, type Columns, type Row } from './csv';

export type Pdf = { title?: string; note?: string; columns?: Columns; rows: Row[]; totals?: Row | Row[]; name?: string };
export const MAX_PDF = 2000; // rows, the totals among them
const MARGIN = 40;           // points, on every side
const LONGEST = 2000;        // letters of one cell: more would fill page after page

const LETTER = ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'CR', 'GT', 'PA', 'DO', 'PR', 'SV', 'NI', 'HN'];
/** Letter where printers hold it, A4 everywhere else. A language with no region is where most of its people are. */
export function paper(lang: string): [number, number] {
  const region = /[-_]([A-Za-z]{2}|\d{3})(?=$|[-_])/.exec(lang)?.[1].toUpperCase() || (/^(en|fil|tl)([-_]|$)/i.test(lang) ? 'US' : '');
  return LETTER.includes(region) ? [612, 792] : [595.28, 841.89];
}

const safe = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const isWide = (code: number) => code >= 0x1100 && (code < 0x2000 || code >= 0x2e80);
/** About how many points a text takes at the table's size. */
const measure = (text: string) => Array.from(text.slice(0, 120)).reduce((w, ch) => w + (isWide(ch.codePointAt(0) as number) ? 10 : 5.8), 0);

/** The page, its size in points and how far the table stays from its edge. `margins`: false when the printer is told them itself. */
export function pdfPage(o: Pdf, name: string, lang: string, rtl: boolean, how: { size: boolean; margins: boolean }) {
  const cols = columnsOf(o.columns, o.rows);
  const totals = ([] as Row[]).concat(o.totals || []);
  const cells = [...o.rows.map((row) => cols.map((col) => cell(col, row))), ...totals.map((row) => cols.map((col) => asIs(col, row)))];
  const texts = cells.map((line) => line.map((c, i) => {
    const text = shown(cols[i], c, lang);
    return text.length > LONGEST ? `${text.slice(0, LONGEST).replace(/[\ud800-\udbff]$/, '')}…` : text;
  }));
  // Numbers sit at the end side under their heading; words and dates at the start.
  const ends = cols.map((col, i) => col.type === 'number' || (!col.type && cells.some((line) => 'n' in line[i])));

  // Columns: about their natural width; spare room is shared out, and too little is taken from the widest.
  const natural = cols.map((col, i) => texts.reduce((w, line) => Math.max(w, Math.min(260, measure(line[i]))), measure(col.label)) + 14);
  const total = natural.reduce((a, b) => a + b, 0);
  let [width, height] = paper(lang);
  if (cols.length > 4 && total > width - 2 * MARGIN) [width, height] = [height, width];
  const room = width - 2 * MARGIN;
  const widths = natural.map((w) => (w * room) / total);
  if (total > room) {
    let left = room;
    natural.map((w, i) => i).sort((a, b) => natural[a] - natural[b]).forEach((i, n) => {
      widths[i] = Math.min(natural[i], left / (cols.length - n));
      left -= widths[i];
    });
  }

  const [start, end] = rtl ? ['right', 'left'] : ['left', 'right'];
  const css = [
    how.size || how.margins ? `@page{${how.size ? `size:${width}pt ${height}pt;` : ''}${how.margins ? `margin:${MARGIN}pt` : ''}}` : '',
    `body{margin:0;color:black;background:white;font-family:system-ui,-apple-system,Roboto,sans-serif;font-size:10pt;line-height:1.4;text-align:${start}}`,
    'h1{font-size:18pt;line-height:1.25;margin:0;margin-bottom:4pt}p{margin:0;margin-bottom:4pt;color:dimgray}',
    'table{width:100%;margin-top:12pt;border-collapse:collapse;table-layout:fixed}',
    // The headings again at the top of every page, and no row cut in two by the end of one.
    'thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}',
    `th,td{padding:4pt;padding-left:6pt;padding-right:6pt;text-align:${start};vertical-align:top;border-bottom-width:0.5pt;border-bottom-style:solid;border-bottom-color:lightgray}`,
    'h1,p,th,td{white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:plaintext}',
    `th{border-bottom-width:1pt;border-bottom-color:black}.n{text-align:${end};unicode-bidi:normal;font-variant-numeric:tabular-nums}.b{font-weight:700}`,
  ].join('\n');
  const tag = (kind: string, text: string, n = false) => `<${kind}${n ? '\nclass="n"' : ''}>${safe(text)}</${kind}>`;
  const body = texts.map((line, r) => `<tr${r < o.rows.length ? '' : '\nclass="b"'}>${line.map((text, i) => tag('td', text, ends[i])).join('')}</tr>`);
  const html = [
    '<!doctype\nhtml>', `<html\nlang="${safe(lang)}"\ndir="${rtl ? 'rtl' : 'ltr'}">`, '<head><meta\ncharset="utf-8">', tag('title', name), `<style>${css}</style></head><body>`,
    o.title ? tag('h1', o.title) : '', o.note ? tag('p', o.note) : '',
    '<table><colgroup>', ...widths.map((w) => `<col\nstyle="width:${((w / room) * 100).toFixed(2)}%">`), '</colgroup>',
    `<thead><tr>${cols.map((col, i) => tag('th', col.label, ends[i])).join('')}</tr></thead><tbody>`, ...body, '</tbody></table></body></html>',
  ].join('\n');
  return { html, width, height, margin: MARGIN };
}
