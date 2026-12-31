// booking, the app side: people pick a service, a day and a free time and ask to book it.
// (Server side, the services, the open hours, the time zone and what is saved:
// native-features/booking/server.js. Its top lines are the ones to change for a business.)
//
// Import this file only when "booking" is on in native-features/flags.json.
//
//   import { Booking, BookingAnswers, BookingForm, MyBookings } from '@/native-features/booking/ui';
//   <Screen title="Book" scroll><Booking /></Screen>   // all three below, one under the other
//   <BookingForm />      // the services, the days and the free times, then a name and an email or phone
//   <MyBookings />       // this person's upcoming bookings, each with Cancel
//   <BookingAnswers />   // the owner's list: every upcoming booking, to confirm or decline
//
// They are as tall as what they hold, so they belong in a Screen with `scroll`.
// A signed-in person's bookings follow their account; anyone else's stay with
// this device. A new booking waits until the owner confirms it, and the owner
// gets an email for each one. The owner signs in on the web version only, so
// BookingAnswers draws nothing in Expo Go, nor for anyone who is not the owner.
// Days and times are on the business's clock, written the person's own way.
// Nothing is drawn while the "booking" flag is off.
//
// The words below are English. Write them in the app's language, and the
// sentences server.js answers with too (they are shown as they come).
import { useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Button, Card, Field, Skeleton, balance, font, tap, txt } from '@/components/ui';
import { ApiError, api, sessionEnded, useAuth, type AuthUser } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import { dates } from '../dates';

// Every word this file puts in front of a person. {n}, {day}, {time}, {when},
// {service} and {zone} are filled in.
const words = {
  service: 'Service',
  day: 'Day',
  time: 'Time',
  minutes: '{n} min',
  today: 'Today',
  tomorrow: 'Tomorrow',
  zone: 'Times are {zone} time.',
  finding: 'Finding free times…',
  noDays: 'No times can be booked right now.',
  noTimes: 'No free times on {day}. Pick another day.',
  retry: 'Try again',
  name: 'Your name',
  contact: 'Email or phone',
  note: 'Note (optional)',
  when: '{day}, {time}',
  book: 'Book {when}',
  asked: 'Asked for {service}, {when}.',
  waits: 'It shows as waiting until it is confirmed, under Your bookings.',
  again: 'Book another time',
  mine: 'Your bookings',
  cancel: 'Cancel',
  sure: 'Yes, cancel it',
  keep: 'Keep it',
  answers: 'Bookings to answer',
  onlyYou: 'Only you see this list. Each new one is also emailed to you.',
  noneYet: 'None yet. Each new one shows here and is emailed to you.',
  confirm: 'Confirm',
  decline: 'Decline',
  pending: 'Waiting for confirmation',
  confirmed: 'Confirmed',
  declined: 'Declined',
  cancelled: 'Cancelled',
};

type Service = { id: string; name: string; minutes: number };
type Open = { timezone: string; today: string; services: Service[]; days: string[]; service: string; date: string; times: string[] };
type Entry = { id: string; service: string; serviceName: string; minutes: number; date: string; time: string; status: string; name: string; contact: string; note: string };

const STATUS: Record<string, string> = { pending: words.pending, confirmed: words.confirmed, declined: words.declined, cancelled: words.cancelled };

// The same device key favorites keeps: who a booking is for while nobody is signed in.
const DEVICE = 'vk-device';
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
const newKey = () => {
  const bytes = new Uint8Array(16);
  const random = (globalThis as { crypto?: { getRandomValues?: (into: Uint8Array) => unknown } }).crypto;
  if (random?.getRandomValues) random.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};
