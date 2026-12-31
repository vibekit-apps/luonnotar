// charts, the numbers: rows into days, weeks and months, and the scale a chart is drawn on. Nothing is drawn here.
// The same functions, with the same answers, as the website's charts (features/charts/client.js there);
// scripts/test-native-charts-ui.cjs holds the two against each other.
import { locale } from '@/native-features/words';

export type By = 'day' | 'week' | 'month';
export type Point = { date?: string | number | Date | null; label?: string | number | null; value?: number | string | null; by?: By };
export type Series = { name?: string; points: Point[] };
/** One day (week, month) or one name, with a value for each series. null: nothing was recorded, which is not 0.
 *  gaps: whether a series said so itself (a line breaks there), or only has no point on a day that another one has.
 *  timed: another one is of the same day, so its time of day is written with it, to the minute or, where one minute has two, the
 *  second. nth: the second, third one of that very moment, as when a clock went back. */
export type Row = { key: string; date: Date | null; name: string; by: By; values: (number | null)[]; gaps: boolean[]; timed?: 'minute' | 'second'; nth?: number };
export type ByOptions<T> = {
  date?: string | ((row: T) => unknown);
  value?: string | ((row: T) => unknown);
  last?: number;
  from?: string | number | Date;
  to?: string | number | Date;
  how?: 'sum' | 'average' | 'last' | 'max';
  empty?: number | null;
  weekStart?: number;
};

const MAX = 1000;
/** What is drawn of a long list: the newest. Rows are added up before this, never after. */
export const newest = <T,>(list: T[]): T[] => list.slice(-MAX);
export const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A number as a time: its whole milliseconds, and the digits past them. They are read off the number as it is written, so no two
 *  numbers are one time by rounding. Under 1e11 it is seconds: as milliseconds it would be before March 1973, which ui.tsx says to
 *  write as text. */
function clock(v: number): { ms: number; past: string } {
  const [, whole, part = '', power = '0'] = /^(\d+)(?:\.(\d+))?(?:e(.+))?$/.exec(String(Math.abs(v))) || ['', 'x'];
  const point = whole.length + Number(power) + (Math.abs(v) < 1e11 ? 3 : 0);
  const digits = '0'.repeat(Math.max(0, 1 - point)) + whole + part;
  const at = Math.max(1, point);
  const ms = Number(digits.slice(0, at).padEnd(at, '0'));
  const past = digits.slice(at).replace(/0+$/, '');
  if (v >= 0 || !past) return { ms: v < 0 ? -ms : ms, past };
  // Before 1970 the millisecond it is in began earlier, and the rest counts from there.
  return { ms: -ms - 1, past: past.replace(/./g, (d, i: number) => String((i < past.length - 1 ? 9 : 10) - Number(d))) };
}

