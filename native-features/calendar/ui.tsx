// calendar: the app's own things with a date on a month, a week, a day or a list.
// Import this file only when "calendar" is on in native-features/flags.json.
//
//   import { Calendar } from '@/native-features/calendar/ui';
//   const { session } = useAuth();
//   const [visits, setVisits] = useState({ rows: [] as Visit[], session: -1 }); // the rows, and the session they were loaded in
//   const load = useCallback(() => api<Visit[]>('GET', '/api/visits', undefined, undefined, { session }).then((rows) => setVisits({ rows, session })), [session]);
//   useEffect(() => { load().catch(…); }, [load]);
//   <Calendar events={visits.rows.map((v) => ({ id: v.id, title: v.client, start: v.startsAt, end: v.endsAt }))} session={visits.session} view="week"
//     onDay={(date, time) => router.push({ pathname: '/new-visit', params: { date, time } })}
//     onEvent={(event) => router.push(`/visits/${event.id}`)}
//     onMove={async (event, to) => { await api('PATCH', `/api/visits/${event.id}`, { startsAt: to.start, endsAt: to.end }, undefined, { session }); await load(); }} />
//
// Give it a screen that scrolls: <Screen scroll>. It reads nothing from the phone's own calendar and saves nothing: the app
// hands its rows over and keeps them.
//
//   events   [{ id, title, start, end, allDay, color, done }], only start is needed; give each its own id where they can be moved.
//            start, end: a plain date '2026-03-01' (that day everywhere, never moved by a time zone), an ISO time
//            ('2026-03-01T09:00', '2026-03-01 09:00:00Z'), milliseconds (seconds times 1000) or a Date. Anything else is no
//            date, and the event is not drawn. A start that is a plain date is a whole day. An end that is one is the last
//            day, counted in. With a time and no end it is drawn as an hour. color: '#1f7a4d', else the app's accent.
//   session  whose events these are: useAuth()'s number as it was when they were loaded, kept with them as above, never as it is
//            now. null: they are nobody's own (kept on this phone, or the same for everybody). Those of another session are not
//            drawn, so nobody sees the person before them; without a session none are.
//   view     'month' (else), 'week', 'day' or 'list' (one month's events under each other): the one it opens on
//   views    the ones offered, else all four: ['month', 'list']
//   date     '2026-03-01', the day it opens on (else today)
//   onDay    (date, time) => …   an empty place was picked: '2026-03-01' and '09:00', or '' from the Add button under a month.
//            Without it there is no such button. A list has none: give the screen one of its own.
//   onEvent  (event) => …        an event was picked: the app's own object. Without it a sheet shows the title and time.
//   onMove   (event, { start, end, date, time }) => …   the person moved it, with "Move" beside it in a day's list or by holding it.
//            start and end are written the way the app wrote its own (end only where it had one). Save them and draw again.
//            It stands on its new place at once. A promise that fails, or an answer of false, puts it back and says so (an
//            ApiError with its own message). An event can be moved again once that promise has ended, so let it
//            always end. A time the clock skips that night (2:30 in spring) comes as the hour after it.
//   weekStart  0 Sunday .. 6 Saturday (else by the app's language and the phone's region)
//   label    what a screen reader calls it
//
// Days and times are those of the person's own phone. When someone signs in or out it starts anew, empty until the app has
// loaded that person's events, and nothing is told to the next person. Give the api() call in onMove { session } as above: then a
// move is never saved under somebody else's sign-in.
//
// Its words follow LANGUAGE in native-features/words.ts. Set it to the app's language and they are right in ten of them.
import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Platform, Text, View } from 'react-native';
import { tap, txt } from '@/components/ui';
import { useAuth } from '@/lib/api';
import { dayKey, START, toDate } from '../charts/points';
import { Hours } from './hours';
import { Arrow, DayRows, EventRow, Tap, useLook, useSwipe, type Look } from './look';
import { MonthGrid } from './month';
import { useMoves, type OnMove } from './moves';
import { minutes, on, step, type CalendarEvent, type MovedTo, type Placed, type View as Shown } from './place';
import { DaySheet, EventSheet } from './sheet';
import { longDay, nameOf, shortDay, t, whenOf } from './say';

