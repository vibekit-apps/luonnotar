// coins, the app side: a wallet of in-app coins and a small shop.
// (Server side, the rules and what is saved: native-features/coins/server.js. What
// is sold and for how much: native-features/coins/catalog.js. Coins are points, not money.)
//
// Import this file only when "coins" is on in native-features/flags.json.
//
//   import { CoinsChip, CoinsShop, grantCoins, useCoins } from '@/native-features/coins/ui';
//   <CoinsChip />                 // this person's coins in a small pill; a tap opens the shop
//   <CoinsShop />                 // the shop itself, for a screen or a tab of its own
//   const { balance, owns, items, daily, buy, refresh, error } = useCoins();
//   if (owns('night-theme')) ...  // how many of an item they have (0 = none)
//
// Only a signed-in person has a wallet: the chip draws nothing for anyone else,
// and the shop then shows a button to app/login.tsx. Every chip, shop and
// useCoins() on every screen share one wallet. daily() collects today's gift and
// buy(id) buys an item; each resolves to true when it worked, and `error` holds
// the server's sentence when it did not. Both are for the person the screen was
// drawn for: kept and called after a sign-out or another sign-in, they send
// nothing. The shop is as tall as its items, so it belongs in a screen that scrolls.
//
// The app can never set a price or a balance: to pay someone for doing something,
// the app's server calls add() in native-features/coins/server.js, and the screen
// then calls refresh(). The owner, signed in on the web version, can give coins
// (or, with a minus, take them): grantCoins({ email, amount }).
//
// The words below are English. Write them in the app's language, and the item
// names in catalog.js and the sentences server.js answers with too (they are
// shown as they come).
import { useRouter } from 'expo-router';
import { Fragment, useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Badge, Button, Card, Divider, Row, Skeleton, tap, txt } from '@/components/ui';
import { ApiError, api, sessionEnded, useAuth } from '@/lib/api';
import { useTheme } from '@/lib/theme';

// Every word this file puts in front of a person. {n}, {name} and {price} are filled in.
const words = {
  title: 'Coins',
  chip: 'Coins: {n}',
  yours: 'Your coins: {n}',
  gift: "Collect today's gift: +{n}",
  giftDone: 'Gift collected. Come back tomorrow.',
  have: 'You have {n}',
  owned: 'Yours',
  get: 'Get {name} for {price} coins',
  signedOut: 'Sign in to use coins.',
  signIn: 'Sign in',
  retry: 'Try again',
  close: 'Close',
};

/** A sentence from the table with its {names} filled in. */
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (all, name) => (name in values ? String(values[name]) : all));

type Wallet = { balance: number; owned: Record<string, number>; daily: { amount: number; ready: boolean }; log: { at: string; amount: number; reason: string }[] };
type Item = { id: string; name: string; about: string; price: number; many: boolean };

// The server answers 404 when the flag is off and this file is still imported:
// then there are no coins, and that is not an error. Only the two reads are
// judged this way: a purchase and a grant have a 404 of their own.
const flagOff = (e: unknown) => e instanceof ApiError && e.status === 404;

// One wallet for the whole app, so a chip and a shop never disagree. `whose` and
// `session` say who `wallet` and `error` are for (the same values as `here` and
// `at` below).
type Shared = { wallet: Wallet | null; whose: string | undefined; session: number | undefined; items: Item[]; off: boolean; error: string };
let shared: Shared = { wallet: null, whose: undefined, session: undefined, items: [], off: false, error: '' };
const listeners = new Set<(s: Shared) => void>();
function show(next: Partial<Shared>) {
  shared = { ...shared, ...next };
  for (const l of listeners) l(shared);
}
const count = (wallet: Wallet | null, id: string) =>
  (wallet && wallet.owned && Object.prototype.hasOwnProperty.call(wallet.owned, id) ? Number(wallet.owned[id]) || 0 : 0);

