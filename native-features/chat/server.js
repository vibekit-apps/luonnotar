// chat: signed-in people post short messages into a room; everyone let in reads
// them; the owner can hide one. A room is any id the app picks: 'main' for one
// chat for everybody, or one per item or per topic. Every room is public: anyone
// who opens the app reads any room, anyone signed in writes in any, and a room's
// name hides nothing. So private talk (a team's, an order's) does not go in one.
//
//   GET  /api/chat/list?room=<id>[&after=<cursor> | &from=<cursor>]
//        -> { room, signedIn, owner, messages: [{ id, name, text, at, mine, hidden? }], hidden: [id], gone?: [id], cursor }
//   POST /api/chat/send  { room, text }  -> 201 { message }   (signed in)
//   POST /api/chat/hide  { id, hidden }  -> { id, hidden }    (owner)
//
// The app asks for the newest messages once, then every few seconds for what came
// after the `cursor` it was given (no socket stays open). Each answer also lists the
// room's hidden messages, so a message the owner hides goes from screens that
// already show it. When who sees what changes (the owner signs in or out, or a
// message is shown again), the app reads everything `from` the oldest one it
// shows (a room holds at most MAX_PER_ROOM), so a message shown again comes back
// even when it is older than the rest. Messages are oldest first.
//
// Who is writing comes from the starter's own accounts (lib/auth.js). Without
// them, reading still works and sending answers 401. A message keeps the writer's
// name as it was that day and never their email. Hidden ones are left out for
// everyone but the owner, who signs in on the web version of the app.
// What a blocked or deleted account wrote is left out for everyone (leftOut).
// (The app side: native-features/chat/ui.tsx.)
//
// Saved one file per message (guard.records), named by the message's id, and one
// empty marker per hidden message, so sending, hiding or showing never rewrites
// another message, whichever copy of the app took it (a deploy runs two for a
// moment on the same disk):
//   lib/data/chat/messages/<id>.json   { room, userId, name, text, at }
//   lib/data/chat/hidden/<id>.json     {}
'use strict';

const crypto = require('crypto');
const guard = require('./guard');

// An id is <room>-<when>-<random>: a hash of the room, the time in milliseconds, a
// random tail. So a room's messages, and the oldest of all, are found from the file
// names alone, and sorting the names puts the oldest first.
const ID = /^[0-9a-f]{16}-[0-9a-z]{9}-[0-9a-f]{12}$/;
const CURSOR = /^[0-9a-z]{9}-[0-9a-f]{12}$/;
const tagOf = (room) => crypto.createHash('sha256').update(room).digest('hex').slice(0, 16);
const newId = (room) => `${tagOf(room)}-${Date.now().toString(36).padStart(9, '0')}-${crypto.randomBytes(6).toString('hex')}`;
const age = (id) => id.slice(17); // the id without its room: when, then the random tail
const MAX_TEXT = 500;         // characters in one message
const MAX_ROOM = 120;         // characters in a room's id
const MAX_PER_ROOM = 500;     // messages kept in one room; the oldest goes
const MAX_ALL = 5000;         // messages kept in all; the oldest goes
const MAX_BODY = 4 * 1024;
const PAGE = 100;             // messages in one answer
// A message the other copy of the app saved a moment late can sort just before a
// cursor already handed out. So "after" also gives back all of the last few
// seconds before it (a room holds at most MAX_PER_ROOM), and the app skips the
// ones it has.
const LATE_MS = 5000;

// The starter's own accounts, if it still has them. Resolved once, here. Gone or
// rewritten is fine: sending then answers "Sign in to chat".
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] chat: lib/auth.js did not load, nobody can send a message:', err && err.message);
}

/** The signed-in user for a request, or null. */
function userFor(req) {
  if (libAuth && typeof libAuth.userFor === 'function') return libAuth.userFor(req);
  return null;
}

/** True when this request is the app's owner. Never throws: a doubt is "no". */
function isOwner(ctx, req) {
  try { return !!(ctx.owner && typeof ctx.owner.isOwner === 'function' && ctx.owner.isOwner(req)); } catch { return false; }
}

