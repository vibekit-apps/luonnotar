// The text of a spreadsheet file, out and in: the same bytes and the same readings as the web's export switch, which
// scripts/test-native-export-ui.cjs holds it against. No React and nothing of the phone in here.
import { dates } from '../dates';

export type Row = Record<string, any>;
export type Column = {
  key: string;
  label?: string;
  /** 'text' (as is), 'number' or 'date' */
  type?: string;
  /** How a person sees it: Intl.NumberFormat or DateTimeFormat options. */
  format?: object;
  value?: (row: any) => unknown;
  required?: boolean;
  aliases?: string[];
  check?: (value: any, row: any, before: any[]) => unknown;
};
export type Columns = (string | Column)[];
export type Col = Column & { label: string; at: number };
/** What one cell holds: a number, a date ('YYYY-MM-DD', with ' HH:MM' when it has a time) or a text. */
export type Cell = { n: number } | { d: string } | { t: string; mark?: string };
/** `lang`: the language the app is in. `device`: the one the phone is set to, whose habits a spreadsheet program there follows. */
export type Where = { lang: string; device: string };

export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_IN = 5000;      // rows one file may add
const MAX_COLS = 200;            // columns in it
const MAX_CELLS = 250000;        // and cells in all

export function columnsOf(columns: Columns | undefined, rows?: Row[]): Col[] {
  let list = columns;
  if (!list || !list.length) {
    const keys = new Set<string>();
    for (const row of rows || []) for (const [k, v] of Object.entries(row || {})) if (v === null || typeof v !== 'object') keys.add(k);
    list = [...keys];
  }
  return list.map((c, at) => {
    const col: Column = typeof c === 'string' ? { key: c } : c;
    const key = col.key === undefined ? String(at) : col.key;
    return { ...col, key, at, label: String(col.label === undefined ? key : col.label) };
  });
}

const two = (n: number) => String(n).padStart(2, '0');
const PLAIN = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;
export function cell(col: Col, row: any): Cell {
  let v = col.value ? col.value(row) : row && row[Array.isArray(row) ? col.at : col.key];
  if (v === null || v === undefined || v === '') return { t: '' };
  const given = v;
  if (col.type === 'date') {
    if (typeof v === 'number' || /^\d{4}-\d\d-\d\dT/.test(v)) v = new Date(v); // a moment: its day where the person is
    else if (/^\d{4}-\d\d-\d\d$/.test(v)) return { d: v };
  }
  if (v instanceof Date) {
    const year = v.getFullYear();
    if (!(year >= 0 && year <= 9999)) return { t: String(given) }; // not a date, or none that four digits can write: as it is
    const time = col.type !== 'date' && (v.getHours() || v.getMinutes()) ? ` ${two(v.getHours())}:${two(v.getMinutes())}` : '';
    return { d: `${String(year).padStart(4, '0')}-${two(v.getMonth() + 1)}-${two(v.getDate())}${time}` };
  }
  if (typeof v === 'number') return Number.isFinite(v) ? { n: v } : { t: '' };
  if (typeof v === 'boolean') return { t: v ? 'TRUE' : 'FALSE' };
  const text = (Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/\r\n?/g, '\n');
  return col.type === 'number' && PLAIN.test(text) ? { n: Number(text) } : { t: text };
}
/** For a row that holds what is to be shown itself: a totals row, or one read from a file. A column's value() is for the list's own rows. */
export const asIs = (col: Col, row: any): Cell => cell({ ...col, value: undefined }, row);

