// ai, the app side: a chat with an AI helper that can also read photos, and
// talks where AI characters chat with each other.
// (Server side, the limits and the lines that say what the helper is for and how
// the characters talk: native-features/ai/server.js. To change how they answer,
// edit SYSTEM and TALK_SYSTEM there.)
//
// Import this file only when "ai" is on in native-features/flags.json.
//
//   import { AiButton, AiChat, AiTalk, AiTalkButton, askAi } from '@/native-features/ai/ui';
//   <AiButton />                  // a pill; a tap opens the chat over the whole screen
//   <Screen title={name}><AiChat /></Screen>   // or the chat as a screen or a tab of its own
//   const text = await askAi('Name three soups');                     // one question, no chat
//   const text = await askAi('What is this?', [photo.dataUrl]);       // with photos (at most 4)
//   <AiTalkButton />              // a pill; a tap opens the AI talks over the whole screen
//   <Screen title={name}><AiTalk /></Screen>   // or the talks as a screen or a tab of its own
//   <AiTalk cast={[{ name: 'Captain', persona: 'A brave pirate who loves maps', emoji: '🏴' }]} />
//
// AiChat fills the space it is given and scrolls by itself, so it goes in a
// Screen without `scroll`. Its box stays just above the keyboard. A photo is
// made small on the phone before it is sent (lib/shrink-photo.ts makes the
// data URLs askAi takes too). askAi() rejects with a sentence fit to show.
//
// The conversation lives in memory only: closing the chat keeps it, and closing
// the app, a sign-in or a sign-out starts a new one. Each ask sends the newest
// messages that fit the server's limits. Every ask is paid from the app owner's
// credits, so the server lets each person ask only a few times a minute.
//
// AI talk: the person picks 2 to 6 characters and maybe a topic, and the
// characters talk. Start or Keep going asks for 4 lines, one at a time; Stop
// stops, and the person can say something of their own at any point. A talk stops
// when its page or screen is left or the app goes to the background. The person
// makes characters of their own; `cast` replaces the two built-in ones. AiTalk
// and AiTalkButton go in a screen of the app's router (a talk stops when that
// screen is left), and AiTalk like AiChat in a Screen without `scroll`. On the
// web the characters and talks are kept for each person in this browser (a
// guest's apart), and two tabs see each other's changes; on a phone the
// characters are kept for each person and the talks live in memory only. Every
// line is paid from the app owner's credits, at most 8 a minute for each person.
// The server side is POST /api/ai/talk in server.js.
//
// The words below are English. Write them in the app's language, and the
// sentences server.js answers with too (they are shown as they come).
import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { AccessibilityInfo, Animated, AppState, BackHandler, Easing, Image, Keyboard, Modal, Platform, Pressable, ScrollView, Text, TextInput, View, type KeyboardEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Divider, Empty, Field, Row, Skeleton, balance, font, gradient, tap, txt } from '@/components/ui';
import { api, getToken, sessionEnded, useAuth } from '@/lib/api';
import { shrinkPhoto } from '@/lib/shrink-photo';
import { useTheme } from '@/lib/theme';

// Every word this file puts in front of a person. {n} is filled in.
const words = {
  open: 'Ask AI',
  title: 'Ask AI',
  hint: 'Ask a question, or add a photo and ask about it.',
  box: 'Message',
  send: 'Send',
  photo: 'Add a photo',
  camera: 'Take a photo',
  remove: 'Remove photo',
  fresh: 'New chat',
  close: 'Close',
  thinking: 'Thinking',
  picture: 'Photo',
  allow: 'Allow the camera in Settings to take a photo.',
  tooMany: 'At most {n} photos at a time',
  tooBig: 'Those photos are too big together. Send fewer or smaller ones.',
  badPhoto: "This photo can't be used. Try another.",
  // AI talk
  talkOpen: 'AI talk',
  talkTitle: 'AI talk',
  talks: 'Talks',
  noTalks: 'No talks yet',
  noTalksText: 'Pick two or more characters and a topic, then watch them talk.',
  newTalk: 'New talk',
  characters: 'Characters',
  addCharacter: 'Add a character',
  newCharacter: 'New character',
  editCharacter: 'Edit character',
  look: 'Look',
  name: 'Name',
  persona: 'Who they are',
  personaHint: 'How they talk and what they care about',
  save: 'Save',
  deleteCharacter: 'Delete character',
  pick: 'Who talks (2 to {n})',
  needTwo: 'Pick at least two characters.',
  topic: 'Topic',
  topicHint: 'Leave it empty and they pick one',
  start: 'Start',
  more: 'Keep going',
  stop: 'Stop',
  jumpIn: 'Say something',
  you: 'You',
  back: 'Back',
  deleteTalk: 'Delete talk',
  given: 'Built in',
  needName: 'Give them a name.',
  nameYou: '"You" is taken. Pick another name.',
  sameName: 'Another character has that name.',
  nameMarks: "A name can't have * : or quote marks.",
  fullCharacters: 'At most {n} characters.',
  noRoom: "This browser is out of room, so the last change wasn't saved. Delete an old talk to make room.",
  sage: 'Sage',
  sagePersona: 'Calm and wise. Speaks in short, kind sentences.',
  spark: 'Spark',
  sparkPersona: 'Quick and playful. Loves a joke and a bold idea.',
};

// What one ask may carry. The server holds the real limits (server.js); these
// leave room for the line it adds, so an ask from here is never refused for size.
const ROOM = 20000;                        // characters
const MAX_TURNS = 31;                      // messages
const MAX_PHOTOS = 4;
const MAX_PHOTO_BYTES = 12 * 1024 * 1024;  // all photos together
const MAX_TEXT = 4000;                     // one message
const OLD_PHOTO = '(photo)';               // what the helper is told of a photo too old to send again

type Turn = { id: number; role: 'user' | 'assistant'; text: string; photos: string[] };
type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type Message = { role: Turn['role']; content: string | Part[] };
type IconName = ComponentProps<typeof Ionicons>['name'];

const bytesOf = (url: string) => Math.floor((url.length - url.indexOf(',') - 1) * 3 / 4);
const weigh = (photos: string[]) => photos.reduce((sum, url) => sum + bytesOf(url), 0);
/** What one message carries: its text, or a list of parts when photos go with it. */
const content = (text: string, photos: string[]): Message['content'] => (photos.length
  ? [...(text ? [{ type: 'text' as const, text }] : []), ...photos.map((url) => ({ type: 'image_url' as const, image_url: { url } }))]
  : text);
// `session` (the chat passes its own) ties the ask to one sign-in: api() drops the answer if that sign-in ended meanwhile.
const chat = (messages: Message[], session?: number) => api<{ text: string }>('POST', '/api/ai/chat', { messages }, undefined, { session }).then((data) => data.text);

/** One question, no chat. `photos` are data URLs (shrinkPhoto() in lib/shrink-photo.ts
 *  makes them). Resolves to the answer's text; rejects with a message fit to show. */
