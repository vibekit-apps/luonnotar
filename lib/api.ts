// Talk to this app's own server (server.js) from the phone and from the web.
//
//   import { api } from '@/lib/api';
//   const items = await api<Item[]>('GET', '/api/items');
//   await api('POST', '/api/items', { text: 'Milk' });
//
// Who is signed in: const { user, signIn, signOut } = useAuth();  (below; the
// sign-in screen is app/login.tsx)
//
// Videos and photos people pick (expo-image-picker) go up as files, never as
// JSON or base64, and come back as a url to keep on your record:
//   const { url } = await uploadFile(asset);          // asset from the picker
//   <VideoView player={useVideoPlayer(fileUrl(url))} />  // expo-video
//
// Why this exists instead of bare fetch(): the app's server SLEEPS when nobody
// has used it for a while, and waking it takes up to a minute. While it wakes,
// the platform answers for it with `503 {"placeholder":"waking","retryAfter":5}`.
// That answer means the request never reached the app, so it is always safe to
// send again, and api() does, for up to a minute. Meanwhile the app's frame
// (app/_layout.tsx) covers the screen with components/WakingScreen.tsx, using
// the words the platform sent, and takes it away the moment the server
// answers; screens do nothing. A network error is different: a write may have
// landed before the connection dropped, so a write is not repeated and the
// error says to try again.
//
// The session token (from /api/auth/login or /signup) is kept in the phone's
// secure storage (localStorage on the web) and sent on every call. It is
// cleared only by signing out. A 401 from THIS app's server (never a sleeping
// one) asks again who the saved token belongs to and leaves it saved: another
// tab may have saved a newer sign-in meanwhile, and the server reads a dead
// token as nobody signed in.
import Constants from 'expo-constants';
import { MAX_EDGE, shrinkPhoto } from './shrink-photo';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

/** The app's server. On a phone it is the address Expo Go opened the app from
 *  (the platform puts it in the config it serves); on the web, this page's own. */
export const API_ORIGIN =
  Platform.OS === 'web' ? '' : String((Constants.expoConfig?.extra as { apiOrigin?: string } | undefined)?.apiOrigin || '');

const TOKEN_KEY = 'session';

export async function getToken(): Promise<string | null> {
  await tokenWrites; // a read never sees a token a pending write is about to replace
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(TOKEN_KEY) ?? null;
  return SecureStore.getItemAsync(TOKEN_KEY);
}

// Bumped whenever the session changes, so a slow answer about the old one
// (a profile lookup, a 401, a sign-out) is dropped instead of undoing a newer
// sign-in. Token writes run one after another for the same reason.
let sessionEpoch = 0;
let tokenWrites: Promise<unknown> = Promise.resolve();
// The token the current session belongs to (undefined: not known yet). On the
// web another tab can replace the saved token, so a write bound to a session is
// sent only while the saved token is still this one.
let sessionToken: string | null | undefined;
// The session's token once the server has turned it down: its session has ended
// for that, and a second refusal of it ends nothing more.
let refusedToken: string | null = null;
// Every token a call was refused with (401), until the server names its person
// again, and the newest lookup there was by then. The call may have been refused
// for something else, but meanwhile nothing leaves the app under that token. It
// is a list: a late refusal of one token says nothing about another tab's.
const doubts = new Map<string, number>();
// Every lookup of who the saved token is has a number, as answers can come in
// another order: one is not heard any more after the answer to a later one, and
// one that was on its way when a token came in doubt does not end that doubt.
let lookups = 0;
let heardLookup = 0;

export function setToken(token: string | null): Promise<void> {
  sessionEpoch++;
  sessionToken = token;
  refusedToken = null;
  if (token) doubts.delete(token); // the server gave it just now
  if (!token) setAuthUser(null);
  const write = async () => {
    if (Platform.OS === 'web') {
      if (token) globalThis.localStorage?.setItem(TOKEN_KEY, token);
      else globalThis.localStorage?.removeItem(TOKEN_KEY);
    } else if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
  };
  const done = tokenWrites.then(write, write);
  tokenWrites = done.catch(() => {});
  return done;
}

export class ApiError extends Error {
  // retryAfter: the seconds the server said to wait (its Retry-After), or 0.
  constructor(message: string, public status: number, public retryAfter = 0) {
    super(message);
  }
}