let here: string | undefined;         // who is here: a user id, '' when nobody is signed in, undefined until useAuth() knows
let at: number | undefined;           // the session `here` is signed in under (useAuth() gives the two together)
let asked = false;                    // the wallet of whoever is here was asked for, and the asking did not fail
let asks = 0;                         // counts the reads, in the order they were made
let applied = 0;                      // reads up to this one are shown or out of date
let reading: Promise<void> | null = null; // the newest read on its way, if any
let changing: number | undefined;     // the session of the gift or purchase last sent: one is on its way while it is the session now
let again = false;                    // a read was set aside for a change, so one more is owed once the change is back
let unread = '';                      // the sentence a failed read put on screen

// All of this lives outside the screens, and a person can sign out, or another
// sign in, with no chip or shop on screen to see it. So nothing here works out
// by itself who is signed in. A screen hands over the person and the session
// that useAuth() gave it together (arrive), every read and change carries its
// session, and lib/api.ts does not send one whose session is over. An answer is
// used only while its session is still the one a screen handed over last, and
// what is kept is given out only to a screen drawn for that same person and
// session (useShared).

// A read's answer can also come back after a later read's: it is used only when
// nothing later is already shown. While a gift or a purchase is on its way it
// is not used either: nobody can tell whether the server read the wallet
// before that change or after it.
function usable(s: number, n: number) {
  if (s !== at || n <= applied) return false;
  if (changing === s) again = true;
  return changing !== s;
}

async function read(s: number, n: number) {
  try {
    const wallet = await api<Wallet>('GET', '/api/coins/wallet', undefined, undefined, { session: s });
    if (!usable(s, n)) return;
    applied = n;
    // A read that works takes a failed read's sentence away, and leaves a failed
    // purchase's up: the read made after one would wipe it before anyone saw it.
    show({ wallet, off: false, error: shared.error === unread ? '' : shared.error });
  } catch (e) {
    // Refused because this person signed in or out: they are gone, nothing to say.
    if (sessionEnded(e) || !usable(s, n)) return;
    if (flagOff(e)) return show({ wallet: null, off: true, error: '' });
    asked = false; // asked again the next time a chip or a shop comes on screen
    unread = (e as Error).message;
    show({ error: unread });
  }
}

/** Read the wallet again: after the app's server paid someone, or on a new day (a new gift). */
function refresh() {
  // Only a signed-in person has a wallet: asking as nobody would only be refused.
  // A read already on its way may have left before the change this one is for,
  // so it does not stand in for it; read() shows whichever was asked last.
  if (!here || at === undefined) return;
  asked = true;
  const mine = read(at, ++asks).then(() => { if (reading === mine) reading = null; });
  reading = mine;
}

/** A screen was drawn for this person, signed in under this session. */
function arrive(who: string, session: number) {
  if (who !== here || session !== at) {
    // Someone else is here now, or the same person signed out and back in: the
    // coins kept go at once, before the answer, and no read made before counts.
    here = who;
    at = session;
    asked = false;
    applied = asks;
    reading = null;
    again = false;
    show({ wallet: null, whose: who, session, error: '' });
  }
  if (!asked) refresh();
}

let listed = false; // the catalog was asked for, and the asking did not fail
async function list() {
  if (listed) return;
  listed = true;
  try {
    const data = await api<{ items?: Item[] }>('GET', '/api/coins/catalog');
    show({ items: data && Array.isArray(data.items) ? data.items : [], off: false });
  } catch (e) {
    listed = false; // asked again the next time a shop comes on screen
    show(flagOff(e) ? { off: true } : { error: (e as Error).message });
  }
}

/** Send a change to the wallet, for the person signed in under session `s`.
 *  True when the server made it. */