export const askAi = (text: string, photos: string[] = []): Promise<string> => chat([{ role: 'user', content: content(String(text), photos) }]);

/**
 * A conversation as one ask. It is read from the newest message back and stops
 * where the room runs out, so the oldest turns are the ones left out. Photos
 * count the same way: the newest go as photos, an older one as a word.
 */
function fit(turns: Turn[]): Message[] {
  const out: Message[] = [];
  let chars = 0;
  let count = 0;
  let bytes = 0;
  for (let i = turns.length - 1; i >= 0 && out.length < MAX_TURNS; i--) {
    const turn = turns[i];
    const photos: string[] = [];
    for (const url of turn.photos) {
      if (count === MAX_PHOTOS || bytes + bytesOf(url) > MAX_PHOTO_BYTES) break;
      count += 1;
      bytes += bytesOf(url);
      photos.push(url);
    }
    const text = turn.text || (photos.length ? '' : OLD_PHOTO);
    if (out.length && chars + text.length > ROOM) break;
    chars += text.length;
    out.unshift({ role: turn.role, content: content(text, photos) });
  }
  while (out.length && out[0].role !== 'user') out.shift(); // an ask opens with the person's own words
  return out;
}

// ── The conversation ────────────────────────────────────────────────────────
// One for the whole app, kept here and not in a screen, so every AiChat and
// AiButton shows the same one and an answer still lands when the chat was
// closed while it was on its way.
//
// It belongs to one sign-in: `session` is useAuth()'s number, which changes with
// every sign-in and sign-out (the same person signing in again too). A chat
// drawn for another number shows nothing and starts over, so what one sign-in
// asked or typed is never shown to the next, open or closed in between.
type Talk = {
  session: number;    // the sign-in it belongs to (useAuth().session)
  turns: Turn[];
  picked: string[];   // photos waiting to go with the next message (data URLs)
  draft: string;      // what is typed and not sent yet
  busy: boolean;      // an answer is on its way
  shrinking: boolean; // a photo is being made small
  error: string;      // the calm line under the chat: what went wrong, in words
};
const blank = (session: number): Talk => ({ session, turns: [], picked: [], draft: '', busy: false, shrinking: false, error: '' });
const NOBODY = blank(-1); // no sign-in has this number
let talk = NOBODY;
let run = 0;  // goes up with each new conversation: an answer to an older one is dropped
let ids = 0;
const watchers = new Set<() => void>();
const watch = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
const read = () => talk;
const set = (next: Partial<Talk>) => {
  talk = { ...talk, ...next };
  for (const fn of [...watchers]) fn();
};
/** Start a new conversation, for this sign-in. */
const startOver = (session: number) => {
  run += 1;
  set(blank(session));
};

async function send() {
  const text = talk.draft.trim();
  if (talk.busy || talk.shrinking || (!text && !talk.picked.length)) return;
  const mine: Turn = { id: ++ids, role: 'user', text, photos: talk.picked };
  const at = run;
  set({ turns: [...talk.turns, mine], picked: [], draft: '', error: '', busy: true });
  try {
    const answer = await chat(fit(talk.turns), talk.session);
    if (at !== run) return;
    set({ turns: [...talk.turns, { id: ++ids, role: 'assistant', text: answer, photos: [] }], busy: false });
    tap('success');
  } catch (e) {
    if (at !== run) return;
    // Not answered: the message goes back in the box, ready to send again.
    // When that is because this person signed in or out meanwhile, nothing is
    // said or felt: they are gone, and so is this conversation at the next draw.
    const gone = sessionEnded(e);
    set({
      turns: talk.turns.filter((turn) => turn !== mine),
      draft: [mine.text, talk.draft].filter(Boolean).join('\n'),
      picked: [...mine.photos, ...talk.picked].slice(0, MAX_PHOTOS),
      error: gone ? '' : (e as Error).message,
      busy: false,
    });
    if (!gone) tap('error');
  }
}

/** Take or choose photos, make each small on this phone, then show it as a chip. */
async function addPhotos(camera: boolean) {
  if (talk.busy || talk.shrinking || talk.picked.length >= MAX_PHOTOS) return;
  const at = run;
  set({ error: '' });
  try {
    if (camera) {
      const allowed = (await ImagePicker.requestCameraPermissionsAsync()).granted;
      if (at !== run) return; // the chat was cleared while the phone asked: open no camera
      if (!allowed) {
        set({ error: words.allow });
        return;
      }
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
    const got = camera
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: MAX_PHOTOS - talk.picked.length });
    // The shrinking starts only now: the web version's picker can be closed without ever answering.
    if (at !== run || talk.shrinking || got.canceled || !got.assets?.length) return;
    set({ shrinking: true });
    for (const asset of got.assets) {
      if (talk.picked.length >= MAX_PHOTOS) {
        set({ error: words.tooMany.replace('{n}', String(MAX_PHOTOS)) });
        break;
      }
      const { dataUrl } = await shrinkPhoto(asset);
      if (at !== run) return;
      if (weigh(talk.picked) + bytesOf(dataUrl) > MAX_PHOTO_BYTES) throw new Error(words.tooBig);
      set({ picked: [...talk.picked, dataUrl] });
    }
  } catch (e) {
    if (at !== run) return;
    set({ error: (e as Error)?.message || words.badPhoto });
  }
  if (at === run) set({ shrinking: false });
}

// ── The screen ──────────────────────────────────────────────────────────────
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

/** A round button that shows an icon and is named for a screen reader. */
function IconButton({ name, label, onPress, disabled, filled }: { name: IconName; label: string; onPress: () => void; disabled?: boolean; filled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={disabled ? undefined : () => { tap(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [{ height: 44, aspectRatio: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }, filled ? gradient(t) : { backgroundColor: t.raise }]}
    >
      <Ionicons name={name} size={22} color={filled ? t.onAccent : t.text} />
    </Pressable>
  );
}

/** Three dots that take turns, while the answer is on its way. Still for people who turned motion off. */
function Dots() {
  const t = useTheme();
  const beat = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    let gone = false;
    AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((still) => {
      if (gone || still) return;
      loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: native }));
      loop.start();
    });
    return () => { gone = true; loop?.stop(); };
  }, [beat]);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={words.thinking}
      style={{ alignSelf: 'flex-start', flexDirection: 'row', gap: 5, backgroundColor: t.card, borderWidth: 1, borderColor: t.border, borderRadius: 20, borderBottomStartRadius: 6, paddingHorizontal: 16, paddingVertical: 16 }}
    >
      {[0, 1, 2].map((i) => (
        <Animated.View
          key={i}
          style={{ height: 7, aspectRatio: 1, borderRadius: 4, backgroundColor: t.muted, opacity: beat.interpolate({ inputRange: [0, 0.1 + i * 0.2, 0.3 + i * 0.2, 0.5 + i * 0.2, 1], outputRange: [0.3, 0.3, 1, 0.3, 0.3] }) }}
        />
      ))}
    </View>
  );
}