let device: Promise<string> | null = null;
function deviceKey(): Promise<string> {
  return device || (device = (async () => {
    const fresh = newKey();
    try {
      const web = Platform.OS === 'web';
      const kept = (web ? globalThis.localStorage?.getItem(DEVICE) : await SecureStore.getItemAsync(DEVICE)) || '';
      if (DEVICE_KEY.test(kept)) return kept;
      if (web) globalThis.localStorage?.setItem(DEVICE, fresh);
      else await SecureStore.setItemAsync(DEVICE, fresh);
    } catch {
      // Storage is closed (a private window): the bookings last for this visit.
    }
    return fresh;
  })());
}

/** A call as the person `session` was drawn for. The device key is fetched first, so
 *  nothing is waited for between lib/api.ts's session check and the sending. */
async function call<T>(session: number, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const key = await deviceKey();
  return api<T>(method, path, body, { 'X-VK-Device': key }, { session });
}

// The server answers 404 when the flag is off and this file is still imported:
// then there is no booking, and that is not an error.
const flagOff = (e: unknown) => e instanceof ApiError && e.status === 404;
const listOf = (data: { bookings?: unknown } | null) => (data && Array.isArray(data.bookings) ? (data.bookings as Entry[]) : []);

// Is this the app's owner? Asked fresh each time, since the owner can sign out in
// another tab. Only the web version holds the owner's sign-in, so it is asked there only.
const isOwner = () => api<{ owner?: boolean }>('GET', '/api/owner/me').then((me) => !!(me && me.owner), () => false);

// A booking made, cancelled or decided anywhere has every list read again.
let changes = 0;
const listeners = new Set<(n: number) => void>();
const changed = () => {
  changes += 1;
  for (const l of listeners) l(changes);
};
function useChanges() {
  const [n, setN] = useState(changes);
  useEffect(() => {
    listeners.add(setN);
    setN(changes);
    return () => { listeners.delete(setN); };
  }, []);
  return n;
}

// ---- days and times: the person's own way of writing them, on the business's clock ----
const format = (options: Intl.DateTimeFormatOptions) => {
  try {
    const f = dates({ ...options, timeZone: 'UTC' });
    return (d: Date) => f.format(d);
  } catch {
    return null;
  }
};
const WEEKDAY = format({ weekday: 'short' });
const SHORT = format({ month: 'short', day: 'numeric' });
const LONG = format({ weekday: 'short', month: 'short', day: 'numeric' });
const CLOCK = format({ hour: 'numeric', minute: '2-digit' });
const asDate = (date: string, time?: string) => new Date(`${date}T${time || '12:00'}:00Z`);
const dayLabel = (date: string) => (LONG ? LONG(asDate(date)) : date);
const timeLabel = (date: string, time: string) => (CLOCK ? CLOCK(asDate(date, time)) : time);
const when = (date: string, time: string) => words.when.replace('{day}', dayLabel(date)).replace('{time}', timeLabel(date, time));
const nextDay = (date: string) => new Date(asDate(date).getTime() + 86400000).toISOString().slice(0, 10);
/** "Times are New York time.", only for a person whose own clock is set elsewhere. */
const zoneNote = (zone: string) => {
  let here = '';
  try { here = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* unknown: say it */ }
  return zone && zone !== here ? words.zone.replace('{zone}', zone.split('/').pop()!.replace(/_/g, ' ')) : '';
};
/** Where a tap on a contact goes: an email or a phone number, or nowhere. */
const linkOf = (contact: string) => {
  if (/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(contact)) return `mailto:${contact}`;
  const digits = contact.replace(/[^\d+]/g, '');
  return /^\+?\d{5,}$/.test(digits) && /^[+\d\s().-]+$/.test(contact) ? `tel:${digits}` : '';
};

// The person a part is drawn for, and the session they are signed in under. Each
// part is drawn again from scratch for each person, so nothing one person picked,
// typed or saw is shown to the next.
function usePerson() {
  const { user, session } = useAuth();
  const who = user === undefined ? undefined : user ? user.id : '';
  return { user, session, who, key: `${session} ${who}` };
}

