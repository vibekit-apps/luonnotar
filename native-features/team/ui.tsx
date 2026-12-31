// team, the app side: each account's role, a calm wait for approval, and the
// list of accounts for whoever runs it.
// (Server side, the two settings ROLES and APPROVAL, and how a route the app
// writes checks a role: native-features/team/server.js.)
//
// Import this file only when "team" is on in native-features/flags.json.
//
//   import { TeamGate, TeamJoin, TeamList, useTeam } from '@/native-features/team/ui';
//   <TeamGate>...</TeamGate>               // for people who are let in; someone still waiting sees a calm card
//   <TeamGate role="staff">...</TeamGate>  // the same, for one role ("staff coach": either)
//   <TeamList />                           // the accounts: search, approve, set a role, invite (the owner also blocks)
//   <TeamJoin />                           // a box for an invite code
//   const { role, pending, manager, is, join, refresh, error } = useTeam();
//   if (is('staff')) ...                   // signed in, let in, and staff; is() alone: any role
//
// TeamGate hides a part of a screen, which is for looks: what must stay private
// is checked on the server, with team.need(req, 'staff') in the route. To
// someone signed out the gate shows a button to app/login.tsx; to someone with
// another role, nothing.
//
// TeamList draws nothing for anyone but the owner and the managers. The owner
// signs in on the web version only, so there the owner sees everything: the
// list, Invite, and "Make a manager". A manager is an account the owner trusts:
// on the phone a manager approves and sets roles, but never blocks an account
// or changes a manager. The list is as tall as its rows, so it belongs in a screen
// that scrolls. A tap on a row, or a press and hold, opens what can be done.
//
// An invite is a code. On the web it is also a link (/?invite=<code>): whoever
// opens it and signs in gets the invite's role with nothing to type. On the
// phone they type the code into <TeamJoin />, or the app calls join(code).
//
// The words below are English. Write them in the app's language, and the
// sentences server.js answers with too (they are shown as they come). Role
// names are shown as ROLES spells them.
import { useRouter } from 'expo-router';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, Share, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Badge, Button, Card, Divider, Empty, Field, Row, Skeleton, tap, txt } from '@/components/ui';
import { ApiError, api, sessionEnded, useAuth } from '@/lib/api';
import { useTheme } from '@/lib/theme';

// Every word this file puts in front of a person. {n}, {all}, {name} and {role} are filled in.
const words = {
  waiting: 'Waiting for approval',
  waitingText: 'Your account is ready. You can come in as soon as you are approved.',
  check: 'Check again',
  haveCode: 'I have an invite code',
  code: 'Invite code',
  useCode: 'Use invite',
  joined: 'Invite accepted',
  signedOut: 'Sign in to continue.',
  signIn: 'Sign in',
  retry: 'Try again',
  close: 'Close',
  people: 'People: {n}',
  peopleWaiting: 'People: {n} · Waiting: {w}',
  search: 'Search',
  find: 'Name, email or role',
  none: 'Nobody matches that search',
  empty: 'No accounts yet',
  emptyText: 'People show up here when they sign up.',
  more: 'Showing {n} of {all}. Search to find the others.',
  noName: 'No name',
  manage: 'Manage {name}',
  pending: 'Waiting',
  blocked: 'Blocked',
  manager: 'Manager',
  approve: 'Approve',
  approveName: 'Approve {name}',
  role: 'Role',
  block: 'Block',
  unblock: 'Unblock',
  blockNote: 'A blocked account is signed out and cannot sign in.',
  makeManager: 'Make a manager',
  dropManager: 'Remove as manager',
  managerNote: 'A manager can approve and set roles from the phone. Only you can block an account or change a manager.',
  ownerOnly: 'Only the owner can change a manager.',
  invite: 'Invite',
  inviteTitle: 'Invite people',
  inviteText: 'Whoever signs in with the invite gets this role.',
  skip: 'Let them in without approval',
  make: 'Make an invite',
  share: 'Share',
  copied: 'Copied',
  remove: 'Remove',
  used: '{role} · used: {n}',
};

/** A sentence from the table with its {names} filled in. */
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (all, name) => (name in values ? String(values[name]) : all));

