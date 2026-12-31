// comments, the app side: a thread under anything, with star ratings.
// (Server side and what is saved: native-features/comments/server.js.)
//
// Import this file only when "comments" is on in native-features/flags.json.
//
//   import { Comments, Stars, useRatings } from '@/native-features/comments/ui';
//   <Screen title={recipe.name} scroll>
//     <Comments target={`recipe-${recipe.id}`} />
//   </Screen>
//
// The thing's score on a card or a list row, with no thread there:
//   const { average, count } = useRatings(`recipe-${recipe.id}`);   // null and 0 while nobody has rated
//   <Row label={recipe.name} right={count > 0 && <Stars value={average} />} />
//
// `target` is any name the app gives the thing being talked about (up to 120
// characters). Everyone reads; only a signed-in person writes (anyone else gets
// a button to app/login.tsx); a comment is at most 1000 characters. The thread
// is as tall as its comments, so it belongs in a screen that scrolls. The owner,
// signed in on the web version, gets Hide and Show on each comment; a hidden
// one is shown to the owner only.
//
// Stars: the box has five stars above it (tap one to rate, tap it again to take
// it back), a rated comment shows its stars by the name, and the thing's score
// (each person's newest rating, averaged) sits above the thread once somebody
// has rated. For a thread that is only talk, <Comments stars={false} />.
// <Stars value size /> draws any score, halves too, and is not for tapping.
// useRatings() and the thread share what they read, so the two never disagree,
// and the cards drawn together ask for their scores in one request.
//
// The words below are English. Write them in the app's language, and the
// sentences server.js answers with too (they are shown as they come).
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { I18nManager, Platform, Pressable, Text, View } from 'react-native';
import { Button, Card, Divider, Field, Skeleton, font, tap, txt } from '@/components/ui';
import { ApiError, api, sessionEnded, useAuth } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import { dated } from '../dates';

// Every word this file puts in front of a person.
const words = {
  empty: 'No comments yet.',
  you: 'you',
  box: 'Add a comment',
  write: 'Write something first.',
  send: 'Post',
  signIn: 'Sign in to comment',
  retry: 'Try again',
  hidden: 'Hidden',
  hide: 'Hide',
  show: 'Show',
  rate: 'Tap to rate',
  star: 'star',          // after a number: "1 star"
  stars: 'stars',        // "4 stars"
  outOf: 'out of 5',     // "4.6 out of 5"
  rating: 'rating',      // "1 rating"
  ratings: 'ratings',    // "23 ratings"
  unrated: 'No ratings yet',
};

const MAX_TEXT = 1000;   // the same limits server.js holds
const MAX_TARGET = 120;
const MAX_SCORES = 50;
// The longest list of things one scores request names, in bytes. Node refuses a
// request whose first line and headers pass 16 KB together, before server.js
// ever sees it: this leaves the headers plenty of room.
const MAX_QUERY_BYTES = 6000;

type Comment = { id: string; name: string; text: string; at: string; mine: boolean; rating?: number; hidden?: boolean };
type Ratings = { average: number | null; count: number };

// Each thing's score as last read, one for the whole app, so a card's stars and
// the thread's own line never disagree. A score is the same for every reader,
// so it is kept through a sign-in.
const NONE: Ratings = { average: null, count: 0 };
const scores = new Map<string, Ratings>();
const watchers = new Set<() => void>();
const watch = (changed: () => void) => { watchers.add(changed); return () => { watchers.delete(changed); }; };
// Each thing a card or a thread shows now -> how many show it: only those are read again.
const showing = new Map<string, number>();
function useScore(target: string) {
  const name = target.trim();
  useEffect(() => {
    showing.set(name, (showing.get(name) || 0) + 1);
    return () => { const n = (showing.get(name) || 1) - 1; if (n > 0) showing.set(name, n); else showing.delete(name); };
  }, [name]);
  return useSyncExternalStore(watch, () => scores.get(name) || NONE, () => NONE);
}

// One order for every score on the page: a score is kept unless one with a
// later ticket is already kept for that thing. Every request takes its ticket
// when it is SENT, an add too: of two the one sent later is newer, whichever
// answers first, so a late answer to an earlier add never covers a newer one.
// When an add's answer comes, its things are read again (saved): a read sent
// while the add was on its way may have been answered before the save, and the
// read sent after the answer is newer than both. If that read fails, the add's
// own score is kept in its place (confirmed).
let sent = 0; // the last ticket given
const keptAt = new Map<string, number>(); // thing -> the ticket its kept score came with
function keep(target: string, ratings: Ratings | undefined, ticket: number) {
  const name = target.trim();
  if (!ratings || (keptAt.get(name) || 0) > ticket) return; // no score in the answer, or a newer one is kept
  keptAt.set(name, ticket);
  const old = scores.get(name);
  if (old && old.average === ratings.average && old.count === ratings.count) return;
  scores.set(name, { average: ratings.average, count: ratings.count });
  for (const changed of watchers) changed();
}