/** One message: the person's on the accent at the end side, the helper's on a card at the start side. */
function Bubble({ turn }: { turn: Turn }) {
  const t = useTheme();
  const me = turn.role === 'user';
  return (
    <View style={[{ maxWidth: '86%', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, gap: 8 }, me ? { alignSelf: 'flex-end', borderBottomEndRadius: 6, ...gradient(t) } : { alignSelf: 'flex-start', borderBottomStartRadius: 6, backgroundColor: t.card, borderWidth: 1, borderColor: t.border }]}>
      {turn.photos.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {turn.photos.map((url, i) => (
            <Image key={i} source={{ uri: url }} accessibilityLabel={words.picture} style={{ height: 96, aspectRatio: 1, borderRadius: 12 }} resizeMode="cover" />
          ))}
        </View>
      )}
      {!!turn.text && <Text selectable style={[txt.body, { color: me ? t.onAccent : t.text }]}>{turn.text}</Text>}
    </View>
  );
}

/** The chat itself. With `onClose` it carries its own title and a Close button (the sheet AiButton opens). */
function Chat({ onClose }: { onClose?: () => void }) {
  const t = useTheme();
  const { user, session } = useAuth();
  const all = useSyncExternalStore(watch, read, read);
  // Another sign-in's conversation is never drawn, and is dropped as soon as this one is here.
  const now = all.session === session ? all : NOBODY;
  useEffect(() => { if (talk.session !== session) startOver(session); }, [session]);
  // While the app is still finding out who is signed in (as it opens), the box waits:
  // the conversation starts with that answer, and words typed before it would be lost.
  const known = user !== undefined;

  const box = useRef<ComponentRef<typeof View>>(null);
  const log = useRef<ComponentRef<typeof ScrollView>>(null);
  const cover = useKeyboardCover(box);
  const [focused, setFocused] = useState(false);
  const toEnd = () => log.current?.scrollToEnd({ animated: true });
  useEffect(() => { if (cover > 0) toEnd(); }, [cover]);

  const waiting = !known || now.busy || now.shrinking;
  const full = now.picked.length >= MAX_PHOTOS;
  const canSend = !waiting && (!!now.draft.trim() || now.picked.length > 0);
  return (
    <View ref={box} style={{ flex: 1, paddingBottom: cover }}>
      {(!!onClose || now.turns.length > 0) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 4 }}>
          <View style={{ flex: 1 }}>
            {!!onClose && <Text accessibilityRole="header" style={[txt.head, { color: t.text }]}>{words.title}</Text>}
          </View>
          {now.turns.length > 0 && (
            <Pressable
              onPress={() => { tap(); startOver(session); }}
              accessibilityRole="button"
              accessibilityLabel={words.fresh}
              style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={[txt.small, { fontFamily: font.semi, color: t.accent }]}>{words.fresh}</Text>
            </Pressable>
          )}
          {!!onClose && <IconButton name="close" label={words.close} onPress={onClose} />}
        </View>
      )}
      <ScrollView
        ref={log}
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', gap: 8, paddingVertical: 12 }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={toEnd}
      >
        {!now.turns.length && (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 }}>
            <Ionicons name="sparkles" size={28} color={t.accent} />
            <Text style={[txt.body, { color: t.muted, textAlign: 'center' }]}>{words.hint}</Text>
          </View>
        )}
        {now.turns.map((turn) => <Bubble key={turn.id} turn={turn} />)}
        {now.busy && <Dots />}
      </ScrollView>
      {!!now.error && <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{now.error}</Text>}
      {now.picked.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          {now.picked.map((url, i) => (
            <View key={i}>
              <Image source={{ uri: url }} accessibilityLabel={words.picture} style={{ height: 64, aspectRatio: 1, borderRadius: 12, borderWidth: 1, borderColor: t.border }} resizeMode="cover" />
              <Pressable
                onPress={() => { tap(); set({ picked: talk.picked.filter((one) => one !== url) }); }}
                accessibilityRole="button"
                accessibilityLabel={words.remove}
                hitSlop={10}
                style={{ position: 'absolute', top: -6, end: -6, height: 24, aspectRatio: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: t.text }}
              >
                <Ionicons name="close" size={16} color={t.bg} />
              </Pressable>
            </View>
          ))}
        </View>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingBottom: 10 }}>
        {native && <IconButton name="camera-outline" label={words.camera} onPress={() => addPhotos(true)} disabled={waiting || full} />}
        <IconButton name="image-outline" label={words.photo} onPress={() => addPhotos(false)} disabled={waiting || full} />
        <TextInput
          value={now.draft}
          onChangeText={(draft) => set({ draft })}
          placeholder={words.box}
          accessibilityLabel={words.box}
          placeholderTextColor={t.muted}
          multiline
          editable={known}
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
        <IconButton name="arrow-up" label={words.send} onPress={send} disabled={!canSend} filled />
      </View>
    </View>
  );
}

/** The chat, filling the space it is given: a screen or a tab of its own.
 *  Put it in a Screen without `scroll` (it scrolls by itself). */
export function AiChat() {
  return <Chat />;
}

/** A pill that opens the chat over the whole screen. The conversation is kept when it closes. */
export function AiButton() {
  const t = useTheme();
  const inset = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        onPress={() => { tap(); setOpen(true); }}
        accessibilityRole="button"
        accessibilityLabel={words.open}
        style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
      >
        <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 }, gradient(t)]}>
          <Ionicons name="sparkles" size={16} color={t.onAccent} />
          <Text style={[txt.label, { color: t.onAccent }]}>{words.open}</Text>
        </View>
      </Pressable>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: inset.top, paddingBottom: inset.bottom }}>
          <View style={{ flex: 1, width: '100%', maxWidth: 600, alignSelf: 'center', paddingHorizontal: 16 }}>
            <Chat onClose={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}

// ── AI talk ─────────────────────────────────────────────────────────────────
// Characters talking with each other, a line at a time, each line asked of
// server.js (POST /api/ai/talk) with the talk so far. Like the chat, it is kept
// here and not in a screen, for one sign-in at a time.

/** A character the app brings: `cast` on AiTalk and AiTalkButton. */
export type AiCharacter = { name: string; persona?: string; emoji?: string };
type Member = { name: string; persona: string; emoji: string };
type Character = Member & { id: string; given?: boolean };
type Said = { id: number; by: number | 'you'; text: string };
type Room = { id: string; cast: Member[]; topic: string; lines: Said[]; at: number };

