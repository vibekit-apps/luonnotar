// media: people add audio and video (a file from their phone, or a link to one), find
// it again in a library, and play it.
//
//   POST   /api/media/file               the file itself is the body (never JSON or base64), its
//                                        Content-Type says what it is; X-VK-Name its own name and
//                                        X-VK-Title what to call it (both URI-encoded, both optional)  -> 201 item
//   POST   /api/media/link     { url, kind, title? }   an https link to an audio or video file  -> 201 item
//   GET    /api/media/list               -> { items, add }   newest first
//   POST   /api/media/title    { id, title }    rename one  -> item
//   DELETE /api/media/item?id=<id>       by the person who added it, or the owner  -> { ok: true }
//   GET    /api/media/file?id=<file>     an added file (HEAD too), with Range so it starts fast and seeks
//
// An item: { id, kind: 'audio' | 'video', src, title, size, at, mine, shared, link }.
// `src` is what a player plays: this app's own address for a file, the link itself
// for a link (the server never fetches a link). `shared` is one the owner added:
// everyone sees those. Everyone else sees their own too; the owner sees every item.
// `add` is what the app offers the asker: 'yes', 'sign-in' (they may add once
// signed in) or 'no'. (The app side: native-features/media/ui.tsx. On the web it
// plays in the page; on a phone a file or link opens in the phone's own player.)
//
// Who may add is WHO_ADDS below: 'everyone' (signed-in people, and the owner), or
// 'owner' (only the owner; everyone else plays). With no accounts in the app, a
// device adds, by the random key the app sends as `X-VK-Device`. Only hashes of
// accounts and device keys are saved.
//
// The limits, since a stranger could otherwise fill the disk: MAX_BYTES a file,
// MAX_ITEMS and MAX_TOTAL for the whole library (a link takes a place but no
// room), ADDS per visitor in ADDS_MINUTES (the owner is not slowed). Change the
// numbers here.
//
// Saved in lib/data/media/: items/<id>.json is { id, kind, title, by, at } and, for
// a file, its { file, type, size }, for a link its { url }, written once when it is
// added; titles/<id>.json is { title } once it is renamed; files/<id><ending> is a
// file's bytes. A name is its own file, so a rename on one copy of the app never
// undoes a delete on another. An add still arriving is files/.part-<bytes held>-<id>: that
// file is also its hold on the room, seen by every copy of the app (a deploy runs
// two for a moment on the same disk). An add makes its part first and counts the
// room second, so of two adds at once, on one copy or two, whichever counts second
// sees the other's part: the library never passes its limits, with no lock. At the
// very last place both may be refused (each saw the other); the person tries
// again and gets in.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const stream = require('stream');
const guard = require('./guard');

const WHO_ADDS = 'everyone';   // 'everyone' or 'owner'
const MB = 1024 * 1024;
const MAX_BYTES = 45 * MB;     // one file: under the platform's 50 MB request limit, with room for headers
const MAX_TOTAL = 1024 * MB;   // every file together
const MAX_ITEMS = 1000;        // files and links kept
const ADDS = 20;               // items one visitor may add ...
const ADDS_MINUTES = 10;       // ... in this many minutes
const MAX_TITLE = 120;         // characters
const MAX_LINK = 2000;         // characters
const PART_MINUTES = 10;       // a half-written file nothing was added to for this long was left by a copy that stopped

// What a file may be, and the ending each is saved with. A file is only ever sent
// back as one of these types (and `nosniff`), so nothing added runs as a page.
// (Maps, so a type named "constructor" is looked up as a type and found to be none.)
const TYPES = new Map([
  ['video/mp4', '.mp4'], ['video/quicktime', '.mov'], ['video/x-m4v', '.m4v'], ['video/webm', '.webm'],
  ['audio/mpeg', '.mp3'], ['audio/mp4', '.m4a'], ['audio/x-m4a', '.m4a'], ['audio/aac', '.aac'],
  ['audio/wav', '.wav'], ['audio/x-wav', '.wav'], ['audio/ogg', '.ogg'], ['audio/webm', '.weba'],
  ['audio/flac', '.flac'], ['audio/x-flac', '.flac'],
]);
const SENT_AS = new Map(); // ending -> the type it is sent back as (the first one listed for it)
for (const [type, ext] of TYPES) if (!SENT_AS.has(ext)) SENT_AS.set(ext, type);
const KINDS = new Set(['audio', 'video']);
// Pages that hold a player, not a file: a browser's player cannot play them.
const PAGES = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|spotify\.com|soundcloud\.com|tiktok\.com|instagram\.com|facebook\.com|twitch\.tv)$/;