async function change(s: number, path: string, body?: unknown): Promise<boolean> {
  // Not for a session that is no longer the one here: that person is gone.
  // And one change at a time: its answer is then the wallet as that change left
  // it, and no later answer can be an older wallet. One asked for meanwhile is not made.
  if (!here || shared.off || s !== at || changing === s) return false;
  const as = here;
  changing = s;
  show({ error: '' });
  try {
    // lib/api.ts does not send it if that session ended and no screen here has seen it yet.
    const data = await api<{ wallet: Wallet }>('POST', path, body, undefined, { session: s });
    if (s !== at) return true;
    show({ wallet: data.wallet });
    tap('success');
    return true;
  } catch (e) {
    // Refused because this person signed in or out (a 401 signs them out in
    // lib/api.ts too): the wallet goes with them, with no sentence and no buzz.
    if (sessionEnded(e) || s !== at) return false;
    show({ error: (e as Error).message });
    tap('error');
    return false;
  } finally {
    if (s === at) {
      changing = undefined;
      // A read that left before this answer may hold the wallet as it was before
      // the change (and a failed change may still have been made): its answer is
      // not shown, and the wallet is read again in its place.
      applied = asks;
      if (reading || again) {
        again = false;
        refresh();
      }
    } else if (as === here) {
      // The same person signed out and back in while this was on its way: the
      // wallet read at that sign-in may be from before the change.
      refresh();
    }
  }
}

/** What is kept, as the person on this screen may see it, and their ways to change it. */
function useShared() {
  // The person and their session come from one answer of useAuth(), so the two belong together.
  const { user, session } = useAuth();
  const [now, setNow] = useState(shared);
  useEffect(() => {
    listeners.add(setNow);
    setNow(shared);
    return () => { listeners.delete(setNow); };
  }, []);
  // A sign-in or sign-out changes whose wallet this is.
  const who = user === undefined ? undefined : user ? user.id : '';
  // So does a sign-in as the same person again, which only the session shows.
  useEffect(() => { if (who !== undefined) arrive(who, session); }, [who, session]);
  // arrive() runs after the screen is drawn. Until it has, what is kept is the
  // last person's, and none of it is given out.
  const mine = now.whose === who && now.session === session;
  return {
    now: mine ? now : { ...now, wallet: null, error: '' },
    user,
    // A gift or a purchase belongs to the session this screen was drawn under.
    daily: () => change(session, '/api/coins/daily'),
    buy: (id: string) => change(session, '/api/coins/buy', { item: String(id) }),
  };
}

/** This person's coins, what they own, what is sold, and the ways to collect the
 *  daily gift and to buy. All zero and empty when nobody is signed in or the
 *  "coins" flag is off. */
export function useCoins() {
  const { now, daily, buy } = useShared();
  useEffect(() => { list(); }, []);
  return {
    balance: now.wallet ? now.wallet.balance : 0,
    owns: (id: string) => count(now.wallet, String(id)),
    wallet: now.wallet,
    items: now.items,
    daily,
    buy,
    refresh,
    error: now.error,
  };
}

/** The owner only, signed in on the web version: give coins to an account, or
 *  with a minus amount take them back. Rejects with the server's sentence. */
export function grantCoins(to: { userId?: string; email?: string; amount: number }) {
  return api<{ userId: string; balance: number }>('POST', '/api/coins/grant', to);
}

function Coin() {
  const t = useTheme();
  return <View style={{ height: 12, aspectRatio: 1, borderRadius: 6, backgroundColor: t.accent2 }} />;
}

/** The shop: this person's coins, today's gift, and what coins buy. Draws
 *  nothing when the "coins" flag is off. */