const MAX_CHARACTERS = 24;  // made by the person (the built-in ones come on top)
const MIN_CAST = 2;         // server.js takes 2 to 6 in one talk
const MAX_CAST = 6;
const MAX_ROOMS = 20;       // talks kept, the newest first
const MAX_LINES = 120;      // lines kept in one talk
const ROUND = 4;            // lines one Start or Keep going asks for
const NAME_MAX = 40;        // these four are server.js's own limits
const PERSONA_MAX = 400;
const TOPIC_MAX = 400;
const LINE_MAX = 2000;
const SEND_LINES = 60;      // server.js takes at most 60 lines of a talk...
const TALK_ROOM = 20000;    // ...and 24000 characters with its own words: these leave room for them
const STORE = 'vk-ai-talks';
const FACE = '🤖';
const FACES = ['🦉', '⚡', '🤖', '🐱', '🐶', '🦊', '🐼', '🐸', '🦄', '🐙', '👽', '👻', '🧙', '🚀', '🧛', '🧜', '🤠', '👑', '🌟', '🔥', '🌈', '🍕', '🎸', '🐉'];
const BUILT_IN: AiCharacter[] = [
  { name: words.sage, persona: words.sagePersona, emoji: '🦉' },
  { name: words.spark, persona: words.sparkPersona, emoji: '⚡' },
];

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {});
const parse = (text: string | null | undefined): unknown => { try { return JSON.parse(text || 'null'); } catch { return null; } };
/** At most `max` characters, never half an emoji. */
const clip = (s: string, max: number) => {
  const cut = s.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
};
/** One plain run of text, as server.js reads a name, a persona or a topic: no control characters or line
 *  breaks, and no half emoji (so a character packed for a phone's secure storage stays well under 2 KB). */
const clean = (s: string, max: number) => clip(
  Array.from(s).filter((c) => c.length > 1 || c < '\uD800' || c > '\uDFFF').join('')
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim(),
  max,
).trim();
/** Two names that fold the same are one name to server.js. */
const fold = (s: string) => s.toUpperCase().toLowerCase();
const look = (v: unknown) => { const s = str(v).trim(); return s && s.length <= 16 ? s : FACE; };
const newId = (kind: 'c' | 'r') => kind + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const CHARACTER_ID = /^c[a-z0-9]{1,23}$/;
const ROOM_ID = /^r[a-z0-9]{1,23}$/;

/** Why server.js would refuse this name (the words to show), or '' when it is fine. */
function nameProblem(name: string, others: Character[], id?: string): string {
  if (!name) return words.needName;
  if (/[*:"\u201c\u201d]/.test(name)) return words.nameMarks;
  if (fold(name) === 'you') return words.nameYou;
  if (others.some((o) => o.id !== id && fold(o.name) === fold(name))) return words.sameName;
  return '';
}

function member(v: unknown): Member | null {
  const o = obj(v);
  const name = clean(str(o.name), NAME_MAX);
  return nameProblem(name, []) ? null : { name, persona: clean(str(o.persona), PERSONA_MAX), emoji: look(o.emoji) };
}
/** Characters server.js takes: a name each, no two the same. Anything else is left out. */
function cleanCast(v: unknown): Member[] {
  const out: Member[] = [];
  for (const one of Array.isArray(v) ? v : []) {
    const m = member(one);
    if (m && !out.some((o) => fold(o.name) === fold(m.name))) out.push(m);
  }
  return out;
}
function cleanCharacters(v: unknown): Character[] {
  const out: Character[] = [];
  for (const one of Array.isArray(v) ? v : []) {
    const id = str(obj(one).id);
    const m = member(one);
    if (out.length < MAX_CHARACTERS && m && CHARACTER_ID.test(id) && !out.some((o) => o.id === id || fold(o.name) === fold(m.name))) out.push({ ...m, id });
  }
  return out;
}
function cleanRooms(v: unknown): Room[] {
  const out: Room[] = [];
  for (const one of Array.isArray(v) ? v : []) {
    const o = obj(one);
    const id = str(o.id);
    const raw = Array.isArray(o.cast) ? o.cast : [];
    const cast = cleanCast(raw);
    if (!ROOM_ID.test(id) || cast.length !== raw.length || cast.length < MIN_CAST || cast.length > MAX_CAST || out.some((r) => r.id === id)) continue;
    const lines: Said[] = [];
    for (const l of Array.isArray(o.lines) ? o.lines : []) {
      const by = obj(l).by;
      const text = clip(str(obj(l).text).trim(), LINE_MAX);
      if (text && (by === 'you' || (typeof by === 'number' && Number.isInteger(by) && by >= 0 && by < cast.length))) lines.push({ id: ++ids, by, text });
    }
    out.push({ id, cast, topic: clean(str(o.topic), TOPIC_MAX), lines: lines.slice(-MAX_LINES), at: Number(o.at) || 0 });
    if (out.length === MAX_ROOMS) break;
  }
  return out;
}

// ── Kept talks ──────────────────────────────────────────────────────────────
// They belong to one sign-in, like the chat: `key` is useAuth()'s session and
// who is signed in, and talks drawn for another key show nothing. `who` names
// where they are kept: 'u-<id>' for a person, 'guest' when nobody is signed in,
// and '' (kept nowhere) while a saved sign-in is not known to be anyone yet.
type Talks = {
  key: string;
  session: number;
  who: string;
  ready: boolean;          // read from where they are kept
  characters: Character[]; // the ones the person made (the built-in ones are never kept)
  rooms: Room[];           // the newest first
  going: string | null;    // the talk lines are being asked for now
  error: string;
};
const CLOSED: Talks = { key: '', session: -1, who: '', ready: false, characters: [], rooms: [], going: null, error: '' };
let talks = CLOSED;
let goes = 0; // goes up when a talk stops, starts or changes hands: a line on its way for an older one is dropped
const talkWatchers = new Set<() => void>();
const watchTalks = (fn: () => void) => { talkWatchers.add(fn); return () => { talkWatchers.delete(fn); }; };
const readTalks = () => talks;
const setTalks = (next: Partial<Talks>) => {
  talks = { ...talks, ...next };
  for (const fn of [...talkWatchers]) fn();
};
type Who = ReturnType<typeof useAuth>['user'];
const keyOf = (session: number, user: Who) => `${session}|${user === undefined ? '?' : user?.id || ''}`;

/** Bring this sign-in's characters and talks in, and drop the last one's. */
async function openTalks(session: number, user: Who) {
  const key = keyOf(session, user);
  if (talks.key === key) return;
  goes += 1;
  setTalks({ ...CLOSED, key, session });
  if (user === undefined) return; // the app is still finding out who is signed in
  const token = user ? '' : await getToken().catch(() => '?');
  if (talks.key !== key) return;
  const who = user ? `u-${user.id}` : token ? '' : 'guest';
  const saved = await load(who);
  if (talks.key !== key) return;
  setTalks({ who, ready: true, ...saved });
}

// On the web: one localStorage entry for each character and each talk, so two
// tabs open on the same person each write only what they changed, and each reads
// the other's changes as they come. On a phone, secure storage (which holds about
// 2 KB a key): one key for each character and one for the list of them; the
// talks are not kept there.
let writes: Promise<unknown> = Promise.resolve();
const written = new Map<string, string>(); // what each key holds, so an unchanged one is not written again
const gone = new Set<string>(); // web keys another tab deleted: never written again (no id is made twice)
const phoneKey = (who: string) => `${STORE}.${who.replace(/[^A-Za-z0-9._-]/g, '_')}`;
const webKey = (who: string) => `${STORE}:${encodeURIComponent(who)}:`;
const packCharacter = ({ name, persona, emoji }: Character) => JSON.stringify({ name, persona, emoji });
const packRoom = ({ cast, topic, lines, at }: Room) => JSON.stringify({ cast, topic, at, lines: lines.map(({ by, text }) => ({ by, text })) });

/** This person's characters (oldest first) and talks (newest first) as this browser keeps them. */
function readWeb(who: string): Pick<Talks, 'characters' | 'rooms'> {
  const store = globalThis.localStorage;
  const base = webKey(who);
  const had = [...written.keys()].filter((key) => key.startsWith(base));
  for (const key of had) written.delete(key);
  const characters: { id: string }[] = [];
  const rooms: { id: string; at: number }[] = [];
  for (let i = 0; store && i < store.length; i++) {
    const key = store.key(i);
    const value = key?.startsWith(base) ? store.getItem(key) : null;
    if (!key || value === null) continue;
    const id = key.slice(base.length);
    const fields = obj(parse(value));
    const one = { ...fields, id };
    if (CHARACTER_ID.test(id)) characters.push(one);
    else if (ROOM_ID.test(id)) rooms.push({ ...one, at: Number(fields.at) || 0 });
    else continue;
    written.set(key, value); // past the limits or broken, it goes at the next write
  }
  for (const key of had) if (!written.has(key)) gone.add(key);
  characters.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)); // an id starts with the time it was made
  rooms.sort((x, y) => y.at - x.at);
  return { characters: cleanCharacters(characters), rooms: cleanRooms(rooms) };
}

