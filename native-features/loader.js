// vibekit starter-features loader
// (Keep the line above first: the platform reads it to know this app's starter
// features are wired in. Every starter's features/loader.js is a byte-for-byte
// copy of scripts/starter-features/loader.js in the VibeKit repo; check:features
// holds them equal. Plan: docs/starter-feature-flags-plan.md, VIBE-881.)
//
// What it does. At boot, and only at boot, it reads features/flags.json, loads
// the server.js of every flag that is on and reads that flag's client.js. An
// off flag's files are never loaded, and nothing under features/ is read after
// boot, so editing or deleting the folder under a running server changes
// nothing it serves until the next restart.
//
// Two server shapes:
//   - plain http route table:  const routes = { ...require('./features/loader').routes(ctx), ... };
//     (the FIRST entry, so the app's own keys win over a feature's)
//   - Express:                 require('./features/loader').mount(app, ctx);
//     (after the app's own routes, just before the static handler)
// Both serve GET /vk-features.js: `window.vkFeatures=[<on names>];` and the
// client code of on flags, sent with Cache-Control: no-store.
//
// To turn a feature on or off, set its "on" to true or false in
// features/flags.json; the next deploy restarts the app and this reads it.
//
// The features speak the app's language: the one its pages name in <html lang>
// (and in data-vk-languages). The English is in the code; the other languages lie in
// features/<name>/words/<code>.json. To add a language, or to word a line
// otherwise, write features/words/<code>.json: { "Sign in": "Entrar" }. It wins,
// for every feature at once. At boot this puts the lines of the app's languages in
// front of the client code (window.vkWords) and keeps them for guard.js (words()).
'use strict';

const fs = require('fs');
const path = require('path');

// The one rule for a usable flags.json, shared with the platform
// (src/services/starter-features.ts; check:features holds the two equal).
const FLAGS_MAX_BYTES = 16384;
const FLAG_NAME = /^[a-z][a-z0-9-]{0,23}$/;
const UNUSABLE_LINE = '[features] features/flags.json is unusable (not JSON, not an object, or over 16 KB); no features loaded';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The names of the flags that are on, from flags.json's bytes, or null when the
 * file is unusable: over FLAGS_MAX_BYTES, not JSON, or not a plain object at the
 * top. In a usable file a flag is on only when its name is valid, its entry is
 * an object and its "on" is exactly true; any other entry is off.
 */
function flagsOn(buf) {
  if (buf.length > FLAGS_MAX_BYTES) return null;
  let parsed;
  try { parsed = JSON.parse(buf.toString('utf8')); } catch { return null; }
  if (!isPlainObject(parsed)) return null;
  return Object.keys(parsed).filter((name) => FLAG_NAME.test(name) && isPlainObject(parsed[name]) && parsed[name].on === true);
}

/**
 * A file's bytes, or null when there is no such file. Opened without
 * blocking (a FIFO or device cannot hold up boot), only a regular file is read,
 * and at most `max` + 1 bytes are read whatever its size says, so a
 * file that grows while being read is still over the bound. Anything else that
 * fails (not a file, permissions, an I/O error) returns an over-bound buffer,
 * which the callers call unusable: one warning line.
 */
function readBounded(file, max) {
  const UNUSABLE = Buffer.alloc(max + 1);
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
  } catch (e) {
    return e && e.code === 'ENOENT' ? null : UNUSABLE;
  }
  try {
    if (!fs.fstatSync(fd).isFile()) return UNUSABLE;
    const buf = Buffer.alloc(max + 1);
    let got = 0;
    while (got < buf.length) {
      const n = fs.readSync(fd, buf, got, buf.length - got, got);
      if (n === 0) break;
      got += n;
    }
    return buf.subarray(0, got);
  } catch {
    return UNUSABLE;
  } finally {
    try { fs.closeSync(fd); } catch { /* already closed */ }
  }
}

const readFlagsFile = (file) => readBounded(file, FLAGS_MAX_BYTES);

// ---- the app's languages and their words ----
const WORDS_MAX_BYTES = 65536;  // one file of words
const LOOK_BYTES = 262144;      // how much of a page or a server file is read to find its <html lang>
const MAX_FILES = 100;          // pages, and server files, looked at
const MAX_FOLDERS = 100;        // folders looked in, for each of the two
const NOT_OURS = /^(?:\.|(?:node_modules|features|native-features|public|data|vk-owner\.html)$)/; // no pages or code of the app's own