/** A cell as a reader sees it, in the app's language. */
export function shown(col: Col, c: Cell, lang: string): string {
  try {
    if ('n' in c) return new Intl.NumberFormat(lang, (col.format as Intl.NumberFormatOptions) || { maximumFractionDigits: 6 }).format(c.n);
    if ('d' in c) {
      const how = col.format || (c.d.length > 10 ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
      return dates({ ...how, timeZone: 'UTC' }, lang).format(new Date(`${c.d.slice(0, 10)}T${c.d.slice(11) || '00:00'}Z`));
    }
  } catch { /* options Intl does not take: as written */ }
  return String('n' in c ? c.n : 'd' in c ? c.d : c.t);
}

// ── Out ─────────────────────────────────────────────────────────────────────
// Excel splits on ';' where the decimal mark is a comma, and on ',' elsewhere: the device's own setting.
const separator = (device: string) => (new Intl.NumberFormat(device).format(1.5).includes(',') ? ';' : ',');
const FORMULA = /^'*[=+\-@\t\r\n＝＋－＠]/;   // would run as a formula: an apostrophe in front stops it
const NEGATIVE = /^-\d+([.,]\d+)?$/;           // a plain negative number stays one
const CODE = /^(0\d+|\d{16,})$/;               // leading zeros or too long for a number: a tab keeps it as text
// A program that splits on another mark would start a new cell or line inside ours: an unseen character in front of a
// formula sign there keeps that one harmless too.
const INSIDE = /([;,\t\n][ "]*)(?=\u200b*[=+\-@＝＋－＠])/g;
/** Text made harmless. unguard() gives back exactly what went in, whatever it was. */
const guard = (text: string) => (CODE.test(text) ? `\t${text}` : FORMULA.test(text) && !NEGATIVE.test(text) ? `'${text}` : text).replace(INSIDE, '$1\u200b');
const unguard = (v: string) => (/^'+[=+\-@\t\r\n＝＋－＠]/.test(v) ? v.slice(1) : v.replace(/^\t(?=(0\d+|\d{16,})$)/, ''))
  .replace(/([;,\t\n][ "]*)\u200b(?=\u200b*[=+\-@＝＋－＠])/g, '$1');
// Unseen characters at the end of the last heading: this file was guarded here, so reading it back may undo that. In any
// other file an apostrophe or a tab in front is the person's own, and stays.
const MARK = '\u2060\u200b\u2060';
const TWO_WAYS = /^-?[1-9]\d{0,2}[.,]\d{3}$/; // 1.234 is 1,234 in another country
/** The separator tells a reader which decimal mark the numbers have. With one column there is none: 1.2340 can be read one way
 *  only, and a comma in it is in quotes, or a program that splits on commas makes two columns of it. */
const field = (c: Cell, sep: string, alone: boolean) => {
  if ('n' in c) {
    const n = sep === ';' ? String(c.n).replace('.', ',') : String(c.n);
    if (!alone) return n;
    const sure = TWO_WAYS.test(n) ? `${n}0` : n;
    return sure.includes(',') ? `"${sure}"` : sure;
  }
  if ('d' in c) return c.d;
  return `"${(guard(c.t) + (c.mark || '')).replace(/"/g, '""')}"`;
};
/** So is text in a column of numbers: 1,234 goes out as the number it is on this device. */
const settled = (col: Col, c: Cell, comma: boolean): Cell => {
  const n = col.type === 'number' && 't' in c ? toNumber(c.t, comma) : null;
  return n !== null && n !== toNumber((c as { t: string }).t, !comma) ? { n } : c;
};

/** The whole file as text, or '' when there is not even a column. The mark it opens with tells Excel it is UTF-8. */
export function csvText(rows: Row[], columns: Columns | undefined, device: string): string {
  const sep = separator(device);
  const cols = columnsOf(columns, rows);
  if (!cols.length) return '';
  const alone = cols.length === 1;
  const read = (c: Col, row: any) => (alone ? settled(c, cell(c, row), sep === ';') : cell(c, row));
  const cells: Cell[][] = [cols.map((c) => ({ t: c.label })), ...(rows || []).map((r) => cols.map((c) => read(c, r)))];
  const last = cells[0][cols.length - 1];
  if ('t' in last && cells.some((line) => line.some((c) => 't' in c && guard(c.t) !== c.t))) last.mark = MARK;
  return `\ufeff${cells.map((line) => line.map((c) => field(c, sep, alone)).join(sep)).join('\r\n')}\r\n`;
}

const TURNS = /[\u202a-\u202e\u2066-\u2069]/g; // unseen characters that would write the ending of a name backwards
/** A name fit for a file, never empty and never hidden. */
export function fileName(name: unknown, ext: string): string {
  const fit = String(name || '').replace(TURNS, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/^[\s.]+/, '').trim();
  return `${fit.slice(0, 80).replace(/[\ud800-\udbff]$/, '').trim() || 'export'}.${ext}`;
}

// ── In ──────────────────────────────────────────────────────────────────────
export type Problem = 'excel' | 'notText' | 'tooBig' | 'tooMany' | 'tooWide' | 'noRows';

const letters = (codes: number[]) => {
  let text = '';
  for (let i = 0; i < codes.length; i += 8192) text += String.fromCharCode(...codes.slice(i, i + 8192));
  return text;
};
// The phone's own TextDecoder is not promised to know Excel's encodings, so the three a CSV comes in are read here.
const LATIN = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const windows1252 = (bytes: Uint8Array) => letters(Array.from(bytes, (b) => (b >= 0x80 && b < 0xa0 ? LATIN.charCodeAt(b - 0x80) : b)));
/** Null when the bytes are not that encoding. */
function utf8(bytes: Uint8Array): string | null {
  const out: number[] = [];
  for (let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x80) { out.push(b); continue; }
    const more = b >= 0xc2 && b < 0xe0 ? 1 : b >= 0xe0 && b < 0xf0 ? 2 : b >= 0xf0 && b < 0xf5 ? 3 : 0;
    if (!more) return null;
    let code = b & (0x3f >> more);
    for (let k = 1; k <= more; k++) {
      if ((bytes[i + k] & 0xc0) !== 0x80) return null;
      code = (code << 6) | (bytes[i + k] & 0x3f);
    }
    if (code < [0, 0x80, 0x800, 0x10000][more] || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) return null;
    if (code > 0xffff) out.push(0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff)); else out.push(code);
    i += more;
  }
  return letters(out);
}
function utf16(bytes: Uint8Array, big: boolean): string | null {
  if (bytes.length % 2) return null;
  const out: number[] = [];
  for (let i = 2; i < bytes.length; i += 2) out.push(big ? (bytes[i] << 8) | bytes[i + 1] : (bytes[i + 1] << 8) | bytes[i]);
  for (let i = 0; i < out.length; i++) {
    if (out[i] < 0xd800 || out[i] > 0xdfff) continue;
    if (out[i] > 0xdbff || !(out[i + 1] >= 0xdc00 && out[i + 1] < 0xe000)) return null;
    i += 1;
  }
  return letters(out);
}
export function decode(bytes: Uint8Array): { text: string } | { problem: Problem } {
  if ((bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return { problem: 'excel' };
  const wide = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  const text = (wide ? utf16(bytes, bytes[0] === 0xfe) : utf8(bytes)) ?? windows1252(bytes); // Excel's plain "CSV" on Windows
  return text.includes('\u0000') ? { problem: 'notText' } : { text };
}

/** It stops at the first row, column or cell too many. */
export function parse(text: string): { sep: string; rows: string[][] } | { problem: Problem } {
  const hint = /^sep=(.)\r?\n/i.exec(text);
  let sep = ',';
  if (hint) { sep = hint[1]; text = text.slice(hint[0].length); } else {
    const count: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
    let quoted = false;
    for (const ch of text) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && (ch === '\n' || ch === '\r')) break;
      else if (!quoted && (ch === ',' || ch === ';' || ch === '\t')) count[ch] += 1;
    }
    sep = Object.keys(count).reduce((a, b) => (count[b] > count[a] ? b : a));
    if (!count[sep]) sep = ''; // one heading, so one column: the comma in 12,50 parts nothing
  }
  const rows: string[][] = [];
  let row: string[] = [], value = '', quoted = false, cells = 0;
  const put = () => { row.push(value.replace(/\r\n?/g, '\n')); value = ''; cells += 1; };
  for (let i = 0; i < text.length; i++) {
    if (row.length >= MAX_COLS || cells > MAX_CELLS) return { problem: 'tooWide' };
    if (rows.length > MAX_IN + 1) return { problem: 'tooMany' }; // the headings are one of them
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') { value += '"'; i++; } else quoted = false;
    } else if (ch === '"' && value === '') quoted = true;
    else if (ch === sep) put();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      put();
      rows.push(row);
      row = [];
    } else value += ch;
  }
  if (value !== '' || row.length) { put(); rows.push(row); }
  return quoted ? { problem: 'notText' } : rows.length > MAX_IN + 1 ? { problem: 'tooMany' } : { sep, rows };
}

// The digits of every script as 0 to 9: each has its ten in a row, and some stand right behind another's. The unseen marks that say which way to read go: Arabic writes them inside a date.
const digit = (d: string) => { let n = 0; while (/\p{Nd}/u.test(String.fromCodePoint((d.codePointAt(0) as number) - n - 1))) n += 1; return String(n % 10); };
const latin = (s: string) => s.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\P{Nd}0-9]/gu, digit);
/** Its thousands in groups, with one mark between them all: 1,234,567 or, as in India, 12,34,567. */
const GROUPS = /^(?:[1-9]\d{0,2}([ ',.\u066c])\d{3}(?:\1\d{3})*|[1-9]\d?([ ',.\u066c])\d\d(?:\2\d\d)*\2\d{3})$/;
/** An amount as people and programs write one, or null. A mark in any other place is not passed over: 1,2,3 is no 123. */
export function toNumber(raw: string, comma: boolean): number | null {
  if (raw.length > 60) return null;
  let s = latin(raw).trim().replace(/[^\S\r\n]/g, ' ').replace(/’/g, "'").replace('−', '-');
  s = s.replace(/^([(+-]?) *\p{Sc} */u, '$1').replace(/ *\p{Sc}(\)?)$/u, '$1');
  const minus = /^\( *([^+-].*?) *\)$/.exec(s); // (12.00), an accountant's minus
  const [, sign, body, power = ''] = /^([+-]?) *(.*?)(e[+-]?\d+)?$/i.exec(minus ? minus[1] : s) || ['', '', ''];
  const mark = body.includes('\u066b') ? '\u066b' : body.lastIndexOf(',') > body.lastIndexOf('.') ? ',' : '.';
  // The only mark there is may be for the thousands: when it is there twice, or where this one is not for the decimals.
  const one = mark === '\u066b' || (body.includes(',') && body.includes('.'));
  const whole = !one && (body.split(mark).length > 2 || (mark !== (comma ? ',' : '.') && !power && /^[1-9]\d{0,2}[.,]\d{3}$/.test(body)));
  const at = whole ? -1 : body.lastIndexOf(mark);
  const [front, back] = at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at + 1)];
  if (!(front + back) || !/^\d*$/.test(back) || !(/^\d*$/.test(front) || GROUPS.test(front))) return null;
  const n = Number(`${minus ? '-' : sign}${front.replace(/\D/g, '') || 0}.${back || 0}${power}`);
  return Number.isFinite(n) ? n : null;
}

