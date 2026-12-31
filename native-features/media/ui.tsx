// media, the app side: people add audio and video and play it again from a library.
// (Server side, who may add, the limits and what is saved: native-features/media/server.js.
// Its top lines are the ones to change for an app.)
//
// Import this file only when "media" is on in native-features/flags.json.
//
//   import { Media, MediaAdd, MediaList } from '@/native-features/media/ui';
//   <Screen title="Library" scroll><Media /></Screen>   // both below, one under the other
//   <MediaAdd />    // Add a video (from the phone's library) and Paste a link (audio, or anything longer)
//   <MediaList />   // what this person may play, newest first: a tap plays one, ⋯ renames or deletes it
//
// They are as tall as what they hold, so they belong in a Screen with `scroll`.
// A video from the phone's library goes up to 45 MB (server.js's MAX_BYTES).
// Audio, and anything longer, comes in as a link to the file itself (a page such
// as YouTube is refused: it holds a player, not a file). On the web a tap plays
// it in the page, with skips and a speed that is remembered; on a phone it opens
// in the phone's own player. What the owner adds, everyone sees; everyone else
// sees their own too. The owner signs in on the web version only, and there sees
// and may rename or delete everything. A signed-in person's items follow their
// account; with no accounts in the app, they stay with this device. MediaAdd
// draws nothing for a person who may not add, and asks to sign in where that
// would let them. Nothing is drawn while the "media" flag is off.
//
// The words below are English. Write them in the app's language, and the
// sentences server.js answers with too (they are shown as they come).
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, Text, View } from 'react-native';
import { Button, Card, Empty, Field, Skeleton, balance, font, tap, txt } from '@/components/ui';
import { ApiError, api, fileUrl, sendFile, sessionEnded, useAuth } from '@/lib/api';
import { useTheme } from '@/lib/theme';

// Every word this file puts in front of a person. {n} and {title} are filled in.
const words = {
  addVideo: 'Add a video',
  sending: 'Sending it. A long video can take a minute.',
  paste: 'Paste a link',
  link: 'Link to an audio or video file',
  name: 'Name (optional)',
  add: 'Add',
  cancel: 'Cancel',
  signIn: 'Sign in to add audio or video.',
  tooLarge: 'Too large: the limit is 45 MB. Try a shorter video, or paste a link to it instead.',
  empty: 'Nothing here yet.',
  emptyAdd: 'Add a video or paste a link, and it shows here.',
  ownerShared: 'Shared with everyone',
  ownerOthers: 'Added by others',
  shared: 'For everyone',
  yours: 'Yours',
  audio: 'Audio',
  video: 'Video',
  linked: 'Link',
  mb: '{n} MB',
  kb: '{n} KB',
  play: 'Play {title}',
  more: 'Rename or delete {title}',
  title: 'Name',
  save: 'Save',
  delete: 'Delete',
  sure: 'Tap again to delete',
  noPlay: 'This cannot play here. Try another file, or a direct link to one.',
  speed: 'Playback speed, {n} times',
  back: 'Back 15 seconds',
  forward: 'Forward 30 seconds',
  close: 'Close the player',
  retry: 'Try again',
};

type Item = { id: string; kind: string; src: string; title: string; size: number; at: string; mine: boolean; shared: boolean; link: boolean };
type Library = { items: Item[]; add: string };

const MAX_BYTES = 45 * 1024 * 1024; // server.js's MAX_BYTES: change the two together, and words.tooLarge
// A link whose file ends like this is audio; any other is played as a video (a video player plays sound too).
const AUDIO = /\.(mp3|m4a|aac|wav|ogg|oga|opus|weba|flac)$/i;
const kindOf = (url: string) => {
  let where = url.trim();
  try { where = new URL(where).pathname; } catch { where = where.split(/[?#]/)[0]; }
  return AUDIO.test(where) ? 'audio' : 'video';
};

// The same device key favorites and booking keep: whose items are whose while nobody is signed in.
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
      // Storage is closed (a private window): what was added lasts for this visit.
    }
    return fresh;
  })());
}