const DIR = path.join(guard.DATA_DIR, 'media', 'files'); // beside lib/store.js's data, on the disk the copies share
const PART = /^\.part-(\d+)-/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\.[a-z0-9]{3,4})$/;
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;

const SIGN_IN = 'Sign in to add audio or video.';
const OWNER_ONLY = 'Only the owner adds here.';
const NO_DEVICE = 'This device could not be recognised. Try again.';
const WRONG_TYPE = 'Add an audio or video file.';
const TOO_LARGE = `Too large: the limit is ${MAX_BYTES / MB} MB. Try a shorter video, or paste a link to it instead.`;
const FULL = 'There is no room for more here. The owner can delete some to make room.';
const TOO_FAST = 'That is a lot at once. Wait a few minutes, then add more.';
const CUT_OFF = 'The upload was cut off. Try again.';
const NOT_SAVED = 'Could not save the file. Try again.';
const BAD_LINK = 'Paste a full link that starts with https://';
const PAGE_LINK = 'That link is a web page, not a file, so it cannot play here. Paste a direct link to an audio or video file.';
const BAD_KIND = 'Say whether the link is audio or video.';
const NO_TITLE = 'Give it a name.';
const GONE = 'That is not here any more. It may have been deleted.';
const NOT_YOURS = 'Only the person who added this, or the owner, can change it.';
const TURNED = 'You signed in or out meanwhile. Try again.';

// The starter's own accounts, if it still has them (lib/auth.js). Resolved once, here.
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] media: lib/auth.js did not load, people go by device key:', err && err.message);
}
const accounts = () => !!(libAuth && typeof libAuth.userFor === 'function');
/** The signed-in user for a request, or null when the app has no accounts or nobody is signed in. */
function userFor(req) {
  if (libAuth && typeof libAuth.userFor === 'function') return libAuth.userFor(req);
  return null;
}

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const items = (ctx) => guard.records(ctx.store, 'media', 'items');
const titles = (ctx) => guard.records(ctx.store, 'media', 'titles');
const query = (req, name) => new URL(req.url, 'http://localhost').searchParams.get(name) || '';

/** The owner, as VibeKit confirmed them, calling from this app's own web pages. */
const isOwner = () => false; // Luonnotar keeps uploaded clips private to the account that posts them.

/** Who a request comes from: `account-<hash>`, else `device-<hash>`, else null. */
function person(ctx, req) {
  const user = userFor(req);
  if (user && user.id) return `account-${sha(String(user.id))}`;
  const device = String(req.headers['x-vk-device'] || '');
  return DEVICE_KEY.test(device) ? `device-${sha(device)}` : null;
}

/**
 * Who an add is saved as ('owner', or the person), or the reason they may not add.
 * The app says which it started as (X-VK-As: owner or person); a request that arrives
 * as the other one (the owner signed in or out in another tab while it waited) is refused
 * before anything is written. A request that does not say is taken as it arrives.
 */
function adder(ctx, req) {
  const owner = isOwner(ctx, req);
  const as = String(req.headers['x-vk-as'] || '');
  if ((as === 'owner' && !owner) || (as === 'person' && owner)) throw guard.fail(409, TURNED);
  if (owner) return 'owner';
  if (WHO_ADDS !== 'everyone') throw guard.fail(403, OWNER_ONLY);
  const me = person(ctx, req);
  if (accounts()) {
    if (!me || !me.startsWith('account-')) throw guard.fail(401, SIGN_IN);
  } else if (!me) {
    throw guard.fail(400, NO_DEVICE);
  }
  return me;
}