/** On the web: show this person's characters and talks as this browser keeps them.
 *  A talk that did not change keeps its lines as they are drawn. */
function showSaved(who: string, also: Partial<Talks> = {}) {
  const now = readWeb(who);
  const rooms = now.rooms.map((r) => talks.rooms.find((o) => o.id === r.id && packRoom(o) === packRoom(r)) ?? r);
  setTalks({ characters: now.characters, rooms, ...also });
}

async function load(who: string): Promise<Pick<Talks, 'characters' | 'rooms'>> {
  await writes; // a read never misses a write still on its way
  if (!who) return { characters: [], rooms: [] };
  try {
    if (!native) return readWeb(who);
    const base = phoneKey(who);
    const list = await SecureStore.getItemAsync(`${base}.list`);
    if (list !== null) written.set(`${base}.list`, list);
    const found: unknown[] = [];
    for (const id of (Array.isArray(parse(list)) ? parse(list) as unknown[] : []).slice(0, MAX_CHARACTERS)) {
      if (typeof id !== 'string' || !CHARACTER_ID.test(id)) continue;
      const one = await SecureStore.getItemAsync(`${base}.c.${id}`);
      if (one === null) continue;
      written.set(`${base}.c.${id}`, one);
      found.push({ ...obj(parse(one)), id });
    }
    return { characters: cleanCharacters(found), rooms: [] };
  } catch {
    return { characters: [], rooms: [] };
  }
}

/** On the web: whether another tab deleted this key since this tab last read or wrote it. */
function goneKey(key: string): boolean {
  if (!gone.has(key) && written.has(key) && globalThis.localStorage?.getItem(key) === null) {
    gone.add(key);
    written.delete(key);
  }
  return gone.has(key);
}

function writeWeb(who: string, characters: Character[], rooms: Room[]) {
  const store = globalThis.localStorage;
  if (!store) return;
  const base = webKey(who);
  const all: [string, string][] = [
    ...characters.map((c): [string, string] => [base + c.id, packCharacter(c)]),
    ...rooms.map((r): [string, string] => [base + r.id, packRoom(r)]),
  ];
  let full = false;
  for (const [key, value] of all) {
    if (written.get(key) === value || goneKey(key)) continue; // a late change never brings back what another tab deleted
    try {
      store.setItem(key, value);
      written.set(key, value);
    } catch {
      full = true; // the browser is out of room: what is saved under this key stays as it was
    }
  }
  // What this tab had and let go goes, but only once every write landed: the oldest talk, let go
  // for a new one at the limit, stays saved when the new one does not fit, and comes back below.
  // (So a new talk that would fit only once the oldest is gone is refused too, with the same line.)
  // What another tab wrote that this one never had stays.
  if (!full) {
    for (const key of [...written.keys()]) {
      if (!key.startsWith(base) || all.some(([k]) => k === key)) continue;
      store.removeItem(key);
      written.delete(key);
    }
  }
  // A change the browser has no room for is not kept: this tab shows what is saved again and says
  // so, and a talk going stops (its next lines would not be kept either). After every write this
  // tab shows what is saved, so reading another tab's change never loses anything of this one's.
  if (full && talks.who === who) {
    goes += 1;
    showSaved(who, { going: null, error: words.noRoom });
  }
}

async function writePhone(who: string, characters: Character[]) {
  const base = phoneKey(who);
  const put = async (key: string, value: string) => {
    if (written.get(key) === value) return;
    await SecureStore.setItemAsync(key, value);
    written.set(key, value);
  };
  // The characters first, then the list naming them, then the ones it no longer names:
  // a write cut off halfway never leaves the list naming a character that is not there.
  for (const c of characters) await put(`${base}.c.${c.id}`, packCharacter(c));
  const was = parse(written.get(`${base}.list`));
  await put(`${base}.list`, JSON.stringify(characters.map((c) => c.id)));
  for (const id of Array.isArray(was) ? was : []) {
    if (typeof id !== 'string' || !CHARACTER_ID.test(id) || characters.some((c) => c.id === id)) continue;
    await SecureStore.deleteItemAsync(`${base}.c.${id}`);
    written.delete(`${base}.c.${id}`);
  }
}

/** Keep this sign-in's characters and talks as they are now. Writes go one after another. */
function save() {
  const { who, characters, rooms } = talks;
  if (!who) return;
  const write = () => (native ? writePhone(who, characters) : writeWeb(who, characters, rooms));
  writes = writes.then(write).catch(() => {});
}

// Another tab of this browser changed this person's characters or talks: read them again.
if (!native && typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('storage', (e: StorageEvent) => {
    const { who } = talks;
    if (!who || (e.key !== null && !e.key.startsWith(webKey(who)))) return;
    writes = writes.then(() => { if (talks.who === who) showSaved(who); }).catch(() => {});
  });
}

