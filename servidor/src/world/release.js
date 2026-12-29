// Release id and per-file content versions for the asset server.
//
// - clientRelease(): one short hash over the client code files (index*.html,
//   root *.css and the css, js and vendor trees). Changes whenever the client
//   code changes, so an open tab can tell it is stale. Env BRPC_RELEASE (or the older
//   ASSET_RELEASE) wins when set. Computed once per process.
// - AssetVersions: `{ '/gamedata/x.json': '<hash>' }` for the files that carry
//   no hash in their name. The client appends `?v=<hash>`; the server then
//   serves them immutable. Entries are re-validated by (mtime,size) at most
//   every `ttlMs`, so a file edited while the server runs never keeps an old
//   hash pinned as immutable for long.
// - createReleaseStore(): optional immutable release folders
//   (releases/client/<id>/) selected by releases/client/current.json, so a
//   publish or rollback needs no restart (tools/publish).

import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';

const HASH_LENGTH = 16;
const TREE_EXT = new Set(['.js', '.mjs', '.html', '.css', '.json', '.wasm']);
const CODE_TREES = ['c', 'css', 'js', 'vendor'];
const ROOT_CODE_RE = /^(index[^/]*\.html|[^/]+\.css)$/i;
const NOT_SHIPPED_RE = /^(\.|node_modules$|tests?$|verify_|mock)|\.(test|spec|mock)\./i;
/** What a release folder may serve, as a path relative to it (manifest.json stays private). */
export const RELEASE_FILE_RE = /^(?:(?:c|css|js|vendor)\/.+\.(?:js|mjs|css|html|wasm|json)|index[^/]*\.html|[^/]+\.css)$/i;
export const SHARED_FILE_RE = /^[\w.-]+-[A-Z0-9]{8}\.js$/;   // <name>-<content hash>.js
export const RELEASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;   // no leading dot: rejects '..' and temp folders

function shortHash(hash) { return hash.digest('hex').slice(0, HASH_LENGTH); }