/** A call as the person `session` was drawn for. The device key is fetched first, so
 *  nothing is waited for between lib/api.ts's session check and the sending. */
async function call<T>(session: number, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, extra?: Record<string, string>): Promise<T> {
  const key = await deviceKey();
  return api<T>(method, path, body, { ...extra, 'X-VK-Device': key }, { session });
}

// The server answers 404 when the flag is off and this file is still imported:
// then there is no library, and that is not an error.
const flagOff = (e: unknown) => e instanceof ApiError && e.status === 404;

// Is this the app's owner? Asked fresh each time the tab shows, since the owner can
// sign out in another tab. Only the web version holds the owner's sign-in, so it is asked there only.
const isOwner = () => api<{ owner?: boolean }>('GET', '/api/owner/me').then((me) => !!(me && me.owner), () => false);

/** Whether this person is the owner: always no off the web. On the web it is unknown (null)
 *  until asked, unknown again while the tab is hidden, and asked again each time it shows,
 *  since the owner can sign out in another tab, which this one does not hear. `turns` counts
 *  the times a fresh answer differed from the last one: each part is keyed on it, so whatever
 *  was open, typed or playing under the old answer goes with it. */
function useOwner(): { owner: boolean | null; turns: number } {
  const web = Platform.OS === 'web';
  const [owner, setOwner] = useState<boolean | null>(web ? null : false);
  const [turns, setTurns] = useState(0);
  const known = useRef<boolean | null>(null);
  const asks = useRef(0);
  useEffect(() => {
    if (!web) return;
    const ask = () => {
      const n = ++asks.current;
      isOwner().then((yes) => {
        if (n !== asks.current) return;
        if (known.current !== null && known.current !== yes) setTurns((x) => x + 1);
        known.current = yes;
        setOwner(yes);
      });
    };
    if (AppState.currentState === 'active') ask();
    const watch = AppState.addEventListener('change', (state) => {
      if (state === 'active') ask();
      else { asks.current += 1; setOwner(null); }
    });
    return () => { asks.current += 1; watch.remove(); };
  }, [web]);
  return { owner, turns };
}

// Anything added, renamed or deleted anywhere has every part read the library again.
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

// The person a part is drawn for, and the session they are signed in under. Each
// part is drawn again from scratch for each person, so nothing one person picked,
// typed or played is shown to the next.
function usePerson() {
  const { user, session } = useAuth();
  const who = user === undefined ? undefined : user ? user.id : '';
  return { session, key: `${session} ${who}` };
}

/** The library as the server shows it to this person: read again on each change, each
 *  time its screen comes back and, on the web, each time the tab shows. Only the newest
 *  read's answer is used. `stale` (web): the tab has been hidden since the last read sent
 *  while it showed, so the owner may have signed out, or an item gone, in another tab. */
function useLibrary(session: number) {
  const bumps = useChanges();
  const web = Platform.OS === 'web';
  const [library, setLibrary] = useState<Library | null>(null);
  const [stale, setStale] = useState(web && AppState.currentState !== 'active');
  const [off, setOff] = useState(false);
  const [error, setError] = useState('');
  const reads = useRef(0);
  const hides = useRef(0);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const read = useCallback(() => {
    const n = ++reads.current;
    // A read sent while the tab is hidden fills the list but never vouches for it.
    const since = !web || AppState.currentState === 'active' ? hides.current : -1;
    call<{ items?: unknown; add?: unknown }>(session, 'GET', '/api/media/list').then(
      (data) => {
        if (!live.current || n !== reads.current) return;
        setLibrary({ items: data && Array.isArray(data.items) ? (data.items as Item[]) : [], add: data && typeof data.add === 'string' ? data.add : 'no' });
        setError('');
        if (since === hides.current) setStale(false);
      },
      (e) => {
        if (!live.current || n !== reads.current || sessionEnded(e)) return;
        if (flagOff(e)) { setOff(true); return; }
        setError((e as Error).message);
      },
    );
  }, [session, bumps, web]); // bumps: read again after each change
  useFocusEffect(read);
  useEffect(() => {
    if (!web) return;
    const watch = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
      else { hides.current += 1; setStale(true); }
    });
    return () => watch.remove();
  }, [read, web]);
  return { library, stale, off, error, read };
}