const changeRoom = (id: string, change: (room: Room) => Room) => {
  const room = talks.rooms.find((r) => r.id === id);
  if (!room) return;
  // Deleted in another tab and not heard of here yet: it goes here too, and nothing is added to it.
  if (!native && talks.who && goneKey(webKey(talks.who) + id)) {
    setTalks({ rooms: talks.rooms.filter((r) => r.id !== id) });
    return;
  }
  setTalks({ rooms: [change(room), ...talks.rooms.filter((r) => r.id !== id)] });
  save();
};
const addLine = (room: Room, by: Said['by'], text: string): Room => ({ ...room, lines: [...room.lines, { id: ++ids, by, text }].slice(-MAX_LINES), at: Date.now() });

/** Who speaks next: the one after the last character who spoke. */
function speakerAfter(room: Room): number {
  for (let i = room.lines.length - 1; i >= 0; i--) {
    const by = room.lines[i].by;
    if (by !== 'you') return (by + 1) % room.cast.length;
  }
  return 0;
}

/** The newest lines that fit what server.js takes, sized as it writes them out. */
function fitLines(room: Room): { by: Said['by']; text: string }[] {
  const characters = room.cast.map(({ name, persona }) => (persona ? { name, personality: persona } : { name }));
  let size = JSON.stringify({ characters, ...(room.topic ? { topic: room.topic } : {}), said: [] }).length;
  const out: { by: Said['by']; text: string }[] = [];
  for (let i = room.lines.length - 1; i >= 0 && out.length < SEND_LINES; i--) {
    const { by, text } = room.lines[i];
    const cost = JSON.stringify({ by: by === 'you' ? 'You' : room.cast[by].name, text }).length + 1;
    if (size + cost > TALK_ROOM) break;
    size += cost;
    out.unshift({ by, text });
  }
  return out;
}

// The line being asked for now. A stopped talk's line can't be called back, so a talk
// started again (or joined) waits for it before it asks: one line on its way at a time.
let asking: Promise<unknown> = Promise.resolve();

/** Ask for the next few lines of a talk, one at a time, until they are in or the talk stops. */
async function go(id: string) {
  const at = ++goes;
  setTalks({ going: id, error: '' });
  try {
    for (let n = 0; n < ROUND; n++) {
      await asking;
      if (at !== goes) return;
      const room = talks.rooms.find((r) => r.id === id);
      if (!room) break;
      const speaker = speakerAfter(room);
      const body = { cast: room.cast.map(({ name, persona }) => ({ name, persona })), speaker, topic: room.topic, lines: fitLines(room) };
      const call = api<{ text: string }>('POST', '/api/ai/talk', body, undefined, { session: talks.session });
      asking = call.catch(() => {});
      const { text } = await call;
      if (at !== goes) return;
      const line = clip(String(text ?? '').trim(), LINE_MAX);
      if (!line) break;
      changeRoom(id, (now) => addLine(now, speaker, line));
    }
  } catch (e) {
    if (at !== goes) return;
    // As in the chat: when this person signed in or out meanwhile, nothing is said or felt.
    const gone = sessionEnded(e);
    setTalks({ going: null, error: gone ? '' : (e as Error).message });
    if (!gone) tap('error');
    return;
  }
  if (at === goes) setTalks({ going: null });
}

/** Stop the talk asking for lines. A line already on its way is dropped (and still paid for). */
function stopTalk() {
  goes += 1;
  if (talks.going) setTalks({ going: null });
}
const stopIf = (id: string) => { if (id && talks.going === id) stopTalk(); };

/** The person says something: the talk stops, takes the line, and goes on from it. */
function jumpIn(id: string, text: string): boolean {
  const line = clip(text.trim(), LINE_MAX);
  if (!line || !talks.rooms.some((r) => r.id === id)) return false;
  stopTalk();
  changeRoom(id, (room) => addLine(room, 'you', line));
  go(id);
  return true;
}

// ── The talk screens ────────────────────────────────────────────────────────
type Page = { at: 'home' } | { at: 'editor'; id: string | null } | { at: 'new' } | { at: 'room'; id: string };
const HOME: Page = { at: 'home' };

/** A page of its own that scrolls: the list, a character, a new talk. */
function Scroll({ children }: { children: ReactNode }) {
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 12 }} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

function Heading({ children }: { children: string }) {
  const t = useTheme();
  return <Text accessibilityRole="header" style={[txt.eyebrow, { color: t.muted, marginTop: 8, marginBottom: 4 }]}>{children}</Text>;
}

function Problem({ text }: { text: string }) {
  const t = useTheme();
  return text ? <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{text}</Text> : null;
}