export type { CalendarEvent, MovedTo };
export type CalendarProps<E extends CalendarEvent> = {
  events: readonly E[]; session: number | null; view?: Shown; views?: Shown[]; date?: string | Date; weekStart?: number; label?: string;
  onDay?: (date: string, time: string) => void; onEvent?: (event: E) => void; onMove?: OnMove<E>;
};
const ALL: Shown[] = ['month', 'week', 'day', 'list'];
const NONE: never[] = [];
const WIDE = 520; // from here a day of the month has room for a title: a tablet, a computer

export function Calendar<E extends CalendarEvent>({ events, session: whose, ...props }: CalendarProps<E>) {
  const { session } = useAuth();
  useEffect(() => { if (whose === undefined) console.error('calendar: nothing is drawn without `session`. Give the useAuth() session the events were loaded in, or null when they are nobody\'s own.'); }, [whose]);
  return <Pages key={session} {...props} events={whose === null || whose === session ? events : NONE} />;
}

/** What the app asks for until the person picks another, and again once the app asks for something else or takes the pick back. A pick that no longer counts is forgotten, so it never comes back by itself. */
function useAsked<T>(asked: T, id: string, still: (to: T) => boolean = () => true) {
  const [went, setWent] = useState<{ to: T; id: string } | null>(null);
  const counts = !!went && went.id === id && still(went.to);
  useEffect(() => { if (went && !counts) setWent(null); });
  return [counts ? went.to : asked, (to: T) => setWent({ to, id })] as const;
}
/** The time now, for the line in a day and for midnight. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(timer); }, []);
  return now;
}

function Pages<E extends CalendarEvent>({ events, view: opens = 'month', views, date, weekStart: first, label, onDay, onEvent, onMove }: Omit<CalendarProps<E>, 'session'>) {
  const look = useLook();
  const { theme, row, text } = look;
  const box = useRef<ComponentRef<typeof View>>(null);
  const [W, setW] = useState(0);
  useLayoutEffect(() => { // in a browser before the first paint, so a wide window does not flash the phone's month
    const node = box.current as unknown as { getBoundingClientRect?: () => { width: number } } | null;
    if (Platform.OS === 'web' && node?.getBoundingClientRect) setW(node.getBoundingClientRect().width);
  }, []);
  const small = W < WIDE;

  const now = useNow();
  const today = START.day(now);
  const named = ALL.filter((v) => !views || views.includes(v));
  const offered = named.length ? named : ALL;
  const asked = offered.includes(opens) ? opens : offered[0];
  const [view, setView] = useAsked<Shown>(asked, asked, (v) => offered.includes(v));
  const opened = toDate(date);
  const [day, setDay] = useAsked(opened ? START.day(opened) : today, opened ? dayKey(opened) : '');
  const [sheet, setSheet] = useState<{ key: string } | { day: Date } | null>(null);
  const [note, setNote] = useState({ failed: '', moved: '' });
  const [seek, setSeek] = useState<number | null>(null);

  const go = (to: Date, next = view) => { setNote({ failed: '', moved: '' }); setSeek(null); setDay(to); if (next !== view) setView(next); };
  const turn = (n: 1 | -1, by = view) => go(step(by, day, n));
  const reach = useRef({ day, setDay, setSeek });
  reach.current = { day, setDay, setSeek };
  const { shown, move, saving } = useMoves(events, onMove, ({ failed, to, at }) => {
    const moved = failed || !at ? '' : t('Moved to {when}', { when: whenOf(at) });
    setNote({ failed, moved });
    if (failed) tap('error');
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(failed || moved); // the others read the live line below
    const other = at && (+at.a.day !== +to.a.day || at.a.min !== to.a.min);
    if (other && +reach.current.day === +to.a.day) { reach.current.setDay(at.a.day); reach.current.setSeek(at.a.min); } // to where it is
  });

  const hold = onMove ? (e: Placed<E>) => { tap(); setSheet({ key: e.key }); } : undefined;
  const pick = (e: Placed<E>) => { if (onEvent) { setSheet(null); onEvent(e.raw); } else setSheet({ key: e.key }); };
  const add = onDay && ((d: Date, time: string) => onDay(dayKey(d), time));
  const open = sheet && 'key' in sheet ? shown.find((e) => e.key === sheet.key) : undefined;
  useEffect(() => { if (sheet && 'key' in sheet && !open) setSheet(null); }); // the event is gone: its page does not open again by itself
  const swipe = useSwipe((n) => turn(n));
  const names = { month: t('Month'), week: t('Week'), day: t('Day'), list: t('List') };
  const ways = { pick, hold };
  return (
    <View ref={box} role="region" aria-label={label || t('Calendar')} onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ width: '100%', gap: 10 }}>
      <View style={[row, { alignItems: 'center', gap: 2 }]}>
        <Text accessibilityRole="header" numberOfLines={2} style={[txt.head, look.size(small ? 17 : 20), text, { flex: 1, color: theme.text }]} allowFontScaling={false}>{nameOf(view, day, first)}</Text>
        <Arrow n={-1} label={t('Previous')} onPress={() => turn(-1)} look={look} />
        <Tap label={t('Today')} onPress={() => go(today)} look={look} />
        <Arrow n={1} label={t('Next')} onPress={() => turn(1)} look={look} />
      </View>
      {offered.length > 1 && (
        <View accessibilityRole="tablist" style={[row, { gap: 6 }]}>
          {offered.map((v) => <Tap key={v} role="tab" on={v === view} label={names[v]} onPress={() => go(day, v)} look={look} />)}
        </View>
      )}
      {!!note.failed && <Text accessibilityRole="alert" style={[txt.small, text, { color: theme.danger }]}>{note.failed}</Text>}
      <Text accessibilityLiveRegion="polite" style={{ position: 'absolute', height: 1, overflow: 'hidden', opacity: 0, pointerEvents: 'none' }}>{note.moved}</Text>

      {view === 'month' && (
        <>
          <View {...swipe}><MonthGrid day={day} today={today} events={shown} first={first} W={W} small={small} look={look} pick={(d) => go(d)} /></View>
          <View style={[row, { alignItems: 'center', gap: 8, minHeight: 44 }]}>
            <Text style={[txt.label, text, { flex: 1, color: theme.text }]}>{longDay(day)}</Text>
            {!!add && <Tap label={t('Add')} name={`${t('Add')}: ${longDay(day)}`} onPress={() => add(day, '')} look={look} />}
          </View>
          <DayRows day={day} events={shown} look={look} {...ways} />
        </>
      )}
      {(view === 'week' || view === 'day') && (
        <Hours week={view === 'week'} day={day} today={today} minute={minutes(now)} events={shown} first={first} W={W} small={small} look={look} seek={seek}
          go={(d) => go(d, view === 'week' && !small && offered.includes('day') ? 'day' : view)} turn={turn} more={(d) => setSheet({ day: d })} add={add} {...ways} />
      )}
      {view === 'list' && <View {...swipe}><List day={day} today={today} events={shown} look={look} {...ways} /></View>}

      {sheet && 'day' in sheet && <DaySheet day={sheet.day} events={shown} look={look} close={() => setSheet(null)} {...ways} />}
      {!!open && (
        <EventSheet key={open.key} e={open} today={today} first={first} look={look} saving={saving.has(open.key)} close={() => setSheet(null)}
          move={onMove && ((to, min) => { setSheet(null); if (move(open, to, min)) { go(to); setSeek(min); } })} />
      )}
    </View>
  );
}

/** One month's events under the days they begin on. One from the month before is under the first. */
function List<E extends CalendarEvent>({ day, today, events, look, ...ways }: { day: Date; today: Date; events: Placed<E>[]; look: Look; pick: (e: Placed<E>) => void; hold?: (e: Placed<E>) => void }) {
  const { theme, text } = look;
  const start = START.month(day);
  const days = new Map<number, Placed<E>[]>();
  const end = step('month', start, 1);
  for (const e of events) {
    if (e.first >= end || e.last < start) continue;
    const at = Math.max(+e.first, +start);
    days.set(at, [...(days.get(at) || []), e]);
  }
  if (!days.size) return <Text style={[txt.body, text, { color: theme.muted, paddingVertical: 12 }]}>{t('Nothing this month')}</Text>;
  return (
    <View style={{ gap: 14 }}>
      {[...days.keys()].sort((a, b) => a - b).map((at) => {
        const d = new Date(at);
        const now = at === +today;
        return (
          <View key={at}>
            <Text accessibilityRole="header" style={[txt.label, text, { color: theme.text, paddingBottom: 6 }]}>{now ? `${t('Today')} · ${shortDay(d)}` : shortDay(d)}</Text>
            {days.get(at)!.sort((a, b) => Number(b.bar) - Number(a.bar) || a.from - b.from).map((e) => <EventRow key={e.key} e={e} when={whenOf(e, on(e, d) && +e.first === at)} look={look} {...ways} />)}
          </View>
        );
      })}
    </View>
  );
}