const fold = (s: unknown) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
export function monthNames(lang: string): Map<string, number> {
  const months = new Map<string, number>();
  for (const tag of ['en', lang]) {
    for (const month of ['long', 'short'] as const) {
      const f = dates({ day: 'numeric', month, timeZone: 'UTC' }, tag);
      for (let m = 0; m < 12; m++) {
        const name = f.formatToParts(Date.UTC(2001, m, 15)).find((p) => p.type === 'month');
        if (name) months.set(fold(name.value), m + 1);
      }
    }
  }
  return months;
}
/** Does the day come first in a date with this mark between its numbers? With dots it always does; `year` says whether the year does when it has two digits, as in 26. 1. 13., and is not there when nothing tells. */
export type DayFirst = { [mark: string]: boolean | undefined };
/**
 * Is 03/04 the third of April? The column's own days with the same mark say, a real one only: 31/02 is none. Else those
 * with the other mark, else the device's habit. A date with dots says nothing about the others. In 26. 1. 13. a number of one
 * digit is no year; else a device tells that ends its own dates with a dot.
 */
export function dayFirst(values: string[], device: string): DayFirst {
  const said: DayFirst = {};
  let year: boolean | undefined;
  for (const v of values) {
    const short = /(?:^|\s)(\d\d?)\.\s\d\d?\.\s(\d\d?)\.(?=[\s,]|$)/.exec(latin(v));
    if (short && year === undefined && short[1].length !== short[2].length) {
      const is = short[2].length < 2;
      if (toDate(v, { '.': true, year: is }, new Map())) year = is;
    }
    const x = /(?:^|\s)(\d{1,2})([/-])(\d{1,2})\2\d/.exec(latin(v));
    if (!x || x[2] in said || (+x[1] <= 12 && +x[3] <= 12)) continue;
    const day = { [x[2]]: +x[1] > 12 };
    if (toDate(v, day, new Map())) Object.assign(said, day);
  }
  const own = dates({}, device).formatToParts(new Date(2001, 11, 31));
  const first = own.find((p) => p.type === 'day' || p.type === 'month');
  if (year === undefined && /\.$/.test(own[own.length - 1].value)) year = own[0].type === 'year';
  const habit = !!first && first.type === 'day';
  return { '.': true, '/': said['/'] ?? said['-'] ?? habit, '-': said['-'] ?? said['/'] ?? habit, year };
}
/** Where a time of day stands: behind the date, or before it. Only the words a language puts before its hour are passed over: any other may be the name of a calendar. */
const AFTER = /[T\s,\u060c]+[(-]? ?(?:(?:klo|kl\.|u|at|[ap]m|[\u4e0a\u4e0b][\u5348\u665d\u663c]|\u5348[\u524d\u5f8c]|\uc624[\uc804\ud6c4]) ?)?\d{1,2}(?:[:.]| ?h ?)\d\d(?:\D{1,5}\d\d)?(?:[.,]\d{1,9})?\D*(?:[+-]\d{1,2}(?::?\d\d)?)?\)?$/i;
const BEFORE = /^\d{1,2}(?::| ?h ?)\d\d(?::\d\d)?(?: ?[ap]\.?m\.?)?[\s,]+/i;
/**
 * A date as people and programs write one, or null. 2026-01-13 is the way these files themselves write it, and is read as it
 * stands. In any other form a year outside 1600 to 2400 is one of the Thai or the Persian calendar, and no year here.
 */
