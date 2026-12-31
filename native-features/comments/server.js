// comments: signed-in people leave a short note under anything with an id (an
// item, a post, a photo); everyone can read them; the owner can hide one.
//
//   GET  /api/comments/list?target=<id>       -> { target, signedIn, comments: [{ id, name, text, at, mine, rating?, hidden? }],
//                                                  ratings: { average, count } }
//   GET  /api/comments/scores?target=<id>&target=<id>...   -> { scores: [{ target, average, count }] }
//   POST /api/comments/add   { target, text, rating? } -> 201 { comment, ratings, others? }   (signed in)
//   POST /api/comments/hide  { id, hidden }   -> { id, hidden }         (owner)
//
// Who is writing comes from the starter's own accounts (lib/auth.js). Without
// them, reading still works and adding answers 401. A comment keeps the writer's
// name as it was that day and never their email. Hidden ones are left out for
// everyone but the owner, who signs in on the web version of the app.
// What a blocked or deleted account wrote is left out for everyone, its rating too (leftOut).
// (The app side: native-features/comments/ui.tsx.)
//
// Stars: a comment may carry a `rating`, a whole number 1 to 5 (anything else is
// refused), for a thing people review: a place, a recipe, a product. `ratings` is
// that thing's score: each account counts once, with the newest rating it gave,
// a hidden comment's rating counts for nobody, and the average has one decimal
// ({ average: null, count: 0 } while nobody has rated). Every add answers with
// the score as it is then: a plain comment moves it too, when it pushes the
// oldest rating out of a full thread. And when the cap on all comments takes the
// oldest rating of other things, `others` holds those things' scores as they are
// now (up to MAX_SCORES of them), so a card showing one is put right. To show
// the score anywhere else (a card, a list row), the app calls useRatings(target)
// and draws <Stars> (ui.tsx): no thread needed. That asks /scores, which takes 1
// to 50 things at once and answers their scores and nothing else, in the order
// asked, each thing once.
// Anyone may ask, so its cost is bounded: one request reads each saved comment
// at most once (MAX_ALL of them), and one client asks at most SCORES_A_MINUTE
// times a minute.
// A rating lives and goes with its comment (the caps below).
//
// Saved one file per comment (guard.records), named by the comment's id:
//   lib/data/comments/<id>.json   { target, userId, name, text, at, rating?, hidden? }
// so adding or hiding one comment never rewrites another, whichever copy of the
// app took it (a deploy runs two for a moment on the same disk).
'use strict';

const crypto = require('crypto');
const guard = require('./guard');

// An id is <which thing>-<when>-<random>: a hash of the target, the time in
// milliseconds, a random tail. So one thing's comments, and the oldest of all, are
// found from the file names alone, and sorting the names puts the oldest first.
// A new id's time is later than the one this copy of the app gave last, and later
// than every comment already saved on the same thing, whichever copy saved it (a
// deploy runs two for a moment on the same disk; `ids` is the list of saved ids,
// read just before). So a comment sorts after all that were on the disk when it
// was taken, and its rating is the newer one. Only two adds truly on their way
// together, neither saved when the other was taken, are ordered by the random
// tail: either order is right for those.
const ID = /^[0-9a-f]{16}-[0-9a-z]{9}-[0-9a-f]{12}$/;
const tagOf = (target) => crypto.createHash('sha256').update(target).digest('hex').slice(0, 16);
const timeOf = (id) => parseInt(id.slice(17, 26), 36); // the milliseconds in an id
let lastAt = 0; // the time in the id this copy gave last
const newId = (target, ids) => {
  const tag = tagOf(target);
  const start = `${tag}-`;
  let newest = 0; // the latest time saved on this thing
  for (const id of ids) if (id.startsWith(start)) newest = Math.max(newest, timeOf(id));
  lastAt = Math.max(Date.now(), lastAt + 1, newest + 1);
  return `${tag}-${lastAt.toString(36).padStart(9, '0')}-${crypto.randomBytes(6).toString('hex')}`;
};
const age = (id) => id.slice(17); // the id without its target: when, then the random tail
const MAX_TEXT = 1000;        // characters in one comment
const MAX_TARGET = 120;       // characters in the id of the thing commented on
const MAX_PER_TARGET = 200;   // comments kept under one thing; the oldest goes
const MAX_ALL = 5000;         // comments kept in all; the oldest goes
const MAX_SCORES = 50;        // things whose scores are asked for in one request
const SCORES_A_MINUTE = 120;  // scores requests from one client; each is one moment's cards, so a fast scroll stays under it
const MAX_BODY = 8 * 1024;
const RATING_ALONE = false;   // true: stars with no words are a comment too (a quick rating)

