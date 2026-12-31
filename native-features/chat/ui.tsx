// chat, the app side: a room where signed-in people talk.
// (Server side, the limits and what is saved: native-features/chat/server.js.)
//
// Import this file only when "chat" is on in native-features/flags.json.
//
//   import { ChatRoom } from '@/native-features/chat/ui';
//   <Screen title="Chat"><ChatRoom /></Screen>                         // one room for everybody
//   <Screen title={item.name}><ChatRoom room={`item-${item.id}`} /></Screen>   // a room per item
//
// `room` is any name the app gives a conversation (up to 120 characters);
// leave it out for the one main room. Every room is public: anyone who opens the
// app reads it and anyone signed in writes in it, whatever its name, so a team's
// or an order's private talk does not go in one. ChatRoom fills the space it is given and
// scrolls by itself, so it goes in a Screen without `scroll`. The newest message
// is at the bottom, the person's own on the right, and the box stays just above
// the keyboard. Everyone who can open the screen reads; only a signed-in person
// writes (anyone else gets a button to app/login.tsx); a message is at most 500
// characters. While the screen is open and the app in front, new messages are
// asked for every few seconds; that stops when it closes, another screen covers
// it, or the app goes to the background. The owner, signed in on the web version, gets Hide and Show on
// each message; a hidden one goes from everyone else's screen within seconds.
//
// The words below are English. Write them in the app's language, and the
// sentences server.js answers with too (they are shown as they come).
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { AppState, Keyboard, Platform, Pressable, ScrollView, Text, TextInput, View, type KeyboardEvent } from 'react-native';
import { Button, Skeleton, font, gradient, tap, txt } from '@/components/ui';
import { ApiError, api, sessionEnded, useAuth } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import { dated } from '../dates';

// Every word this file puts in front of a person.
const words = {
  empty: 'No messages yet. Say hello.',
  box: 'Message',
  send: 'Send',
  write: 'Write something first.',
  signIn: 'Sign in to chat',
  retry: 'Try again',
  hidden: 'Hidden',
  hide: 'Hide',
  show: 'Show',
};

const MAX_TEXT = 500;     // the same limit server.js holds
const KEEP = 500;         // messages held on screen, as many as server.js keeps in a room
const EVERY_MS = 4000;    // how often new messages are asked for
// Where a message sits in its room: its id without the room (server.js), time first,
// so these sort by time. An id not in that form counts from the very start.
const FLOOR = '000000000-000000000000';
const ageOf = (id: string) => { const a = id.slice(17); return /^[0-9a-z]{9}-[0-9a-f]{12}$/.test(a) ? a : FLOOR; };

type Message = { id: string; name: string; text: string; at: string; mine: boolean; hidden?: boolean };
// `owner`: this reader is the app's owner (only the web version can hold that
// sign-in, server.js). It comes with every answer, so it is never older than the messages.
type Page = { owner?: boolean; messages: Message[]; hidden: string[]; gone?: string[]; cursor: string };
// What one answer shows and to whom. What its reader does not see: the hidden ones, unless they are the owner, and the gone.
type Seen = { owner: boolean; hidden: string[]; gone: string[] };
const seenIn = (data: Page): Seen => ({ owner: !!data.owner, hidden: data.hidden || [], gone: data.gone || [] });
const unseen = (s: Seen) => (s.owner ? s.gone : [...s.hidden, ...s.gone]);
// The ones this reader can see now and could not: shown again, or their writer let in again. For an owner who just
// signed in, every hidden one as well.
const due = (was: Seen, now: Seen) => {
  const out = new Set(unseen(now));
  return [...(now.owner && !was.owner ? now.hidden : []), ...unseen(was).filter((id) => !out.has(id))];
};