export function toDate(raw: string, first: DayFirst, months: Map<string, number>): string | null {
  if (raw.length > 60) return null;
  const s = latin(raw).trim();
  const plain = /^\d{4}-\d\d-\d\d(?:$|[T ]\d\d:\d\d)/.test(raw.trim());
  for (const text of [s, s.replace(AFTER, ''), s.replace(BEFORE, '')]) {
    const day = dayOf(text, first, months, plain);
    if (day) return day;
  }
  return null;
}
function dayOf(text: string, first: DayFirst, months: Map<string, number>, plain: boolean): string | null {
  const s = text.replace(/([./-])\s+(?=\d)/g, '$1').replace(/\s+[\u0433\u0440]\.?$|\.$/, ''); // "13. 1. 2026.", "13.01.26 г."
  let y: string | number, m: string | number, d: string;
  const spaced = /^(\d\d?)\.\s(\d\d?)\.\s(\d\d?)\.$/.exec(text); // "26. 1. 13.": the year first in Korean, the day in Bosnian
  if (spaced ? first.year === undefined : first.year && /^\d\d\.\d\d?\.\d\d$/.test(s)) return null; // 26.01.13 then has two years to choose from, 4.3.26 one
  let x = (first.year && /^(\d\d)\.(\d\d?)\.(\d)$/.exec(s)) || (first.year && spaced) || /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s); // 26.3.4 as well: 4 is no year
  if (x) [, y, m, d] = x;
  else if ((x = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{2}|\d{4})$/.exec(s))) {
    [d, m] = first[x[2]] ? [x[1], x[3]] : [x[3], x[1]];
    y = x[4];
  } else { // "3 April 2026", "Apr 3, 2026"
    const parts = s.split(/[\s,./-]+/).filter(Boolean);
    const named = parts.findIndex((p) => months.has(fold(p)));
    if (parts.length !== 3 || named < 0) return null;
    m = months.get(fold(parts[named])) as number;
    [d, y] = parts.filter((p, i) => i !== named).map((p) => p.replace(/(st|nd|rd|th)$/i, ''));
    if (d.length === 4) [d, y] = [y, d];
  }
  if (!/^\d\d(\d\d)?$/.test(y)) return null;
  y = Number(y) + (y.length > 2 ? 0 : Number(y) < 70 ? 2000 : 1900);
  if (!plain && (y < 1600 || y > 2400)) return null;
  const date = new Date(0);
  date.setUTCFullYear(y, Number(m) - 1, Number(d)); // Date.UTC takes the year 1 for 1901
  return date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d) ? date.toISOString().slice(0, 10) : null;
}