/** A quiet round button. `hint` is what a screen reader says when the label is a sign. */
function Small({ label, hint, onPress, busy, strong }: { label: string; hint?: string; onPress: () => void; busy?: boolean; strong?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={busy ? undefined : () => { tap(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={hint || label}
      accessibilityState={{ busy: !!busy, disabled: !!busy }}
      style={({ pressed }) => ({ borderRadius: 999, borderWidth: 1, borderColor: strong ? t.accent : t.border, backgroundColor: strong ? t.accent : 'transparent', paddingHorizontal: 14, paddingVertical: 7, opacity: busy ? 0.5 : pressed ? 0.7 : 1 })}
    >
      <Text style={[txt.small, { fontFamily: font.semi, color: strong ? t.onAccent : t.text }]}>{label}</Text>
    </Pressable>
  );
}

/** Add a video from the phone's library, or paste a link. Draws nothing for a person who may not add. */
export function MediaAdd() {
  const p = usePerson();
  const { owner, turns } = useOwner();
  return <Add key={`${p.key}:${turns}`} session={p.session} owner={owner} />;
}

function Add({ session, owner }: { session: number; owner: boolean | null }) {
  const t = useTheme();
  const { library, stale, off } = useLibrary(session);
  const [sending, setSending] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  // Only the newest press acts on what the picker gives back: the web picker can be
  // dismissed with no answer, so a press never waits for the one before it.
  const latest = useRef(0);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; latest.current += 1; }, []);
  // Each add says whether it started as the owner: one still waiting to be sent when the
  // owner signs in or out in another tab is refused, not saved to the other shelf.
  const as = { 'X-VK-As': owner ? 'owner' : 'person' };

  const pick = async () => {
    if (sending) return;
    const mine = ++latest.current;
    setError('');
    let asset: ImagePicker.ImagePickerAsset;
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] });
      if (mine !== latest.current || picked.canceled || !picked.assets?.length) return;
      asset = picked.assets[0];
    } catch (e) {
      if (mine === latest.current) setError((e as Error).message);
      return;
    }
    // Refused here before minutes go into sending it; the server refuses it too.
    if (asset.fileSize && asset.fileSize > MAX_BYTES) {
      tap('error');
      setError(words.tooLarge);
      return;
    }
    setSending(true);
    try {
      const key = await deviceKey();
      await sendFile('/api/media/file', asset, { ...as, 'X-VK-Device': key, 'X-VK-Name': encodeURIComponent(asset.fileName || '') }, { session });
      if (live.current) tap('success');
      changed();
    } catch (e) {
      if (live.current && !sessionEnded(e)) {
        tap('error');
        setError((e as Error).message);
      }
    }
    if (live.current) setSending(false);
  };

  const addLink = async () => {
    if (sending) return;
    setError('');
    setSending(true);
    try {
      await call(session, 'POST', '/api/media/link', { url: url.trim(), kind: kindOf(url), title: name }, as);
      if (live.current) {
        tap('success');
        setPasting(false);
        setUrl('');
        setName('');
      }
      changed();
    } catch (e) {
      if (live.current && !sessionEnded(e)) {
        tap('error');
        setError((e as Error).message);
      }
    }
    if (live.current) setSending(false);
  };

  // Hidden, never cleared, on the web while the tab re-checks who is here; a draft goes only
  // with a changed answer (the key above).
  if (off || !library || owner === null || stale || library.add === 'no') return null;
  if (library.add === 'sign-in') return <Text style={[txt.small, balance, { color: t.muted, marginBottom: 14 }]}>{words.signIn}</Text>;
  const problem = !!error && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{error}</Text>;
  if (pasting) {
    return (
      <View style={{ marginBottom: 14 }}>
        <Field label={words.link} value={url} onChangeText={setUrl} maxLength={2000} autoCapitalize="none" autoCorrect={false} keyboardType="url" textContentType="URL" />
        <Field label={words.name} value={name} onChangeText={setName} maxLength={120} />
        {problem}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Button label={words.add} loading={sending} onPress={addLink} /></View>
          <View style={{ flex: 1 }}><Button label={words.cancel} plain onPress={() => { if (!sending) { setPasting(false); setError(''); } }} /></View>
        </View>
      </View>
    );
  }
  return (
    <View style={{ marginBottom: 14 }}>
      <Button label={words.addVideo} loading={sending} onPress={pick} />
      {sending && <Text accessibilityLiveRegion="polite" style={[txt.small, balance, { color: t.muted, marginBottom: 8 }]}>{words.sending}</Text>}
      {problem}
      {!sending && <Button label={words.paste} plain onPress={() => { setPasting(true); setError(''); }} />}
    </View>
  );
}