// The starter's own accounts, if it still has them. Resolved once, here. Gone or
// rewritten is fine: adding then answers "Sign in to comment".
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] comments: lib/auth.js did not load, nobody can add a comment:', err && err.message);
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

/** Every saved comment's id. A file in the folder that is not named like one is not ours. */
const idsOf = (notes) => notes.names().filter((id) => ID.test(id));

/**
 * The comments the caps drop, worked out from one list of the saved ids and nothing
 * else: walking from the newest, a comment stays while its thread has kept fewer than
 * MAX_PER_TARGET and all the threads fewer than MAX_ALL.
 *
 * Two copies of the app taking a comment at one moment each run this on the list they
 * see. On the same list they drop the same ones. On a list without the other's new
 * comment, a copy drops only ones the fuller list drops too, and a list that has
 * already lost some of those gives the rest. So the two together drop what one copy
 * seeing everything would, and no more.
 */
function overCaps(ids) {
  const newestFirst = ids.slice().sort((a, b) => {
    const x = age(a);
    const y = age(b);
    return x > y || (x === y && a > b) ? -1 : 1;
  });
  const keptIn = new Map(); // thread -> how many of its comments stay
  const drop = [];
  let kept = 0;
  for (const id of newestFirst) {
    const thread = id.slice(0, 16);
    const n = keptIn.get(thread) || 0;
    if (n < MAX_PER_TARGET && kept < MAX_ALL) {
      keptIn.set(thread, n + 1);
      kept += 1;
    } else {
      drop.push(id);
    }
  }
  return drop;
}

/**
 * One comment as saved, or null. For a thread: one that went meanwhile, or that
 * cannot be read (guard has logged which file), is left out and the rest still show.
 */
function saved(notes, id) {
  let comment = null;
  try { comment = notes.read(id); } catch { return null; }
  return comment && typeof comment === 'object' && typeof comment.text === 'string' ? comment : null;
}

/** The saved ids, grouped by the thing each is named for: tag -> ids, in one pass. */
function byTag(ids) {
  const groups = new Map();
  for (const id of ids) {
    const tag = id.slice(0, 16);
    const group = groups.get(tag);
    if (group) group.push(id); else groups.set(tag, [id]);
  }
  return groups;
}

/**
 * One thing's comments as saved, oldest first: [id, comment] pairs, without the ones whose
 * writer is `out` (leftOut), so their ratings count for nobody either. `own`: the saved
 * ids named for it, when the caller has them already (byTag). Only its own files are
 * read, and its name is hashed once, never once per saved id.
 */
function threadOf(notes, target, out, own) {
  let mine = own;
  if (!mine) {
    const start = `${tagOf(target)}-`;
    mine = idsOf(notes).filter((id) => id.startsWith(start));
  }
  const thread = [];
  for (const id of mine.slice().sort()) {
    const comment = saved(notes, id);
    if (comment && comment.target === target && !out(comment.userId)) thread.push([id, comment]);
  }
  return thread;
}

/** A rating as sent or as saved: 1 to 5, or 0 when it is not one. */
const starsOf = (value) => (Number.isInteger(value) && value >= 1 && value <= 5 ? value : 0);

/**
 * A thing's score, from its thread: each account counts once, with the newest
 * rating it gave, and a hidden comment's rating counts for nobody. The same for
 * every reader, the owner too.
 */
function ratingsOf(thread) {
  const byAccount = new Map(); // oldest first, so an account's newer rating replaces its older one
  for (const [, comment] of thread) {
    if (!comment.hidden && starsOf(comment.rating)) byAccount.set(comment.userId, comment.rating);
  }
  let sum = 0;
  for (const rating of byAccount.values()) sum += rating;
  const count = byAccount.size;
  return { average: count ? Math.round((sum / count) * 10) / 10 : null, count };
}

/** A target id from a query or a body: trimmed, 1..MAX_TARGET characters, or '' when it is not one. */
function targetOf(value) {
  const target = typeof value === 'string' ? value.trim() : '';
  return target && target.length <= MAX_TARGET ? target : '';
}

/** What a reader gets: no user id, no email. `mine` lets the app mark the reader's own. */
function shown(id, comment, user, owner) {
  const out = { id, name: comment.name || 'Someone', text: comment.text, at: comment.at, mine: !!(user && user.id === comment.userId) };
  if (starsOf(comment.rating)) out.rating = comment.rating;
  if (owner && comment.hidden) out.hidden = true;
  return out;
}