const WAKE_BUDGET_MS = 60_000;

/** What the platform says while the app's server is not up yet: its sentence,
 *  and (while it wakes) the offer to keep it always on. The words come from
 *  the platform, the same ones its web waking page shows. */
export type WakingState = {
  message: string;
  upsell: { text: string; label: string; url: string } | null;
} | null;

let current: WakingState = null;
const listeners = new Set<(w: WakingState) => void>();
function setWaking(next: WakingState) {
  current = next;
  for (const l of listeners) l(next);
}

/** Non-null while api() is waiting for the app's server to come up. */
export function useWakingState(): WakingState {
  const [state, set] = useState<WakingState>(current);
  useEffect(() => {
    listeners.add(set);
    set(current);
    return () => { listeners.delete(set); };
  }, []);
  return state;
}

/** True while api() is waiting for the app's server to come up. */
export function useWaking(): boolean {
  return useWakingState() !== null;
}

export type AuthUser = { id: string; email: string; name: string | null };

/** Who is signed in (undefined: not known yet) and the session they were
 *  published under. The two change together, so a screen never holds a new
 *  person with an old session or the other way round. */
export type AuthState = { user: AuthUser | null | undefined; session: number };

// Shared by every screen that asks. `session` is the session number at the
// moment the user was published, never a newer one: while a sign-in is still
// saving its token the old person stays published with the old number.
let authState: AuthState = { user: undefined, session: 0 };
let authAsked = false;
let signingOut = false;
const authListeners = new Set<(a: AuthState) => void>();
function setAuthUser(u: AuthUser | null | undefined) {
  authState = { user: u, session: sessionEpoch };
  for (const l of authListeners) l(authState);
}
// Publishes the person the server said `token` is. A token other than the
// session's own (another tab signed in or out) starts a new session, so a write
// kept from the old one is refused. So does the end of one: the server turned
// its token down (`refused`), also when nobody was shown under it, as a lookup
// with no answer leaves it: what was loaded in it was that person's.
// `lookup`: the number of the one that said so.
function publish(u: AuthUser | null, token: string | null, refused = false, lookup = 0) {
  if (token !== sessionToken || (refused && token !== refusedToken)) {
    sessionEpoch++;
    sessionToken = token;
  }
  // Turned down it stays so until the server names its person: a lookup with no answer says nothing about it.
  if (refused) refusedToken = token;
  else if (u || token !== refusedToken) refusedToken = null;
  if (u && token && lookup > (doubts.get(token) ?? 0)) doubts.delete(token);
  setAuthUser(u);
}

// Who the saved token belongs to, asked with that same token, so the person
// and the token always match.
// A token the server turns down (401) belongs to nobody.
async function whoIs(): Promise<{ user: AuthUser | null; token: string | null; refused?: boolean }> {
  const token = await getToken();
  if (!token) return { user: null, token };
  try {
    const r = await send<{ user: AuthUser }>('GET', '/api/auth/me', undefined, undefined, undefined, token);
    return { user: r.user, token };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return { user: null, token, refused: true };
    throw e;
  }
}

// Keeps that a call sent with `token` was refused. False for one that was turned down already: that is no news.
function inDoubt(token: string | null): boolean {
  if (!token || token === refusedToken) return false;
  doubts.set(token, lookups);
  return true;
}

// Publishes what a lookup that is asked now will say.
function hear() {
  const epoch = sessionEpoch;
  const lookup = ++lookups;
  return ({ user, token, refused }: Awaited<ReturnType<typeof whoIs>>) => {
    if (epoch !== sessionEpoch || lookup < heardLookup) { // the person signed in or out meanwhile, or a later one was answered
      if (refused && inDoubt(token) && token === sessionToken) askWho();
      return;
    }
    heardLookup = lookup;
    publish(user, token, refused, lookup);
    if (user && token && doubts.has(token) && lookup === lookups) askWho(); // in doubt since this was asked, and nothing was asked after that
  };
}

