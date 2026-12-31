// calendar, the reckoning: which days and minutes an event has, and where it is drawn on them. Nothing is drawn here.
// The same functions, with the same answers, as the website's calendar (features/calendar/client.js there);
// scripts/test-native-calendar-ui.cjs holds the two against each other. A day is held at noon, which no clock change
// moves to another day (charts/points.ts); a time is minutes on the wall clock.
import { clamp, dayKey, daysIn, move, START, toDate, weekStart } from '../charts/points';

export type When = string | number | Date;
export type CalendarEvent = { id?: string | number | null; title?: string | null; start: When; end?: When | null; allDay?: boolean | null; color?: string | null; done?: boolean | null };
export type View = 'month' | 'week' | 'day' | 'list';
/** Where an event is moved to: `start` and `end` written the way the app wrote its own. */
export type MovedTo = { start: When; end?: When; date: string; time: string };
export type Moment = { day: Date; min: number; at: number; plain?: boolean };
/** One event as it is drawn: its first and last day, its minutes on them, and whether it is a bar over whole days. */
export type Placed<E extends CalendarEvent = CalendarEvent> = {
  raw: E; key: string; a: Moment; b: Moment | null; allDay: boolean; bar: boolean; title: string; done: boolean; first: Date; last: Date; from: number; to: number;
};

const DAY = 86400000;
export const HOUR = 60;
export const ALL_DAY = 24 * HOUR;
const two = (n: number | string) => String(n).padStart(2, '0');
export const plus = (d: Date, n: number) => move('day', d, n);
export const clock = (min: number) => `${two(Math.floor(min / HOUR) % 24)}:${two(min % HOUR)}`;
export const minutes = (d: Date) => d.getHours() * HOUR + d.getMinutes();
/** What a moment has past its minute, in ms. From the clock: a remainder of `at` is below nought before 1970. */
const secs = (at: number) => new Date(at).getSeconds() * 1000 + new Date(at).getMilliseconds();
const wall = (day: Date, min: number, ms = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, min, 0, ms);
const ISO = /^\s*(\d{4})-(\d\d?)-(\d\d?)(?:[T ](\d\d:\d\d)(:\d\d)?(?:[.,](\d+))?\s*(Z|[+-]\d\d(?::?\d\d)?)?)?\s*$/i;

/** The day and time of a date in one of the ways ui.tsx names, or null: nothing is guessed. A time is read to the millisecond, as JavaScript has it, and what is finer is left out. With allDay, midnight UTC is how a database writes a plain date. */
export function moment(v: unknown, allDay?: boolean | null): Moment | null {
  let d: Date;
  if (typeof v === 'string') {
    const m = ISO.exec(v);
    if (!m) return null;
    const key = `${m[1]}-${two(m[2])}-${two(m[3])}`;
    const day = toDate(key);
    if (!day || dayKey(day) !== key) return null; // February 31
    const time = m[4] && m[4] + (m[5] || ':00');
    const part = m[5] && m[6] ? `.${`${m[6]}00`.slice(0, 3)}` : '';
    const zone = (m[7] || '').toUpperCase().replace(/^([+-]\d\d):?(\d\d)?$/, (_all, h, min) => `${h}:${min || '00'}`);
    if (!time || (allDay && time === '00:00:00' && /^(Z|[+-]00:00)$/.test(zone))) return { day, min: 0, at: wall(day, 0).getTime(), plain: true };
    d = new Date(`${key}T${time}${part}${zone}`);
  } else if (typeof v === 'number') d = new Date(v);
  else if (v instanceof Date) d = new Date(v.getTime());
  else return null;
  return Number.isNaN(d.getTime()) ? null : { day: START.day(d), min: minutes(d), at: d.getTime() };
}