/**
 * (userId) => are this account's words left out, for everyone, the owner too? Yes while the owner
 * blocks it (they are back when it is let in again), and once it is deleted. It asks the starter's
 * own accounts, read once per answer; accounts kept anywhere else are not asked about. A list of
 * accounts that cannot be read now throws: nobody blocked is shown on a guess.
 */
function leftOut(ctx) {
  if (!libAuth || typeof libAuth.isBlocked !== 'function') return () => false;
  let users = null;
  let ids = null;
  const known = new Map();
  return (userId) => {
    const id = String(userId);
    if (!known.has(id)) {
      users = users || ctx.store.read('users', [], { strict: true });
      ids = ids || new Set(users.map((u) => String(u.id)));
      known.set(id, !ids.has(id) || !!libAuth.isBlocked(id, users));
    }
    return known.get(id);
  };
}

/** Every saved id in a folder. A file that is not named like one is not ours. */
const idsOf = (folder) => folder.names().filter((id) => ID.test(id));

/**
 * The messages the caps drop, worked out from one list of the saved ids and nothing
 * else: walking from the newest, a message stays while its room has kept fewer than
 * MAX_PER_ROOM and all the rooms fewer than MAX_ALL. Two copies of the app sending at
 * one moment each run this on the list they see, and together drop what one copy
 * seeing everything would, and no more (as the comments module does).
 */
function overCaps(ids) {
  const newestFirst = ids.slice().sort((a, b) => {
    const x = age(a);
    const y = age(b);
    return x > y || (x === y && a > b) ? -1 : 1;
  });
  const keptIn = new Map(); // room -> how many of its messages stay
  const drop = [];
  let kept = 0;
  for (const id of newestFirst) {
    const room = id.slice(0, 16);
    const n = keptIn.get(room) || 0;
    if (n < MAX_PER_ROOM && kept < MAX_ALL) {
      keptIn.set(room, n + 1);
      kept += 1;
    } else {
      drop.push(id);
    }
  }
  return drop;
}

/** One message as saved, or null: one that went meanwhile, or cannot be read (guard has logged which file), is left out. */
function saved(messages, id) {
  let message = null;
  try { message = messages.read(id); } catch { return null; }
  return message && typeof message === 'object' && typeof message.text === 'string' ? message : null;
}

/** A room id from a query or a body: trimmed, 1..MAX_ROOM characters, or '' when it is not one. */
function roomOf(value) {
  const room = typeof value === 'string' ? value.trim() : '';
  return room && room.length <= MAX_ROOM ? room : '';
}

/** What a reader gets: no user id, no email. `mine` lets the app put the reader's own on the right. */
function shown(id, message, user, hidden) {
  const out = { id, name: message.name || 'Someone', text: message.text, at: message.at, mine: !!(user && user.id === message.userId) };
  if (hidden) out.hidden = true;
  return out;
}

/** The ids a list answers with, oldest first: all from `start` on (at most a full room), the newest
 *  PAGE, or the PAGE after a cursor plus the few seconds before it. */
function pick(ids, after, start) {
  const last = ids.length ? age(ids[ids.length - 1]) : '';
  if (start) return { ids: ids.filter((id) => age(id) >= start).slice(-MAX_PER_ROOM), cursor: last };
  if (!after) return { ids: ids.slice(-PAGE), cursor: last };
  const from = Math.max(0, parseInt(after.slice(0, 9), 36) - LATE_MS).toString(36).padStart(9, '0');
  const late = ids.filter((id) => age(id) > from && age(id) <= after);
  const newer = ids.filter((id) => age(id) > after).slice(0, PAGE);
  return { ids: late.concat(newer), cursor: newer.length ? age(newer[newer.length - 1]) : after };
}