function routes(ctx) {
  const { json, store, ownerOnly } = ctx;
  const notes = guard.records(store, 'comments');
  return {
    'GET /api/comments/list': guard.answer(json, (req, res) => {
      const target = targetOf(new URL(req.url, 'http://x').searchParams.get('target'));
      if (!target) throw guard.fail(400, 'Say what the comments are about');
      const user = userFor(req);
      const owner = isOwner(ctx, req);
      const thread = threadOf(notes, target, leftOut(ctx));
      const comments = thread.filter(([, comment]) => owner || !comment.hidden).map(([id, comment]) => shown(id, comment, user, owner));
      json(res, { target, signedIn: !!user, comments, ratings: ratingsOf(thread) }, 200, guard.PRIVATE);
    }),

    // Scores and nothing else, for cards and list rows. The same for every reader.
    'GET /api/comments/scores': guard.answer(json, (req, res) => {
      guard.limit(`scores|${guard.clientKey(req)}`, SCORES_A_MINUTE, 60 * 1000);
      const asked = new URL(req.url, 'http://x').searchParams.getAll('target');
      if (asked.length < 1 || asked.length > MAX_SCORES) throw guard.fail(400, `Ask for 1 to ${MAX_SCORES} things at once`);
      const targets = [];
      for (const value of asked) {
        const target = targetOf(value);
        if (!target) throw guard.fail(400, 'Say what the comments are about');
        if (!targets.includes(target)) targets.push(target);
      }
      const groups = byTag(idsOf(notes)); // the saved names, listed and sorted into things once for all of them
      // A list in the order asked, never an object keyed by target: "__proto__" is a target too.
      const out = leftOut(ctx);
      const scores = targets.map((target) => ({ target, ...ratingsOf(threadOf(notes, target, out, groups.get(tagOf(target)) || [])) }));
      json(res, { scores }, 200, guard.PRIVATE);
    }),

    'POST /api/comments/add': guard.answer(json, async (req, res) => {
      guard.limit(`add|${guard.clientKey(req)}`, 20, 60 * 1000);
      const body = await guard.readSmall(req, MAX_BODY);
      const user = userFor(req);
      if (!user || !user.id) throw guard.fail(401, 'Sign in to comment');
      guard.limit(`add|u|${user.id}`, 10, 60 * 1000);
      const target = targetOf(body.target);
      if (!target) throw guard.fail(400, 'Say what the comment is about');
      // No rating is the field left out (or null). One that is sent is 1 to 5, or the comment is refused.
      const rated = body.rating !== undefined && body.rating !== null;
      const rating = rated ? starsOf(body.rating) : 0;
      if (rated && !rating) throw guard.fail(400, 'Rate from 1 to 5 stars');
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text && !(RATING_ALONE && rating)) throw guard.fail(400, rating ? 'Add a few words to your rating' : 'Write something first');
      if (text.length > MAX_TEXT) throw guard.fail(400, `Keep it under ${MAX_TEXT} characters`);
      const id = newId(target, idsOf(notes)); // later than every comment saved on this thing
      const comment = {
        target,
        userId: user.id,
        name: String(user.name || '').trim().slice(0, 80) || 'Someone',
        text,
        at: new Date().toISOString(),
      };
      if (rating) comment.rating = rating;
      notes.write(id, comment);
      // Over a cap, the oldest go: in every thread first, then in all (overCaps).
      // A rating that goes from another thing moves that thing's score.
      const others = [];
      for (const old of overCaps(idsOf(notes))) {
        const gone = saved(notes, old);
        notes.remove(old);
        if (gone && gone.target !== target && !gone.hidden && starsOf(gone.rating) && !others.includes(gone.target)) others.push(gone.target);
      }
      // The score goes back with every add, as it is once the caps have run: a rating
      // moves it, and so does a plain comment that pushes the oldest rating out.
      const out = leftOut(ctx);
      const answer = { comment: shown(id, comment, user, false), ratings: ratingsOf(threadOf(notes, target, out)) };
      if (others.length) {
        const groups = byTag(idsOf(notes));
        answer.others = others.slice(0, MAX_SCORES).map((other) => ({ target: other, ...ratingsOf(threadOf(notes, other, out, groups.get(tagOf(other)) || [])) }));
      }
      json(res, answer, 201, guard.PRIVATE);
    }),

    'POST /api/comments/hide': ownerOnly(guard.answer(json, async (req, res) => {
      const body = await guard.readSmall(req, 1024);
      const id = typeof body.id === 'string' ? body.id : '';
      // Only this comment's own file is read and replaced. (One a cap drops in that
      // same instant comes back as the oldest, and goes again with the next add.)
      const comment = ID.test(id) ? notes.read(id) : null;
      if (!comment || typeof comment !== 'object') throw guard.fail(404, 'That comment is gone');
      const hidden = body.hidden !== false;
      if (hidden) comment.hidden = true; else delete comment.hidden;
      notes.write(id, comment);
      json(res, { id, hidden }, 200, guard.PRIVATE);
    })),
  };
}

module.exports = { routes };