async function listFiles(dir) {
  const out = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (NOT_SHIPPED_RE.test(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await listFiles(full));
    else if (entry.isFile() && TREE_EXT.has(extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

/** Exactly the code files the browser needs, sorted by relative path. */
export async function listClientFiles(webRoot) {
  const files = (await readdir(webRoot).catch(() => []))
    .filter(name => ROOT_CODE_RE.test(name)).map(name => join(webRoot, name));
  for (const tree of CODE_TREES) files.push(...await listFiles(join(webRoot, tree)));
  return files.map(file => ({ file, rel: relative(webRoot, file).split(sep).join('/') }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

/** Content hash of the client code files. */
export async function computeClientRelease(webRoot) {
  const files = await listClientFiles(webRoot);
  if (!files.length) return 'unversioned';
  const hash = createHash('sha256');
  for (const { file, rel } of files) {
    hash.update(`${rel}\0`);
    try { hash.update(await readFile(file)); } catch { hash.update('?'); }
    hash.update('\0');
  }
  return shortHash(hash);
}

/**
 * Points index.html's stylesheet, module entry and import map at
 * /r/<release>/ (the server maps that prefix back to the web root). Every
 * release gets new URLs, so no CDN or browser cache keyed on an older URL can
 * serve stale code; module imports are relative and inherit the prefix.
 */
export function pinIndexHtml(html, release) {
  if (!release || release === 'unversioned') return html;
  const base = `/r/${release}/`;
  return html
    .replace(/(<link\b[^>]*\bhref=")(?:\.\/)?((?:css\/)?[^"/:]+\.css")/g, `$1${base}$2`)
    .replace(/(<script\b[^>]*\bsrc=")(?:\.\/)?(js\/[^"]+")/g, `$1${base}$2`)
    .replace(/(":\s*")\.\/vendor\//g, `$1${base}vendor/`);
}

export function createReleaseProvider({ webRoot, env = process.env }) {
  let pending = null;
  return () => {
    const fixed = env.BRPC_RELEASE || env.ASSET_RELEASE;
    if (fixed) return Promise.resolve(String(fixed));
    pending ??= computeClientRelease(webRoot).catch(() => 'unversioned');
    return pending;
  };
}

/**
 * Reads releases/client/current.json, at most every ttlMs, re-parsing only when
 * the file changes. current() is null whenever the pointer is absent or unusable,
 * which leaves the server in its in-place mode.
 */
export function createReleaseStore({ dir, ttlMs = 2000, now = Date.now, log = console.warn }) {
  let pointer = { signature: null, release: null };
  let active = null;
  let checkedAt = -Infinity;
  let running = null;
  let warned = null;

  const warn = (message) => {
    if (message !== warned) log(`[release] ${message}; serving the web root`);
    warned = message;
    return null;
  };

  /** Folder of one release, or null when it is not on disk (or the id is not acceptable). */
  async function dirOf(id) {
    if (!dir || !RELEASE_ID_RE.test(id)) return null;
    const folder = join(dir, id);
    try {
      return (await stat(join(folder, 'index.html'))).isFile() ? folder : null;
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw error;   // busy, not absent: read() keeps the live release
    }
  }

  async function read() {
    const file = join(dir, 'current.json');
    try {
      const info = await stat(file);
      const signature = `${info.mtimeMs}-${info.size}-${info.ino}`;
      if (signature !== pointer.signature) {
        let release = null;
        try { release = JSON.parse(await readFile(file, 'utf8'))?.release ?? null; } catch (error) {
          if (error.code) throw error;   // locked while being swapped: try again later
        }
        pointer = { signature, release };
      }
    } catch (error) {
      if (error.code !== 'ENOENT') return active;
      pointer = { signature: null, release: null };
      warned = null;
      return null;
    }
    if (typeof pointer.release !== 'string') return warn('current.json is not a valid pointer');
    let folder;
    try { folder = await dirOf(pointer.release); } catch { return active; }
    if (!folder) return warn(`release "${pointer.release}" is not on disk`);
    warned = null;
    return { release: pointer.release, dir: folder };
  }

  async function current() {
    if (!dir) return null;
    if (now() - checkedAt < ttlMs) return active;
    running ??= read().then((value) => { active = value; checkedAt = now(); return value; })
      .finally(() => { running = null; });
    return running;
  }

  /**
   * Folder of the release that holds c/<file>: bundled code is addressed by its
   * content (tools/build/bundle.mjs), so the same address is valid in every
   * release that has it and the browser keeps it across publishes.
   */
  async function dirOfShared(file) {
    if (!dir || !SHARED_FILE_RE.test(file)) return null;
    const has = async folder => (await stat(join(folder, 'c', file)).catch(() => null))?.isFile() === true;
    const live = await current();
    if (live && await has(live.dir)) return live.dir;
    // an open tab of an older release asks for a piece the live one no longer has
    for (const id of await readdir(dir).catch(() => [])) {
      const folder = await dirOf(id).catch(() => null);
      if (folder && await has(folder)) return folder;
    }
    return null;
  }

  return { current, dirOf, dirOfShared };
}

/**
 * @param {{ entries: () => Promise<Array<[string, string]>>, ttlMs?: number, now?: () => number }} opts
 *   entries: list of [urlPath, absoluteFile] to version (missing files skipped).
 */
export function createAssetVersions({ entries, ttlMs = 30_000, now = Date.now }) {
  ttlMs = Number.isFinite(ttlMs) ? ttlMs : 30_000;
  const byFile = new Map();       // file -> { mtimeMs, size, hash }
  let snapshot = null;
  let checkedAt = -Infinity;
  let running = null;

  async function refresh() {
    const result = {};
    for (const [urlPath, file] of await entries()) {
      let info;
      try { info = await stat(file); } catch { continue; }
      if (!info.isFile()) continue;
      let cached = byFile.get(file);
      if (!cached || cached.mtimeMs !== info.mtimeMs || cached.size !== info.size) {
        try {
          cached = { mtimeMs: info.mtimeMs, size: info.size, hash: shortHash(createHash('sha256').update(await readFile(file))) };
        } catch { continue; }
        byFile.set(file, cached);
      }
      result[urlPath] = cached.hash;
    }
    snapshot = result;
    checkedAt = now();
    return result;
  }

  return async function load() {
    if (snapshot && now() - checkedAt < ttlMs) return snapshot;
    running ??= refresh().finally(() => { running = null; });
    return running;
  };
}