type Me = { role: string; pending: boolean; manager: boolean; roles: string[] };
type Account = { id: string; email: string; name: string | null; createdAt: string; blocked: boolean; role: string; pending: boolean; manager: boolean };
type People = { accounts: Account[]; roles: string[]; approval: boolean; owner: boolean };
type Invite = { code: string; role: string; approve: boolean; at: string; used: number };

const SHOW = 50; // rows drawn at once; the search finds the others
const CODE = /^[A-Za-z0-9_-]{12}$/;

// The server answers 404 when the flag is off and this file is still imported:
// then there is no team, and that is not an error. (A bad invite has a 404 of
// its own, so only the reads are judged this way.)
const flagOff = (e: unknown) => e instanceof ApiError && e.status === 404;

// On the web an invite arrives in the address. It is kept here, for this visit,
// until someone is signed in to use it, and it is used once.
const page = Platform.OS === 'web' ? (globalThis as { location?: { search?: string; origin?: string } }).location : undefined;
const arrived = /[?&]invite=([^&#]+)/.exec(String((page && page.search) || ''));
let held = arrived && CODE.test(arrived[1]) ? arrived[1] : '';
/** What the owner hands out: a link on the web, the bare code anywhere else. */
const linkOf = (code: string) => (page && page.origin ? `${page.origin}/?invite=${code}` : code);

// Is this the app's owner? Only the web version can hold the owner's sign-in
// (see server.js), so in Expo Go this is always no. Asked once.
let ownerAsked: Promise<boolean> | null = null;
const isOwner = () => ownerAsked || (ownerAsked = Platform.OS === 'web'
  ? api<{ owner?: boolean }>('GET', '/api/owner/me').then((me) => !!(me && me.owner), () => false)
  : Promise.resolve(false));

// One answer to "who am I here" for the whole app, so a gate and a list never
// disagree. `whose` and `session` say who `me` and `error` are for. Nothing here
// works out by itself who is signed in: a screen hands over the person and the
// session useAuth() gave it together (arrive), every call carries its session,
// and an answer is used only while that session is still the one handed over last.
type Shared = { me: Me | null; whose: string | undefined; session: number | undefined; off: boolean; error: string };
let shared: Shared = { me: null, whose: undefined, session: undefined, off: false, error: '' };
const listeners = new Set<(s: Shared) => void>();
function show(next: Partial<Shared>) {
  shared = { ...shared, ...next };
  for (const l of listeners) l(shared);
}

let here: string | undefined; // who is here: a user id, '' when nobody is signed in, undefined until useAuth() knows
let at: number | undefined;   // the session `here` is signed in under
let asked = false;            // whoever is here was asked about, and the asking did not fail
let asks = 0;                 // counts the reads and the joins; only the newest one's answer is shown
let unread = '';              // the sentence a failed read put on screen

async function read(s: number, n: number) {
  try {
    const me = await api<Me>('GET', '/api/team/me', undefined, undefined, { session: s });
    // A read that works takes a failed read's sentence away, and leaves a failed
    // invite's up: the read made after one would wipe it before anyone saw it.
    if (s === at && n === asks) show({ me, off: false, error: shared.error === unread ? '' : shared.error });
  } catch (e) {
    // Refused because this person signed in or out: they are gone, nothing to say.
    if (sessionEnded(e) || s !== at || n !== asks) return;
    if (flagOff(e)) return show({ me: null, off: true, error: '' });
    asked = false; // asked again the next time a gate or a list comes on screen
    unread = (e as Error).message;
    show({ error: unread });
  }
}

/** Ask again: after an approval that may have come, or a role that may have changed. */
function refresh(): Promise<void> {
  if (!here || at === undefined) return Promise.resolve();
  asked = true;
  return read(at, ++asks);
}

/** Use an invite, for the person signed in under session `s`. True when it worked. */
async function join(s: number, code: string): Promise<boolean> {
  if (!here || shared.off || s !== at) return false;
  const n = ++asks; // a read on its way is older than this answer
  show({ error: '' });
  try {
    const me = await api<Me>('POST', '/api/team/join', { invite: String(code || '').trim() }, undefined, { session: s });
    if (s !== at) return true;
    if (n === asks) show({ me, off: false });
    else refresh();
    tap('success');
    return true;
  } catch (e) {
    if (sessionEnded(e) || s !== at) return false;
    show({ error: (e as Error).message });
    tap('error');
    if (n === asks) refresh();
    return false;
  }
}

/** A screen was drawn for this person, signed in under this session. */
function arrive(who: string, session: number) {
  if (who !== here || session !== at) {
    // Someone else is here now: what is kept goes at once, before the answer.
    here = who;
    at = session;
    asked = false;
    asks += 1;
    show({ me: null, whose: who, session, error: '' });
  }
  if (asked || !who) return;
  if (!held) return void refresh();
  // The invite that came in the address, now that someone is signed in. Its
  // answer is the same as the read's.
  const code = held;
  held = '';
  asked = true;
  join(session, code);
}

/** What is kept, as the person on this screen may see it. */
function useShared() {
  // The person and their session come from one answer of useAuth(), so the two belong together.
  const { user, session } = useAuth();
  const [now, setNow] = useState(shared);
  useEffect(() => {
    listeners.add(setNow);
    setNow(shared);
    return () => { listeners.delete(setNow); };
  }, []);
  const who = user === undefined ? undefined : user ? user.id : '';
  useEffect(() => { if (who !== undefined) arrive(who, session); }, [who, session]);
  // arrive() runs after the screen is drawn. Until it has, what is kept is the
  // last person's, and none of it is given out.
  const mine = now.whose === who && now.session === session;
  return { now: mine ? now : { ...now, me: null, error: '' }, user, session, join: (code: string) => join(session, code) };
}

/** This person's role and standing. `is('staff')` is true for someone signed in,
 *  let in and staff; `is()` for anyone let in. All empty and false when nobody is
 *  signed in or the "team" flag is off. */
export function useTeam() {
  const { now, join: use } = useShared();
  const me = now.me;
  return {
    role: me ? me.role : '',
    pending: !!me && me.pending,
    manager: !!me && me.manager && !me.pending,
    roles: me ? me.roles : [],
    is: (...roles: string[]) => !!me && !me.pending && (roles.length === 0 || roles.includes(me.role)),
    join: use,
    refresh,
    error: now.error,
  };
}

/** A box for an invite code and its button. Draws nothing when nobody is
 *  signed in or the "team" flag is off. */
export function TeamJoin() {
  const t = useTheme();
  const { now, user, join: use } = useShared();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  if (now.off || !user) return null;
  const send = async () => {
    if (busy || !code.trim()) return;
    setBusy(true);
    setDone(false);
    const ok = await use(code);
    setBusy(false);
    setDone(ok);
    if (ok) setCode('');
  };
  return (
    <View>
      <Field label={words.code} value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} returnKeyType="go" onSubmitEditing={send} />
      {!!now.error && <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{now.error}</Text>}
      {done && !now.error && <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.ok, marginBottom: 8 }]}>{words.joined}</Text>}
      <Button label={words.useCode} onPress={send} loading={busy} />
    </View>
  );
}