export function CoinsShop() {
  const t = useTheme();
  const router = useRouter();
  const { now, user, daily, buy } = useShared();
  const [busy, setBusy] = useState(''); // what is being sent: 'daily', an item's id, or nothing
  // A shop that opens starts clean: the last one's error is not its own, and the
  // wallet is read again (a new day brings a new gift) unless a read is on its way.
  useEffect(() => { show({ error: '' }); list(); if (!reading) refresh(); }, []);

  if (now.off) return null;
  const problem = !!now.error && <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{now.error}</Text>;
  if (user === undefined) return <Skeleton rows={2} />;
  if (!user) {
    return (
      <View>
        <Text style={[txt.body, { color: t.muted, marginBottom: 8 }]}>{words.signedOut}</Text>
        <Button label={words.signIn} onPress={() => router.push('/login')} />
      </View>
    );
  }
  const wallet = now.wallet;
  if (!wallet) {
    if (!now.error) return <Skeleton rows={2} />;
    return (
      <View>
        {problem}
        <Button plain label={words.retry} onPress={refresh} />
      </View>
    );
  }
  // One change at a time: a second tap waits for the first one's answer.
  const send = async (what: string, work: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(what);
    await work();
    setBusy('');
  };
  return (
    <View>
      <Text style={[txt.head, { color: t.text, marginBottom: 8 }]}>{fill(words.yours, { n: wallet.balance })}</Text>
      {wallet.daily.amount > 0 && (wallet.daily.ready
        ? <Button label={fill(words.gift, { n: wallet.daily.amount })} onPress={() => send('daily', daily)} loading={busy === 'daily'} />
        : <Text style={[txt.small, { color: t.muted, marginBottom: 12 }]}>{words.giftDone}</Text>)}
      {now.items.length > 0 && (
        <Card>
          {now.items.map((item, i) => {
            const have = count(wallet, item.id);
            const short = wallet.balance < item.price;
            const detail = [item.about, item.many && have ? fill(words.have, { n: have }) : ''].filter(Boolean).join(' · ');
            return (
              <Fragment key={item.id}>
                {i > 0 && <Divider />}
                <Row
                  label={item.name}
                  detail={detail}
                  right={have && !item.many ? <Badge label={words.owned} tone="ok" /> : (
                    <Pressable
                      onPress={() => send(item.id, () => buy(item.id))}
                      disabled={short}
                      accessibilityRole="button"
                      accessibilityLabel={fill(words.get, { name: item.name, price: item.price })}
                      accessibilityState={{ disabled: short, busy: busy === item.id }}
                      style={({ pressed }) => ({ minWidth: 44, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, opacity: short ? 0.4 : pressed || busy === item.id ? 0.6 : 1 })}
                    >
                      <Coin />
                      <Text style={[txt.label, { color: t.accent }]}>{item.price}</Text>
                    </Pressable>
                  )}
                />
              </Fragment>
            );
          })}
        </Card>
      )}
      {problem}
    </View>
  );
}

/** This person's coins in a small pill; a tap opens the shop over the screen.
 *  Draws nothing when nobody is signed in or the "coins" flag is off. */
export function CoinsChip() {
  const t = useTheme();
  const inset = useSafeAreaInsets();
  const { now } = useShared();
  const [open, setOpen] = useState(false);
  const wallet = now.off ? null : now.wallet;
  const has = !!wallet;
  // The shop closes with the wallet (a sign-out), so the next sign-in does not find it open.
  useEffect(() => { if (!has) setOpen(false); }, [has]);
  if (!wallet) return null;
  return (
    <>
      <Pressable
        onPress={() => { tap(); setOpen(true); }}
        accessibilityRole="button"
        accessibilityLabel={fill(words.chip, { n: wallet.balance })}
        style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, borderWidth: 1, borderColor: t.border, backgroundColor: t.card, paddingHorizontal: 12, paddingVertical: 6 }}>
          <Coin />
          <Text style={[txt.label, { color: t.text }]}>{wallet.balance}</Text>
        </View>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          {/* A tap outside the sheet closes it. A screen reader uses the Close button instead. */}
          <Pressable accessible={false} onPress={() => setOpen(false)} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.55)' }} />
          <View style={{ width: '100%', maxWidth: 520, maxHeight: '85%', alignSelf: 'center', backgroundColor: t.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderBottomWidth: 0, borderColor: t.border }}>
            <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 20 + inset.bottom }}>
              <Text accessibilityRole="header" style={[txt.title, { color: t.text, marginBottom: 8 }]}>{words.title}</Text>
              <CoinsShop />
              <Button plain label={words.close} onPress={() => setOpen(false)} />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}
