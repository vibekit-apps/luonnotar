// favorites: each person saves any id (an item, a post, a product) and gets their
// own list back.
//
//   GET  /api/favorites/list                 -> { ids }
//   POST /api/favorites/toggle  { id, on? }  -> { id, on, ids }   (no `on` = flip it)
//
// Whose list: the signed-in account when the request carries its session;
// otherwise a random device key the app made and sends as `X-VK-Device` (the app
// side: native-features/favorites/ui.tsx). Only a hash of that key is saved, so
// the data files do not hold anything that opens a list. A session that is over is
// refused with a 401, never taken for the device it came from.
//
// Saved one file per list (guard.records), each [ids, newest last]:
//   lib/data/favorites/accounts/<hash of the account id>.json
//   lib/data/favorites/devices/<hash of the device key>.json
// so one person's save never rewrites another's, whichever copy of the app took it
// (a deploy runs two for a moment on the same disk).
'use strict';

const crypto = require('crypto');
const guard = require('./guard');

const MAX_ID = 200;        // characters in one saved id
const MAX_EACH = 500;      // ids one person keeps; the oldest goes when a new one is added
// Anyone can make a device's list, with any ids in it, so all of them together stay at about 8 MB: 2000 lists of 4 KB,
// which is about 100 ids as long as a UUID, or 200 short names. A longer list saved before this stays as long as it is.
const MAX_DEVICES = 2000;  // device lists kept. An account's list is never dropped.
const MAX_DEVICE_BYTES = 4096; // one device's list; the oldest ids go when a new one does not fit
const SWEEP = 500;         // past the limit, this many of the longest-untouched device lists go at once,
                           // so the folder is gone through once in 500 new lists, not for every one
const MAX_BODY = 1024;
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;

// The starter's own accounts, if it still has them (lib/auth.js).
// Resolved once, here. Gone or rewritten is fine: lists then go by device key.
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] favorites: lib/auth.js did not load, lists go by device key:', err && err.message);
}

/** The signed-in user for a request, or null when the app has no accounts or nobody is signed in. */
function userFor(req) {
  if (libAuth && typeof libAuth.userFor === 'function') return libAuth.userFor(req);
  return null;
}

/**
 * Does the request name a session, in an app that has accounts? One that is over names nobody. It is refused, and not
 * taken for this device: a heart tapped in an account would go into the list the browser keeps for whoever has none.
 */
const named = (req) => !!(libAuth && typeof libAuth.userFor === 'function') && /^Bearer\s+\S/i.test(String(req.headers.authorization || ''));

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);

/** Where this request's list is saved: { lists, name, device }, or null when it names nobody. A 401 when its session is over. */
function who(ctx, req) {
  const user = userFor(req);
  if (user && user.id) return { lists: guard.records(ctx.store, 'favorites', 'accounts'), name: sha(String(user.id)), device: false };
  if (named(req)) throw guard.fail(401, 'Your sign-in has ended. Sign in again.');
  const device = String(req.headers['x-vk-device'] || '');
  if (!DEVICE_KEY.test(device)) return null;
  return { lists: guard.records(ctx.store, 'favorites', 'devices'), name: sha(device), device: true };
}

function listOf(mine) {
  const ids = mine.lists.read(mine.name);
  return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : [];
}

const bytes = (ids) => Buffer.byteLength(JSON.stringify(ids));

function toggle(mine, id, want) {
  const ids = listOf(mine);
  const has = ids.includes(id);
  const on = typeof want === 'boolean' ? want : !has;
  if (on === has) return { id, on, ids };
  const next = on ? [...ids, id].slice(-MAX_EACH) : ids.filter((x) => x !== id);
  if (on && mine.device) {
    const most = Math.max(MAX_DEVICE_BYTES, bytes(ids));
    while (bytes(next) > most) next.shift();
  }
  if (!next.length) {
    mine.lists.remove(mine.name); // an empty list is no file, so it takes no room
    return { id, on, ids: next };
  }
  mine.lists.write(mine.name, next);
  if (mine.device && !ids.length && mine.lists.names().length > MAX_DEVICES) {
    for (const old of mine.lists.oldest(SWEEP)) if (old !== mine.name) mine.lists.remove(old);
  }
  return { id, on, ids: next };
}

function routes(ctx) {
  const { json, store } = ctx;
  // One at a time, also across the two copies of the app that run side by side during a deploy.
  const locked = (fn) => (store.oneAtATime ? store.oneAtATime(fn) : fn());
  return {
    'GET /api/favorites/list': guard.answer(json, (req, res) => {
      const mine = who(ctx, req);
      json(res, { ids: mine ? listOf(mine) : [] }, 200, guard.PRIVATE);
    }),
    'POST /api/favorites/toggle': guard.answer(json, async (req, res) => {
      guard.limit(`toggle|${guard.clientKey(req)}`, 60, 60 * 1000);
      const body = await guard.readSmall(req, MAX_BODY);
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      // Whose list it is comes from the same turn as the save: an account deleted while this one waited has no list to add to.
      const saved = locked(() => {
        const mine = who(ctx, req);
        if (!mine) throw guard.fail(400, 'This device could not be recognised. Try again.');
        if (!id || id.length > MAX_ID) throw guard.fail(400, 'Nothing to save');
        return toggle(mine, id, body.on);
      });
      json(res, saved, 200, guard.PRIVATE);
    }),
  };
}

module.exports = { routes };