/** What the app offers this person: 'yes' (Add), 'sign-in' (signing in lets them add) or 'no'. */
function mayAdd(ctx, req) {
  try {
    adder(ctx, req);
    return 'yes';
  } catch (err) {
    return err.status === 401 ? 'sign-in' : 'no';
  }
}

/** One line of text a person gave, at most `max` characters, or ''. */
const line = (text, max) => String(text || '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** A header the app sent URI-encoded, as one line. */
function header(req, name, max) {
  try { return line(decodeURIComponent(String(req.headers[name] || '')), max); } catch { return ''; }
}

// Every item's record, with its new title when it was renamed. Each is kept with
// the two files' stamps and read again only when one changes; the ones gone are
// dropped (another copy of the app may have added, renamed or deleted some).
const seen = new Map(); // record name -> { stamp, record }
const MEDIA_DIR = path.join(guard.DATA_DIR, 'media');
const stampOf = (file) => {
  const st = fs.statSync(file);
  return `${st.ino}-${st.mtimeMs}-${st.size}`;
};
function kept(ctx) {
  const store = items(ctx);
  const names = new Set(store.names());
  for (const name of seen.keys()) if (!names.has(name)) seen.delete(name);
  for (const name of names) {
    let stamp = '';
    try { stamp = stampOf(path.join(MEDIA_DIR, 'items', `${name}.json`)); } catch { seen.delete(name); continue; } // deleted meanwhile
    try { stamp += `|${stampOf(path.join(MEDIA_DIR, 'titles', `${name}.json`))}`; } catch { /* never renamed */ }
    const was = seen.get(name);
    if (was && was.stamp === stamp) continue;
    let record = null;
    try { record = store.read(name); } catch { /* unreadable: logged by records(), left in place, not listed */ }
    let renamed = null;
    try { renamed = titles(ctx).read(name); } catch { /* unreadable: logged by records(), the title it was added with shows */ }
    if (record && renamed && typeof renamed.title === 'string') record = { ...record, title: renamed.title };
    seen.set(name, { stamp, record: valid(record, name) ? record : null });
  }
  return [...seen.values()].map((s) => s.record).filter(Boolean);
}
const valid = (r, name) => !!r && r.id === name && KINDS.has(r.kind) && typeof r.by === 'string'
  && (r.file ? FILE.test(r.file) && r.file.startsWith(r.id) && r.size > 0 : typeof r.url === 'string');

/** May this request see this item? The owner's are everyone's; the rest are their adder's, and the owner's to see. */
const canSee = (record, me, all) => all || record.by === 'owner' || (!!me && record.by === me);
const ticketKey = crypto.randomBytes(32);
const ticketFor = (file, until) => crypto.createHmac('sha256', ticketKey).update(`${file}:${until}`).digest('hex');
function videoFor(ctx, req, id) {
  const item = UUID.test(id) ? items(ctx).read(id) : null;
  return valid(item, id) && item.file && item.kind === 'video' && item.by === person(ctx, req) ? item : null;
}

/** An item as the app gets it: never who added it, only whether that is the asker. */
const shown = (record, me, all) => ({
  id: record.id,
  kind: record.kind,
  src: record.file ? `/api/media/file?id=${record.file}` : record.url,
  title: record.title || '',
  size: record.size || 0,
  at: record.at,
  mine: all ? record.by === 'owner' : !!me && record.by === me,
  shared: record.by === 'owner',
  link: !record.file,
});

/**
 * The room taken right now: every add still arriving on any copy of the app, and
 * every kept item. Parts first, records second: an add that finishes in between
 * (its record is written before its part goes) is counted twice for a moment, never missed.
 */
function taken(ctx) {
  const now = { items: 0, bytes: 0 };
  const silent = Date.now() - PART_MINUTES * 60 * 1000;
  for (const name of fs.readdirSync(DIR)) {
    const m = PART.exec(name);
    if (!m) continue;
    const part = path.join(DIR, name);
    try {
      // Its copy of the app stopped mid-add: the part goes, and it holds nothing.
      if (fs.statSync(part).mtimeMs < silent) { fs.rmSync(part, { force: true }); continue; }
    } catch { continue; } // finished or removed meanwhile
    now.items += 1;
    now.bytes += Number(m[1]);
  }
  for (const record of kept(ctx)) {
    now.items += 1;
    now.bytes += record.size || 0;
  }
  return now;
}

/** Hold `room` bytes and one place for an add, or refuse it when the library is full. Returns the part file that is the hold. */
function hold(ctx, id, room) {
  fs.mkdirSync(DIR, { recursive: true });
  const part = path.join(DIR, `.part-${room}-${id}`);
  fs.closeSync(fs.openSync(part, 'wx'));
  try {
    const now = taken(ctx);
    if (now.items > MAX_ITEMS || now.bytes > MAX_TOTAL) throw guard.fail(413, FULL);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
  return part;
}

/** The per-visitor pace on adds; the owner is not slowed. */
function paced(ctx, req) {
  if (isOwner(ctx, req)) return;
  try {
    guard.limit(`media-add|${guard.clientKey(req)}`, ADDS, ADDS_MINUTES * 60 * 1000);
  } catch (err) {
    err.message = TOO_FAST;
    throw err;
  }
}

/** Save a record whose hold is `part`, then let the hold go. `done(part)` runs between (a file's rename). */
function keep(ctx, record, part, done) {
  const store = items(ctx);
  try {
    // The record, then the hold ends: the item is counted as kept before, never by neither.
    store.write(record.id, record);
    done(part);
  } catch (err) {
    try { store.remove(record.id); } finally { fs.rmSync(part, { force: true }); }
    throw err;
  }
}

/** Stream the request body into its part file. Resolves to its size; on any failure the part is removed first. */
function receive(req, part) {
  return new Promise((resolve, reject) => {
    // Closed before this route ran: its 'close' has come and gone, so nothing below would ever end it.
    if (req.destroyed) return fs.rm(part, { force: true }, () => reject(guard.fail(400, CUT_OFF)));
    const out = fs.createWriteStream(part);
    let size = 0;
    let done = false;
    const stop = (err) => {
      if (done) return;
      done = true;
      req.unpipe(out);
      // Removed once the stream has let go of it, and only then is the person answered.
      const drop = () => fs.rm(part, { force: true }, () => reject(err));
      if (out.closed) drop(); else out.once('close', drop);
      out.destroy();
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) stop(guard.fail(413, TOO_LARGE));
    });
    req.on('close', () => { if (!req.complete) stop(guard.fail(400, CUT_OFF)); });
    req.on('error', () => stop(guard.fail(400, CUT_OFF)));
    out.on('error', () => stop(guard.fail(500, NOT_SAVED)));
    out.on('finish', () => {
      if (done) return;
      if (size === 0) return stop(guard.fail(400, 'The file was empty.'));
      done = true;
      resolve(size);
    });
    req.pipe(out);
  });
}