export type Sheet = {
  /** The file's headings as a person tells them apart: two of one name are Amount (1), Amount (2). '' for an empty one. */
  called: string[];
  /** Of `rows`, the ones with more values than there are headings: no value there is sure to be in its place. */
  long: Set<string[]>;
  rows: string[][];
  own: boolean;
  comma: boolean;
  months: Map<string, number>;
  /** For each column of the app the heading it is read from, -1 for none, and the columns two headings fit. */
  at: number[];
  unsure: number[];
};
/**
 * More values than headings, as of an amount whose comma nobody put in quotes: A,1,234 under Name,Amount. Empty ones at
 * the end are how some programs write a row, unless a comma has a digit on each side and may be the comma of a number.
 */
const isLong = (row: string[], width: number, sep: string) => row.length > width
  && (row.slice(width).some((v) => v.trim()) || (sep === ',' && row.some((v, i) => /\p{Nd}$/u.test(v) && /^\p{Nd}/u.test(row[i + 1] || ''))));
/** A file's bytes as a sheet with its headings matched to the columns, or what is wrong with the file. */
export function openSheet(name: string, bytes: Uint8Array, cols: Col[], where: Where): Sheet | { problem: Problem } {
  if (/\.(xlsx?|numbers|ods)$/i.test(name)) return { problem: 'excel' };
  if (bytes.length > MAX_BYTES) return { problem: 'tooBig' };
  const got = decode(bytes);
  const read = 'problem' in got ? got : parse(got.text);
  if ('problem' in read) return read;
  const rows = read.rows.slice(1);
  if (!rows.some((r) => r.some((v) => v.trim()))) return { problem: 'noRows' };
  const own = read.rows[0].some((h) => h.endsWith(MARK));
  const head = read.rows[0].map((h) => (own ? unguard(h.replace(MARK, '')) : h).trim());
  const names = head.map(fold);
  const called = head.map((h, j) => (names[j] && names.indexOf(names[j]) !== names.lastIndexOf(names[j]) ? `${h} (${names.slice(0, j + 1).filter((x) => x === names[j]).length})` : h));
  const taken = new Set<number>();
  const unsure: number[] = [];
  const at = cols.map(() => -1);
  // Every column's own name first, then every key, and only what is left by an alias: none takes a heading that is another's name.
  for (const least of [0, 1, Infinity]) {
    cols.forEach((col, i) => {
      if (at[i] >= 0) return;
      const known = [col.label, col.key, ...(col.aliases || [])].map(fold);
      const fits = names.map((x, j) => j).filter((j) => !taken.has(j) && names[j] && known.includes(names[j]));
      fits.sort((a, b) => known.indexOf(names[a]) - known.indexOf(names[b]));
      if (!fits.length || known.indexOf(names[fits[0]]) > least) return;
      if (fits.length > 1 && (names[fits[0]] === names[fits[1]] || known.indexOf(names[fits[0]]) > 1)) unsure.push(i);
      taken.add(fits[0]);
      at[i] = fits[0];
    });
  }
  return { called, long: new Set(rows.filter((r) => isLong(r, head.length, read.sep))), rows, own, comma: read.sep === ';' || (read.sep !== ',' && separator(where.device) === ';'), months: monthNames(where.lang), at, unsure };
}