/** The minutes a skip of the clock put on this time, else 0: 3:30 on the night that has no 2:30 can be a 2:30 the clock moved on. */
function pushed({ at, plain }: Moment): number {
  const zone = (t: number) => new Date(t).getTimezoneOffset();
  const gap = (zone(at - DAY) - zone(at)) % ALL_DAY; // a zone that left out a whole day moved no hour
  return !plain && gap > 0 && zone(at - gap * 60000) !== zone(at) ? gap : 0;
}
/** That moment on another day, written the way the app wrote it; seconds only where there are any. */
export function written(like: When, was: Moment, day: Date, min: number, ms = 0): When {
  if (was.plain) return String(like).trim().replace(/^[\d-]+/, dayKey(day));
  const at = wall(day, min, ms);
  if (typeof like === 'number') return at.getTime();
  if (typeof like !== 'string') return at;
  if (ISO.exec(like)![7]) return at.toISOString();
  const past = secs(at.getTime());
  return `${dayKey(at)}${/^\s*[\d-]+ /.test(like) ? ' ' : 'T'}${clock(minutes(at))}${past ? `:${two(Math.floor(past / 1000))}` : ''}${past % 1000 ? `.${String(past % 1000).padStart(3, '0')}` : ''}`;
}

export function read<E extends CalendarEvent>(raw: E, key = ''): Placed<E> | null {
  const a = raw && typeof raw === 'object' ? moment(raw.start, raw.allDay) : null;
  if (!a) return null;
  const b = moment(raw.end, raw.allDay);
  const end = b && (b.plain ? b.day >= a.day : b.at > a.at) ? b : null;
  const allDay = !!(raw.allDay || a.plain || (end && end.plain && end.day > a.day));
  const e: Placed<E> = {
    raw, key, a, b: end, allDay, title: String(raw.title ?? '').trim(), done: !!raw.done,
    first: a.day, last: a.day, from: a.min, to: Math.min(a.min + HOUR, ALL_DAY), bar: allDay || (!!end && !end.plain && end.at - a.at >= DAY),
  };
  if (end && (allDay || !end.plain)) {
    const midnight = !end.plain && end.at === wall(end.day, 0).getTime() && end.day > a.day; // up to midnight is not the next day, any moment past it is
    e.last = midnight ? plus(end.day, -1) : end.day;
    e.to = midnight ? ALL_DAY : end.min;
    // The hour a clock change repeats: the wall clock says no time went by, or less.
    if (e.last <= e.first && e.to <= e.from) e.to = Math.min(e.from + Math.round((end.at - a.at) / 60000), ALL_DAY);
  }
  return e;
}

/** What an event says of its time, to know whether the app has changed it since. */
export const stamp = (e: Placed) => `${e.a.at} ${e.b ? e.b.at : ''} ${e.allDay}`;
/** The app's events that have a date, each with a name of its own for as long as it is the same one: its id, and where it has none or shares it by what it says. */
export function readAll<E extends CalendarEvent>(events: readonly E[]): Placed<E>[] {
  const nth = new Map<unknown, number>();
  const count = (k: unknown) => { nth.set(k, (nth.get(k) || 0) + 1); return nth.get(k)!; };
  const all = events.map((raw) => read(raw)).filter((e): e is Placed<E> => !!e);
  for (const { raw } of all) if (raw.id !== undefined && raw.id !== null) count(raw.id);
  return all.map((e) => {
    const { id } = e.raw;
    if (id !== undefined && id !== null && nth.get(id) === 1) return { ...e, key: `${typeof id} ${id}` };
    const said = JSON.stringify([id, e.title, stamp(e)]);
    return { ...e, key: `${said} ${count(said)}` };
  });
}

export const on = (e: Placed, day: Date) => e.first <= day && e.last >= day;
const inOrder = (a: Placed, b: Placed) => +a.first - +b.first || +b.last - +a.last || Number(b.allDay) - Number(a.allDay) || a.from - b.from || a.title.localeCompare(b.title);
/** One day's events: those over whole days first, then by their time. */
export const onDay = <E extends CalendarEvent>(events: Placed<E>[], day: Date) => events.filter((e) => on(e, day)).sort((a, b) => Number(b.bar) - Number(a.bar) || +a.first - +b.first || a.from - b.from);
export const weekOf = (d: Date, first?: number) => { const from = START.week(d, weekStart(first)); return Array.from({ length: 7 }, (_, i) => plus(from, i)); };
/** The whole weeks a month is drawn on. */
export function weeksOf(d: Date, first?: number): Date[][] {
  const start = START.month(d);
  const lead = (start.getDay() - weekStart(first) + 7) % 7;
  return Array.from({ length: Math.ceil((lead + daysIn(start)) / 7) }, (_, w) => weekOf(plus(start, 7 * w), first));
}
/** The same day `n` months on or back (the last one where that month is shorter), or `n` weeks or days. */
export function step(view: View, day: Date, n: number): Date {
  if (view === 'week' || view === 'day') return move(view, day, n);
  const month = move('month', day, n);
  return plus(month, Math.min(day.getDate(), daysIn(month)) - 1);
}

