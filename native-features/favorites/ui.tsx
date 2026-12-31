// favorites, the app side: a heart on anything, kept for each person.
// (Server side and what is saved: native-features/favorites/server.js.)
//
// Import this file only when "favorites" is on in native-features/flags.json.
//
//   import { FavoriteButton, useFavorites } from '@/native-features/favorites/ui';
//   <Row label={recipe.name} right={<FavoriteButton id={`recipe-${recipe.id}`} />} />
//   const { ids, isOn, toggle, error } = useFavorites();   // a "Saved" tab lists `ids`
//
// An id is any name the app gives a thing, up to 200 characters. A signed-in
// person's favorites follow their account (500 of them); anyone else's stay with this device
// (4 KB: about 100 ids as long as a UUID, or 200 short names). Past that the oldest goes.
// Every heart and every useFavorites() on every screen share one list, read
// once. `toggle` is for the person the screen was drawn for: kept and called
// after a sign-out or another sign-in, it does nothing. `error` is the last
// thing that went wrong, in words, for the screen's usual error line:
//   {!!error && <Text style={[txt.small, { color: t.danger }]}>{error}</Text>}
//
// The words below are English. Write them in the app's language.
import Ionicons from '@expo/vector-icons/Ionicons';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable } from 'react-native';
import { tap } from '@/components/ui';
import { ApiError, api, sessionEnded, useAuth } from '@/lib/api';
import { useTheme } from '@/lib/theme';

// Every word this file puts in front of a person (a screen reader says them).
const words = {
  save: 'Save to favorites',
  remove: 'Remove from favorites',
};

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
/** This device's random key: what a list is kept under while nobody is signed in.
 *  Made once and kept where lib/api.ts keeps the session token. */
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
      // Storage is closed (a private window): the list lasts for this visit.
    }
    return fresh;
  })());
}

async function call(s: number, method: 'GET' | 'POST', path: string, body?: unknown): Promise<string[]> {
  // The device key is fetched first, so nothing is waited for between the session
  // check and the sending in lib/api.ts: a call for a person who signed in or
  // out meanwhile is refused there, and never goes out under the next sign-in.
  const key = await deviceKey();
  const data = await api<{ ids?: unknown }>(method, path, body, { 'X-VK-Device': key }, { session: s });
  const ids = data ? data.ids : null;
  return Array.isArray(ids) ? ids.map(String) : [];
}

// The server answers 404 when the flag is off and this file is still imported:
// then there are no favorites, and that is not an error.
const flagOff = (e: unknown) => e instanceof ApiError && e.status === 404;

// One list for the whole app, so two hearts for the same thing never disagree.
// `whose` and `session` say who it was read for: a screen drawn for anyone else
// is given none of it (useShared).
type Shared = { ids: string[]; whose: string | undefined; session: number | undefined; off: boolean; error: string };
let shared: Shared = { ids: [], whose: undefined, session: undefined, off: false, error: '' };
const listeners = new Set<(s: Shared) => void>();
function show(next: Partial<Shared>) {
  shared = { ...shared, ...next };
  for (const l of listeners) l(shared);
}
const withId = (ids: string[], id: string, on: boolean) => (on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id));
const NONE: string[] = [];

let here: string | undefined; // who is here: a user id, '' when nobody is signed in, undefined until useAuth() knows
let at: number | undefined;   // the session `here` is signed in under (useAuth() gives the two together)
let asked = false;            // the list of whoever is here was asked for, and the asking did not fail
let asks = 0;                 // counts the reads, in the order they were made
let applied = 0;              // reads up to this one are older than what is shown

// What is shown is the list as the server last gave it, with the taps it has
// not answered yet on top: a heart flips at once, and whichever answer comes
// next, the taps still waiting stay as tapped.
type Flip = { key: string; on: boolean };
let base: string[] = [];
let waiting: Flip[] = [];
const drawn = () => waiting.reduce((ids, w) => withId(ids, w.key, w.on), base);
// Saves go one at a time, in the order of the taps. Two sent together can be
// saved in either order, and then nobody can tell which answer is the newer list.
let saves: Promise<void> = Promise.resolve();