/** Make a character, or change or delete one the person made. */
function CharacterEditor({ character, others, done }: { character?: Character; others: Character[]; done: () => void }) {
  const t = useTheme();
  const [emoji, setEmoji] = useState(character?.emoji ?? FACES[0]);
  const [name, setName] = useState(character?.name ?? '');
  const [persona, setPersona] = useState(character?.persona ?? '');
  const [error, setError] = useState('');
  const keep = () => {
    const made: Member = { name: clean(name, NAME_MAX), persona: clean(persona, PERSONA_MAX), emoji: look(emoji) };
    const problem = nameProblem(made.name, others, character?.id)
      || (!character && talks.characters.length >= MAX_CHARACTERS ? words.fullCharacters.replace('{n}', String(MAX_CHARACTERS)) : '');
    if (problem) {
      setError(problem);
      tap('error');
      return;
    }
    setTalks({ characters: character ? talks.characters.map((c) => (c.id === character.id ? { ...c, ...made } : c)) : [...talks.characters, { ...made, id: newId('c') }] });
    save();
    done();
  };
  return (
    <Scroll>
      <Text style={[txt.small, { fontFamily: font.semi, color: t.muted, marginBottom: 6 }]}>{words.look}</Text>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
        {FACES.map((face) => (
          <Pressable
            key={face}
            onPress={() => { tap(); setEmoji(face); }}
            accessibilityRole="radio"
            accessibilityLabel={face}
            accessibilityState={{ checked: face === emoji }}
            style={({ pressed }) => ({ height: 44, aspectRatio: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: t.card, borderWidth: 2, borderColor: face === emoji ? t.accent : t.card, opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={{ fontSize: 22 }}>{face}</Text>
          </Pressable>
        ))}
      </View>
      <Field label={words.name} value={name} onChangeText={(next) => { setName(next); setError(''); }} maxLength={NAME_MAX} autoCapitalize="words" />
      <Field label={words.persona} value={persona} onChangeText={setPersona} placeholder={words.personaHint} multiline maxLength={PERSONA_MAX} style={{ minHeight: 88, textAlignVertical: 'top' }} />
      <Problem text={error} />
      <Button label={words.save} onPress={keep} />
      {!!character && (
        <Button
          plain
          label={words.deleteCharacter}
          onPress={() => {
            setTalks({ characters: talks.characters.filter((c) => c.id !== character.id) });
            save();
            done();
          }}
        />
      )}
    </Scroll>
  );
}

/** Pick who talks and what about. The first picked speaks first. */
function NewTalk({ everyone, start }: { everyone: Character[]; start: (cast: Member[], topic: string) => void }) {
  const t = useTheme();
  const [picked, setPicked] = useState<string[]>([]);
  const [topic, setTopic] = useState('');
  const [error, setError] = useState('');
  const chosen = picked.map((id) => everyone.find((c) => c.id === id)).filter((c): c is Character => !!c);
  const begin = () => {
    const names = chosen.map((c) => fold(c.name));
    const problem = chosen.length < MIN_CAST ? words.needTwo : new Set(names).size !== names.length ? words.sameName : '';
    if (problem) {
      setError(problem);
      tap('error');
      return;
    }
    start(chosen.map(({ name, persona, emoji }) => ({ name, persona, emoji })), clean(topic, TOPIC_MAX));
  };
  return (
    <Scroll>
      <Heading>{words.pick.replace('{n}', String(MAX_CAST))}</Heading>
      {everyone.map((c, i) => {
        const on = picked.includes(c.id);
        const off = !on && chosen.length >= MAX_CAST;
        return (
          <View key={c.id}>
            {i > 0 && <Divider tiles />}
            <Pressable
              onPress={off ? undefined : () => { tap(); setError(''); setPicked(on ? picked.filter((id) => id !== c.id) : [...picked, c.id]); }}
              accessibilityRole="checkbox"
              accessibilityLabel={c.name}
              accessibilityState={{ checked: on, disabled: off }}
              style={({ pressed }) => ({ opacity: off ? 0.4 : pressed ? 0.6 : 1 })}
            >
              <Row label={c.name} detail={c.persona || undefined} tile={c.emoji} right={<Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? t.accent : t.muted} />} />
            </Pressable>
          </View>
        );
      })}
      <View style={{ height: 12 }} />
      <Field label={words.topic} value={topic} onChangeText={setTopic} placeholder={words.topicHint} maxLength={TOPIC_MAX} />
      <Problem text={error} />
      <Button label={words.start} onPress={begin} />
    </Scroll>
  );
}

/** One talk: the lines so far, Start, Keep going or Stop, and a box to say something. */
function TalkRoom({ room, going, error }: { room: Room; going: boolean; error: string }) {
  const t = useTheme();
  const box = useRef<ComponentRef<typeof View>>(null);
  const log = useRef<ComponentRef<typeof ScrollView>>(null);
  const cover = useKeyboardCover(box);
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const toEnd = () => log.current?.scrollToEnd({ animated: true });
  useEffect(() => { if (cover > 0) toEnd(); }, [cover]);
  const say = () => { if (jumpIn(room.id, draft)) setDraft(''); };
  const pill: { icon: IconName; label: string; press: () => void } = going
    ? { icon: 'stop', label: words.stop, press: stopTalk }
    : { icon: 'play', label: room.lines.length ? words.more : words.start, press: () => go(room.id) };
  return (
    <View ref={box} style={{ flex: 1, paddingBottom: cover }}>
      <ScrollView
        ref={log}
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', gap: 10, paddingVertical: 12 }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={toEnd}
      >
        <View style={{ alignItems: 'center', gap: 6, paddingBottom: 8 }}>
          <Text style={{ fontSize: 28 }}>{room.cast.map((m) => m.emoji).join(' ')}</Text>
          {!!room.topic && <Text style={[txt.small, balance, { color: t.muted, textAlign: 'center' }]}>{room.topic}</Text>}
        </View>
        {room.lines.map((line) => {
          const me = line.by === 'you';
          const who = line.by === 'you' ? null : room.cast[line.by];
          return (
            <View key={line.id} style={{ alignSelf: me ? 'flex-end' : 'flex-start', alignItems: me ? 'flex-end' : 'flex-start', maxWidth: '86%', gap: 4 }}>
              <Text style={[txt.small, { fontFamily: font.semi, color: t.muted }]}>{who ? `${who.emoji} ${who.name}` : words.you}</Text>
              <View style={[{ borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 }, me ? { borderBottomEndRadius: 6, ...gradient(t) } : { borderBottomStartRadius: 6, backgroundColor: t.card, borderWidth: 1, borderColor: t.border }]}>
                <Text selectable style={[txt.body, { color: me ? t.onAccent : t.text }]}>{line.text}</Text>
              </View>
            </View>
          );
        })}
        {going && <Dots />}
      </ScrollView>
      <Problem text={error} />
      <View style={{ alignItems: 'center', paddingBottom: 8 }}>
        <Pressable
          onPress={() => { tap(); pill.press(); }}
          accessibilityRole="button"
          accessibilityLabel={pill.label}
          style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
        >
          <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8 }, going ? { backgroundColor: t.raise } : gradient(t)]}>
            <Ionicons name={pill.icon} size={16} color={going ? t.text : t.onAccent} />
            <Text style={[txt.label, { color: going ? t.text : t.onAccent }]}>{pill.label}</Text>
          </View>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingBottom: 10 }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={words.jumpIn}
          accessibilityLabel={words.jumpIn}
          placeholderTextColor={t.muted}
          multiline
          maxLength={LINE_MAX}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyPress={(e) => {
            // With a real keyboard Enter sends and Shift+Enter starts a new line.
            if (e.nativeEvent.key !== 'Enter' || (e.nativeEvent as { shiftKey?: boolean }).shiftKey || coarse()) return;
            e.preventDefault();
            say();
          }}
          style={[{ flex: 1, minHeight: 44, maxHeight: 132, backgroundColor: t.card, color: t.text, borderRadius: 22, borderWidth: 1, borderColor: focused ? t.accent : t.border, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, fontFamily: font.body, fontSize: 16, lineHeight: 22 }, focused && Platform.OS === 'web' && { outlineStyle: 'solid', outlineWidth: 2, outlineColor: t.accent, outlineOffset: 2 }]}
        />
        <IconButton name="arrow-up" label={words.send} onPress={say} disabled={!draft.trim()} filled />
      </View>
    </View>
  );
}