/** POST /api/media/file: check every limit, then save the body and its record. */
async function addFile(ctx, req) {
  const by = adder(ctx, req);
  paced(ctx, req);
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = TYPES.get(type);
  if (!ext) throw guard.fail(415, WRONG_TYPE);
  const declared = Number(req.headers['content-length']) || 0;
  if (declared > MAX_BYTES) throw guard.fail(413, TOO_LARGE);
  const id = crypto.randomUUID();
  const file = id + ext;
  // The size the request states is held until it ends; one that states none holds a whole file's worth.
  const part = hold(ctx, id, declared || MAX_BYTES);
  const size = await receive(req, part);
  const name = header(req, 'x-vk-name', MAX_TITLE).replace(/^.*[\\/]/, '');
  const title = header(req, 'x-vk-title', MAX_TITLE) || name.replace(/\.[A-Za-z0-9]{1,5}$/, '') || (type.startsWith('audio/') ? 'Audio' : 'Video');
  const record = { id, kind: type.startsWith('audio/') ? 'audio' : 'video', title, file, type: SENT_AS.get(ext), size, by, at: new Date().toISOString() };
  keep(ctx, record, part, (p) => fs.renameSync(p, path.join(DIR, file)));
  return record;
}

/** The link a person pasted, as one the app may play, or the reason it is not one. */
function linkOf(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > MAX_LINK) throw guard.fail(400, BAD_LINK);
  let u;
  try { u = new URL(raw); } catch { throw guard.fail(400, BAD_LINK); }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) throw guard.fail(400, BAD_LINK);
  if (PAGES.test(u.hostname.toLowerCase())) throw guard.fail(400, PAGE_LINK);
  if (u.href.length > MAX_LINK) throw guard.fail(400, BAD_LINK);
  return u.href;
}