// ---- playing, on the web: in the page, with skips and a speed kept for next time ----
const SPEEDS = [1, 1.25, 1.5, 2];
const SPEED = 'vk-media-speed';
const savedSpeed = () => {
  try {
    const n = Number(globalThis.localStorage?.getItem(SPEED));
    return SPEEDS.includes(n) ? n : 1;
  } catch {
    return 1;
  }
};
const keepSpeed = (n: number) => {
  try { globalThis.localStorage?.setItem(SPEED, String(n)); } catch { /* storage closed: this visit only */ }
};
const numeral = (() => {
  try {
    const f = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
    return (n: number) => f.format(n);
  } catch {
    return (n: number) => String(n);
  }
})();
const sizeOf = (bytes: number) => (bytes >= 1024 * 1024
  ? words.mb.replace('{n}', numeral(Math.round(bytes / 1024 / 1024 * 10) / 10))
  : words.kb.replace('{n}', numeral(Math.max(1, Math.round(bytes / 1024)))));

function Player({ item, onClose }: { item: Item; onClose: () => void }) {
  const t = useTheme();
  const media = useRef<HTMLMediaElement | null>(null);
  const [speed, setSpeed] = useState(savedSpeed);
  const [failed, setFailed] = useState(false);
  const hold = (m: HTMLMediaElement | null) => { media.current = m; };
  const skip = (seconds: number) => {
    const m = media.current;
    if (!m || !Number.isFinite(m.currentTime)) return;
    const end = Number.isFinite(m.duration) ? m.duration : Number.MAX_VALUE;
    m.currentTime = Math.min(end, Math.max(0, m.currentTime + seconds));
  };
  const faster = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    keepSpeed(next);
    if (media.current) media.current.playbackRate = next;
  };
  // A new file starts at 1×, so the speed is set again once it is known.
  const ready = () => { if (media.current) media.current.playbackRate = speed; };
  const src = fileUrl(item.src);
  return (
    <Card>
      <Text numberOfLines={2} style={[txt.label, { color: t.text, marginBottom: 10 }]}>{item.title}</Text>
      {item.kind === 'audio'
        ? <audio ref={hold} src={src} controls autoPlay preload="metadata" onLoadedMetadata={ready} onError={() => setFailed(true)} style={{ display: 'block', width: '100%' }} />
        : <video ref={hold} src={src} controls autoPlay playsInline preload="metadata" onLoadedMetadata={ready} onError={() => setFailed(true)} style={{ display: 'block', width: '100%', maxHeight: '45vh', borderRadius: 12, background: '#000' }} />}
      {failed && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginTop: 8 }]}>{words.noPlay}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <Small label="−15" hint={words.back} onPress={() => skip(-15)} />
        <Small label="+30" hint={words.forward} onPress={() => skip(30)} />
        <Small label={`${numeral(speed)}×`} hint={words.speed.replace('{n}', numeral(speed))} onPress={faster} />
        <Small label="✕" hint={words.close} onPress={onClose} />
      </View>
    </Card>
  );
}