/** Every page of AI talk. The page is held by AiTalk or AiTalkButton, so a sheet opens where it was left. */
function TalkScreens({ page, setPage, onClose, cast }: { page: Page; setPage: (page: Page) => void; onClose?: () => void; cast?: AiCharacter[] }) {
  const t = useTheme();
  const { user, session } = useAuth();
  const key = keyOf(session, user);
  const all = useSyncExternalStore(watchTalks, readTalks, readTalks);
  // Another sign-in's characters and talks are never drawn.
  const now = all.key === key ? all : CLOSED;
  useEffect(() => { openTalks(session, user); }, [key]);

  const given: Character[] = cleanCast(cast ?? BUILT_IN).slice(0, MAX_CHARACTERS).map((m, i) => ({ ...m, id: `g${i}`, given: true }));
  const everyone = [...given, ...now.characters];
  const room = page.at === 'room' ? now.rooms.find((r) => r.id === page.id) : undefined;
  const editing = page.at === 'editor' && page.id ? now.characters.find((c) => c.id === page.id) : undefined;
  // A page whose talk or character is gone (or not read yet) shows the list.
  const shown: Page = !now.ready || (page.at === 'room' && !room) || (page.at === 'editor' && !!page.id && !editing) ? HOME : page;

  // Leaving a talk stops it, by any way out: another page, closing, the app going to the background.
  const open = useRef('');
  const roomId = shown.at === 'room' ? shown.id : '';
  useEffect(() => {
    if (open.current !== roomId) stopIf(open.current);
    open.current = roomId;
  }, [roomId]);
  useEffect(() => {
    const away = AppState.addEventListener('change', (state) => { if (state !== 'active') stopIf(open.current); });
    return () => { away.remove(); stopIf(open.current); };
  }, []);

  const start = (members: Member[], topic: string) => {
    const made: Room = { id: newId('r'), cast: members, topic, lines: [], at: Date.now() };
    setTalks({ rooms: [made, ...talks.rooms].slice(0, MAX_ROOMS) });
    save();
    setPage({ at: 'room', id: made.id });
    go(made.id);
  };
  const title = shown.at === 'room' ? room?.cast.map((m) => m.name).join(', ') ?? ''
    : shown.at === 'new' ? words.newTalk
    : shown.at === 'editor' ? (shown.id ? words.editCharacter : words.newCharacter)
    : words.talkTitle;
  return (
    <View style={{ flex: 1 }}>
      {(shown.at !== 'home' || !!onClose) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 4 }}>
          {shown.at !== 'home' && <IconButton name="chevron-back" label={words.back} onPress={() => setPage(HOME)} />}
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" numberOfLines={1} style={[txt.head, { color: t.text }]}>{title}</Text>
          </View>
          {shown.at === 'room' && (
            <IconButton
              name="trash-outline"
              label={words.deleteTalk}
              onPress={() => {
                stopIf(shown.id);
                setTalks({ rooms: talks.rooms.filter((r) => r.id !== shown.id), error: '' }); // makes room too
                save();
                setPage(HOME);
              }}
            />
          )}
          {!!onClose && <IconButton name="close" label={words.close} onPress={onClose} />}
        </View>
      )}
      {shown.at === 'home' && (
        <Scroll>
          {!now.ready ? <Skeleton rows={3} /> : (
            <>
              {/* A new talk or a character may be the change that did not fit; a talk's own errors stay in the talk. */}
              <Problem text={now.error === words.noRoom ? now.error : ''} />
              <Heading>{words.talks}</Heading>
              {now.rooms.length ? now.rooms.map((r, i) => {
                const last = r.lines[r.lines.length - 1]?.text ?? '';
                return (
                  <View key={r.id}>
                    {i > 0 && <Divider tiles />}
                    <Row
                      index={i}
                      label={r.cast.map((m) => m.name).join(', ')}
                      detail={r.topic || (last.length > 90 ? `${clip(last, 90).trim()}…` : last) || undefined}
                      tile={r.cast[0].emoji}
                      onPress={() => setPage({ at: 'room', id: r.id })}
                      right={<Ionicons name="chevron-forward" size={18} color={t.muted} />}
                    />
                  </View>
                );
              }) : <Empty title={words.noTalks} text={words.noTalksText} />}
              <Button label={words.newTalk} onPress={() => setPage({ at: 'new' })} />
              <Heading>{words.characters}</Heading>
              {everyone.map((c, i) => (
                <View key={c.id}>
                  {i > 0 && <Divider tiles />}
                  <Row
                    label={c.name}
                    detail={c.persona || undefined}
                    tile={c.emoji}
                    right={c.given ? words.given : <Ionicons name="chevron-forward" size={18} color={t.muted} />}
                    onPress={c.given ? undefined : () => setPage({ at: 'editor', id: c.id })}
                  />
                </View>
              ))}
              {now.characters.length < MAX_CHARACTERS
                ? <Button plain label={words.addCharacter} onPress={() => setPage({ at: 'editor', id: null })} />
                : <Text style={[txt.small, { color: t.muted, marginTop: 8 }]}>{words.fullCharacters.replace('{n}', String(MAX_CHARACTERS))}</Text>}
            </>
          )}
        </Scroll>
      )}
      {shown.at === 'editor' && <CharacterEditor key={shown.id || '+'} character={editing} others={everyone} done={() => setPage(HOME)} />}
      {shown.at === 'new' && <NewTalk everyone={everyone} start={start} />}
      {shown.at === 'room' && !!room && <TalkRoom key={room.id} room={room} going={now.going === room.id} error={now.going === null ? now.error : ''} />}
    </View>
  );
}

/** AI talk filling the space it is given: a screen or a tab of its own, in the app's router.
 *  Put it in a Screen without `scroll` (its pages scroll by themselves). `cast` replaces the
 *  built-in characters. Leaving the screen stops a talk. */
export function AiTalk({ cast }: { cast?: AiCharacter[] }) {
  const [page, setPage] = useState<Page>(HOME);
  const room = page.at === 'room' ? page.id : '';
  const away = page.at !== 'home';
  useFocusEffect(useCallback(() => {
    // Android's back button steps back to the list first.
    const back = Platform.OS === 'android' && away ? BackHandler.addEventListener('hardwareBackPress', () => { setPage(HOME); return true; }) : null;
    return () => { back?.remove(); stopIf(room); };
  }, [away, room]));
  return <TalkScreens page={page} setPage={setPage} cast={cast} />;
}

/** A pill that opens AI talk over the whole screen. Closing it, or its screen being left, stops a
 *  talk; it opens where it was left. Put it in a screen of the app's router. */
export function AiTalkButton({ cast }: { cast?: AiCharacter[] }) {
  const t = useTheme();
  const inset = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page>(HOME);
  const room = page.at === 'room' ? page.id : '';
  // The sheet stays up while another screen covers this one: the talk stops all the same.
  useFocusEffect(useCallback(() => () => stopIf(room), [room]));
  const close = () => {
    stopIf(room);
    setOpen(false);
  };
  return (
    <>
      <Pressable
        onPress={() => { tap(); setOpen(true); }}
        accessibilityRole="button"
        accessibilityLabel={words.talkOpen}
        style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
      >
        <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 }, gradient(t)]}>
          <Ionicons name="chatbubbles" size={16} color={t.onAccent} />
          <Text style={[txt.label, { color: t.onAccent }]}>{words.talkOpen}</Text>
        </View>
      </Pressable>
      <Modal visible={open} animationType="slide" onRequestClose={() => (page.at === 'home' ? close() : setPage(HOME))}>
        <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: inset.top, paddingBottom: inset.bottom }}>
          <View style={{ flex: 1, width: '100%', maxWidth: 600, alignSelf: 'center', paddingHorizontal: 16 }}>
            <TalkScreens page={page} setPage={setPage} onClose={close} cast={cast} />
          </View>
        </View>
      </Modal>
    </>
  );
}