/** What someone sees while they wait to be let in: no error, one way to look again. */
function Waiting() {
  const [typing, setTyping] = useState(false);
  return (
    <View>
      <Empty title={words.waiting} text={words.waitingText} action={words.check} onAction={refresh} />
      {typing ? <TeamJoin /> : <Button plain label={words.haveCode} onPress={() => setTyping(true)} />}
    </View>
  );
}

/** Shows its children to people who are let in (with `role`, only to that role;
 *  several roles with a space between). Someone waiting for approval sees a calm
 *  card in their place, someone signed out a way to sign in. Draws nothing when
 *  the "team" flag is off. */
export function TeamGate({ role, children }: { role?: string; children: ReactNode }) {
  const t = useTheme();
  const router = useRouter();
  const { now, user } = useShared();
  if (now.off) return null;
  if (user === undefined) return <Skeleton rows={2} />;
  if (!user) {
    return (
      <View>
        <Text style={[txt.body, { color: t.muted, marginBottom: 8 }]}>{words.signedOut}</Text>
        <Button label={words.signIn} onPress={() => router.push('/login')} />
      </View>
    );
  }
  const me = now.me;
  if (!me) {
    if (!now.error) return <Skeleton rows={2} />;
    return (
      <View>
        <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{now.error}</Text>
        <Button plain label={words.retry} onPress={refresh} />
      </View>
    );
  }
  if (me.pending) return <Waiting />;
  const wanted = String(role || '').split(/\s+/).filter(Boolean);
  return wanted.length > 0 && !wanted.includes(me.role) ? null : <>{children}</>;
}