async function load(s: number) {
  const n = ++asks;
  asked = true;
  try {
    const ids = await call(s, 'GET', '/api/favorites/list');
    // Not another session's list, and not one read before a save that has answered since.
    if (s !== at || n <= applied) return;
    applied = n;
    base = ids;
    show({ ids: drawn(), off: false, error: '' });
  } catch (e) {
    // Refused because this person signed in or out: they are gone, nothing to say.
    if (sessionEnded(e) || s !== at) return;
    if (flagOff(e)) return turnOff();
    asked = false; // asked again the next time a heart comes on screen
    show({ error: (e as Error).message });
  }
}

function turnOff() {
  base = [];
  waiting = [];
  show({ ids: [], off: true, error: '' });
}

/** A screen was drawn for this person, signed in under this session. */
function arrive(who: string, session: number) {
  if (who !== here || session !== at) {
    // Someone else is here now, or the same person signed out and back in: the
    // hearts kept go at once, before the answer, and so do the taps still waiting.
    here = who;
    at = session;
    asked = false;
    base = [];
    waiting = [];
    saves = Promise.resolve();
    show({ ids: [], whose: who, session, error: '' });
  }
  if (!asked) load(session);
}

async function save(s: number, mine: Flip) {
  try {
    const ids = await call(s, 'POST', '/api/favorites/toggle', { id: mine.key, on: mine.on });
    if (s !== at) return;
    base = ids;
    applied = asks; // a read asked before this answer may be from before the save
  } catch (e) {
    // Refused because this person signed in or out: no sentence and no buzz.
    if (sessionEnded(e) || s !== at) return;
    if (flagOff(e)) return turnOff();
    show({ error: (e as Error).message });
    tap('error');
  } finally {
    if (s === at) {
      // Answered: the tap no longer waits. A failed one falls back to what the server last gave.
      waiting = waiting.filter((w) => w !== mine);
      show({ ids: drawn() });
    }
  }
}

/** Flip one heart, for the person signed in under session `s`. */
function toggle(s: number, id: string): Promise<void> {
  const key = String(id);
  // Until it is known who is here there is no list to change, and a session that
  // is no longer the one here is a person who is gone: the tap is let go.
  if (here === undefined || shared.off || s !== at) return Promise.resolve();
  const mine = { key, on: !shared.ids.includes(key) };
  waiting.push(mine);
  show({ ids: drawn(), error: '' });
  tap();
  return (saves = saves.then(() => save(s, mine)));
}

/** The list as the person on this screen may see it, and their way to change it. */
function useShared() {
  // The person and their session come from one answer of useAuth(), so the two belong together.
  const { user, session } = useAuth();
  const [now, setNow] = useState(shared);
  useEffect(() => {
    listeners.add(setNow);
    setNow(shared);
    return () => { listeners.delete(setNow); };
  }, []);
  // A sign-in or sign-out changes whose list this is.
  const who = user === undefined ? undefined : user ? user.id : '';
  // So does a sign-in as the same person again, which only the session shows.
  useEffect(() => { if (who !== undefined) arrive(who, session); }, [who, session]);
  // arrive() runs after the screen is drawn. Until it has, what is kept is the
  // last person's, and none of it is given out.
  const mine = now.whose === who && now.session === session;
  // A tap belongs to the session this screen was drawn under.
  const flip = useCallback((id: string) => toggle(session, id), [session]);
  return { ids: mine ? now.ids : NONE, off: now.off, error: mine ? now.error : '', toggle: flip };
}

/** This person's saved ids (oldest first), whether one is saved, and the way to
 *  save or drop one. Empty when the "favorites" flag is off. */
export function useFavorites() {
  const { ids, toggle, error } = useShared();
  return { ids, isOn: (id: string) => ids.includes(String(id)), toggle, error };
}

/** A heart for one thing: filled when this person saved it, and a tap flips it.
 *  Draws nothing when the "favorites" flag is off. */
export function FavoriteButton({ id, size = 24 }: { id: string; size?: number }) {
  const t = useTheme();
  const { ids, off, toggle } = useShared();
  if (off) return null;
  const on = ids.includes(String(id));
  return (
    <Pressable
      onPress={() => toggle(id)}
      accessibilityRole="button"
      accessibilityLabel={on ? words.remove : words.save}
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
    >
      <Ionicons name={on ? 'heart' : 'heart-outline'} size={size} color={on ? t.accent : t.muted} />
    </Pressable>
  );
}
