// Durable JSON storage. Writes are atomic (temp file + rename), so a crash
// or a container restart mid-write can never leave a half-written file —
// the same pattern every other VibeKit starter uses. Good for up to a few
// thousand records; reach for a real database past that.
//
//   const store = require('./lib/store');
//   const items = store.read('items');            // [] if it doesn't exist yet
//   store.write('items', [...items, newItem]);    // returns what it wrote
//
// Two copies of the app run side by side for a moment during a deploy. A change that reads
// a file and then writes it goes inside oneAtATime, so neither copy saves over the other:
//
//   store.oneAtATime(() => store.write('items', [...store.read('items'), newItem]));
//
// A request that is a LOOK (the agent's read-only view as the owner, lib/owner.js)
// runs inside runReadOnly: write() throws a 403 there, so nothing is saved, whatever
// the handler does, on a page load too. Reads are untouched.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

const lookContext = new AsyncLocalStorage();
/** Run `fn` (and everything it awaits) with store writes refused. */
function runReadOnly(fn) {
  return lookContext.run({ readOnly: true }, fn);
}
/** True inside runReadOnly: code that saves outside this store must not save either. */
function isReadOnly() {
  return Boolean(lookContext.getStore());
}

const DATA_DIR = require('./records-dir');
const fileFor = (name) => path.join(DATA_DIR, `${name}.json`);

// { strict: true } is for state that must never be guessed (lib/auth.js's blocks):
// a file that is there but cannot be read, or is no list where a list was asked for,
// throws a 503 and is left in place, instead of reading as the fallback.
function read(name, fallback = [], { strict = false } = {}) {
  try {
    const data = JSON.parse(fs.readFileSync(fileFor(name), 'utf8'));
    if (strict && Array.isArray(fallback) && !(Array.isArray(data) && data.every((row) => row !== null))) throw new Error('not a whole list');
    return data;
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    if (strict) {
      console.error(`store: ${name}.json was unreadable (left in place):`, err.message);
      throw Object.assign(new Error('Unavailable for a moment: try again shortly'), { status: 503 });
    }
    // Corrupt or unreadable: quarantine it and carry on rather than
    // crash-looping the whole app over one bad file. A look moves nothing: the
    // owner's own next read quarantines it.
    if (isReadOnly()) {
      console.error(`store: ${name}.json was unreadable (left in place during a look):`, err.message);
      return fallback;
    }
    try { fs.renameSync(fileFor(name), `${fileFor(name)}.corrupt-${Date.now()}`); } catch { /* best effort */ }
    console.error(`store: ${name}.json was unreadable, quarantined it:`, err.message);
    return fallback;
  }
}

function write(name, data) {
  if (isReadOnly()) throw Object.assign(new Error('Look only: nothing is saved while the agent is looking as the owner'), { status: 403 });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Its own temp name per write, so two tasks saving the same file at once (a deploy
  // hands over between two) never write into one temp file.
  const tmp = `${fileFor(name)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, fileFor(name));
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* nothing written */ } // a full disk is not filled further, one part of a file per try
    throw err;
  }
  return data;
}

const LOCK = path.join(DATA_DIR, 'lock.db'); // an empty SQLite file, only ever locked. Nothing is kept in it
const WAIT_MS = 3000; // a turn takes milliseconds
let turn = false;

/**
 * Run `fn` while no other copy of the app is inside oneAtATime. `fn` must not await: its reads
 * and writes are over when it returns. A call inside another one is part of the same turn.
 * The disk itself gives the lock to one copy, and takes it back when that copy is done or killed.
 * If another copy keeps it too long this throws a 503, and `fn` has not run.
 */
function oneAtATime(fn) {
  if (turn || isReadOnly()) return fn();
  const { DatabaseSync } = require('node:sqlite'); // part of Node since 22.13
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let lock;
  try {
    lock = new DatabaseSync(LOCK);
    lock.exec(`PRAGMA busy_timeout = ${WAIT_MS}; BEGIN IMMEDIATE`);
  } catch (err) {
    if (lock) lock.close();
    console.error('store: no turn to save:', err.message);
    throw Object.assign(new Error('Busy for a moment, so nothing was saved. Try again.'), { status: 503 });
  }
  turn = true;
  try {
    const result = fn();
    if (result && typeof result.then === 'function') throw new Error('store.oneAtATime: the function must not be async');
    return result;
  } finally {
    turn = false;
    lock.close();
  }
}

module.exports = { read, write, oneAtATime, runReadOnly, isReadOnly };
