// calendar, what it says: its words, and days and times written the way the app's language does.
import { locale, words } from '@/native-features/words';
import { dates } from '../dates';
import { HOUR, weekOf, type Placed, type View } from './place';

export const t = words({
  pt: () => require('./words/pt.json'),
  ru: () => require('./words/ru.json'),
  ar: () => require('./words/ar.json'),
  de: () => require('./words/de.json'),
  fr: () => require('./words/fr.json'),
  es: () => require('./words/es.json'),
  he: () => require('./words/he.json'),
  zh: () => require('./words/zh.json'),
  tr: () => require('./words/tr.json'),
});

// Kept, since making one is slow on a phone and a month writes hundreds of days.
const made = new Map<string, Intl.DateTimeFormat>();
function writer(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const lang = locale();
  const key = `${lang} ${JSON.stringify(options)}`;
  if (!made.has(key)) made.set(key, dates(options, lang));
  return made.get(key)!;
}
export const dated = (d: Date, options: Intl.DateTimeFormatOptions) => writer(options).format(d);
/** The day's number in a square of the month. */
export const plain = (n: number) => new Intl.NumberFormat(locale(), { useGrouping: false }).format(n);

const year = (d: Date) => (d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric');
export const longDay = (d: Date) => dated(d, { weekday: 'long', month: 'long', day: 'numeric', year: year(d) });
export const shortDay = (d: Date) => dated(d, { weekday: 'short', month: 'short', day: 'numeric', year: year(d) });
/** "9 AM", "9:30 AM", "09:00": the minutes are left out only where people do. */
export function timeOf(min: number): string {
  const half = writer({ hour: 'numeric' }).resolvedOptions().hour12;
  return dated(new Date(2026, 0, 1, 0, min), { hour: 'numeric', minute: half && min % HOUR === 0 ? undefined : '2-digit' });
}
/** Its whole time: "Wed, Dec 23, 9 AM – 10:30 AM", or with the day it starts on already `said`, "9 AM – 10:30 AM". */
export function whenOf(e: Placed, said?: boolean): string {
  const same = e.first >= e.last;
  const start = e.allDay ? (same && said ? t('All day') : shortDay(e.first)) : `${same && said ? '' : `${shortDay(e.first)}, `}${timeOf(e.from)}`;
  if (!e.b || (same && (e.allDay || e.b.plain))) return start;
  return `${start} – ${e.allDay ? shortDay(e.last) : same ? timeOf(e.to) : `${shortDay(e.b.day)}, ${timeOf(e.b.min)}`}`;
}
/** Its time in one day's list, where that day is said above. */
export const whenOn = (e: Placed, day: Date) => (e.allDay || (e.first < day && e.last > day) ? t('All day') : e.first < day ? t('Until {time}', { time: timeOf(e.to) }) : timeOf(e.from));
export const titleOf = (e: Placed) => e.title || t('No title');
/** What a screen reader says of an event: its title, its time, and whether it is done. */
export const spoken = (e: Placed, said?: boolean) => [titleOf(e), whenOf(e, said), e.done ? t('Done') : ''].filter(Boolean).join(', ');
/** What a screen reader says of a day. */
export const spokenDay = (d: Date, n: number) => `${longDay(d)}. ${n ? t('Events: {n}', { n }) : t('Nothing on this day')}`;

/** The name over what is shown. */
export function nameOf(view: View, day: Date, first?: number): string {
  if (view === 'day') return longDay(day);
  if (view !== 'week') return dated(day, { month: 'long', year: 'numeric' });
  const days = weekOf(day, first);
  const other = days[0].getFullYear() !== days[6].getFullYear();
  return `${dated(days[0], { month: 'short', day: 'numeric', year: other ? 'numeric' : undefined })} – ${dated(days[6], { month: 'short', day: 'numeric', year: 'numeric' })}`;
}