// ── Putting events in place ──
export const LANES = 3; // the most a day has room for: past it they are only counted
export type Bar<E extends CalendarEvent> = { e: Placed<E>; lane: number; from: number; to: number };
/** Bars and titles over a row of days, each in the first free lane from the top. */
export function lanes<E extends CalendarEvent>(events: Placed<E>[], days: Date[]): Bar<E>[] {
  const ends: number[] = [];
  return events.filter((e) => e.first <= days[days.length - 1] && e.last >= days[0]).sort(inOrder).map((e) => {
    const from = Math.max(0, Math.round((+e.first - +days[0]) / DAY));
    const to = Math.min(days.length - 1, Math.round((+e.last - +days[0]) / DAY));
    let lane = 0;
    while (lane < LANES && ends[lane] >= from) lane += 1;
    ends[lane] = to;
    return { e, lane, from, to };
  });
}

export type Slot<E extends CalendarEvent> = { e: Placed<E> | null; from: number; to: number; col: number; cols: number; wide: number; rest: number };
/** One day's events side by side: a column each among those that overlap. Past `most` columns the rest go behind one "+3 more" (`rest`). */
export function columns<E extends CalendarEvent>(list: { e: Placed<E>; from: number; to: number }[], most: number): Slot<E>[] {
  const out: Slot<E>[] = [];
  let cols: Slot<E>[][] = []; // what each column holds, from the top down: the last one there ends last
  let group: Slot<E>[] = [];
  let until = 0;
  const close = () => {
    const over = group.some((p) => p.col === most);
    const n = over ? most : cols.length;
    const shown = over ? most - 1 : n;
    const more: Slot<E> = { e: null, rest: 0, from: until, to: 0, col: shown, cols: n, wide: 1 };
    for (const p of group) {
      if (p.col < shown) {
        let wide = 1;
        while (p.col + wide < shown && !cols[p.col + wide].some((q) => q.from < p.to && q.to > p.from)) wide += 1;
        out.push(Object.assign(p, { cols: n, wide }));
      } else Object.assign(more, { rest: more.rest + 1, from: Math.min(more.from, p.from), to: Math.max(more.to, p.to) });
    }
    if (more.rest) out.push(more);
    group = [];
    cols = [];
  };
  for (const given of list) {
    if (given.from >= until) close();
    const p: Slot<E> = { ...given, col: 0, cols: 1, wide: 1, rest: 0 };
    while (p.col < most && cols[p.col] && cols[p.col][cols[p.col].length - 1].to > p.from) p.col += 1;
    if (p.col < most) (cols[p.col] = cols[p.col] || []).push(p);
    group.push(p);
    until = Math.max(until, p.to);
  }
  close();
  return out;
}
const LEAST = 30; // minutes: a shorter one is drawn as long as this, so it can be read and picked
/** The places of one day's timed events, `most` side by side. */
export const dayColumns = <E extends CalendarEvent>(events: Placed<E>[], day: Date, most: number) => columns(events.filter((e) => !e.bar && on(e, day)).map((e) => {
  const from = Math.min(e.first < day ? 0 : e.from, ALL_DAY - LEAST);
  return { e, from, to: Math.max(from + LEAST, e.last > day ? ALL_DAY : e.to) };
}).sort((a, b) => a.from - b.from || b.to - a.to), most);

