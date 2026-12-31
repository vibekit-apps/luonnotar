/**
 * The folder this app keeps its records in: lib/data, on the disk every copy of the live app shares.
 * Everything that saves asks for it here, `require('./records-dir')`, and never spells the path itself.
 *
 * In the agent's own shell it is a copy of that folder, made afresh for each command. So a test that
 * saves can never write over what the people who use the app saved, and there is nothing to put back.
 * The live app always gets lib/data itself.
 *
 * To change the live records on purpose, start the command with `touch /tmp/live-records &&`.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LIVE = path.join(__dirname, 'data');
const PHONES = path.join(LIVE, 'push'); // the phones and browsers that asked for notices

// PHONES stay out: a test must not ring a real one, or send a notice the live app sends too. Links stay out: one could
// lead back to the live records. A file that is gone by the time it is copied was a save's temp file. What this shell may
// not read is left out too, and said: no test could read it before either.
function copy(from, to, isFile) {
  try {
    if (isFile) return fs.copyFileSync(from, to);
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const at = path.join(from, entry.name);
      if (at !== PHONES && (entry.isFile() || entry.isDirectory())) copy(at, path.join(to, entry.name), entry.isFile());
    }
  } catch (err) {
    if (err.code === 'EACCES') console.error(`[records] Not in the copy, this shell may not read it: ${from}`);
    else if (err.code !== 'ENOENT') throw err;
  }
}

// Whether the process that made this claim was killed before it could take the claim away.
function abandoned(claim) {
  try { process.kill(Number(fs.readlinkSync(claim)), 0); return false; } catch (err) { return err.code === 'ESRCH'; }
}

// One copy for all of a command's processes: a test and the server it starts see the same records.
function copyOfLive() {
  const tmp = fs.realpathSync('/tmp'); // empty at the start of every command, whatever TMPDIR says
  if (__dirname.startsWith(tmp + path.sep)) return LIVE; // the whole app is a copy already
  const dir = path.join(tmp, `records-${crypto.createHash('sha256').update(LIVE).digest('hex').slice(0, 12)}`);
  // One process makes it and the others wait: a copy each of a large folder would fill /tmp. A claim is a link that
  // names its process. An abandoned one stays, and the next number counts, so no two processes can take it over. Its half
  // copy goes first: /tmp may have room for one only.
  for (let tries = 0, n = 0; !fs.existsSync(dir); tries += 1) {
    const claim = `${dir}-claim-${n}`, making = `${dir}-making-${n}`;
    try { fs.symlinkSync(String(process.pid), claim); } catch (err) {
      if (err.code !== 'EEXIST' || tries > 3000) throw err;
      if (abandoned(claim)) { fs.rmSync(making, { recursive: true, force: true }); n += 1; }
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      continue;
    }
    try {
      if (fs.existsSync(dir)) break; // that one was done a moment ago
      fs.mkdirSync(making);
      copy(LIVE, making);
      fs.renameSync(making, dir);
    } finally { fs.rmSync(making, { recursive: true, force: true }); fs.unlinkSync(claim); }
  }
  console.error(`[records] A command in the agent's shell saves to a copy (${dir}), gone when it ends, without the phones that get notices. The live records stay as they are: nothing to back up or put back. To change them on purpose, start it with: touch /tmp/live-records &&`);
  return dir;
}

// That shell is a sandbox, and its first process is bwrap. A live app's never is, and no setting, not even one in .env, can say so.
function inAgentShell() {
  try { return fs.readFileSync('/proc/1/comm', 'utf8').trim() === 'bwrap'; } catch { return false; }
}

// A file and not a variable: a variable saved in the app's settings would hold for every test. /tmp is empty again at the next command.
const meant = () => fs.existsSync('/tmp/live-records');

module.exports = inAgentShell() && !meant() ? copyOfLive() : LIVE;