function routes(ctx) {
  const { json, store, ownerOnly } = ctx;
  const messages = guard.records(store, 'chat', 'messages');
  const hiddenOnes = guard.records(store, 'chat', 'hidden');
  // Who wrote each message, by its id: that never changes, so its file is opened for it once, not at every ask.
  const writers = new Map();
  const writerOf = (id) => {
    if (!writers.has(id)) {
      const message = saved(messages, id);
      if (!message) return null; // it went meanwhile, or cannot be read: the list leaves it out as before
      if (writers.size >= MAX_ALL * 2) writers.clear();
      writers.set(id, message.userId);
    }
    return writers.get(id);
  };
  return {
    'GET /api/chat/list': guard.answer(json, (req, res) => {
      const query = new URL(req.url, 'http://x').searchParams;
      const room = roomOf(query.get('room'));
      if (!room) throw guard.fail(400, 'Say which room');
      const after = CURSOR.test(query.get('after') || '') ? query.get('after') : '';
      const from = CURSOR.test(query.get('from') || '') ? query.get('from') : '';
      const user = userFor(req);
      const owner = isOwner(ctx, req);
      const tag = `${tagOf(room)}-`;
      const inRoom = idsOf(messages).filter((id) => id.startsWith(tag));
      const out = leftOut(ctx);
      const gone = new Set(inRoom.filter((id) => { const by = writerOf(id); return by != null && out(by); }));
      const marked = idsOf(hiddenOnes).filter((id) => id.startsWith(tag));
      // Left out by its writer or by the owner, it goes from a reader's screen the same way, and is back the same
      // way. The owner's own marks are for Show, so what the owner can show again is all `hidden` holds for them:
      // the rest comes as `gone`, to take off a screen that has it.
      const hidden = (owner ? marked.filter((id) => !gone.has(id)) : [...new Set([...marked, ...gone])]).sort();
      const hiddenSet = new Set(hidden);
      // The owner sees hidden messages, marked; everyone else never gets them.
      const ids = inRoom.filter((id) => !gone.has(id) && (owner || !hiddenSet.has(id)));
      ids.sort((a, b) => (age(a) < age(b) ? -1 : age(a) > age(b) ? 1 : 0));
      const page = pick(ids, after, from);
      const rows = [];
      for (const id of page.ids) {
        const message = saved(messages, id);
        if (message && message.room === room) rows.push(shown(id, message, user, owner && hiddenSet.has(id)));
      }
      // `owner` comes with every answer, so the app knows at once when the owner's
      // sign-in starts or ends, and never shows hidden ones on a guess.
      json(res, { room, signedIn: !!user, owner, messages: rows, hidden, ...(owner && gone.size ? { gone: [...gone] } : {}), cursor: page.cursor }, 200, guard.PRIVATE);
    }),

    'POST /api/chat/send': guard.answer(json, async (req, res) => {
      guard.limit(`send|${guard.clientKey(req)}`, 30, 60 * 1000);
      const body = await guard.readSmall(req, MAX_BODY);
      const user = userFor(req);
      if (!user || !user.id) throw guard.fail(401, 'Sign in to chat');
      guard.limit(`send|u|${user.id}`, 20, 60 * 1000);
      const room = roomOf(body.room);
      if (!room) throw guard.fail(400, 'Say which room');
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) throw guard.fail(400, 'Write something first');
      if (text.length > MAX_TEXT) throw guard.fail(400, `Keep it under ${MAX_TEXT} characters`);
      const id = newId(room);
      const message = {
        room,
        userId: user.id,
        name: String(user.name || '').trim().slice(0, 80) || 'Someone',
        text,
        at: new Date().toISOString(),
      };
      messages.write(id, message);
      // Over a cap, the oldest go: in every room first, then in all (overCaps). A
      // hidden marker whose message is gone goes too.
      const all = idsOf(messages);
      const dropped = new Set(overCaps(all));
      for (const old of dropped) messages.remove(old);
      const kept = new Set(all.filter((x) => !dropped.has(x)));
      for (const mark of idsOf(hiddenOnes)) if (!kept.has(mark) && !saved(messages, mark)) hiddenOnes.remove(mark);
      json(res, { message: shown(id, message, user, false) }, 201, guard.PRIVATE);
    }),

    'POST /api/chat/hide': ownerOnly(guard.answer(json, async (req, res) => {
      const body = await guard.readSmall(req, 1024);
      const id = typeof body.id === 'string' ? body.id : '';
      const message = ID.test(id) ? messages.read(id) : null;
      if (!message || typeof message !== 'object') throw guard.fail(404, 'That message is gone');
      const hidden = body.hidden !== false;
      // Only the marker is written or removed; the message file stays as it was.
      if (hidden) hiddenOnes.write(id, {}); else hiddenOnes.remove(id);
      json(res, { id, hidden }, 200, guard.PRIVATE);
    })),
  };
}

module.exports = { routes };