/** The minute the hours open at, `tall` minutes of them in sight: near `now`, or at the first event when nothing is near it. */
export function opensAt(starts: number[], now: number | null, tall: number): number {
  const before = (min: number) => Math.floor(min / HOUR) * HOUR - 15; // so the first hour's name is whole
  const near = now !== null ? before(now - 45) : Math.min(8 * HOUR - 15, ...starts.map((from) => before(from - 15)));
  const next = Math.min(...starts.filter((from) => now === null || from > near));
  const seen = starts.some((from) => from > near - HOUR && from < near + tall - 30);
  return clamp(next < Infinity && !seen ? before(next - 15) : near, 0, Math.max(0, ALL_DAY - tall));
}

// ── Moving ──
/** The event as it is drawn once it is moved; the app's own object stays as it was. */
const placed = <E extends CalendarEvent>(e: Placed<E>, to: MovedTo): Placed<E> => ({ ...read({ ...e.raw, start: to.start, ...(to.end === undefined ? null : { end: to.end }) })!, raw: e.raw, key: e.key });
/** The minute one end of an all-day event has on another day: a day's first moment, and no other, is the first there too, and none falls into the next day. */
function within(p: Moment, day: Date): number {
  if (p.at === wall(p.day, 0).getTime()) return 0;
  let min = p.min;
  if (+wall(day, min, secs(p.at)) === +wall(day, 0)) min += 1; // 1:00 where the day begins at 1:00
  while (min >= HOUR && +START.day(wall(day, min)) > +day) min -= HOUR;
  return min;
}
/** An all-day event on another day: only its days change. */
function movedDay<E extends CalendarEvent>(e: Placed<E>, day: Date): { to: MovedTo; as: Placed<E> } | null {
  if (+day === +e.a.day) return null;
  const min = within(e.a, day);
  const to: MovedTo = { start: written(e.raw.start, e.a, day, min, secs(e.a.at)), date: dayKey(day), time: '' };
  if (e.b) {
    const last = plus(day, Math.round((+e.b.day - +e.a.day) / DAY));
    const until = within(e.b, last);
    const start = wall(day, min, secs(e.a.at));
    // An hour the clock leaves out can put the start past an end on its own day: that end is then the minute after.
    const late = !e.b.plain && +wall(last, until, secs(e.b.at)) <= +start;
    to.end = late ? written(e.raw.end!, e.b, day, minutes(start) + 1) : written(e.raw.end!, e.b, last, until, secs(e.b.at));
  }
  return { to, as: placed(e, to) };
}
/** An event on another day and minute, its seconds as they were, or null when it is there already. */
export function moved<E extends CalendarEvent>(e: Placed<E>, day: Date, min: number): { to: MovedTo; as: Placed<E> } | null {
  if (e.allDay) return movedDay(e, day);
  if (!e.a.plain) { const at = wall(day, min); day = START.day(at); min = minutes(at); } // 2:30 on the night the clock skips it is 3:30
  if (+day === +e.a.day && min === e.a.min) return null;
  const to: MovedTo = { start: written(e.raw.start, e.a, day, min, secs(e.a.at)), date: dayKey(day), time: clock(min) };
  if (e.b) {
    const days = Math.round((+e.b.day - +e.a.day) / DAY);
    const until = e.b.min - pushed(e.b);
    const long = days * ALL_DAY + until - e.a.min; // 9 to 5 stays 9 to 5 over a clock change, and an end it moved on goes back
    const end = min * 60000 + (long > 0 ? long * 60000 + secs(e.b.at) : secs(e.a.at) + e.b.at - e.a.at); // in ms: one can be shorter than a minute
    const was = e.raw.end!; // there is one: `b` was read from it
    if (e.b.plain) to.end = written(was, e.b, plus(day, days), 0);
    else to.end = written(was, e.b, plus(day, Math.floor(end / DAY)), 0, end % DAY);
  }
  return { to, as: placed(e, to) };
}
/** The event the app has now, on the place an earlier look at it was moved to. */
export const movedAs = <E extends CalendarEvent>(e: Placed<E>, to: MovedTo) => placed(e, to);