const native = Platform.OS !== 'web';
// A finger, not a mouse: there Enter starts a new line and the Send button sends.
const coarse = () => native || (typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(pointer:coarse)').matches);

/**
 * How much of a view the keyboard covers, so its last row can sit just above
 * the keyboard wherever the view is: under a title, over a tab bar, in a sheet.
 * Zero where the phone already makes room by itself.
 */
function useKeyboardCover(view: RefObject<ComponentRef<typeof View> | null>): number {
  const [cover, setCover] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const shown = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e: KeyboardEvent) => {
      view.current?.measureInWindow((x, y, across, tall) => setCover(Math.max(0, Math.round(y + tall - e.endCoordinates.screenY))));
    });
    const hidden = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setCover(0));
    return () => { shown.remove(); hidden.remove(); };
  }, [view]);
  return cover;
}

/** The time a message was sent: the hour today, the day and hour before that. */
function when(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const time = dated(d, { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${dated(d, { month: 'short', day: 'numeric' })} ${time}`;
}

/** Messages put together without doubles, oldest first, at most KEEP. Ids of one room sort by time. */
function merge(have: Message[], more: Message[]): Message[] {
  const byId = new Map(have.map((m) => [m.id, m]));
  for (const m of more) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(-KEEP);
}

/** One room's chat, the box to write in, and new messages every few seconds.
 *  Draws nothing when the "chat" flag is off. */
export function ChatRoom({ room = 'main' }: { room?: string }) {
  // The person and their session come from one answer of useAuth(), so the two belong together.
  const { user, session } = useAuth();
  const who = user === undefined ? undefined : user ? user.id : '';
  // The key makes this a new room whenever the room or the person changes (the
  // session shows a sign-in as the same person again): the messages, the words
  // being typed and the error all start empty in that same draw, so nothing of
  // one room or one person is ever shown in another's.
  return <Room key={`${session} ${who} ${room}`} room={room} who={who} session={session} />;
}

/** One room, for one person. Both stay the same for as long as it is on screen. */
function Room({ room, who, session }: { room: string; who: string | undefined; session: number }) {
  const t = useTheme();
  const router = useRouter();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [off, setOff] = useState(false);
  const [owner, setOwner] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const reads = useRef(0);      // counts the first reads (Try again is one), so only the newest one's answers are used
  const cursor = useRef('');    // where the next ask for new messages starts
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asking = useRef(false); // an ask for new messages is on its way
  const loaded = useRef(false); // the first read came back, so there is a cursor to ask after
  const hides = useRef(0);      // counts Hide and Show taps, so an older answer does not undo one
  const seen = useRef<Seen>({ owner: false, hidden: [], gone: [] }); // the last answer's owner, hidden and gone ones
  // A read again (below) that has not answered yet: where it reads from, so the next
  // ask tries it again from there at least. Empty when none is owed.
  const again = useRef('');
  const onScreen = useRef<Message[] | null>(null); // what the last draw showed
  // Every message an answer or a tap here has called hidden, even one whose mark
  // went since (a full room drops its oldest, marks too): the owner's sign-out
  // takes them all off the screen at once.
  const secret = useRef(new Set<string>());
  const note = (ids: string[]) => { for (const id of ids) secret.current.add(id); };
  const front = useRef(AppState.currentState === 'active');
  const onTop = useRef(false);  // this room's screen is the one in front, not covered by another
  // False once this room is off the screen: an answer that comes after that is
  // for a room nobody looks at, and changes nothing, buzzes nothing and asks again never.
  const shown = useRef(false);
  const box = useRef<ComponentRef<typeof View>>(null);
  const log = useRef<ComponentRef<typeof ScrollView>>(null);
  const cover = useKeyboardCover(box);
  const toEnd = () => log.current?.scrollToEnd({ animated: true });
  useEffect(() => { if (cover > 0) toEnd(); }, [cover]);
  useEffect(() => { onScreen.current = messages; }, [messages]);

  const path = (after: string, from = '') => `/api/chat/list?room=${encodeURIComponent(room)}${after ? `&after=${encodeURIComponent(after)}` : ''}${from ? `&from=${encodeURIComponent(from)}` : ''}`;
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  const later = () => {
    stop();
    if (shown.current && front.current && onTop.current && !asking.current) timer.current = setTimeout(poll, EVERY_MS);
  };
  // What the owner has hidden: marked for the owner, gone for everyone else.
  const hiddenIn = (list: Message[], hidden: string[], mine: boolean) => {
    const set = new Set(hidden);
    return mine ? list.map((m) => (!!m.hidden === set.has(m.id) ? m : { ...m, hidden: set.has(m.id) })) : list.filter((m) => !set.has(m.id));
  };

  const load = async () => {
    const n = ++reads.current;
    stop();
    loaded.current = false;
    again.current = '';
    setError('');
    setMessages(null);
    try {
      const data = await api<Page>('GET', path(''), undefined, undefined, { session });
      if (!shown.current || n !== reads.current) return;
      setOff(false);
      cursor.current = data.cursor || '';
      loaded.current = true;
      seen.current = seenIn(data);
      note(seen.current.hidden);
      setOwner(!!data.owner);
      setMessages(data.messages);
      later();
    } catch (e) {
      // Refused because this person signed in or out: they are gone, nothing to say.
      if (!shown.current || n !== reads.current || sessionEnded(e)) return;
      // 404 is the server saying the flag is off: no chat, and not an error.
      if (e instanceof ApiError && e.status === 404) setOff(true);
      else setError((e as Error).message);
    }
  };

  // New messages since the cursor. A failure says nothing and moves nothing: the
  // next ask, a few seconds on, tries again from the same cursor.
  async function poll() {
    timer.current = null;
    if (!shown.current || !front.current || !onTop.current || asking.current || !loaded.current) return;
    const n = reads.current;
    const h = hides.current;
    asking.current = true;
    try {
      const data = await api<Page>('GET', path(cursor.current), undefined, undefined, { session });
      if (!shown.current || n !== reads.current) return;
      const mine = !!data.owner;
      const hidden = data.hidden || [];
      const was = seen.current;
      const still = new Set(hidden);
      note(hidden);
      // Who sees what changed: the owner's sign-in started or ended, or a message kept
      // from this reader is theirs to see again. Messages the cursor has passed may
      // now be due, or no longer be this reader's to see. A read again that failed
      // is tried again even if the change has since gone back.
      const first = seenIn(data);
      const back = due(was, first);
      if (again.current || was.owner !== mine || back.length) {
        // It reads from the oldest of: the oldest message on screen, any of those (one
        // can be older than all on screen), and a read again still owed. So the
        // screen keeps everything it showed, and gains what is due.
        const top = onScreen.current && onScreen.current[0];
        const starts = [again.current, top ? ageOf(top.id) : '', ...back.map(ageOf)].filter(Boolean);
        const from = starts.length ? starts.reduce((a, b) => (b < a ? b : a)) : FLOOR;
        again.current = from;
        // At once, even if the read below fails: what a blocked account wrote goes, for the
        // owner too; what is hidden from this reader now goes; and an owner who signed out
        // loses Hide, Show and what only the owner saw.
        if (was.owner && !mine) setOwner(false);
        const gone = new Set(first.gone);
        setMessages((prev) => prev && prev.filter((m) => !gone.has(m.id) && (mine || (!still.has(m.id) && !(was.owner && (m.hidden || secret.current.has(m.id)))))));
        // Out of sight since the first read went (the app went to the background, or
        // another screen came over this one): the read again stays owed, and goes when
        // the room is in front again.
        if (!front.current || !onTop.current) return;
        // The screen becomes that answer, under that answer's own owner and hidden
        // ones. Until it answers, the cursor and what was seen stay, so a failed read
        // is tried again on the next ask.
        const fresh = await api<Page>('GET', path('', from), undefined, undefined, { session });
        if (!shown.current || n !== reads.current) return;
        const owns = !!fresh.owner;
        const marks = fresh.hidden || [];
        // What this reader can see after the second read and could not before it, or
        // before the first. One older than `from` is not in this answer, so a read
        // again from it stays owed.
        const second = seenIn(fresh);
        const owed = [...due(was, second), ...due(first, second)].map(ageOf).filter((at) => at < from);
        again.current = owed.length ? owed.reduce((a, b) => (b < a ? b : a)) : '';
        note(marks);
        cursor.current = fresh.cursor || cursor.current;
        seen.current = second;
        setOwner(owns);
        setMessages((prev) => {
          const list = hiddenIn(fresh.messages, marks, owns);
          if (h === hides.current || !owns) return list;
          // A Hide or Show tapped meanwhile stays as tapped.
          const tapped = new Map((prev || []).map((m) => [m.id, !!m.hidden]));
          return list.map((m) => (tapped.has(m.id) && tapped.get(m.id) !== !!m.hidden ? { ...m, hidden: tapped.get(m.id) } : m));
        });
      } else {
        cursor.current = data.cursor || cursor.current;
        seen.current = first;
        setMessages((prev) => {
          const gone = new Set(first.gone); // written by someone the owner has blocked since: the owner's screen drops it too
          const all = merge(prev || [], data.messages).filter((m) => !gone.has(m.id));
          return h === hides.current ? hiddenIn(all, hidden, mine) : all;
        });
      }
    } catch (e) {
      if (!shown.current || n !== reads.current || sessionEnded(e)) return;
      if (e instanceof ApiError && e.status === 404) { setOff(true); return; }
    } finally {
      asking.current = false;
    }
    if (n === reads.current) later();
  }

  // Once per room (see the key above). Read once it is known who is here: which
  // messages are theirs depends on who asks. The asking pauses while the app is
  // in the background and starts again, at once, when it comes back.
  useEffect(() => {
    shown.current = true;
    if (who !== undefined) load();
    const watch = AppState.addEventListener('change', (state) => {
      front.current = state === 'active';
      if (!front.current) stop();
      else if (shown.current && onTop.current && !timer.current && !asking.current && loaded.current) poll();
    });
    return () => { shown.current = false; stop(); watch.remove(); };
  }, []);
  // The same when another screen covers this one and goes again: a room that stays
  // open under it asks nothing until it is in front again.
  useFocusEffect(useCallback(() => {
    onTop.current = true;
    if (shown.current && front.current && !timer.current && !asking.current && loaded.current) poll();
    return () => { onTop.current = false; stop(); };
  }, []));

  const send = async () => {
    const sent = draft;
    const text = sent.trim();
    if (busy) return;
    if (!text) { setError(words.write); return; }
    const n = reads.current;
    setError('');
    setBusy(true);
    try {
      const { message } = await api<{ message: Message }>('POST', '/api/chat/send', { room, text }, undefined, { session });
      if (!shown.current) return;
      // Not added to a room that was read again meanwhile.
      if (n === reads.current) setMessages((prev) => merge(prev || [], [message]));
      // Words typed while it was on its way stay.
      setDraft((now) => (now === sent ? '' : now));
      tap('success');
    } catch (e) {
      if (!shown.current || sessionEnded(e)) return;
      setError((e as Error).message);
      tap('error');
    } finally {
      if (shown.current) setBusy(false);
    }
  };

  // Hiding is the owner's, under the owner's own sign-in (server.js), so it is
  // not tied to the session of the person signed in to the app.
  const hide = async (m: Message) => {
    const n = reads.current;
    hides.current += 1;
    setError('');
    try {
      await api('POST', '/api/chat/hide', { id: m.id, hidden: !m.hidden });
      if (!m.hidden) note([m.id]);
      hides.current += 1;
      if (shown.current && n === reads.current) setMessages((prev) => prev && prev.map((x) => (x.id === m.id ? { ...x, hidden: !m.hidden } : x)));
    } catch (e) {
      if (!shown.current) return;
      setError((e as Error).message);
      tap('error');
    }
  };

  if (off) return null;
  const problem = !!error && <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{error}</Text>;
  if (messages === null) {
    if (!error) return <Skeleton rows={3} />;
    return (
      <View>
        {problem}
        <Button plain label={words.retry} onPress={load} />
      </View>
    );
  }
  const canSend = !busy && !!draft.trim();
  return (
    <View ref={box} style={{ flex: 1, paddingBottom: cover }}>
      <ScrollView
        ref={log}
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', gap: 8, paddingVertical: 12 }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={toEnd}
      >
        {!messages.length && (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 }}>
            <Ionicons name="chatbubbles-outline" size={28} color={t.accent} />
            <Text style={[txt.body, { color: t.muted, textAlign: 'center' }]}>{words.empty}</Text>
          </View>
        )}
        {messages.map((m) => (
          <View key={m.id} style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '86%', opacity: m.hidden ? 0.55 : 1 }}>
            {!m.mine && <Text style={[txt.small, { fontFamily: font.semi, color: t.muted, marginBottom: 2, marginStart: 6 }]}>{m.name}</Text>}
            <View style={[{ borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 }, m.mine ? { borderBottomEndRadius: 6, ...gradient(t) } : { borderBottomStartRadius: 6, backgroundColor: t.card, borderWidth: 1, borderColor: t.border }]}>
              <Text selectable style={[txt.body, { color: m.mine ? t.onAccent : t.text }]}>{m.text}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: m.mine ? 'flex-end' : 'flex-start', columnGap: 8, marginHorizontal: 6 }}>
              <Text style={[txt.small, { color: t.muted }]}>
                {when(m.at)}
                {m.hidden ? ` · ${words.hidden}` : ''}
              </Text>
              {owner && (
                <Pressable
                  onPress={() => hide(m)}
                  accessibilityRole="button"
                  accessibilityLabel={m.hidden ? words.show : words.hide}
                  style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
                >
                  <Text style={[txt.small, { fontFamily: font.semi, color: t.accent }]}>{m.hidden ? words.show : words.hide}</Text>
                </Pressable>
              )}
            </View>
          </View>
        ))}
      </ScrollView>
      {problem}
      {who ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingBottom: 10 }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={words.box}
            accessibilityLabel={words.box}
            placeholderTextColor={t.muted}
            multiline
            maxLength={MAX_TEXT}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyPress={(e) => {
              // With a real keyboard Enter sends and Shift+Enter starts a new line.
              if (e.nativeEvent.key !== 'Enter' || (e.nativeEvent as { shiftKey?: boolean }).shiftKey || coarse()) return;
              e.preventDefault();
              send();
            }}
            style={[{ flex: 1, minHeight: 44, maxHeight: 132, backgroundColor: t.card, color: t.text, borderRadius: 22, borderWidth: 1, borderColor: focused ? t.accent : t.border, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, fontFamily: font.body, fontSize: 16, lineHeight: 22 }, focused && Platform.OS === 'web' && { outlineStyle: 'solid', outlineWidth: 2, outlineColor: t.accent, outlineOffset: 2 }]}
          />
          <Pressable
            onPress={canSend ? () => { tap(); send(); } : undefined}
            accessibilityRole="button"
            accessibilityLabel={words.send}
            accessibilityState={{ disabled: !canSend, busy }}
            style={({ pressed }) => [{ height: 44, aspectRatio: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: !canSend ? 0.4 : pressed ? 0.6 : 1 }, gradient(t)]}
          >
            <Ionicons name="arrow-up" size={22} color={t.onAccent} />
          </Pressable>
        </View>
      ) : (
        <View style={{ paddingBottom: 10 }}>
          <Button label={words.signIn} onPress={() => router.push('/login')} />
        </View>
      )}
    </View>
  );
}