// The cards' scores are asked for through one queue: the things asked for in the
// same moment go in one request, tied to no sign-in. One request names up to
// MAX_SCORES things and its list stays within MAX_QUERY_BYTES: more go in more
// requests.
const waiting = new Set<string>();        // things to ask for in the next request
const flying = new Map<string, number>(); // things asked for and not answered yet -> the ticket of that request
/** Ask for a thing's score. One already waiting, or on its way, is not asked for
 *  again, unless `fresh`: then it never joins a request sent before now. */
function ask(target: string, fresh = false) {
  const name = target.trim();
  // One name the server refuses would cost the whole request: it is not sent.
  if (!name || name.length > MAX_TARGET || waiting.has(name) || (!fresh && flying.has(name))) return;
  if (!waiting.size) Promise.resolve().then(sendWaiting);
  waiting.add(name);
}
function sendWaiting() {
  const names = [...waiting];
  waiting.clear();
  let group: string[] = [];
  let query = ''; // the group's names as they go in the address: plain letters, so its length is its bytes
  for (const name of names) {
    let part = '';
    // Half of a character pair cannot go in an address: that name is not asked for.
    try { part = `target=${encodeURIComponent(name)}`; } catch { continue; }
    // One name is at most 9 bytes a character once written so (under 1100 in all), so one always fits alone.
    if (group.length && (group.length >= MAX_SCORES || query.length + 1 + part.length > MAX_QUERY_BYTES)) {
      readScores(group, query);
      group = [];
      query = '';
    }
    group.push(name);
    query += (query ? '&' : '') + part;
  }
  if (group.length) readScores(group, query);
}
async function readScores(names: string[], query: string) {
  const ticket = ++sent;
  for (const name of names) flying.set(name, ticket);
  let read = false;
  try {
    const data = await api<{ scores?: ({ target: string } & Ratings)[] }>('GET', `/api/comments/scores?${query}`);
    for (const score of (data && data.scores) || []) keep(score.target, score, ticket);
    read = true;
  } catch (e) {
    // Too many asks from this address (429): asked again when the server says, from
    // 1 second to a minute on, for the things still on screen.
    if (e instanceof ApiError && e.status === 429) {
      const wait = Math.min(Math.max(e.retryAfter || 5, 1), 60) * 1000;
      setTimeout(() => { for (const name of names) if (showing.has(name)) ask(name); }, wait);
    }
    // The flag is off (404), or the server was not reached: nothing is kept, and a card shows no stars.
  }
  for (const name of names) {
    if (flying.get(name) === ticket) flying.delete(name);
    // The read sent after an add's answer: its score is kept above, or, if it
    // failed, the add's score is, by this read's ticket. That covers a read sent
    // while the add was on its way, never a read sent after this one.
    const added = confirmed.get(name);
    if (added && ticket > added.answered) {
      confirmed.delete(name);
      if (!read) keep(name, added.ratings, ticket);
    }
  }
}

// Each thing shown, read again after an add's answer -> the score that answer
// gave and the last ticket given when the answer came. Held until a read sent
// after that answer is answered. Only the newest add's is ever held: an older add
// answering late changes nothing, even once the newer one's is let go (addedAt).
const confirmed = new Map<string, { ratings: Ratings; answered: number }>();
const addedAt = new Map<string, number>(); // thing -> the ticket of the newest add answered for it
/** An add's answer: the score it gave for a thing (see keep), read again now
 *  if a card or a thread shows it. */
function saved(target: string, ratings: Ratings | undefined, ticket: number) {
  keep(target, ratings, ticket);
  const name = target.trim();
  const newest = (addedAt.get(name) || 0) < ticket;
  if (newest) addedAt.set(name, ticket);
  if (!showing.has(name)) return;
  if (newest && ratings) confirmed.set(name, { ratings, answered: sent });
  ask(name, true);
}

/** A thing's score, { average, count }, for a card or a list row: read when it
 *  comes on screen, and in step with its thread. { average: null, count: 0 }
 *  until it is read, while nobody has rated, and when the flag is off. */
export function useRatings(target: string): Ratings {
  useEffect(() => { ask(target); }, [target]);
  return useScore(target);
}

const FIVE = [1, 2, 3, 4, 5];
const short = (n: number, digits = 0) => n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: 1 });