/** A small label over a group, a choice in it, and a quiet button for a row. */
function Label({ children }: { children: string }) {
  const t = useTheme();
  return <Text style={[txt.small, { fontFamily: font.semi, color: t.muted, marginBottom: 6 }]}>{children}</Text>;
}
function Chip({ label, small, on, onPress }: { label: string; small?: string; on: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => { tap(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={small ? `${label}, ${small}` : label}
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({ borderRadius: 14, borderWidth: 1, borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accent : t.card, paddingHorizontal: 14, paddingVertical: 9, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}
    >
      <Text style={[txt.label, { color: on ? t.onAccent : t.text }]}>{label}</Text>
      {!!small && <Text style={[txt.small, { color: on ? t.onAccent : t.muted }]}>{small}</Text>}
    </Pressable>
  );
}
function Small({ label, onPress, busy, strong }: { label: string; onPress: () => void; busy?: boolean; strong?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={busy ? undefined : () => { tap(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!busy, disabled: !!busy }}
      style={({ pressed }) => ({ borderRadius: 999, borderWidth: 1, borderColor: strong ? t.accent : t.border, backgroundColor: strong ? t.accent : 'transparent', paddingHorizontal: 14, paddingVertical: 7, opacity: busy ? 0.5 : pressed ? 0.7 : 1 })}
    >
      <Text style={[txt.small, { fontFamily: font.semi, color: strong ? t.onAccent : t.text }]}>{label}</Text>
    </Pressable>
  );
}

/** The services, the days and the free times, then a name and an email or phone, and Book. */
export function BookingForm() {
  const p = usePerson();
  return <Form key={p.key} user={p.user} session={p.session} />;
}

function Form({ user, session }: { user: AuthUser | null | undefined; session: number }) {
  const t = useTheme();
  const [setup, setSetup] = useState<Open | null>(null);
  const [service, setService] = useState('');
  const [date, setDate] = useState('');
  const [times, setTimes] = useState<string[]>([]);
  const [time, setTime] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState('');
  const [off, setOff] = useState(false);
  const [name, setName] = useState((user && user.name) || '');
  const [contact, setContact] = useState((user && user.email) || '');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [made, setMade] = useState<Entry | null>(null);
  const asks = useRef(0);
  const wanted = useRef<[string?, string?]>([]); // the service and day last asked for: "Try again" asks for these
  const shown = useRef(''); // the service and day whose times are on screen
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const load = useCallback(async (nextService?: string, nextDate?: string): Promise<void> => {
    const n = ++asks.current;
    wanted.current = [nextService, nextDate];
    // The time picked is another day's: it is not booked while this one is on its way, nor carried to it.
    if (`${nextService} ${nextDate}` !== shown.current) setTime('');
    setLoading(true);
    setFailed('');
    const q = [nextService && `service=${encodeURIComponent(nextService)}`, nextDate && `date=${encodeURIComponent(nextDate)}`].filter(Boolean).join('&');
    try {
      const data = await call<Open>(session, 'GET', `/api/booking/open${q ? `?${q}` : ''}`);
      if (!live.current || n !== asks.current) return;
      const free = Array.isArray(data.times) ? data.times : [];
      setSetup(data);
      setService(data.service);
      setDate(data.date || '');
      setTimes(free);
      shown.current = `${data.service} ${data.date || ''}`;
      setTime((was) => (free.includes(was) ? was : ''));
    } catch (e) {
      if (!live.current || n !== asks.current || sessionEnded(e)) return;
      if (flagOff(e)) { setOff(true); return; }
      const refused = e instanceof ApiError && e.status === 400;
      // A day that has gone by since it was picked is refused: the first free one instead.
      if (refused && nextDate) return load(nextService);
      if (refused) wanted.current = []; // the service is no longer offered: "Try again" starts over
      setFailed((e as Error).message);
    }
    setLoading(false);
  }, [session]);
  useEffect(() => { load(); }, [load]);

  const choose = (nextService: string, nextDate: string) => {
    setTime('');
    setError('');
    load(nextService, nextDate);
  };

  const send = async () => {
    if (sending || !time) return;
    setError('');
    setSending(true);
    try {
      const data = await call<{ booking: Entry }>(session, 'POST', '/api/booking/book', { service, date, time, name, contact, note });
      if (!live.current) return;
      tap('success');
      setMade(data.booking);
      setNote('');
      setTime('');
      changed();
    } catch (e) {
      if (!live.current || sessionEnded(e)) return;
      tap('error');
      setError((e as Error).message);
      // Taken or too soon now: the free times are read again (the person's words stay).
      if (e instanceof ApiError && e.status === 409) load(service, date);
    }
    setSending(false);
  };

  if (off) return null;
  if (made) {
    return (
      <Card>
        <Text style={[txt.head, balance, { color: t.text }]}>{words.asked.replace('{service}', made.serviceName).replace('{when}', when(made.date, made.time))}</Text>
        <Text style={[txt.small, balance, { color: t.muted, marginTop: 4, marginBottom: 8 }]}>{words.waits}</Text>
        <Button label={words.again} plain onPress={() => { setMade(null); choose(service, date); }} />
      </Card>
    );
  }
  if (!setup && loading) return <Skeleton rows={3} />;

  const zone = setup ? zoneNote(setup.timezone) : '';
  const status = failed ? '' : loading ? words.finding
    : setup && !setup.days.length ? words.noDays
    : !times.length && date ? words.noTimes.replace('{day}', dayLabel(date)) : '';
  return (
    <View style={{ marginBottom: 14 }}>
      {!!setup && setup.services.length > 1 && (
        <View style={{ marginBottom: 14 }}>
          <Label>{words.service}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {setup.services.map((s) => (
              <Chip key={s.id} label={s.name} small={words.minutes.replace('{n}', String(s.minutes))} on={s.id === service} onPress={() => { if (s.id !== service) choose(s.id, date); }} />
            ))}
          </View>
        </View>
      )}
      {!!setup && setup.days.length > 0 && (
        <View style={{ marginBottom: 14 }}>
          <Label>{words.day}</Label>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {setup.days.map((d) => (
              <Chip
                key={d}
                label={d === setup.today ? words.today : d === nextDay(setup.today) ? words.tomorrow : WEEKDAY ? WEEKDAY(asDate(d)) : d}
                small={SHORT ? SHORT(asDate(d)) : d}
                on={d === date}
                onPress={() => { if (d !== date) choose(service, d); }}
              />
            ))}
          </ScrollView>
        </View>
      )}
      {!!zone && <Text style={[txt.small, { color: t.muted, marginBottom: 10 }]}>{zone}</Text>}
      {!loading && times.length > 0 && (
        <View style={{ marginBottom: 14 }}>
          <Label>{words.time}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {times.map((x) => <Chip key={x} label={timeLabel(date, x)} on={x === time} onPress={() => { setTime(x); setError(''); }} />)}
          </View>
        </View>
      )}
      {!!failed && (
        <View style={{ marginBottom: 10 }}>
          <Text style={[txt.small, { color: t.danger, marginBottom: 6 }]}>{failed}</Text>
          <Button label={words.retry} plain onPress={() => load(...wanted.current)} />
        </View>
      )}
      {!!status && <Text accessibilityLiveRegion="polite" style={[txt.small, balance, { color: t.muted, marginBottom: 10 }]}>{status}</Text>}
      {/* A time taken meanwhile leaves none chosen; why shows here, and the fields keep what was typed. */}
      {!!error && !time && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginBottom: 10 }]}>{error}</Text>}
      {!!time && (
        <View>
          <Field label={words.name} value={name} onChangeText={setName} maxLength={80} autoCapitalize="words" autoComplete="name" textContentType="name" />
          <Field label={words.contact} value={contact} onChangeText={setContact} maxLength={120} autoCapitalize="none" autoCorrect={false} autoComplete="email" />
          <Field label={words.note} value={note} onChangeText={setNote} maxLength={500} multiline />
          {!!error && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{error}</Text>}
          <Button label={words.book.replace('{when}', when(date, time))} loading={sending} onPress={send} />
        </View>
      )}
    </View>
  );
}

/** One booking: when, what, its status, and what can be done with it. */
function Item({ b, owner, busy, asking, onAsk, onCancel, onKeep, onDecide }: {
  b: Entry; owner?: boolean; busy: boolean; asking?: boolean;
  onAsk?: () => void; onCancel?: () => void; onKeep?: () => void; onDecide?: (status: 'confirmed' | 'declined') => void;
}) {
  const t = useTheme();
  const tone = b.status === 'confirmed' ? t.ok : b.status === 'pending' ? t.accent : t.muted;
  const link = owner ? linkOf(b.contact) : '';
  const open = b.status === 'pending' || b.status === 'confirmed';
  return (
    <View style={{ paddingVertical: 12, borderTopWidth: 1, borderColor: t.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={[txt.label, { color: t.text }]}>{when(b.date, b.time)}</Text>
          <Text style={[txt.small, { color: t.muted }]}>{`${b.serviceName} · ${words.minutes.replace('{n}', String(b.minutes))}`}</Text>
        </View>
        <Text style={{ fontFamily: font.bold, fontSize: 11, lineHeight: 16, color: tone }}>{STATUS[b.status] || b.status}</Text>
      </View>
      {owner && (
        <View style={{ marginTop: 4 }}>
          <Text style={[txt.small, { color: t.text }]}>
            <Text style={{ fontFamily: font.semi }}>{b.name}</Text>
            {' · '}
            {link
              ? <Text accessibilityRole="link" onPress={() => { Linking.openURL(link).catch(() => {}); }} style={{ color: t.accent, textDecorationLine: 'underline' }}>{b.contact}</Text>
              : b.contact}
          </Text>
          {!!b.note && <Text style={[txt.small, { color: t.muted, marginTop: 2 }]}>{b.note}</Text>}
        </View>
      )}
      {owner ? (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          {b.status === 'pending' && <Small label={words.confirm} strong busy={busy} onPress={() => onDecide?.('confirmed')} />}
          <Small label={words.decline} busy={busy} onPress={() => onDecide?.('declined')} />
        </View>
      ) : open && (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          {asking
            ? <><Small label={words.sure} strong busy={busy} onPress={() => onCancel?.()} /><Small label={words.keep} busy={busy} onPress={() => onKeep?.()} /></>
            : <Small label={words.cancel} busy={busy} onPress={() => onAsk?.()} />}
        </View>
      )}
    </View>
  );
}

/** A list read from the server: again on each change, each time its screen comes back,
 *  and only while `runs`. Only the newest read's answer is used, a refusal too; when
 *  `runs` ends, the list goes and the reads still out are dropped. */
function useList(session: number, path: string, runs: boolean, onRefused?: () => void) {
  const bumps = useChanges();
  const [list, setList] = useState<Entry[] | null>(null);
  const [off, setOff] = useState(false);
  const [error, setError] = useState('');
  const reads = useRef(0);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => {
    if (runs) return;
    reads.current += 1;
    setList(null);
    setError('');
  }, [runs]);
  const read = useCallback(() => {
    if (!runs) return;
    const n = ++reads.current;
    call<{ bookings?: unknown }>(session, 'GET', path).then(
      (data) => {
        if (!live.current || n !== reads.current) return;
        setList(listOf(data));
        setError('');
      },
      (e) => {
        if (!live.current || n !== reads.current || sessionEnded(e)) return;
        if (flagOff(e)) { setOff(true); return; }
        if (e instanceof ApiError && (e.status === 401 || e.status === 403) && onRefused) { onRefused(); return; }
        setError((e as Error).message);
      },
    );
  }, [session, path, runs, bumps]); // bumps: read again after each change
  useFocusEffect(read);
  return { list, off, error, read };
}

/** A cancel or a decision; its booking's buttons wait for the answer, then every list is read again. */
function useAct(session: number) {
  const [busy, setBusy] = useState<string[]>([]);
  const [error, setError] = useState('');
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const act = async (id: string, path: string, body: object) => {
    setBusy((was) => [...was, id]);
    setError('');
    try {
      await call(session, 'POST', path, { id, ...body });
      tap('success');
    } catch (e) {
      if (live.current && !sessionEnded(e)) {
        tap('error');
        setError((e as Error).message);
      }
    }
    if (live.current) setBusy((was) => was.filter((x) => x !== id));
    changed();
  };
  return { busy, error, act };
}

/** This person's upcoming bookings, soonest first, each with Cancel. Draws nothing when there are none. */
export function MyBookings() {
  const p = usePerson();
  return <Mine key={p.key} session={p.session} known={p.who !== undefined} />;
}

function Mine({ session, known }: { session: number; known: boolean }) {
  const t = useTheme();
  const { list, off, error: readError } = useList(session, '/api/booking/mine', known);
  const { busy, error, act } = useAct(session);
  const [asking, setAsking] = useState('');
  if (off || !list || !list.length) return null;
  return (
    <View style={{ marginBottom: 14 }}>
      <Text accessibilityRole="header" style={[txt.head, { color: t.text, marginBottom: 4 }]}>{words.mine}</Text>
      {list.map((b) => (
        <Item
          key={b.id}
          b={b}
          busy={busy.includes(b.id)}
          asking={asking === b.id}
          onAsk={() => setAsking(b.id)}
          onKeep={() => setAsking('')}
          onCancel={() => { setAsking(''); act(b.id, '/api/booking/cancel', {}); }}
        />
      ))}
      {!!(error || readError) && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginTop: 6 }]}>{error || readError}</Text>}
    </View>
  );
}