// ── Days, weeks and months, as the person's own calendar has them ──
// Every calendar date is held at noon: a clock change never moves noon to another day. Built from another day, since new Date(99, …) is 1999.
const noon = (y: number, m: number, d: number) => {
  const day = new Date(2000, 0, 1, 12);
  day.setFullYear(y, m, d);
  return day;
};
/** A Date ends in the year 275760. One near that is none here either: the weeks and months around it could not be drawn. */
const held = (d: Date) => (Math.abs(d.getFullYear()) < 270000 ? d : null);
/** How many days the month of this date has. */
export const daysIn = (d: Date) => noon(d.getFullYear(), d.getMonth() + 1, 0).getDate();
/** A day alone, as dayKey writes it. A year before 0 or after 9999 has a sign and six digits. */
const DAY = /^\s*(\d{4}|[+-]\d{6})-(\d\d?)(?:-(\d\d?))?\s*$/;
export function toDate(v: unknown): Date | null {
  let at = v;
  if (typeof at === 'string') {
    // A bare day is that day here. new Date() would read it as UTC, a day early in the Americas.
    const day = DAY.exec(at);
    if (day) return held(noon(+day[1], +day[2] - 1, +(day[3] || 1)));
    // As a database writes it (a space, six decimals, "+00"), in the one form every phone reads.
    at = at.trim().replace(' ', 'T').replace(/(:\d\d\.\d{3})\d+/, '$1').replace(/(:\d\d(?:\.\d+)?[+-]\d\d):?(\d\d)?$/, (_, start, minutes) => `${start}:${minutes || '00'}`);
    if (!at) return null;
  } else if (typeof at === 'number') at = clock(at).ms;
  else if (!(at instanceof Date)) return null;
  return held(new Date(at as string | number | Date));
}
/** What a database writes past the milliseconds, which a Date does not hold: as digits after the point, so they sort as text. */
const finer = (v: unknown) => (typeof v === 'number' ? clock(v).past : /:\d\d\.\d{3}(\d*[1-9])/.exec(String(v))?.[1] || '');
const two = (n: number) => String(n).padStart(2, '0');
const yearKey = (y: number) => (y < 0 || y > 9999 ? (y < 0 ? '-' : '+') + String(Math.abs(y)).padStart(6, '0') : String(y).padStart(4, '0'));
export const dayKey = (d: Date) => `${yearKey(d.getFullYear())}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

// The phone's JavaScript has no Intl.Locale, so the first day of the week is told by the region here. A language with no region
// is taken to be in its largest country; one that is not in this list starts on Monday.
const HOME: Record<string, string> = { en: 'US', pt: 'BR', ar: 'EG', he: 'IL', hi: 'IN', bn: 'BD', ta: 'IN', te: 'IN', mr: 'IN', gu: 'IN', kn: 'IN', ml: 'IN', pa: 'IN', ur: 'PK', fa: 'IR', ja: 'JP', ko: 'KR', id: 'ID', th: 'TH', fil: 'PH', am: 'ET', km: 'KH', lo: 'LA', my: 'MM', ne: 'NP' };
export function weekStart(first?: number): number {
  if (Number.isInteger(first)) return (((first as number) % 7) + 7) % 7;
  const [language, ...rest] = locale().split('-');
  const region = (rest.find((part) => /^[a-z]{2}$/i.test(part)) || HOME[language.toLowerCase()] || '').toUpperCase();
  if (/^(AG|AS|BD|BR|BS|BT|BW|BZ|CA|CO|DM|DO|ET|GT|GU|HK|HN|ID|IL|IN|JM|JP|KE|KH|KR|LA|MH|MM|MO|MT|MX|MZ|NI|NP|PA|PE|PH|PK|PR|PT|PY|SA|SG|SV|TH|TT|TW|UM|US|VE|VI|WS|YE|ZA|ZW)$/.test(region)) return 0;
  return /^(AF|BH|DJ|DZ|EG|IQ|IR|JO|KW|LY|OM|QA|SD|SY)$/.test(region) ? 6 : 1;
}
export const START = {
  day: (d: Date) => noon(d.getFullYear(), d.getMonth(), d.getDate()),
  week: (d: Date, first: number) => noon(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() - first + 7) % 7)),
  month: (d: Date) => noon(d.getFullYear(), d.getMonth(), 1),
};
export const move = (by: By, d: Date, n: number) => (by === 'month' ? noon(d.getFullYear(), d.getMonth() + n, 1) : noon(d.getFullYear(), d.getMonth(), d.getDate() + (by === 'week' ? 7 * n : n)));

function bucket<T>(by: By, rows: readonly T[] | null | undefined, o: ByOptions<T>): Point[] {
  const first = weekStart(o.weekStart);
  const at = (v: unknown) => { const d = toDate(v); return d && START[by](d, first); };
  const getter = (f: ByOptions<T>['date'], name = '') => (typeof f === 'function' ? f : (row: T) => (row as Record<string, unknown>)[f || name]);
  const dateOf = getter(o.date, 'date');
  const valueOf = o.value ? getter(o.value) : () => 1;
  const cells = new Map<number, { n: number; sum: number; max: number; at: number; more: string; last: number }>();
  for (const row of Array.isArray(rows) ? (rows as T[]) : []) {
    if (!row) continue;
    const date = dateOf(row);
    const when = toDate(date);
    const value = num(valueOf(row));
    if (!when || value === null) continue;
    const key = START[by](when, first).getTime();
    const cell = cells.get(key) || { n: 0, sum: 0, max: value, at: -Infinity, more: '', last: 0 };
    cell.n += 1;
    cell.sum += value;
    cell.max = Math.max(cell.max, value);
    const [ms, more] = [when.getTime(), finer(date)];
    if (ms > cell.at || (ms === cell.at && more >= cell.more)) Object.assign(cell, { at: ms, more, last: value });
    cells.set(key, cell);
  }
  if (!cells.size) return [];
  const times = [...cells.keys()];
  const last = Math.min(Math.floor(num(o.last) || 0), MAX);
  const to = at(o.to) || (last > 0 ? START[by](new Date(), first) : new Date(times.reduce((a, b) => Math.max(a, b))));
  let from = last > 0 ? move(by, to, 1 - last) : at(o.from) || new Date(times.reduce((a, b) => Math.min(a, b)));
  const oldest = move(by, to, 1 - MAX);
  if (from < oldest) from = oldest;
  const out: Point[] = [];
  for (let d = from; d <= to; d = move(by, d, 1)) {
    // A week can begin before the years that a chart reads: then it is told by the first of its days that is read.
    const told = held(d) || (by === 'week' && held(move('day', d, 6)) && noon(d.getFullYear() + 1, 0, 1));
    if (!told) continue;
    const c = cells.get(d.getTime());
    const value = !c ? num(o.empty) : o.how === 'average' ? c.sum / c.n : o.how === 'last' ? c.last : o.how === 'max' ? c.max : c.sum;
    out.push({ date: dayKey(told), value, by });
  }
  return out;
}
/** Rows into a point a day, in the person's own days. The options are in ui.tsx. */
export const byDay = <T,>(rows: readonly T[] | null | undefined, options: ByOptions<T> = {}) => bucket('day', rows, options);
export const byWeek = <T,>(rows: readonly T[] | null | undefined, options: ByOptions<T> = {}) => bucket('week', rows, options);
export const byMonth = <T,>(rows: readonly T[] | null | undefined, options: ByOptions<T> = {}) => bucket('month', rows, options);

/** What was passed in as rows of up to three values each, oldest first when they have dates. Points with the same date or name are added up; two times of one day are two points, each with its time (byDay makes them one). */
export function rowsOf(series: (Series | null | undefined)[]): Row[] {
  const rows = new Map<string, Row>();
  const days = new Map<string, Row[]>(); // the ones with a time of day, by their day
  const whole = new Set<string>();       // the days that are there as a day alone too
  series.forEach((s, i) => {
    (s && Array.isArray(s.points) ? s.points : []).forEach((p, j) => {
      if (!p || typeof p !== 'object') return;
      const date = toDate(p.date);
      const name = date ? '' : String(p.label === undefined || p.label === null ? j + 1 : p.label);
      // A day alone is held at noon, and is not what was measured at noon.
      const bare = !!date && DAY.test(String(p.date));
      const key = date ? `${bare ? 'b' : 'd'}${date.getTime()}.${finer(p.date)}` : `n${name}`;
      let row = rows.get(key);
      if (!row) {
        rows.set(key, (row = { key, date, name, by: p.by || (/^(\d{4}|[+-]\d{6})-\d\d?$/.test(String(p.date)) ? 'month' : 'day'), values: series.map(() => null), gaps: series.map(() => false) }));
        if (date && row.by === 'day') {
          const day = dayKey(date);
          if (bare) whole.add(day);
          else if (days.has(day)) days.get(day)!.push(row);
          else days.set(day, [row]);
        }
      }
      const v = num(p.value);
      if (v === null) row.gaps[i] = true; else row.values[i] = (row.values[i] || 0) + v;
    });
  });
  // The key settles one millisecond: the day alone first, then by the digits that are past it.
  const early = (a: Row, b: Row) => a.date!.getTime() - b.date!.getTime() || (a.key < b.key ? -1 : 1);
  days.forEach((of, day) => {
    if (of.length < 2 && !whole.has(day)) return;
    const minute = (d: Date) => `${d.getHours()}:${d.getMinutes()}`;
    const exact = new Set(of.map((row) => minute(row.date!))).size < of.length;
    const told = new Map<string, number>();
    of.sort(early).forEach((row) => {
      const time = `${minute(row.date!)}:${row.date!.getSeconds()}`;
      told.set(time, (told.get(time) || 0) + 1);
      row.timed = exact ? 'second' : 'minute';
      if (told.get(time)! > 1) row.nth = told.get(time);
    });
  });
  const list = [...rows.values()];
  if (list.every((r) => r.date)) list.sort(early);
  return list;
}
export const sumOf = (row: Row): number | null => (row.values.every((v) => v === null) ? null : row.values.reduce<number>((a, v) => a + (v || 0), 0));

/** The lines across a chart over time: from where, to where, and each number that gets one. `stacked` for bars, which start at 0. */
export function scaleOf(rows: Row[], target: number | null, stacked: boolean): { lo: number; hi: number; ticks: number[] } {
  let lo = Infinity;
  let hi = -Infinity;
  const reach = (v: number) => { lo = Math.min(lo, v); hi = Math.max(hi, v); };
  for (const r of rows) {
    if (stacked) for (const sign of [1, -1]) reach(r.values.reduce<number>((a, v) => ((v || 0) * sign > 0 ? a + (v || 0) : a), 0));
    else for (const v of r.values) if (v !== null) reach(v);
  }
  if (target !== null) reach(target);
  if (!stacked && lo >= 0 && lo <= hi * 0.4) lo = 0;
  if (lo === hi) { if (lo > 0) lo = 0; else if (hi < 0) hi = 0; else hi = 1; }
  const rough = (hi - lo) / 3;
  const mag = 10 ** Math.floor(Math.log10(rough));
  let step = mag * ([1, 2, 2.5, 5].find((m) => rough <= m * mag * 1.0001) || 10);
  if (rows.every((r) => r.values.every((v) => v === null || Number.isInteger(v)))) step = Math.max(1, Math.ceil(step));
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const digits = clamp(Math.ceil(Math.log10(Math.max(-lo, hi) / step)) + 2, 12, 17); // enough to tell 10,000,000,000.01 from the next
  const ticks = [...new Set(Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => +(lo + i * step).toPrecision(digits)))]; // once each, where a step is less than a number can hold
  return { lo, hi, ticks };
}

/** Which of n names stand under a chart, and where: from the newest back, as many as fit when each is `wide`, so none touches another. */
export function labelled(n: number, wide: number, W: number, across: (i: number) => number): { i: number; x: number }[] {
  const out = [];
  let edge = Infinity;
  for (let i = n - 1; i >= 0; i -= 1) {
    const x = clamp(across(i), wide / 2, W - wide / 2);
    if (x + wide / 2 + 10 > edge) continue;
    edge = x - wide / 2;
    out.push({ i, x });
  }
  return out;
}

export type Part = { key: string; name: string; value: number; slot: number };
/** The parts of a ring: six at most, in their own order, and the rest as one more (slot -1). A part keeps its color by its place in the
 *  list, not by how big it is today. */
export function partsOf(rows: { key: string; name: string; value: number }[], other: string): Part[] {
  if (rows.length <= 6) return rows.map((p, i) => ({ ...p, slot: i })).filter((p) => p.value > 0);
  const some = rows.filter((p) => p.value > 0);
  const kept = [...some].sort((a, b) => b.value - a.value).slice(0, 6);
  const parts = some.filter((p) => kept.includes(p)).map((p, i) => ({ ...p, slot: i }));
  const rest = some.reduce((a, p) => (kept.includes(p) ? a : a + p.value), 0);
  return rest > 0 ? [...parts, { key: 'other', name: other, value: rest, slot: -1 }] : parts;
}