/** Five stars filled up to `value` (halves too), to look at and not to tap: a
 *  comment's rating, or a thing's average on a card. */
export function Stars({ value, size = 16 }: { value?: number | null; size?: number }) {
  const t = useTheme();
  const v = value || 0;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={v ? `${short(v)} ${words.outOf}` : words.unrated} style={{ flexDirection: 'row', columnGap: 1 }}>
      {FIVE.map((n) => {
        const half = v < n - 0.25 && v >= n - 0.75;
        // The half star's full side leads: it is turned round where the row runs right to left.
        return <Ionicons key={n} name={v >= n - 0.25 ? 'star' : half ? 'star-half' : 'star-outline'} size={size} color={t.accent} style={half && I18nManager.isRTL ? { transform: [{ scaleX: -1 }] } : undefined} />;
      })}
    </View>
  );
}

/** The box's five stars: tap one to rate, tap it again to take the rating back. */
function Rate({ value, onChange }: { value: number; onChange: (stars: number) => void }) {
  const t = useTheme();
  const said = (n: number) => `${n} ${n === 1 ? words.star : words.stars}`;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginStart: -9, marginBottom: 4 }}>
      {FIVE.map((n) => (
        <Pressable
          key={n}
          onPress={() => { tap(); onChange(n === value ? 0 : n); }}
          accessibilityRole="button"
          accessibilityLabel={said(n)}
          accessibilityState={{ selected: n === value }}
          style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
        >
          <Ionicons name={n <= value ? 'star' : 'star-outline'} size={26} color={n <= value ? t.accent : t.muted} />
        </Pressable>
      ))}
      <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.muted, marginStart: 6 }]}>{value ? said(value) : words.rate}</Text>
    </View>
  );
}

// Is this the app's owner? Only the web version can hold the owner's sign-in
// (server.js), so only there is it asked, once.
let ownerAsked: Promise<boolean> | null = null;
const isOwner = () => ownerAsked || (ownerAsked = Platform.OS === 'web'
  ? api<{ owner?: boolean }>('GET', '/api/owner/me').then((me) => !!(me && me.owner), () => false)
  : Promise.resolve(false));

/** The thread for one thing, and the box to add to it. Draws nothing when the
 *  "comments" flag is off. `stars={false}`: no stars on the box and no score line. */
export function Comments({ target, stars = true }: { target: string; stars?: boolean }) {
  // The person and their session come from one answer of useAuth(), so the two belong together.
  const { user, session } = useAuth();
  const who = user === undefined ? undefined : user ? user.id : '';
  // The key makes this a new thread whenever the thing or the person changes
  // (the session shows a sign-in as the same person again): the comments, the
  // words being typed and the error all start empty in that same draw, so
  // nothing of one thread or one person is ever shown in another's.
  return <Thread key={`${session} ${who} ${target}`} target={target} who={who} session={session} stars={stars} />;
}