/** Why a row cannot be added: one of ours, or the words of the app's own check(). */
export type Why = { row: number; wrong: 'long' } | { row: number; column: string; wrong: 'empty' | 'notNumber' | 'notDate' } | { row: number; says: string };
/** Every row read by the chosen headings: what can be added, what cannot and why, and the columns no heading is chosen for yet. */
export function readRows(sheet: Sheet, cols: Col[], at: number[], device: string): { good: Row[]; bad: Why[]; missing: string[] } {
  const none = at.every((x) => x < 0);
  const missing = cols.filter((c, i) => at[i] < 0 && (c.required || (none && i === 0))).map((c) => c.label);
  const good: Row[] = [];
  const bad: Why[] = [];
  if (missing.length) return { good, bad, missing };
  const sure = sheet.rows.filter((r) => !sheet.long.has(r)); // in a longer one the date may be under another heading
  const first = cols.map((col, i): DayFirst => (col.type === 'date' ? dayFirst(sure.map((r) => r[at[i]] || ''), device) : {}));
  sheet.rows.forEach((cells, r) => {
    if (cells.every((v) => !v.trim())) return;
    const line = r + 2; // row 1 is the headings
    const values: [string, unknown][] = [];
    let why: Why | null = sheet.long.has(cells) ? { row: line, wrong: 'long' } : null;
    cols.forEach((col, i) => {
      const given = at[i] < 0 ? '' : cells[at[i]] || '';
      const raw = sheet.own ? unguard(given) : given;
      const typed = col.type === 'number' || col.type === 'date';
      let v: unknown = col.type === 'number' ? null : '';
      let wrong: 'empty' | 'notNumber' | 'notDate' | null = null;
      if (!raw.trim()) {
        if (col.required) wrong = 'empty';
        else if (!typed) v = raw;
      } else if (col.type === 'number') {
        v = toNumber(raw, sheet.comma);
        if (v === null) wrong = 'notNumber';
      } else if (col.type === 'date') {
        v = toDate(raw, first[i], sheet.months);
        if (v === null) wrong = 'notDate';
      } else v = raw;
      values.push([col.key, v]);
      if (wrong && !why) why = { row: line, column: col.label, wrong };
    });
    const row = Object.fromEntries(values); // any key is a plain key here, `__proto__` too
    for (const col of cols) {
      if (why || !col.check) continue;
      let says: unknown;
      try { says = col.check(row[col.key], row, good); } catch (err) { says = (err as Error)?.message || err; }
      if (says) why = { row: line, says: String(says) };
    }
    if (why) bad.push(why); else good.push(row);
  });
  return { good, bad, missing };
}