// Asks the server who the saved token belongs to, and publishes that person
// (not if they signed in or out meanwhile).
// With no answer (the server is down; a 401 is an answer, whoIs() gives it)
// nobody is published and it is asked again next time. A person who is shown
// stays: they go only when their session ends. The session is still
// the saved token's, so a call bound to it is sent with that token, and the
// person the next answer names is published under the same session.
function askWho() {
  const epoch = sessionEpoch;
  whoIs()
    .then(hear(), async () => {
      let token: string | null | undefined;
      try { token = await getToken(); } catch { /* the saved token cannot be read either */ }
      if (epoch !== sessionEpoch) return; // the person signed in or out meanwhile
      authAsked = false;
      if (authState.user && (token === undefined || token === sessionToken)) return;
      if (token === undefined) setAuthUser(null); else publish(null, token);
    });
}

// The session this tab published ends (a write bound to it is refused, and so
// is a late answer to one), and the server is asked who the saved token
// belongs to: its person, or nobody.
function recheck() {
  sessionEpoch++;
  sessionToken = undefined;
  setAuthUser(undefined);
  askWho();
}

// Another tab signed in or out.
if (Platform.OS === 'web' && typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('storage', (e: StorageEvent) => {
    if (e.key !== TOKEN_KEY && e.key !== null) return; // null: all of storage was cleared
    recheck();
  });
}

/** Who is signed in, and how to sign in, up and out (the /api/auth/* routes in
 *  server.js; the screen is app/login.tsx). `user` is undefined while it is
 *  being checked, null when nobody is signed in.
 *
 *    const { user, signOut } = useAuth();
 *    if (user === null) router.push('/login');
 *
 *  `reload()` asks the server again, after something changes the user's name
 *  (the Account tab's profile save does).
 *
 *  `session` is the session `user` belongs to. A write made for this user
 *  passes it, and is not sent if they signed in or out since:
 *
 *    const { user, session } = useAuth();
 *    await api('POST', '/api/likes', { id }, undefined, { session });
 */