/** One thing's thread, for one person. Both stay the same for as long as it is on screen. */
function Thread({ target, who, session, stars }: { target: string; who: string | undefined; session: number; stars: boolean }) {
  const t = useTheme();
  const router = useRouter();
  const score = useScore(target);
  const [rating, setRating] = useState(0); // the stars tapped for the comment being written: 0 is none
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [off, setOff] = useState(false);
  const [owner, setOwner] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const reads = useRef(0); // counts the reads, so only the newest one's answer is shown
  // False once this thread is off the screen: an answer that comes after that
  // is for a thread nobody looks at, and changes nothing and buzzes nothing.
  const shown = useRef(false);

  const load = async () => {
    const n = ++reads.current;
    const ticket = ++sent;
    setError('');
    try {
      const data = await api<{ comments: Comment[]; ratings?: Ratings }>('GET', `/api/comments/list?target=${encodeURIComponent(target)}`, undefined, undefined, { session });
      // The score is the thing's and the same for everyone, so it is kept by its
      // ticket alone, whoever is here now. The comments are this thread's own.
      keep(target, data.ratings, ticket);
      if (!shown.current || n !== reads.current) return;
      setOff(false);
      setComments(data.comments);
    } catch (e) {
      // Refused because this person signed in or out: they are gone, nothing to say.
      if (!shown.current || n !== reads.current || sessionEnded(e)) return;
      // 404 is the server saying the flag is off: no thread, and not an error.
      if (e instanceof ApiError && e.status === 404) setOff(true);
      else setError((e as Error).message);
    }
  };

  // Once per thread (see the key above). Read once it is known who is here:
  // which comments are theirs depends on who asks.
  useEffect(() => {
    shown.current = true;
    isOwner().then((yes) => { if (shown.current) setOwner(yes); });
    if (who !== undefined) load();
    return () => { shown.current = false; };
  }, []);

  const add = async () => {
    const text = draft.trim();
    const picked = rating;
    const given = stars ? picked : 0; // a thread with no stars sends none, whatever was tapped before
    // Stars with no words are sent: server.js says whether they are enough (RATING_ALONE).
    if (!text && !given) { setError(words.write); return; }
    const n = reads.current;
    const ticket = ++sent;
    setError('');
    setBusy(true);
    try {
      const { comment, ratings, others } = await api<{ comment: Comment; ratings?: Ratings; others?: ({ target: string } & Ratings)[] }>('POST', '/api/comments/add', given ? { target, text, rating: given } : { target, text }, undefined, { session });
      // The score after this comment was saved (every add answers with it), and the
      // scores of other things whose oldest rating the caps took out for it. Kept by
      // the ticket taken when the add was sent, then read again (see keep).
      saved(target, ratings, ticket);
      for (const other of others || []) saved(other.target, other, ticket);
      if (!shown.current) return;
      // Not added to a thread that was read again meanwhile.
      if (n === reads.current) setComments((prev) => [...(prev || []), comment]);
      setDraft('');
      // The stars stay tapped while the add is on its way: only the ones it sent are cleared.
      setRating((now) => (now === picked ? 0 : now));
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
  const hide = async (c: Comment) => {
    const n = reads.current;
    setError('');
    try {
      await api('POST', '/api/comments/hide', { id: c.id, hidden: !c.hidden });
      if (shown.current && n === reads.current) setComments((prev) => prev && prev.map((x) => (x.id === c.id ? { ...x, hidden: !c.hidden } : x)));
      if (c.rating) ask(target, true); // a hidden comment's rating counts for nobody: the score is read again, after the hide
    } catch (e) {
      if (!shown.current) return;
      setError((e as Error).message);
      tap('error');
    }
  };

  if (off) return null;
  const problem = !!error && <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{error}</Text>;
  if (comments === null) {
    if (!error) return <Skeleton rows={2} />;
    return (
      <View>
        {problem}
        <Button plain label={words.retry} onPress={load} />
      </View>
    );
  }
  const average = score.average === null ? '' : short(score.average, 1);
  const rated = `${score.count} ${score.count === 1 ? words.rating : words.ratings}`;
  return (
    <View>
      {stars && score.count > 0 && (
        <View accessible accessibilityLabel={`${average} ${words.outOf}, ${rated}`} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, marginBottom: 10 }}>
          <Stars value={score.average} />
          <Text style={[txt.label, { color: t.text }]}>{average}</Text>
          <Text style={[txt.small, { color: t.muted }]}>{rated}</Text>
        </View>
      )}
      <Card>
        {!comments.length && <Text style={[txt.body, { color: t.muted }]}>{words.empty}</Text>}
        {comments.map((c, i) => (
          <Fragment key={c.id}>
            {i > 0 && <Divider />}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 10 }}>
              <View style={{ flex: 1, opacity: c.hidden ? 0.55 : 1 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8 }}>
                  <Text style={[txt.label, { color: t.text }]}>{c.mine ? `${c.name} (${words.you})` : c.name}</Text>
                  {!!c.rating && <Stars value={c.rating} size={13} />}
                  <Text style={[txt.small, { color: t.muted }]}>
                    {dated(new Date(c.at), { month: 'short', day: 'numeric' })}
                    {c.hidden ? ` · ${words.hidden}` : ''}
                  </Text>
                </View>
                {!!c.text && <Text style={[txt.body, { color: t.text, marginTop: 2 }]}>{c.text}</Text>}
              </View>
              {owner && (
                <Pressable
                  onPress={() => hide(c)}
                  accessibilityRole="button"
                  accessibilityLabel={c.hidden ? words.show : words.hide}
                  style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center', marginStart: 8, opacity: pressed ? 0.6 : 1 })}
                >
                  <Text style={[txt.small, { fontFamily: font.semi, color: t.accent }]}>{c.hidden ? words.show : words.hide}</Text>
                </Pressable>
              )}
            </View>
          </Fragment>
        ))}
      </Card>
      {who ? (
        <>
          {stars && <Rate value={rating} onChange={setRating} />}
          <Field label={words.box} value={draft} onChangeText={setDraft} multiline maxLength={MAX_TEXT} />
          {problem}
          <Button label={words.send} onPress={add} loading={busy} />
        </>
      ) : (
        <>
          {problem}
          <Button label={words.signIn} onPress={() => router.push('/login')} />
        </>
      )}
    </View>
  );
}