/** A sheet that rises from the bottom of the screen, with its title and a Close button. */
function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const t = useTheme();
  const inset = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        {/* A tap outside the sheet closes it. A screen reader uses the Close button instead. */}
        <Pressable accessible={false} onPress={onClose} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.55)' }} />
        <View style={{ width: '100%', maxWidth: 520, maxHeight: '85%', alignSelf: 'center', backgroundColor: t.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderBottomWidth: 0, borderColor: t.border }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: 20 + inset.bottom }}>
            <Text accessibilityRole="header" style={[txt.title, { color: t.text, marginBottom: 8 }]}>{title}</Text>
            {children}
            <Button plain label={words.close} onPress={onClose} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** The roles as a row of pills, the chosen one filled in. */
function Pick({ roles, value, onPick }: { roles: string[]; value: string; onPick: (role: string) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
      {roles.map((role) => {
        const on = role === value;
        return (
          <Pressable
            key={role}
            onPress={() => { if (!on) { tap(); onPick(role); } }}
            accessibilityRole="button"
            accessibilityLabel={role}
            accessibilityState={{ selected: on }}
            style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accent : t.card, opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={[txt.label, { color: on ? t.onAccent : t.text }]}>{role}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A small text button for a row: Approve, Share, Remove. */
function Small({ label, says, onPress, quiet }: { label: string; says?: string; onPress: () => void; quiet?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => { tap(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={says || label}
      style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, opacity: pressed ? 0.6 : 1 })}
    >
      <Text style={[txt.label, { color: quiet ? t.muted : t.accent }]}>{label}</Text>
    </Pressable>
  );
}

/** Hand an invite on: the share sheet where there is one, the clipboard where
 *  there is not. True when it was copied. */
async function pass(link: string): Promise<boolean> {
  const nav = (globalThis as { navigator?: { share?: unknown; clipboard?: { writeText(text: string): Promise<void> } } }).navigator;
  try {
    if (Platform.OS !== 'web' || (nav && nav.share)) {
      await Share.share({ message: link });
      return false;
    }
    if (!nav || !nav.clipboard) return false;
    await nav.clipboard.writeText(link);
    return true;
  } catch {
    return false; // closed without sharing, or not allowed: the invite is on screen to select
  }
}

/** The accounts, for the owner (on the web) or a manager: search, a role on
 *  every row, the people waiting first. A tap on a row, or a press and hold,
 *  opens a sheet to approve and set the role; the owner's sheet also blocks
 *  and names managers, and the owner's Invite makes a link. Draws nothing for anyone
 *  else, or when the "team" flag is off. */
export function TeamList() {
  const t = useTheme();
  const { now, session } = useShared();
  const [owner, setOwner] = useState(false);
  const [kept, setKept] = useState<{ session: number; people: People } | null>(null);
  const [tries, setTries] = useState(0);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState('');       // the account whose sheet is open
  const [inviting, setInviting] = useState(false);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [draft, setDraft] = useState({ role: '', approve: false });
  const [copied, setCopied] = useState('');       // the invite just copied
  const [busy, setBusy] = useState('');           // what is being sent, one thing at a time

  useEffect(() => {
    let on = true;
    isOwner().then((yes) => { if (on) setOwner(yes); });
    return () => { on = false; };
  }, []);

  const runs = !now.off && (owner || (!!now.me && now.me.manager && !now.me.pending));
  useEffect(() => {
    setPicked('');
    setInviting(false);
    if (!runs) {
      setKept(null);
      return;
    }
    let on = true;
    api<People>('GET', '/api/team/accounts', undefined, undefined, { session }).then(
      (people) => { if (on) { setKept({ session, people }); setError(''); } },
      (e) => {
        // No longer the owner, or no longer a manager: the list goes, and who
        // this is is asked again. Not skipped for a screen that has moved on: a
        // 401 starts a new session (lib/api.ts), and the list must not be asked
        // for again under each new one.
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          ownerAsked = null;
          setOwner(false);
          refresh();
        }
        if (!on || sessionEnded(e)) return;
        if (flagOff(e)) return show({ off: true });
        setError((e as Error).message);
      },
    );
    return () => { on = false; };
  }, [runs, session, tries]);

  // Kept for one session: after a sign-out or another sign-in none of it is drawn.
  const people = runs && kept && kept.session === session ? kept.people : null;
  if (!runs) return null;
  const problem = !!error && <Text accessibilityLiveRegion="polite" style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{error}</Text>;
  if (!people) {
    if (!error) return <Skeleton rows={3} />;
    return (
      <View>
        {problem}
        <Button plain label={words.retry} onPress={() => { setError(''); setTries(tries + 1); }} />
      </View>
    );
  }

  // One thing at a time: a second tap waits for the first one's answer.
  const act = async (what: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setError('');
    try {
      await work();
      tap('success');
    } catch (e) {
      if (sessionEnded(e)) return;
      setError((e as Error).message);
      tap('error');
    } finally {
      setBusy('');
    }
  };
  const change = (id: string, what: string, body: object) => act(what, async () => {
    const data = await api<{ account: Partial<Account> }>('POST', '/api/team/account', { id, ...body }, undefined, { session });
    setKept((was) => (was && was.session === session
      ? { session, people: { ...was.people, accounts: was.people.accounts.map((a) => (a.id === id ? { ...a, ...data.account } : a)) } }
      : was));
  });
  const openInvites = () => {
    setError('');
    setCopied('');
    setInviting(true);
    api<{ invites?: Invite[] }>('GET', '/api/team/invites').then(
      (data) => setInvites(data && Array.isArray(data.invites) ? data.invites : []),
      (e) => setError((e as Error).message),
    );
  };
  const makeInvite = () => act('invite', async () => {
    const data = await api<{ invite: Invite }>('POST', '/api/team/invites', { role: draft.role || people.roles[0], approve: draft.approve });
    setInvites((all) => [data.invite, ...all]);
  });
  const removeInvite = (code: string) => act(code, async () => {
    await api('POST', '/api/team/invites/remove', { code });
    setInvites((all) => all.filter((i) => i.code !== code));
  });

  const nameOf = (a: Account) => a.name || a.email || words.noName;
  // A manager never changes another manager (or themself); the owner changes anyone.
  const may = (a: Account) => people.owner || !a.manager;
  const open = (id: string) => { setError(''); setPicked(id); };
  const q = query.trim().toLowerCase();
  const found = people.accounts.filter((a) => !q || [a.name, a.email, a.role].some((v) => String(v || '').toLowerCase().includes(q)));
  const waiting = people.accounts.filter((a) => a.pending).length;
  const person = people.accounts.find((a) => a.id === picked);

  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <Text style={[txt.small, { color: t.muted }]}>
          {fill(waiting ? words.peopleWaiting : words.people, { n: people.accounts.length, w: waiting })}
        </Text>
        {people.owner && <Small label={words.invite} onPress={openInvites} />}
      </View>
      {people.accounts.length > 6 && (
        <Field label={words.search} placeholder={words.find} value={query} onChangeText={setQuery} autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
      )}
      {people.accounts.length === 0 && <Empty title={words.empty} text={words.emptyText} />}
      {people.accounts.length > 0 && found.length === 0 && <Text style={[txt.body, { color: t.muted, marginBottom: 12 }]}>{words.none}</Text>}
      {found.length > 0 && (
        <Card>
          {found.slice(0, SHOW).map((a, i) => (
            <Fragment key={a.id}>
              {i > 0 && <Divider tiles />}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Pressable
                  onPress={() => open(a.id)}
                  onLongPress={() => { tap(); open(a.id); }}
                  accessibilityRole="button"
                  accessibilityLabel={fill(words.manage, { name: nameOf(a) })}
                  style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.6 : a.blocked ? 0.55 : 1 })}
                >
                  <Row
                    label={nameOf(a)}
                    detail={a.name ? a.email : undefined}
                    tile={nameOf(a).slice(0, 1)}
                    tint={a.pending ? t.accent2 : undefined}
                    right={(
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        {a.blocked ? <Badge label={words.blocked} tone="danger" />
                          : a.pending ? !may(a) && <Badge label={words.pending} tone="accent" />
                            : a.manager && <Badge label={words.manager} tone="ok" />}
                        <Badge label={a.role} />
                      </View>
                    )}
                  />
                </Pressable>
                {a.pending && may(a) && (
                  <Small label={words.approve} says={fill(words.approveName, { name: nameOf(a) })} onPress={() => change(a.id, a.id, { approved: true })} />
                )}
              </View>
            </Fragment>
          ))}
        </Card>
      )}
      {found.length > SHOW && <Text style={[txt.small, { color: t.muted, marginBottom: 12 }]}>{fill(words.more, { n: SHOW, all: found.length })}</Text>}
      {!person && !inviting && problem}

      <Sheet open={!!person} title={person ? nameOf(person) : ''} onClose={() => setPicked('')}>
        {!!person && (
          <View>
            {!!person.name && <Text selectable style={[txt.body, { color: t.muted, marginBottom: 12 }]}>{person.email}</Text>}
            {may(person) ? (
              <View>
                <Text style={[txt.small, { color: t.muted, marginBottom: 6 }]}>{words.role}</Text>
                <Pick roles={people.roles} value={person.role} onPick={(role) => change(person.id, role, { role })} />
                {person.pending && <Button label={words.approve} loading={busy === person.id} onPress={() => change(person.id, person.id, { approved: true })} />}
                {people.owner && (
                  <View>
                    <Button plain label={person.manager ? words.dropManager : words.makeManager} loading={busy === 'manager'} onPress={() => change(person.id, 'manager', { manager: !person.manager })} />
                    <Text style={[txt.small, { color: t.muted, textAlign: 'center', marginBottom: 8 }]}>{words.managerNote}</Text>
                    <Button plain label={person.blocked ? words.unblock : words.block} loading={busy === 'block'} onPress={() => change(person.id, 'block', { blocked: !person.blocked })} />
                    {!person.blocked && <Text style={[txt.small, { color: t.muted, textAlign: 'center', marginBottom: 8 }]}>{words.blockNote}</Text>}
                  </View>
                )}
              </View>
            ) : (
              <Text style={[txt.body, { color: t.muted, marginBottom: 12 }]}>{words.ownerOnly}</Text>
            )}
            {problem}
          </View>
        )}
      </Sheet>

      <Sheet open={inviting} title={words.inviteTitle} onClose={() => setInviting(false)}>
        <Text style={[txt.body, { color: t.muted, marginBottom: 12 }]}>{words.inviteText}</Text>
        <Pick roles={people.roles} value={draft.role || people.roles[0]} onPick={(role) => setDraft({ ...draft, role })} />
        {people.approval && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, marginBottom: 8 }}>
            <Text style={[txt.body, { flex: 1, color: t.text }]}>{words.skip}</Text>
            <Switch accessibilityLabel={words.skip} value={draft.approve} onValueChange={(approve) => setDraft({ ...draft, approve })} trackColor={{ true: t.accent, false: t.border }} />
          </View>
        )}
        <Button label={words.make} loading={busy === 'invite'} onPress={makeInvite} />
        {problem}
        {invites.map((invite) => (
          <View key={invite.code} style={{ borderTopWidth: 1, borderColor: t.border, paddingTop: 10, marginTop: 4 }}>
            <Text selectable style={[txt.small, { color: t.text }]}>{linkOf(invite.code)}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[txt.small, { flex: 1, color: t.muted }]}>{fill(words.used, { role: invite.role, n: invite.used })}</Text>
              <Small
                label={copied === invite.code ? words.copied : words.share}
                onPress={() => { pass(linkOf(invite.code)).then((done) => setCopied(done ? invite.code : '')); }}
              />
              <Small quiet label={words.remove} onPress={() => removeInvite(invite.code)} />
            </View>
          </View>
        ))}
      </Sheet>
    </View>
  );
}