/** The owner's list, on the web version: every upcoming booking, soonest first, to
 *  confirm or decline. Draws nothing for anyone else, and nothing in Expo Go. */
export function BookingAnswers() {
  const p = usePerson();
  return <Answers key={p.key} session={p.session} />;
}

function Answers({ session }: { session: number }) {
  const t = useTheme();
  const [owner, setOwner] = useState(false);
  const asks = useRef(0);
  const ask = useCallback(() => {
    const n = ++asks.current;
    isOwner().then((yes) => { if (n === asks.current) setOwner(yes); });
  }, []);
  // The list goes, and an answer still on its way is dropped.
  const drop = useCallback(() => { asks.current += 1; setOwner(false); }, []);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    // The owner can sign out in another tab, which this one does not hear: while
    // this tab is hidden there is no list, and each time it shows, the sign-in is asked again.
    if (AppState.currentState === 'active') ask();
    const watch = AppState.addEventListener('change', (state) => { if (state === 'active') ask(); else drop(); });
    return () => { asks.current += 1; watch.remove(); };
  }, [ask, drop]);
  // Refused (no longer the owner): the same.
  const { list, off, error: readError } = useList(session, '/api/booking/all', owner, drop);
  const { busy, error, act } = useAct(session);
  if (!owner || off || !list) return null;
  return (
    <View style={{ marginBottom: 14 }}>
      <Text accessibilityRole="header" style={[txt.head, { color: t.text }]}>{words.answers}</Text>
      <Text style={[txt.small, balance, { color: t.muted, marginBottom: 4 }]}>{list.length ? words.onlyYou : words.noneYet}</Text>
      {list.map((b) => <Item key={b.id} b={b} owner busy={busy.includes(b.id)} onDecide={(status) => act(b.id, '/api/booking/decide', { status })} />)}
      {!!(error || readError) && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginTop: 6 }]}>{error || readError}</Text>}
    </View>
  );
}

/** All three, one under the other: the form, this person's bookings, and the owner's list. */
export function Booking() {
  return (
    <View>
      <BookingForm />
      <MyBookings />
      <BookingAnswers />
    </View>
  );
}
