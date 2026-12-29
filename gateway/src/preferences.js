'use strict';

// The player's interface (window places, their properties, video options), kept per account so it
// follows him to any browser. One JSON file per account and profile; the file name is a hash of
// the account, and nothing the browser sends ever becomes part of a path.

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

const PROFILES = new Set(['pc', 'celular']);
const MAX_KEYS = 64;
const MAX_KEY_LENGTH = 80;
const MAX_BYTES = 48 * 1024;
const MAX_SCREEN = 20000;
const WRITE_DELAY_MS = 1000;
const DEFAULT_DIR = path.join(__dirname, '..', 'data', 'preferences');

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Throws RangeError on anything but { profile, screen: { w, h }, data: { key: text } }. */
function checked(profile, screen, data) {
  if (!PROFILES.has(profile)) throw new RangeError('bad profile');
  const side = v => Number.isInteger(v) && v > 0 && v <= MAX_SCREEN;
  if (!isPlain(screen) || !side(screen.w) || !side(screen.h)) throw new RangeError('bad screen');
  if (!isPlain(data)) throw new RangeError('bad preferences');
  const entries = Object.entries(data);
  if (entries.length > MAX_KEYS) throw new RangeError('too many preferences');
  for (const [key, value] of entries) {
    if (key.length > MAX_KEY_LENGTH || typeof value !== 'string') throw new RangeError('bad preference');
  }
  const body = JSON.stringify({ screen: { w: screen.w, h: screen.h }, data: Object.fromEntries(entries) });
  if (Buffer.byteLength(body) > MAX_BYTES) throw new RangeError('preferences too large');
  return body;
}

// Part of the file name: changing it hides the preferences already saved.
const NAME_PREFIX = process.env.BRPC_PREFERENCES_PREFIX || 'brpc';

class Preferences {
  constructor({ dir = process.env.GATEWAY_PREFS_DIR || DEFAULT_DIR, delayMs = WRITE_DELAY_MS, log = () => {} } = {}) {
    this.dir = dir;
    this.delayMs = delayMs;
    this.log = log;
    this.waiting = new Map();   // file -> { body, timer }
    this.writes = new Map();    // file -> last write, so two saves never cross
  }

  _name(account) { return createHash('sha256').update(`${NAME_PREFIX}-preferences:${account}`).digest('hex'); }

  _file(account, profile) { return path.join(this.dir, `${this._name(account)}.${profile}.json`); }

  /** Tells one account from another in the browser without naming it. */
  idOf(account) { return this._name(account).slice(0, 16); }

  /** @returns {Promise<{ screen, data } | null>} null when there is nothing saved (or it is damaged). */
  async load(account, profile) {
    if (!PROFILES.has(profile)) throw new RangeError('bad profile');
    const file = this._file(account, profile);
    const pending = this.waiting.get(file);
    if (pending) return JSON.parse(pending.body);
    await this.writes.get(file);
    let text;
    try { text = await fs.readFile(file, 'utf8'); } catch (e) {
      if (e.code !== 'ENOENT') this.log(`preferences not read: ${e.code}`);
      return null;
    }
    try {
      const { screen, data } = JSON.parse(text);
      return JSON.parse(checked(profile, screen, data));
    } catch { this.log('preferences file damaged: ignored'); return null; }
  }

  /** Quick saves in a row become one write, with the last value.
   *  @returns {Promise<boolean>} true once it is on disk, false when the write failed */
  save(account, profile, screen, data) {
    const body = checked(profile, screen, data);
    const file = this._file(account, profile);
    const pending = this.waiting.get(file);
    if (pending) { pending.body = body; return pending.done; }
    const entry = { body, timer: setTimeout(() => this._write(file), this.delayMs) };
    entry.done = new Promise(resolve => { entry.finish = resolve; });
    this.waiting.set(file, entry);
    return entry.done;
  }

  _write(file) {
    const entry = this.waiting.get(file);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.waiting.delete(file);
    const done = (this.writes.get(file) ?? Promise.resolve()).then(async () => {
      const partial = `${file}.tmp`;
      await fs.mkdir(this.dir, { recursive: true });
      await fs.writeFile(partial, entry.body);
      await fs.rename(partial, file);   // a power cut leaves the old file whole
      entry.finish(true);
    }).catch(e => { this.log(`preferences not saved: ${e.code || e.message}`); entry.finish(false); });
    this.writes.set(file, done);
    done.then(() => { if (this.writes.get(file) === done) this.writes.delete(file); });
  }

  /** Writes what is waiting; resolves when everything is on disk. */
  async flush() {
    for (const file of [...this.waiting.keys()]) this._write(file);
    await Promise.all(this.writes.values());
  }
}

module.exports = { Preferences, sharedPreferences: new Preferences({ log: line => console.warn(`[preferences] ${line}`) }) };