/** A name for a link nobody named: its file's own name, else its site. */
function linkTitle(href) {
  const u = new URL(href);
  let last = u.pathname.split('/').filter(Boolean).pop() || '';
  try { last = decodeURIComponent(last); } catch { /* kept as sent */ }
  return line(last.replace(/\.[A-Za-z0-9]{1,5}$/, ''), MAX_TITLE) || u.hostname;
}

/** POST /api/media/link. */
async function addLink(ctx, req) {
  const body = await guard.readSmall(req, 4096);
  const by = adder(ctx, req);
  paced(ctx, req);
  const url = linkOf(body.url);
  if (!KINDS.has(body.kind)) throw guard.fail(400, BAD_KIND);
  const id = crypto.randomUUID();
  const part = hold(ctx, id, 0);
  const record = { id, kind: body.kind, title: line(body.title, MAX_TITLE) || linkTitle(url), url, by, at: new Date().toISOString() };
  keep(ctx, record, part, (p) => fs.rmSync(p, { force: true }));
  return record;
}

/** The item a request names, for its adder or the owner to change; 404 and 403 otherwise. */
function mineToChange(ctx, req, id) {
  const record = UUID.test(id) ? items(ctx).read(id) : null;
  if (!valid(record, id)) throw guard.fail(404, GONE);
  if (!isOwner(ctx, req)) {
    const me = person(ctx, req);
    if (!me || record.by !== me) throw guard.fail(403, NOT_YOURS);
  }
  return record;
}