/** What this person may play, newest first, in two groups. A tap plays one; ⋯ renames or deletes it. */
export function MediaList() {
  const p = usePerson();
  const { owner, turns } = useOwner();
  return <List key={`${p.key}:${turns}`} session={p.session} owner={owner} />;
}

function List({ session, owner }: { session: number; owner: boolean | null }) {
  const t = useTheme();
  const web = Platform.OS === 'web';
  const [playing, setPlaying] = useState<Item | null>(null);
  // While the tab is hidden (owner unknown), what only the owner may see stops playing.
  // What everyone sees, and this person's own, plays on.
  useEffect(() => {
    if (owner === null) setPlaying((was) => (was && !was.shared && !was.mine ? null : was));
  }, [owner]);
  const { library, stale, off, error: readError, read } = useLibrary(session);
  // The player closes once a list comes without its item: deleted, or no longer this person's to see.
  useEffect(() => {
    if (playing && library && !library.items.some((i) => i.id === playing.id)) setPlaying(null);
  }, [library, playing]);
  const [editing, setEditing] = useState('');
  const [title, setTitle] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const play = (item: Item) => {
    setError('');
    if (web) { setPlaying(item); return; }
    Linking.openURL(fileUrl(item.src)).catch(() => { if (live.current) { setEditing(''); setError(words.noPlay); } });
  };
  const edit = (item: Item) => {
    if (busy) return;
    setError('');
    setAsking(false);
    setTitle(item.title);
    setEditing(editing === item.id ? '' : item.id);
  };
  /** A rename or a delete; the buttons wait for the answer, then every part reads the library again. */
  const act = async (item: Item, method: 'POST' | 'DELETE', path: string, body?: object) => {
    setBusy(true);
    setError('');
    try {
      await call(session, method, path, body);
      if (live.current) {
        tap('success');
        setEditing('');
        setAsking(false);
        if (method === 'DELETE') setPlaying((was) => (was && was.id === item.id ? null : was));
      }
    } catch (e) {
      if (live.current && !sessionEnded(e)) {
        tap('error');
        setError((e as Error).message);
      }
    }
    if (live.current) setBusy(false);
    changed();
  };
  const rename = (item: Item) => act(item, 'POST', '/api/media/title', { id: item.id, title });
  const remove = (item: Item) => {
    if (!asking) { setAsking(true); return; }
    act(item, 'DELETE', `/api/media/item?id=${encodeURIComponent(item.id)}`);
  };

  if (off) return null;
  // The one playing keeps playing while the list is read again (after a hide, only one everyone
  // sees or this person's own is left); its name follows a rename.
  const shown = (playing && library && library.items.find((i) => i.id === playing.id)) || null;
  const player = web && shown ? <Player key={shown.id} item={shown} onClose={() => setPlaying(null)} /> : null;
  // Nothing is listed before the first answers, nor, on the web, after the tab shows again
  // until this person's list and whether they are the owner have both been read afresh.
  if (!library || owner === null || stale) {
    return (
      <View style={{ marginBottom: 14 }}>
        {player}
        {readError ? <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginBottom: 6 }]}>{readError}</Text> : <Skeleton rows={3} />}
        {!!readError && <Button label={words.retry} plain onPress={read} />}
      </View>
    );
  }
  const items = library.items;
  const groups: [string, Item[]][] = [
    [owner ? words.ownerShared : words.shared, items.filter((i) => i.shared)],
    [owner ? words.ownerOthers : words.yours, items.filter((i) => !i.shared)],
  ];
  // An error whose row is gone (deleted meanwhile) shows over the list.
  const rowError = !!error && items.some((i) => i.id === editing);
  return (
    <View style={{ marginBottom: 14 }}>
      {player}
      {!!error && !rowError && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{error}</Text>}
      {!!readError && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{readError}</Text>}
      {!items.length && <Empty title={words.empty} text={library.add === 'yes' ? words.emptyAdd : undefined} />}
      {groups.filter(([, list]) => list.length).map(([label, list]) => (
        <View key={label} style={{ marginBottom: 14 }}>
          <Text accessibilityRole="header" style={[txt.small, { fontFamily: font.semi, color: t.muted, marginBottom: 6 }]}>{label}</Text>
          {list.map((item) => {
            const on = !!shown && shown.id === item.id;
            const open = editing === item.id;
            return (
              <View key={item.id} style={{ borderTopWidth: 1, borderColor: t.border }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }}>
                  <Pressable
                    onPress={() => { tap(); play(item); }}
                    accessibilityRole="button"
                    accessibilityLabel={words.play.replace('{title}', item.title)}
                    accessibilityState={{ selected: on }}
                    style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.7 : 1 })}
                  >
                    <View style={{ padding: 10, borderRadius: 12, borderWidth: 1, borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accent : t.card }}>
                      <Ionicons name={item.kind === 'audio' ? 'musical-notes' : 'play'} size={18} color={on ? t.onAccent : t.text} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={2} style={[txt.label, { color: t.text }]}>{item.title}</Text>
                      <Text style={[txt.small, { color: t.muted }]}>{`${item.kind === 'audio' ? words.audio : words.video} · ${item.link ? words.linked : sizeOf(item.size)}`}</Text>
                    </View>
                  </Pressable>
                  {(item.mine || owner) && (
                    <Pressable
                      onPress={() => { tap(); edit(item); }}
                      accessibilityRole="button"
                      accessibilityLabel={words.more.replace('{title}', item.title)}
                      accessibilityState={{ expanded: open }}
                      hitSlop={8}
                      style={({ pressed }) => ({ padding: 8, opacity: pressed ? 0.6 : 1 })}
                    >
                      <Ionicons name="ellipsis-horizontal" size={20} color={t.muted} />
                    </Pressable>
                  )}
                </View>
                {open && (
                  <View style={{ paddingBottom: 12 }}>
                    <Field label={words.title} value={title} onChangeText={setTitle} maxLength={120} />
                    {rowError && <Text accessibilityRole="alert" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{error}</Text>}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Small label={words.save} strong busy={busy} onPress={() => rename(item)} />
                      <Small label={asking ? words.sure : words.delete} busy={busy} onPress={() => remove(item)} />
                      <Small label={words.cancel} busy={busy} onPress={() => edit(item)} />
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

/** Both, one under the other: adding, then the library. */
export function Media() {
  return (
    <View>
      <MediaAdd />
      <MediaList />
    </View>
  );
}

/** The timeline uses the same upload and range-streaming service as the media library. */
export async function uploadPostVideo(asset: ImagePicker.ImagePickerAsset, session: number) {
  if (asset.fileSize && asset.fileSize > MAX_BYTES) throw new Error(words.tooLarge);
  return sendFile<{ id: string }>('/api/media/file', asset, {
    'X-VK-As': 'person', 'X-VK-Name': encodeURIComponent(asset.fileName || 'Video'),
  }, { session });
}

export function FeedVideo({ src }: { src: string }) {
  const t = useTheme();
  const player = useVideoPlayer({ uri: fileUrl(src) }, (video) => { video.play(); });
  const { status, error } = useEvent(player, 'statusChange', { status: player.status, error: undefined });
  useFocusEffect(useCallback(() => () => { try { player.pause(); } catch { /* Released on unmount. */ } }, [player]));
  return <View>
    <VideoView player={player} nativeControls contentFit="contain" style={{ width: '100%', aspectRatio: 16 / 10, backgroundColor: t.bg, borderRadius: 12 }} />
    {status === 'error' && <Text style={[txt.small, { color: t.danger }]} accessibilityRole="alert">{error?.message || words.noPlay}</Text>}
  </View>;
}