/** A code in a page's list of languages, as the page's side takes one (features/languages). What `lang` may say is any that Intl knows. */
const CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;
/** A language code as the files are named (pt-br), or '' for anything else: it can come from a request. The kit's lang() reads one the same way. */
function languageCode(given) {
  const code = String(given || '').trim().replace(/_/g, '-');
  if (code.length > 100) return '';
  try { return Intl.getCanonicalLocales(code)[0].toLowerCase(); } catch { return ''; }
}
/** Where a language's words are looked for: zh-hant-tw, zh-hant, zh. */
const fallbacks = (code) => code.split('-').map((_, i, parts) => parts.slice(0, parts.length - i).join('-'));

/** Up to MAX_FILES files under `dir` whose names end as asked, the nearest first. */
function filesUnder(dir, ends) {
  const found = [];
  const folders = [dir];
  for (let i = 0; i < folders.length && i < MAX_FOLDERS && found.length < MAX_FILES; i += 1) {
    let entries;
    try { entries = fs.readdirSync(folders[i], { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (NOT_OURS.test(entry.name)) continue;
      const full = path.join(folders[i], entry.name);
      if (entry.isDirectory()) folders.push(full); else if (entry.isFile() && ends.test(entry.name)) found.push(full);
    }
  }
  return found.slice(0, MAX_FILES);
}

/** What the engine of a view fills in, or says to itself, before a browser sees the page. One that never ends goes on as long as the file does. */
const FILLED = { ejs: /<%[^]*?(?:%>|$)/g, hbs: /\{\{~?!--[^]*?(?:--~?\}\}|$)|\{\{[^]*?(?:\}\}|$)/g };
const MARK = '\v'; // what stands for one of those here. A space too, to all that looks for one
/**
 * What a view picks together with its quotes, <html lang=<% if (ca) { %>"fr"<% } else { %>"de"<% } %>>: each piece, after the mark it comes with. Without
 * quotes it stands right behind that, or is a code: what else comes after a space is an attribute.
 */
const PICKED = `(?:[^\\S\\v]*\\v(?:\\s*(?:"[^"]*"|'[^']*'|[a-z]{2,3}(?:-[\\w-]+)?(?![^\\s"'\`=<>]|[^\\S\\v]*=))|\\v*[^\\s"'\`=<>]+(?![^\\s"'\`=<>]|[^\\S\\v]*=)))+`;
/** The rest of a value without quotes. A mark is a part of it, not the space that ends it, unless a name and its = come next: class=site{{else}}lang="tr". */
const BARE = `(?:[^\\s>]|\\v(?![^\\s/>="'\`]*[^\\S\\v]*=))*`;
/** Every value in a tag from its = on, so that nothing in one is taken for another. The picked ones apart. */
const VALUES = new RegExp(`=(?:(${PICKED})|\\s*(?:"[^"]*"|'[^']*')|[^\\S\\v]*(?!["'])${BARE})`, 'gi');
const inOne = (value, pieces) => (pieces ? `="${pieces.replace(/"([^"]*)"|'([^']*)'/g, (piece, a, b) => a || (b || '').replace(/"/g, "'"))}"` : value); // picked: one value, in quotes of its own
/** A tag to its end, as a browser reads it: a mark or a > in the quotes of an attribute is only text. Quotes or a tag that never end go on too. */
const TAG = `(?:[^>=]|=(?:${PICKED}|\\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$))|[^\\S\\v]*(?!["'])${BARE}))*(?:>|$)`;
/** What a page is made of, one after the other: comments, a doctype or the like, and tags, each with all in its quotes. `tag` is that of an <html>. */
const PIECES = new RegExp(`<!--(?:-?>|[^]*?(?:--!?>|$))|<(?:[!?]|/[^a-z>])[^>]*(?:>|$)|<html(?=[\\s/>])(?<tag>${TAG})|(?<other></?[a-z])${TAG}`, 'gi');
const IN_CODE = new RegExp(`<html(?![\\w-])(?<tag>${TAG})`, 'gi'); // a page written in a file of code: any <html ...> in it
/**
 * One attribute after the other: its name, and its value in quotes (written \" in a string of code), in single ones, or in none. A mark
 * is a part of a value without quotes, not the space that ends it, unless a name and its = come next: class=site{{else}}lang="tr".
 */
const ATTRIBUTE = /([^\s/>=]+)(?:\s*=(?:\s*\\?"([^"]*)"?|\s*\\?'([^']*)'?|[^\S\v]*((?:[^\s>"'`]|\v(?![^\s/>="'`]*[^\S\v]*=))*)))?/g;
/** What &#102; or &nbsp; in an attribute stands for, as in a browser. One that no list of codes can have makes the code it is in none. */
const CHARACTER = /&(?:#x([0-9a-f]+);?|#(\d+);?|(nbsp)(?:;|(?![a-z0-9=]))|(\w+);)/gi;
const NAMED = new Map([['comma', ','], ['lowbar', '_'], ['UnderBar', '_'], ['fjlig', 'fj'], ...('nbsp NonBreakingSpace Tab NewLine ensp emsp emsp13 emsp14 '
  + 'numsp puncsp thinsp ThinSpace hairsp VeryThinSpace MediumSpace ThickSpace').split(' ').map((name) => [name, ' '])]);
function character(_, hex, number, name, open) {
  const code = parseInt(hex || number, hex ? 16 : 10);
  const is = hex || number ? (code < 0x110000 ? String.fromCodePoint(code) : '') : NAMED.get(name || open);
  return /^[\w\s,-]+$/.test(is || '') ? is : '--';
}
/**
 * The languages that a file's <html ...> tags name: of each the first of its data-vk-languages, as on the page (features/languages), or
 * what `lang` says when it has none. `own` are those of the page itself, the app's own language first. A page's <html> is its first tag,
 * so what one after another tag names (an example in a script, in a drawing) is in `more`: a view can also hold two whole pages, and
 * then those words are wanted too. One in a comment or in another tag's quotes is none.
 */
function languagesIn(file) {
  let text = (readBounded(file, LOOK_BYTES) || '').toString('utf8').replaceAll(MARK, ' ');
  const kind = path.extname(file).slice(1).toLowerCase();
  if (FILLED[kind]) text = text.replace(FILLED[kind], (mark) => (/^(?:<%#|\{\{~?!)/.test(mark) ? '' : MARK)); // a note leaves nothing: fr<%# Canada %>-CA
  const inCode = /^[cm]?js$/.test(kind);
  const [own, more] = [[], []];
  let top = true;
  for (const { groups: { tag, other } } of text.matchAll(inCode ? IN_CODE : PIECES)) {
    if (other) top = false;
    if (tag === undefined) continue;
    const [lang, list] = [[], []];
    const says = new Map([['lang', lang], ['data-vk-languages', list]]);
    for (const [, name, a, b, c] of tag.replace(VALUES, inOne).matchAll(ATTRIBUTE)) {
      const all = says.get(name.replace(/^.*[^\w:@.-]/, '').toLowerCase()); // in code: 'lang="ru"':'lang="tr"'
      if (!all) continue;
      const read = (value) => (inCode ? /^[\w\s,-]*/.exec(value.replace(CHARACTER, character))[0] : value.replace(CHARACTER, character)); // code: up to where it goes on: en' + region
      const value = a || b || c || '';
      const codes = all === lang ? value.split(MARK).map(read) : read(value).split(/[\s,]+/).filter((code) => CODE.test(code)); // `lang` is one code; a view can pick one of two
      all.push(...codes.map((code) => languageCode(code) || (all === list ? 'en' : '')).filter(Boolean)); // one in the list that is no language: the page speaks English for it
    }
    const same = new Set(lang.filter((code) => `${code}-`.startsWith(`${list[0]}-`)));
    (top ? own : more).push(...(same.size === 1 ? same : []), ...list, ...lang); // "en" is "en-GB" when that is what `lang` says
  }
  return { own, more };
}

/** One file of words as [text, line] pairs; none when it is missing or unusable (one console line then, and English shows). */
function wordsIn(file, dir) {
  const raw = readBounded(file, WORDS_MAX_BYTES);
  if (raw === null) return [];
  let parsed = null;
  if (raw.length <= WORDS_MAX_BYTES) try { parsed = JSON.parse(raw.toString('utf8')); } catch { /* told below */ }
  const name = path.relative(path.join(dir, '..'), file);
  if (!isPlainObject(parsed)) {
    console.error(`[features] ${name} is unusable (not JSON, not an object, or over 64 KB); its lines show in English`);
    return [];
  }
  const isLine = ([text, line]) => text !== '__proto__' && (typeof line === 'string' || (isPlainObject(line) && typeof line.other === 'string' && Object.values(line).every((v) => typeof v === 'string')));
  const lines = Object.entries(parsed);
  const good = lines.filter(isLine);
  if (good.length < lines.length) console.error(`[features] ${name}: ${lines.length - good.length} of its lines are no text (nor { "one": ..., "other": ... }) and are left out`);
  return good;
}

/**
 * The app's own language (public/index.html's; else the first one named) and, for each language it names, the lines of the
 * features that are on: { code: { '': features/words' lines, <name>: that feature's own } }. Never throws: English shows then.
 */
function readWords(dir, names) {
  const none = { own: 'en', lines: new Map() };
  if (!names.length) return none;
  try {
    const app = path.join(dir, '..');
    const pages = filesUnder(path.join(app, 'public'), /\.html?$/i);
    const code = filesUnder(app, /\.(?:[cm]?js|html?|ejs|hbs)$/i);
    const told = [path.join(app, 'public', 'index.html'), ...pages, ...code].map(languagesIn);
    const [own = 'en', ...others] = told.flatMap((file) => file.own);
    const named = [own, ...others, ...told.flatMap((file) => file.more)].flatMap(fallbacks);
    const folders = ['', ...names].map((name) => path.join(dir, name, 'words'));
    const files = new Set(folders.flatMap((folder) => { try { return fs.readdirSync(folder); } catch { return []; } }));
    const lines = new Map();
    for (const language of new Set([...named, 'en'])) {
      if (!files.has(`${language}.json`)) continue; // no words here in that one. Those that have a file are all spoken, however many
      const all = {};
      for (const name of ['', ...names]) {
        const pairs = wordsIn(path.join(dir, name, 'words', `${language}.json`), dir);
        if (pairs.length) all[name] = Object.assign(Object.create(null), Object.fromEntries(pairs));
      }
      if (Object.keys(all).length) lines.set(language, all);
    }
    return { own, lines };
  } catch (err) {
    console.error('[features] the words could not be read; English shows:', err && err.message);
    return none;
  }
}

let booted = null;

/**
 * What guard.js says to a caller: `text` (English, or { one, other } by `values.n`) with its {holes} filled, in the language
 * `asked` for (a request's header, so any text at all) or else in the app's own. The page's side of this is the kit's words().
 */
function words(feature, asked, text, values) {
  const { own, lines } = booted ? booted.words : { own: 'en', lines: new Map() };
  const key = typeof text === 'string' ? text : text.other;
  let language = languageCode(asked) || own;
  let line;
  for (const code of fallbacks(language)) {
    const all = lines.get(code);
    line = line || (all && ((all[''] && all[''][key]) || (all[feature] && all[feature][key])));
  }
  if (!line) {
    const english = lines.get('en') || {};
    line = (english[''] && english[''][key]) || (english[feature] && english[feature][key]) || text;
    if (!/^en\b/.test(language)) language = 'en';
  }
  const given = values || {};
  if (typeof line !== 'string') line = line[new Intl.PluralRules(language).select(given.n)] || line.other;
  return line.replace(/\{(\w+)\}/g, (hole, name) => {
    if (!Object.hasOwn(given, name)) return hole;
    return name === 'n' && typeof given.n === 'number' ? given.n.toLocaleString(language) : String(given[name]);
  });
}

/**
 * For dates and numbers in the app's own language: `spoken`, the language a feature's words are in, or the same one with the
 * region the app's pages name ("en" is "en-GB" in an app whose page says <html lang="en-GB">).
 */
function locale(spoken) {
  const { own } = booted ? booted.words : { own: 'en' };
  return own.includes('-') && own.split('-')[0] === spoken.toLowerCase().split('-')[0] ? Intl.getCanonicalLocales(own)[0] : spoken;
}

/** Everything this server serves from features/, built once. */
function boot(dir) {
  if (booted) return booted;
  const raw = readFlagsFile(path.join(dir, 'flags.json'));
  let names = raw === null ? [] : flagsOn(raw);
  if (names === null) {
    console.error(UNUSABLE_LINE);
    names = [];
  }
  const modules = [];
  const clients = [];
  for (const name of names) {
    const serverFile = path.join(dir, name, 'server.js');
    const clientFile = path.join(dir, name, 'client.js');
    // A module that throws while loading is a bug in the module (check:features
    // boots each one), so there is no try/catch here.
    if (fs.existsSync(serverFile)) modules.push(require(serverFile));
    if (fs.existsSync(clientFile)) clients.push(fs.readFileSync(clientFile, 'utf8'));
  }
  const spoken = readWords(dir, names);
  const lines = spoken.lines.size ? [`window.vkWords=${JSON.stringify(Object.fromEntries(spoken.lines))};`] : [];
  const body = [`window.vkFeatures=${JSON.stringify(names)};`, ...lines, ...clients].join('\n') + '\n';
  const serveClient = (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  booted = { names, modules, serveClient, words: spoken };
  return booted;
}

/** Plain http starters: a route table of every on module's routes(ctx), plus GET /vk-features.js. */
function routes(ctx) {
  const b = boot(__dirname);
  const table = {};
  for (const mod of b.modules) {
    if (mod && typeof mod.routes === 'function') Object.assign(table, mod.routes(ctx));
  }
  table['GET /vk-features.js'] = b.serveClient;
  return table;
}

/** Express starters: every on module's mount(app, ctx), plus GET /vk-features.js. */
function mount(app, ctx) {
  const b = boot(__dirname);
  for (const mod of b.modules) {
    if (mod && typeof mod.mount === 'function') mod.mount(app, ctx);
  }
  app.get('/vk-features.js', b.serveClient);
  return app;
}

module.exports = { routes, mount, words, locale, flagsOn, readFlagsFile, FLAGS_MAX_BYTES, FLAG_NAME, UNUSABLE_LINE };