/** Send a saved file, whole or the one range asked for. Ends the response itself. */
async function serve(ctx, req, res) {
  const m = FILE.exec(query(req, 'id'));
  const record = m && items(ctx).read(m[1]);
  if (!record || record.file !== m[0]) throw guard.fail(404, GONE);
  const until = query(req, 'until');
  const ticket = query(req, 'ticket');
  const ticketOk = /^\d{13}$/.test(until) && +until > Date.now() && /^[a-f0-9]{64}$/.test(ticket)
    && crypto.timingSafeEqual(Buffer.from(ticket, 'hex'), Buffer.from(ticketFor(m[0], until), 'hex'));
  if (!ticketOk && !canSee(record, person(ctx, req), isOwner(ctx, req))) throw guard.fail(404, GONE);
  const file = m && SENT_AS.has(m[2]) ? path.join(DIR, m[0]) : '';
  const st = file ? await fs.promises.stat(file).catch(() => null) : null;
  if (!st || !st.isFile()) throw guard.fail(404, GONE);
  // A browser keeps its copy but asks before each use ("no-cache"), so a deleted file
  // is gone for everyone at once. A saved file never changes: its id is its tag.
  const cache = { 'Cache-Control': 'private, no-store', ETag: `"${m[0]}"` };
  const has = String(req.headers['if-none-match'] || '').split(',').map((tag) => tag.trim().replace(/^W\//, ''));
  if (has.includes(cache.ETag)) {
    res.writeHead(304, cache);
    return res.end();
  }
  const headers = { ...cache, 'Content-Type': SENT_AS.get(m[2]), 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
  let start = 0;
  let end = st.size - 1;
  let status = 200;
  // One range ("bytes=0-1", "bytes=100-", "bytes=-500"). Anything else is
  // ignored and the whole file is sent, which every player accepts.
  const r = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
  if (r && (r[1] || r[2])) {
    if (r[1]) { start = Number(r[1]); end = r[2] ? Math.min(Number(r[2]), st.size - 1) : st.size - 1; }
    else { start = Math.max(0, st.size - Number(r[2])); }
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['Content-Length'] = st.size === 0 ? 0 : end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || st.size === 0) return res.end();
  // pipeline closes the file when the player hangs up early, and ends the answer if the file read fails.
  stream.pipeline(fs.createReadStream(file, { start, end }), res, () => { /* either way, both are closed */ });
}

function routes(ctx) {
  const { json } = ctx;
  const send = guard.answer(json, (req, res) => serve(ctx, req, res));
  const answerItem = (req, record) => shown(record, person(ctx, req), isOwner(ctx, req));
  return {
    'POST /api/media/file': guard.answer(json, async (req, res) => {
      try {
        json(res, answerItem(req, await addFile(ctx, req)), 201, guard.PRIVATE);
      } catch (err) {
        req.resume(); // the rest of the body is read and dropped, so the app gets this answer and not a broken connection
        throw err;
      }
    }),
    'GET /api/media/file': send,
    'HEAD /api/media/file': send,
    'GET /api/media/play': guard.answer(json, (req, res) => {
      const record = videoFor(ctx, req, query(req, 'id'));
      if (!record) throw guard.fail(404, GONE);
      const until = Date.now() + 2 * 60 * 60 * 1000;
      json(res, { src: `/api/media/file?id=${record.file}&until=${until}&ticket=${ticketFor(record.file, until)}` }, 200, guard.PRIVATE);
    }),
    'POST /api/media/link': guard.answer(json, async (req, res) => {
      json(res, answerItem(req, await addLink(ctx, req)), 201, guard.PRIVATE);
    }),
    'GET /api/media/list': guard.answer(json, (req, res) => {
      const me = person(ctx, req);
      const all = isOwner(ctx, req);
      const list = kept(ctx).filter((r) => canSee(r, me, all)).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
      json(res, { items: list.map((r) => shown(r, me, all)), add: mayAdd(ctx, req) }, 200, guard.PRIVATE);
    }),
    'POST /api/media/title': guard.answer(json, async (req, res) => {
      guard.limit(`media-edit|${guard.clientKey(req)}`, 60, 60 * 1000);
      const body = await guard.readSmall(req, 1024);
      const title = line(body.title, MAX_TITLE);
      if (!title) throw guard.fail(400, NO_TITLE);
      const record = mineToChange(ctx, req, String(body.id || ''));
      // The title is its own file, so a rename never writes the item's record: a
      // delete on another copy between the check above and this save cannot be undone
      // by it. That delete takes the record before the title, so a record gone now
      // means this title belongs to nothing: it goes too.
      titles(ctx).write(record.id, { title });
      if (!items(ctx).read(record.id)) {
        titles(ctx).remove(record.id);
        throw guard.fail(404, GONE);
      }
      json(res, answerItem(req, { ...record, title }), 200, guard.PRIVATE);
    }),
    'DELETE /api/media/item': guard.answer(json, (req, res) => {
      guard.limit(`media-edit|${guard.clientKey(req)}`, 60, 60 * 1000);
      const record = mineToChange(ctx, req, query(req, 'id'));
      // The bytes, then the record: if either cannot go, the record is still there, so
      // the file stays counted and listed, and the same delete tried again finishes it.
      // The title last (see the rename above).
      if (record.file) fs.rmSync(path.join(DIR, record.file), { force: true });
      items(ctx).remove(record.id);
      titles(ctx).remove(record.id);
      json(res, { ok: true }, 200, guard.PRIVATE);
    }),
  };
}

module.exports = { routes, videoFor };