export function useAuth() {
  const [state, set] = useState(authState);
  useEffect(() => {
    authListeners.add(set);
    set(authState);
    if (!authAsked) {
      authAsked = true;
      askWho();
    }
    return () => { authListeners.delete(set); };
  }, []);

  const enter = async (path: string, body: object) => {
    const r = await api<{ token: string; user: AuthUser }>('POST', path, body);
    const saved = setToken(r.token);
    const epoch = sessionEpoch;
    try {
      await saved;
    } catch (e) {
      // The new token was not saved, and a sign-in that overlapped this one
      // may have saved its own: who the saved token belongs to is asked again,
      // and nobody is published (no write bound to anyone is sent) until then.
      if (epoch === sessionEpoch) {
        setAuthUser(undefined);
        askWho();
      }
      throw e;
    }
    if (epoch === sessionEpoch) setAuthUser(r.user); // not if they signed out meanwhile
  };
  return {
    user: state.user,
    session: state.session,
    reload: () => whoIs().then(hear()),
    signIn: (email: string, password: string) => enter('/api/auth/login', { email, password }),
    signUp: (email: string, password: string, name?: string) => enter('/api/auth/signup', { email, password, name }),
    signOut: async () => {
      if (signingOut) return;
      signingOut = true;
      const epoch = sessionEpoch;
      try {
        try { await api('POST', '/api/auth/logout'); } catch { /* the token goes either way */ }
        if (epoch === sessionEpoch) await setToken(null); // not if they signed in again meanwhile
      } finally {
        signingOut = false;
      }
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Options for api(). `session`: the session (from useAuth()) the request is
 *  for; it is not sent, and throws ApiError with status 0, if the person signed
 *  in or out since. */
export type ApiOptions = { session?: number };

/** A JSON request to this app's server. Resolves with the parsed body;
 *  throws ApiError with a message fit to show the user. `headers` are sent
 *  too, but never in place of the ones api() sets itself (Authorization...). */
export function api<T = unknown>(method: Method, path: string, body?: unknown, headers?: Record<string, string>, options?: ApiOptions): Promise<T> {
  return send<T>(method, path, body === undefined ? undefined : { data: JSON.stringify(body), type: 'application/json' }, headers, options?.session);
}

export type UploadedFile = { id: string; url: string; type: string; size: number };

const TYPE_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};
const endingOf = (uri: string) => (/\.([a-z0-9]+)(?:\?|#|$)/i.exec(uri)?.[1] || '').toLowerCase();

/** A picked file's bytes (a file:, blob: or data: uri). */
async function readPicked(from: string): Promise<Blob> {
  try {
    return await (await fetch(from)).blob();
  } catch {
    throw new ApiError('Could not read that file. Pick it again.', 0);
  }
}

/** Upload a video or photo the person picked (an expo-image-picker asset, or
 *  any { uri }). Up to 45 MB: pick videos with videoMaxDuration (about 60 s)
 *  and videoQuality so they fit. Resolves with { url } to store on a record.
 *  A photo goes up as shrinkPhoto makes it, a JPEG at most 1568 px long (a
 *  PNG or WebP as it is): an iPhone original is HEIC, which the server
 *  refuses and most browsers cannot show, and at 3-12 MB it can drop on a
 *  phone connection. */
export async function uploadFile(file: { uri: string; mimeType?: string | null; type?: string | null; width?: number; height?: number }): Promise<UploadedFile> {
  const ext = endingOf(file.uri);
  let type = (file.mimeType || TYPE_BY_EXT[ext] || '').toLowerCase();
  let uri = file.uri;
  let made = '';
  let data: Blob | null = null;
  const photo = file.type === 'image' || type.startsWith('image/') || /^(heic|heif)$/.test(ext);
  // The picker's mimeType is optional: with neither it nor a known extension,
  // the file's own type decides.
  if (photo && !type) {
    data = await readPicked(uri);
    type = (data.type || '').toLowerCase();
  }
  // PNG and WebP go as they are: the server takes them, and a JPEG would lose
  // their transparency. A JPEG PhotoField or shrinkPhoto already made (within
  // MAX_EDGE) goes as it is too. Any other photo (HEIC, which the server
  // refuses, or a big original) is shrunk to a JPEG first.
  const small = type === 'image/jpeg' && !!file.width && !!file.height && Math.max(file.width, file.height) <= MAX_EDGE;
  if (photo && type !== 'image/png' && type !== 'image/webp' && !small) {
    try {
      ({ uri } = await shrinkPhoto(file));
    } catch (e) {
      throw new ApiError((e as Error)?.message || 'Could not read that file. Pick it again.', 0);
    }
    made = uri;
    type = 'image/jpeg';
    data = null;
  }
  if (!data) {
    try {
      data = await readPicked(uri);
    } finally {
      // On the web the shrunk copy is a blob: URL that holds its bytes until revoked.
      if (made.startsWith('blob:')) URL.revokeObjectURL(made);
    }
  }
  return send<UploadedFile>('POST', '/api/files', { data, type: type || data.type });
}

/** POST a file the person picked (an expo-image-picker asset, or any { uri }) as
 *  the whole body, never JSON, to a route that takes the file itself. Its
 *  Content-Type is the picker's mimeType, else the one its ending names, else the
 *  file's own. `headers` and `options` are api()'s. Sent as picked: a photo is
 *  not shrunk (uploadFile does that). Resolves with the parsed answer. */
export async function sendFile<T = unknown>(path: string, file: { uri: string; mimeType?: string | null }, headers?: Record<string, string>, options?: ApiOptions): Promise<T> {
  const data = await readPicked(file.uri);
  const type = (file.mimeType || TYPE_BY_EXT[endingOf(file.uri)] || data.type || 'application/octet-stream').toLowerCase();
  return send<T>('POST', path, { data, type }, headers, options?.session);
}

/** The full address of an uploaded file's url, for a player or <Image>. */
export function fileUrl(url: string): string {
  return /^https?:/.test(url) ? url : API_ORIGIN + url;
}

// A call bound to useAuth()'s `session` is refused once that person signed in
// or out: before it is sent, and when its answer comes back. Before it is sent
// it is refused too when the saved token is no longer that session's (another
// tab signed in or out, and this tab has not heard yet).
const SESSION_ENDED = 'You signed in or out meanwhile. Try again.';
const ended = (session?: number) => session !== undefined && session !== sessionEpoch;
const notTheirs = (session: number | undefined, token: string | null) => session !== undefined && token !== sessionToken;
/** Is `session` (from useAuth()) still the person signed in here? For what leaves
 *  the app by another way than api(), such as a file: ask right before it goes.
 *  Not while the server has yet to say whether it still takes the saved token. */
export async function sessionHolds(session: number): Promise<boolean> {
  const token = await getToken();
  if (ended(session) || notTheirs(session, token)) return false;
  if (!token || !doubts.has(token)) return true;
  askWho(); // it may have had no answer the last time
  return false;
}

/** True for the error a bound call ends with when its person signed in or out:
 *  nothing to show for it, they are gone. (A write that could not reach the
 *  server is status 0 too, and that one is shown.) */
export function sessionEnded(e: unknown): boolean {
  return e instanceof ApiError && e.status === 0 && e.message === SESSION_ENDED;
}

// What these refuse is the password that was typed, never the saved token.
const SIGN_IN = /^\/api\/auth\/(login|signup)$/;

// `as`: the token to send, in place of the saved one (whoIs() asks about the one it read).
async function send<T>(method: Method, path: string, body?: { data: string | Blob; type: string }, extra?: Record<string, string>, session?: number, as?: string): Promise<T> {
  const deadline = Date.now() + WAKE_BUDGET_MS;
  const epoch = sessionEpoch;
  const token = as ?? await getToken();
  let shown: WakingState = null; // the waking screen this request put up, if it did
  // A refusal takes down only its own waking screen: another request may still be waiting.
  const refuse = () => {
    if (shown && current === shown) setWaking(null);
    return new ApiError(SESSION_ENDED, 0);
  };
  for (let attempt = 0; ; attempt++) {
    // Checked after the token is read and before every try, so the token sent
    // is the one that session saved.
    if (ended(session) || notTheirs(session, token)) throw refuse();
    let res: Response | null = null;
    try {
      res = await fetch(API_ORIGIN + path, {
        method,
        headers: {
          ...extra,
          // Asking for JSON is what makes the platform answer a sleeping
          // app with JSON too, instead of its HTML "Waking up" page.
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': body.type }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body?.data,
      });
    } catch {
      res = null;
    }
    const data: any = res ? await res.json().catch(() => null) : null;
    const answered = !!res && !(data && typeof data.placeholder === 'string'); // by the app itself, not by the platform for it
    // Asked before a 401 ends the session below: the call that was refused in it still gets the server's own words.
    const over = ended(session);
    // A 401 while someone is shown signed in: who the saved token belongs to is
    // asked again, and the token stays (see the top of this file). Only the
    // session this request began under, so a slow 401 never ends a newer
    // sign-in; not for whoIs()'s own lookup (`as`), whose 401 is its answer.
    // While nobody is known to be signed in, as a lookup with no answer leaves
    // it, the same is asked with nothing ended meanwhile: this 401 may be about
    // something else, as a wrong password at the sign-in. So it is for a call
    // that began before the person shown was, with the very token that is theirs.
    // Not again for a token that was turned down already. Whenever the call
    // began, and also when its own session has ended, a 401 leaves the token it
    // was sent with in doubt (`doubts`) until then.
    if (answered && res?.status === 401 && as === undefined) {
      const news = SIGN_IN.test(path) ? !!token && token !== refusedToken : inDoubt(token);
      if (authState.user && epoch === sessionEpoch) recheck();
      else if (news && token === sessionToken) askWho(); // while that is not known it is being asked
    }
    // And after the answer, or the lack of one: what comes back after that
    // person signed in or out is not handed to a screen that now shows someone else.
    if (over) throw refuse();

    let wait: number;
    if (res) {
      if (answered) {
        setWaking(null);
        if (!res.ok) throw new ApiError((data && (data.error || data.message)) || `Request failed (${res.status})`, res.status, Number(res.headers.get('Retry-After')) || 0);
        return data as T;
      }
      // The platform answered for the app. Only waking, deploying and
      // restarting come with retryAfter; anything else will not fix itself.
      if (!data.retryAfter) {
        setWaking(null);
        throw new ApiError(data.error || 'This app is not available right now.', res.status);
      }
      wait = data.retryAfter * 1000;
      const u = data.upsell;
      shown = {
        message: String(data.error || 'Starting up…'),
        upsell: u && u.text && u.label && u.url ? { text: String(u.text), label: String(u.label), url: String(u.url) } : null,
      };
      setWaking(shown);
    } else {
      if (method !== 'GET') {
        setWaking(null);
        throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
      }
      // No answer at all (offline, or a connection that dropped): retried
      // quietly; the full-screen state is only for the platform saying so.
      wait = Math.min(1000 * 2 ** attempt, 5000);
    }
    if (Date.now() + wait > deadline) {
      setWaking(null);
      throw new ApiError('The server is taking a while to wake up. Try again in a moment.', 503);
    }
    await sleep(wait);
  }
}
