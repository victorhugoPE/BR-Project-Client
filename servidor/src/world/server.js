#!/usr/bin/env node
/**
 * Dedicated cliente asset server.
 *
 * This process owns HTTP asset delivery only. It must never import or start
 * the gateway; the browser's WebSocket endpoint is an independent concern.
 */

import http from 'node:http';
import { createReadStream, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { createBrotliCompress, createDeflate, createGzip, constants as zlibConstants } from 'node:zlib';
import { dirname, extname, isAbsolute, join, relative, resolve, sep, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  FORMAT_NAMES,
  Package,
  extract_texture_rgba,
  mip_bytes,
  parse_texture,
  write_png,
} from '../common/l2lib.js';
import { decodeL2PackageFile } from './l2-encryption.js';
import {
  RELEASE_FILE_RE, createAssetVersions, createReleaseProvider, createReleaseStore, pinIndexHtml,
} from './release.js';
import { PERF_PATH, createMariaDbPerfSink, createPerfIngest } from './perf-ingest.js';
import { CLIENT_LOG_PATH, createClientLog } from './client-log.js';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
// The game files (maps, textures, sounds) are not in the repository: see docs/DADOS.md.
const PROJECT_ROOT = process.env.DADOS_DO_JOGO
  ? resolve(process.env.DADOS_DO_JOGO) : resolve(MODULE_DIR, '..', '..', '..', 'dados-do-jogo');
const DEFAULT_ROOTS = Object.freeze({
  web: resolve(PROJECT_ROOT, 'editor', 'world'),
  world: resolve(PROJECT_ROOT, 'assets', 'world'),
  worldHd: resolve(PROJECT_ROOT, 'assets', 'world-hd'),
  characters: resolve(PROJECT_ROOT, 'editor', 'characters'),
  charcreate: resolve(PROJECT_ROOT, 'editor', 'charcreate'),
  library: resolve(PROJECT_ROOT, 'assets', 'library'),
  // KTX2 transcodes of library textures (character faces); fallback for /faces/*.ktx2.
  libraryKtx2: resolve(PROJECT_ROOT, 'assets', 'library-ktx2'),
  ktx2: resolve(PROJECT_ROOT, 'assets', 'rebuild', 'full', 'ktx2-uastc-zstd'),
  ktx2Chunks: resolve(PROJECT_ROOT, 'assets', 'rebuild', 'full', 'ktx2-runtime-chunks-scene-v9-2m'),
  // WebGL effect + lobby particle textures as KTX2 (tools/chunk/convert_fx_ktx2.py), served at /fx-ktx2/.
  fxKtx2: resolve(PROJECT_ROOT, 'assets', 'rebuild', 'full', 'ktx2-fx-v1'),
  // Native-per-profile encrypted packages: <ktx2PkgBase>/ktx2-runtime-chunks-scene-v10-<astc|bc7|basis>/ (doc/specs/ktx2-nativo).
  ktx2PkgBase: resolve(PROJECT_ROOT, 'assets', 'rebuild', 'full'),
  gamedata: resolve(PROJECT_ROOT, 'assets', 'gamedata'),
  gamedataIcons: resolve(PROJECT_ROOT, 'assets', 'gamedata', 'icons'),
  audio: resolve(PROJECT_ROOT, 'assets', 'audio'),
  minimap: resolve(PROJECT_ROOT, 'assets', 'world', 'minimap'),
  npcXml: resolve(PROJECT_ROOT, 'servidor', 'npcs'),
  utx: resolve(PROJECT_ROOT, 'assets', 'interlude', 'textures'),
  // System packages such as LineageEffectsTextures (click marker, skill FX).
  sysUtx: resolve(PROJECT_ROOT, 'assets', 'interlude', 'systextures'),
});

const CONTENT_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.u16': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.caf': 'audio/x-caf',
  '.m4a': 'audio/mp4',
  '.opus': 'audio/ogg',
  '.webm': 'audio/webm',
  '.wav': 'audio/wav',
  '.dds': 'image/x-dds',
  '.ktx2': 'image/ktx2',
  '.chunk': 'application/octet-stream',
  '.zst': 'application/zstd',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
});

const IMMUTABLE_EXT = new Set([
  '.gltf', '.glb', '.bin', '.u16', '.png', '.jpg', '.jpeg', '.webp', '.ogg', '.mp3', '.zst',
]);
// .json: manifests and gamedata are rebuilt in place under the same name; they
// revalidate (ETag -> 304) so a deploy is visible on the next load.
const NO_CACHE_EXT = new Set(['.js', '.mjs', '.css', '.html', '.json']);
// Text assets without a build-time sidecar are compressed once, in background,
// and kept in a bounded memory cache (never compressed on the request path).
const COMPRESSIBLE_EXT = new Set(['.json', '.html', '.js', '.mjs', '.css', '.svg', '.gltf', '.wasm']);
// Extensions for which tools/chunk/precompress_scene_assets.py writes .br/.gz sidecars.
const SIDECAR_EXT = new Set(['.bin', '.u16', '.gltf', '.json', '.pack']);
const SIDECAR_ENCODINGS = Object.freeze([['br', '.br'], ['gzip', '.gz']]);
const IMMUTABLE_YEAR = 'public, max-age=31536000, immutable';
const CONTENT_ADDRESSED_RE = [
  /^sha256-[a-f0-9]{64}\.chunk$/i,
  /^assets\.[a-f0-9]{16}\.json$/i,
  /\.[a-f0-9]{64}\.bin\.zst$/i,
];
const VERSION_PARAM_RE = /^[a-f0-9]{8,64}$/i;
const MEMO_MIN_BYTES = 1024;
const MEMO_MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const MEMO_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MIN_COMPRESSION_SAVINGS = 0.1;
const CORS_ALLOW_METHODS = 'GET, HEAD, OPTIONS';
const CORS_ALLOW_HEADERS = 'Range, If-None-Match, If-Modified-Since, If-Range, Content-Type';
const CORS_EXPOSE_HEADERS = 'ETag, Content-Length, Content-Range, Content-Encoding, Accept-Ranges, Last-Modified';
const RANGE_RE = /^bytes=(\d*)-(\d*)$/;
const RELEASE_PREFIX_RE = /^\/r\/([A-Za-z0-9._-]{1,64})(\/.*)$/;
const INDEX_HTML_RE = /^\/index[^/]*\.html$/i;
const DEFAULT_PORT = 8083;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_MAX_UTX_BYTES = 128 * 1024 * 1024;
const DEFAULT_MAX_TEXTURE_PIXELS = 16 * 1024 * 1024;
const DEFAULT_UTX_CONCURRENCY = 2;
const DEFAULT_UTX_QUEUE = 32;
const DEFAULT_UTX_REQUESTS_PER_MINUTE = 60;
const NPC_NAME_DEFAULT_COLOR = '9CE8A9FF';

function jsonError(res, status, error) {
  const body = Buffer.from(JSON.stringify({ error }), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function contentType(filePath) {
  if (filePath.toLowerCase().endsWith('.chunk')) return 'application/octet-stream';
  return CONTENT_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * @param {string} filePath
 * @param {{ versioned?: boolean, revalidate?: boolean }} [policy]
 *   versioned: request carried a content version (?v=), so the URL is immutable.
 *   revalidate: stable-named scene asset; must revalidate (no-cache + ETag).
 */
function cacheHeaders(filePath, { versioned = false, revalidate = false } = {}) {
  const name = basename(filePath);
  if (versioned || CONTENT_ADDRESSED_RE.some(re => re.test(name))) {
    return { 'Cache-Control': IMMUTABLE_YEAR };
  }
  // Per-tile geodata is regenerated in place (name carries no content hash),
  // so it must revalidate via ETag/Last-Modified; only the hash-named .zst
  // sidecars stay immutable.
  if (/^geodata\.(bin|json)$/i.test(basename(filePath))) return { 'Cache-Control': 'no-cache' };
  const ext = extname(filePath).toLowerCase();
  if (revalidate && ext !== '.zst') return { 'Cache-Control': 'no-cache' };
  if (IMMUTABLE_EXT.has(ext)) return { 'Cache-Control': 'public, max-age=604800, immutable' };
  if (NO_CACHE_EXT.has(ext)) return { 'Cache-Control': 'no-cache' };
  return { 'Cache-Control': 'public, max-age=86400' };
}

function makeEtag(fileStat) {
  return `"${Math.floor(fileStat.mtimeMs)}-${fileStat.size}"`;
}

function makeBodyEtag(body) {
  return `"${createHash('sha256').update(body).digest('hex')}"`;
}

function parseAcceptEncoding(request) {
  const values = String(request.headers['accept-encoding'] || '')
    .split(',')
    .map(value => {
      const [name, ...parameters] = value.trim().toLowerCase().split(';');
      const quality = parameters.find(parameter => parameter.trim().startsWith('q='));
      const q = quality ? Number(quality.trim().slice(2)) : 1;
      return { name, q: Number.isFinite(q) ? Math.max(0, Math.min(1, q)) : 0 };
    })
    .filter(value => value.name);
  return new Map(values.map(value => [value.name, value.q]));
}

function etagMatches(header, etag) {
  if (!header) return false;
  return String(header).split(',').some(value => {
    const candidate = value.trim();
    return candidate === '*' || candidate === etag || candidate === `W/${etag}`;
  });
}

/** Every representation of one body (identity, br, gzip) shares its content, so any of their ETags revalidates. */
function matchingEtag(header, etags) {
  return etags.find(etag => etag && etagMatches(header, etag)) || null;
}

function variantEtag(identityEtag, suffix) {
  return `${identityEtag.slice(0, -1)}-${suffix}"`;
}

function mergeVary(res, token) {
  const current = String(res.getHeader('Vary') || '').split(',').map(v => v.trim()).filter(Boolean);
  return current.includes(token) ? current.join(', ') : [...current, token].join(', ');
}

function encodingQuality(values, encoding) {
  return values.has(encoding) ? values.get(encoding) : values.get('*') ?? 0;
}

/** Accepted encodings among `available`, best client quality first (br wins ties). */
function rankEncodings(request, available) {
  const values = parseAcceptEncoding(request);
  return available
    .filter(encoding => encodingQuality(values, encoding) > 0)
    .sort((left, right) => encodingQuality(values, right) - encodingQuality(values, left));
}

function compressAsync(body, encoding) {
  const compressor = encoding === 'br'
    ? createBrotliCompress({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 } })
    : encoding === 'gzip'
      ? createGzip({ level: 9 })
      : createDeflate({ level: 9 });
  return new Promise((resolve, reject) => {
    const chunks = [];
    compressor.on('data', chunk => chunks.push(chunk));
    compressor.once('error', reject);
    compressor.once('end', () => resolve(Buffer.concat(chunks)));
    compressor.end(body);
  });
}

/** Picks the best precomputed variant ({br, gzip} of {body, etag}) or null for identity. */
function chooseManifestEncoding(request, variants) {
  const available = ['br', 'gzip'].filter(encoding => variants?.[encoding]);
  const [selected] = rankEncodings(request, available);
  return selected ? [selected, variants[selected]] : [null, null];
}

/** Compresses `body` once (br q9 + gzip 9) off the request path; keeps only variants saving >= 10%. */
async function precomputeVariants(body, baseEtag) {
  const [br, gzip] = await Promise.all([compressAsync(body, 'br'), compressAsync(body, 'gzip')]);
  const keep = (encoded) => encoded.length <= body.length * (1 - MIN_COMPRESSION_SAVINGS);
  const tag = (suffix) => variantEtag(baseEtag, suffix);
  return {
    ...(keep(br) ? { br: { body: br, etag: tag('br') } } : {}),
    ...(keep(gzip) ? { gzip: { body: gzip, etag: tag('gz') } } : {}),
  };
}

/** Bounded in-memory cache of compressed text assets, filled in background. */
function createCompressionMemo() {
  const entries = new Map();
  const pending = new Set();
  let totalBytes = 0;
  const drop = (path) => {
    const entry = entries.get(path);
    if (!entry) return;
    totalBytes -= entry.bytes;
    entries.delete(path);
  };
  return {
    get(path, signature) {
      const entry = entries.get(path);
      return entry && entry.signature === signature ? entry.variants : null;
    },
    schedule(path, signature, size) {
      if (size < MEMO_MIN_BYTES || size > MEMO_MAX_ENTRY_BYTES || pending.has(path)) return;
      pending.add(path);
      (async () => {
        const body = await readFile(path);
        const after = await stat(path);
        if (`${Math.floor(after.mtimeMs)}-${after.size}` !== signature) return;
        const variants = await precomputeVariants(body, `"${signature}"`);
        drop(path);
        const bytes = (variants.br?.body.length ?? 0) + (variants.gzip?.body.length ?? 0);
        entries.set(path, { signature, variants, bytes });
        totalBytes += bytes;
        for (const oldest of entries.keys()) {
          if (totalBytes <= MEMO_MAX_TOTAL_BYTES) break;
          drop(oldest);
        }
      })()
        // Optimization only: on failure the file keeps being served as identity.
        .catch(() => drop(path))
        .finally(() => pending.delete(path));
    },
  };
}

function decodePath(value) {
  try {
    return decodeURIComponent(value).replaceAll('\\', '/');
  } catch {
    return null;
  }
}

function safeRelativePath(root, requestPath) {
  const decoded = decodePath(requestPath);
  if (decoded === null) return null;
  const parts = decoded.split('/');
  if (parts.some((part) => part === '..')) return null;
  const clean = parts.filter((part) => part && part !== '.');
  const candidate = resolve(root, ...clean);
  const rootResolved = resolve(root);
  const rel = relative(rootResolved, candidate);
  if (rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))) {
    return candidate;
  }
  return null;
}

async function resolveInside(root, requestPath, { mustExist = true } = {}) {
  const lexical = safeRelativePath(root, requestPath);
  if (!lexical) return null;
  try {
    const [rootReal, targetReal] = await Promise.all([realpath(root), realpath(lexical)]);
    const rel = relative(rootReal, targetReal);
    if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return null;
    return targetReal;
  } catch {
    if (mustExist) return null;
    return lexical;
  }
}

function parseRange(header, size) {
  if (!header) return null;
  const match = RANGE_RE.exec(header.trim());
  if (!match) return { invalid: true };
  const [, startText, endText] = match;
  if (!startText && !endText) return { invalid: true };
  let start;
  let end;
  if (!startText) {
    const suffixLength = Number(endText);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) return { invalid: true };
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(startText);
    end = endText ? Number(endText) : size - 1;
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= size) {
    return { invalid: true };
  }
  return { start, end: Math.min(end, size - 1) };
}

// Players reach the asset server only through the Cloudflare tunnel. A request
// that came to Cloudflare over plain HTTP (CF-Visitor / X-Forwarded-Proto) is
// sent to HTTPS: the v10 chunks need WebCrypto, which exists only in a secure
// context, and the owner allows no HTTP play (2026-12-17). Local requests
// (no proxy headers) are untouched.
export function httpsRedirectTarget(req, publicHost = process.env.BRPC_PUBLIC_HOST || '') {
  const headers = req.headers || {};
  let visitor = null;
  try { visitor = JSON.parse(headers['cf-visitor'] || 'null')?.scheme || null; } catch { /* keep null */ }
  const forwarded = String(headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const rawHost = String(headers['x-forwarded-host'] || headers.host || '');
  const localHost = !rawHost || /^(localhost|127\.|\[::1\])/.test(rawHost);
  // CF-Visitor is only set by Cloudflare. cloudflared rewrites Host to the
  // origin (127.0.0.1:8083), so the public host comes from config then.
  if (visitor === 'http') return `https://${localHost ? publicHost : rawHost}${req.url || '/'}`;
  if (!visitor && forwarded === 'http' && !localHost) return `https://${rawHost}${req.url || '/'}`;
  return null;
}
const HSTS = 'max-age=31536000';

function commonHeaders(filePath, fileStat, etag, policy) {
  return {
    'Content-Type': contentType(filePath),
    ETag: etag,
    'Last-Modified': fileStat.mtime.toUTCString(),
    'Accept-Ranges': 'bytes',
    ...cacheHeaders(filePath, policy),
  };
}

/** Fresh build-time sidecar (<file>.br / <file>.gz) for an accepted encoding, if any. */
async function findSidecar(req, filePath, fileStat) {
  const available = SIDECAR_ENCODINGS.map(([encoding]) => encoding);
  for (const encoding of rankEncodings(req, available)) {
    const suffix = SIDECAR_ENCODINGS.find(([name]) => name === encoding)[1];
    const sidecarPath = `${filePath}${suffix}`;
    const sidecarStat = await stat(sidecarPath).catch(() => null);
    // A sidecar older than its source is stale (source changed, tool not re-run).
    if (sidecarStat?.isFile() && sidecarStat.mtimeMs >= fileStat.mtimeMs) {
      return { encoding, path: sidecarPath, size: sidecarStat.size };
    }
  }
  return null;
}

/**
 * Chooses the representation for a full (non-Range) GET/HEAD:
 * build-time sidecar > background memo (text only) > identity.
 */
async function selectRepresentation(req, filePath, fileStat, memo, prebuilt = false) {
  const ext = extname(filePath).toLowerCase();
  const negotiable = prebuilt || SIDECAR_EXT.has(ext) || COMPRESSIBLE_EXT.has(ext);
  if (!negotiable || req.headers.range) return { negotiable, encoding: null };
  if (prebuilt || SIDECAR_EXT.has(ext)) {
    const sidecar = await findSidecar(req, filePath, fileStat);
    if (sidecar) return { negotiable, ...sidecar };
  }
  if (COMPRESSIBLE_EXT.has(ext)) {
    const signature = `${Math.floor(fileStat.mtimeMs)}-${fileStat.size}`;
    const variants = memo.get(filePath, signature);
    if (!variants) {
      memo.schedule(filePath, signature, fileStat.size);
    } else {
      const [encoding, variant] = chooseManifestEncoding(req, variants);
      if (encoding) return { negotiable, encoding, body: variant.body, size: variant.body.length };
    }
  }
  return { negotiable, encoding: null };
}

function pipeStream(stream, res) {
  stream.on('error', () => {
    if (!res.headersSent) jsonError(res, 404, 'not found');
    else res.destroy();
  });
  stream.pipe(res);
}

class AsyncSemaphore {
  constructor(limit, maxQueue = Infinity) {
    this.limit = Math.max(1, limit);
    this.maxQueue = Math.max(0, maxQueue);
    this.active = 0;
    this.waiters = [];
  }

  async acquire() {
    if (this.active < this.limit) {
      this.active += 1;
      return true;
    }
    if (this.waiters.length >= this.maxQueue) return false;
    await new Promise((resolve) => this.waiters.push(resolve));
    this.active += 1;
    return true;
  }

  release() {
    this.active -= 1;
    const next = this.waiters.shift();
    if (next) next();
  }

  async run(task) {
    const acquired = await this.acquire();
    if (!acquired) return { rejected: true };
    try {
      return { value: await task() };
    } finally {
      this.release();
    }
  }
}

async function sendFile(req, res, filePath, { memo, versioned = false, revalidate = false, prebuilt = false }) {
  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    jsonError(res, 404, 'not found');
    return;
  }
  if (!fileStat.isFile()) {
    jsonError(res, 404, 'not found');
    return;
  }

  const identityEtag = makeEtag(fileStat);
  const representation = await selectRepresentation(req, filePath, fileStat, memo, prebuilt);
  const encodingSuffix = representation.encoding === 'br' ? 'br' : 'gz';
  const etag = representation.encoding ? variantEtag(identityEtag, encodingSuffix) : identityEtag;
  const headers = commonHeaders(filePath, fileStat, etag, { versioned, revalidate });
  if (representation.negotiable) headers.Vary = mergeVary(res, 'Accept-Encoding');
  const revalidated = representation.negotiable
    ? matchingEtag(req.headers['if-none-match'], [etag, identityEtag, variantEtag(identityEtag, 'br'), variantEtag(identityEtag, 'gz')])
    : matchingEtag(req.headers['if-none-match'], [etag]);
  if (revalidated) {
    res.writeHead(304, { ...headers, ETag: revalidated });
    res.end();
    return;
  }

  if (representation.encoding) {
    const encodedHeaders = { ...headers, 'Content-Encoding': representation.encoding, 'Content-Length': representation.size };
    res.writeHead(200, encodedHeaders);
    if (req.method === 'HEAD') res.end();
    else if (representation.body) res.end(representation.body);
    else pipeStream(createReadStream(representation.path), res);
    return;
  }

  const rangeHeader = req.headers.range;
  const ifRange = req.headers['if-range'];
  const rangeAllowed = !ifRange || ifRange === identityEtag || (() => {
    const date = Date.parse(ifRange);
    return Number.isFinite(date) && Math.floor(fileStat.mtimeMs / 1000) <= Math.floor(date / 1000);
  })();
  const range = rangeAllowed ? parseRange(rangeHeader, fileStat.size) : null;
  if (range?.invalid) {
    res.writeHead(416, { ...headers, 'Content-Range': `bytes */${fileStat.size}` });
    res.end();
    return;
  }

  if (req.method === 'HEAD') {
    const headHeaders = { ...headers };
    if (range) {
      headHeaders['Content-Length'] = range.end - range.start + 1;
      headHeaders['Content-Range'] = `bytes ${range.start}-${range.end}/${fileStat.size}`;
      res.writeHead(206, headHeaders);
    } else {
      headHeaders['Content-Length'] = fileStat.size;
      res.writeHead(200, headHeaders);
    }
    res.end();
    return;
  }

  if (range) {
    const length = range.end - range.start + 1;
    res.writeHead(206, {
      ...headers,
      'Content-Length': length,
      'Content-Range': `bytes ${range.start}-${range.end}/${fileStat.size}`,
    });
    pipeStream(createReadStream(filePath, { start: range.start, end: range.end }), res);
    return;
  }

  res.writeHead(200, { ...headers, 'Content-Length': fileStat.size });
  pipeStream(createReadStream(filePath), res);
}

const PKG_PROFILES = new Set(['astc', 'bc7', 'basis']);
const PKG_CHUNK_FILE = /^sha256-[a-f0-9]{64}\.chunk$/;
const pkgDirName = profile => `ktx2-runtime-chunks-scene-v10-${profile}`;
// World map package (tools/chunk/build_worldmap_package.mjs): same routes under
// /ktx2-pkg/map/, not a texture profile (no scene index).
const MAP_PKG = 'map';
const MAP_PKG_DIR = 'ktx2-map-v10-basis';

function isRawRuntimeManifest(manifest) {
  return manifest?.format === 'elbera-ktx2-runtime-alias-chunks-raw' && manifest.codec === 'identity';
}

async function readRuntimeChunkManifest(root, isValid = isRawRuntimeManifest) {
  try {
    const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
    return isValid(manifest) ? manifest : null;
  } catch {
    return null;
  }
}

async function manifestSignature(root) {
  try {
    const file = await stat(join(root, 'manifest.json'));
    return `${file.mtimeMs}:${file.size}`;
  } catch {
    return 'missing';
  }
}

function createRuntimeManifestCache(root, isValid) {
  let signature = null;
  let pending = null;
  let cached = null;
  const load = async () => {
    const nextSignature = await manifestSignature(root);
    if (cached && signature === nextSignature) return cached;
    if (pending) return pending;
    pending = (async () => {
      const manifest = await readRuntimeChunkManifest(root, isValid);
      if (!manifest) { pending = null; return null; }
      const body = Buffer.from(JSON.stringify(manifest));
      const result = { body, etag: makeBodyEtag(body), variants: {} };
      signature = nextSignature;
      cached = result;
      pending = null;
      // Compress once, off the request path; identity is served until ready.
      precomputeVariants(body, result.etag)
        .then(variants => { if (cached === result) cached = { ...result, variants }; })
        .catch(() => { /* keep serving identity */ });
      return result;
    })().catch(error => { pending = null; throw error; });
    return pending;
  };
  return { load };
}

/** Sends an in-memory JSON body ({ body, etag, variants }) with no-cache, ETag/304 and br/gzip. */
function sendCachedJson(req, res, cached) {
  const [encoding, variant] = chooseManifestEncoding(req, cached.variants);
  const body = variant ? variant.body : cached.body;
  const etag = variant ? variant.etag : cached.etag;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    ETag: etag,
    Vary: mergeVary(res, 'Accept-Encoding'),
  };
  const revalidated = matchingEtag(req.headers['if-none-match'],
    [etag, cached.etag, variantEtag(cached.etag, 'br'), variantEtag(cached.etag, 'gz')]);
  if (revalidated) {
    res.writeHead(304, { ...headers, ETag: revalidated });
    res.end();
    return;
  }
  res.writeHead(200, { ...headers, ...(encoding ? { 'Content-Encoding': encoding } : {}), 'Content-Length': body.length });
  if (req.method === 'HEAD') res.end(); else res.end(body);
}

async function resolveRuntimeChunkPath(chunkPath, root) {
  return resolveInside(root, chunkPath);
}

async function findCaseInsensitive(root, relativePath) {
  const decoded = decodePath(relativePath);
  if (decoded === null) return null;
  const parts = decoded.split('/').filter(Boolean);
  let current = root;
  for (const part of parts) {
    let entries;
    try {
      entries = await readdir(current);
    } catch {
      return null;
    }
    const found = entries.find((entry) => entry.toLowerCase() === part.toLowerCase());
    if (!found) return null;
    current = join(current, found);
  }
  try {
    const rootReal = await realpath(root);
    const currentReal = await realpath(current);
    const rel = relative(rootReal, currentReal);
    if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return null;
    return currentReal;
  } catch {
    return null;
  }
}

function parseNpcMetadata(xml) {
  const height = /<set\s+name=["']height["']\s+val=["']([\d.]+)["']/.exec(xml)?.[1];
  const type = /<set\s+name=["']type["']\s+val=["']([^"']+)["']/.exec(xml)?.[1];
  return { height: height === undefined ? undefined : Number(height), type };
}

function parseOriginList(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const list = (Array.isArray(value) ? value : String(value).split(','))
    .map(origin => String(origin).trim())
    .filter(Boolean);
  return list.length ? list : null;
}

/**
 * CORS policy (PLANO 8.2 A8). Precedence: options.corsOrigins (list) >
 * options.corsOrigin (fixed) > BRPC_CORS_ORIGINS (comma list) >
 * ASSET_CORS_ORIGIN > '*'. A list echoes only allowed origins, with Vary: Origin.
 */
function createCorsPolicy(options) {
  const list = parseOriginList(options.corsOrigins)
    ?? (options.corsOrigin === undefined ? parseOriginList(process.env.BRPC_CORS_ORIGINS) : null);
  const fixed = options.corsOrigin ?? process.env.ASSET_CORS_ORIGIN ?? '*';
  const resolveOrigin = (req) => {
    if (!list) return fixed;
    if (list.includes('*')) return '*';
    const origin = req.headers.origin;
    return origin && list.includes(origin) ? origin : null;
  };
  return {
    apply(req, res) {
      const allowed = resolveOrigin(req);
      if (list && !list.includes('*')) res.setHeader('Vary', 'Origin');
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', allowed);
        res.setHeader('Access-Control-Expose-Headers', CORS_EXPOSE_HEADERS);
        res.setHeader('Timing-Allow-Origin', allowed);
      }
      return allowed;
    },
  };
}

function sendPreflight(req, res, allowedOrigin) {
  if (!allowedOrigin) { jsonError(res, 403, 'origin not allowed'); return; }
  res.writeHead(204, {
    'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
    'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
    'Access-Control-Max-Age': '86400',
    'Content-Length': 0,
  });
  res.end();
}

export function createAssetServer(options = {}) {
  const projectRoot = options.projectRoot ?? PROJECT_ROOT;
  const alternateChunkRoot = options.ktx2ChunksRoot ?? process.env.BRPC_KTX2_CHUNKS_ROOT;
  const roots = {
    ...DEFAULT_ROOTS,
    ...(alternateChunkRoot ? { ktx2Chunks: resolve(alternateChunkRoot) } : {}),
    ...(options.roots || {}),
    ...(!options.roots?.ktx2PkgBase ? { ktx2PkgBase: resolve(projectRoot, 'assets', 'rebuild', 'full') } : {}),
    ...(!alternateChunkRoot && !options.roots?.ktx2Chunks
      ? { ktx2Chunks: resolve(projectRoot, 'assets', 'rebuild', 'full', 'ktx2-runtime-chunks-scene-v9-2m') }
      : {}),
  };
  if (alternateChunkRoot) {
    const resolvedAlternate = resolve(alternateChunkRoot);
    const assetsRoot = resolve(projectRoot, 'assets');
    let assetsReal;
    let resolvedReal;
    try {
      assetsReal = realpathSync(assetsRoot);
      resolvedReal = realpathSync(resolvedAlternate);
    } catch {
      throw new Error('BRPC_KTX2_CHUNKS_ROOT must resolve inside PROJECT_ROOT/assets');
    }
    const relativeAlternate = relative(assetsReal, resolvedReal);
    if (relativeAlternate === '..' || relativeAlternate.startsWith('..' + sep) || isAbsolute(relativeAlternate)) {
      throw new Error('BRPC_KTX2_CHUNKS_ROOT must resolve inside PROJECT_ROOT/assets');
    }
    roots.ktx2Chunks = resolvedReal;
  }
  const alternateFxRoot = options.fxKtx2Root ?? process.env.BRPC_FX_KTX2_ROOT;
  if (alternateFxRoot) {
    let assetsReal;
    let resolvedReal;
    try {
      assetsReal = realpathSync(resolve(projectRoot, 'assets'));
      resolvedReal = realpathSync(resolve(alternateFxRoot));
    } catch {
      throw new Error('BRPC_FX_KTX2_ROOT must resolve inside PROJECT_ROOT/assets');
    }
    const relativeFx = relative(assetsReal, resolvedReal);
    if (relativeFx === '..' || relativeFx.startsWith('..' + sep) || isAbsolute(relativeFx)) {
      throw new Error('BRPC_FX_KTX2_ROOT must resolve inside PROJECT_ROOT/assets');
    }
    roots.fxKtx2 = resolvedReal;
  } else if (options.projectRoot && !options.roots?.fxKtx2) {
    roots.fxKtx2 = resolve(projectRoot, 'assets', 'rebuild', 'full', 'ktx2-fx-v1');
  }
  const host = options.host ?? process.env.ASSET_HOST ?? DEFAULT_HOST;
  const port = Number(options.port ?? process.env.ASSET_PORT ?? DEFAULT_PORT);
  const cors = createCorsPolicy(options);
  // ?perf=1 capture -> brpc_perf (perf-ingest.js); 503 when not configured
  const perfIngest = createPerfIngest({
    sink: options.perfSink !== undefined ? options.perfSink : createMariaDbPerfSink({ projectRoot }),
  });
  // player-device problem reports -> one log line each (client-log.js)
  const clientLog = createClientLog();
  const memo = createCompressionMemo();
  const maxUtxBytes = Number(options.maxUtxBytes ?? process.env.ASSET_MAX_UTX_BYTES ?? DEFAULT_MAX_UTX_BYTES);
  const maxTexturePixels = Number(options.maxTexturePixels ?? process.env.ASSET_MAX_TEXTURE_PIXELS ?? DEFAULT_MAX_TEXTURE_PIXELS);
  const utxConcurrency = Number(options.utxConcurrency ?? process.env.ASSET_UTX_CONCURRENCY ?? DEFAULT_UTX_CONCURRENCY);
  const utxQueue = Number(options.utxQueue ?? process.env.ASSET_UTX_QUEUE ?? DEFAULT_UTX_QUEUE);
  const utxRequestsPerMinute = Number(options.utxRequestsPerMinute ?? process.env.ASSET_UTX_RPM ?? DEFAULT_UTX_REQUESTS_PER_MINUTE);
  const utxSemaphore = new AsyncSemaphore(utxConcurrency, utxQueue);
  const utxRate = new Map();
  const utxRoots = options.utxRoots ?? (process.env.ASSET_UTX_ROOTS
    ? process.env.ASSET_UTX_ROOTS.split(':').filter(Boolean)
    : [roots.utx, roots.sysUtx]);
  let scenesCache = null;
  let npcNamesCache = null;
  let npcMeshesCache = null;
  const runtimeManifestCache = createRuntimeManifestCache(roots.ktx2Chunks);
  const pkgManifestCaches = new Map();   // profile -> manifest cache of its v10 package
  const pkgRoot = profile => {
    if (profile !== MAP_PKG) return join(roots.ktx2PkgBase, pkgDirName(profile));
    return options.mapPkgRoot ?? join(roots.ktx2PkgBase, MAP_PKG_DIR);
  };
  const pkgManifestCache = profile => {
    if (!pkgManifestCaches.has(profile)) {
      const isValid = profile === MAP_PKG ? manifest => manifest?.format === 'elbera-worldmap-chunks' : undefined;
      pkgManifestCaches.set(profile, createRuntimeManifestCache(pkgRoot(profile), isValid));
    }
    return pkgManifestCaches.get(profile);
  };
  // Serialized npcname/npcgrp bodies, keyed by route; rebuilt when the source cache object changes.
  const npcJsonCache = new Map();
  const clientRelease = createReleaseProvider({ webRoot: roots.web });
  // Immutable release folders; a caller that brings its own web root gets none unless it asks.
  const releases = createReleaseStore({
    dir: options.releasesRoot ?? process.env.BRPC_RELEASES_DIR
      ?? (options.roots?.web ? null : resolve(projectRoot, 'releases', 'client')),
    ttlMs: options.releasesTtlMs,
  });
  // Unhashed files the client may request as ?v=<hash> (see release.js). npcname/npcgrp
  // are excluded: they are already served no-cache with an ETag.
  const assetVersions = createAssetVersions({
    ttlMs: options.assetVersionsTtlMs,
    entries: async () => {
      const list = [];
      for (const name of await readdir(roots.gamedata).catch(() => [])) {
        if (/\.(json|bin)$/i.test(name) && name !== 'npcname.json' && name !== 'npcgrp.json') list.push([`/gamedata/${name}`, join(roots.gamedata, name)]);
      }
      const audioManifest = await stat(join(roots.audio, 'manifest.json')).then(() => join(roots.audio, 'manifest.json'), () => join(roots.web, 'audio', 'manifest.json'));
      list.push(['/audio/manifest.json', audioManifest]);
      list.push(['/fx-ktx2/manifest.json', join(roots.fxKtx2, 'manifest.json')]);
      for (const file of ['basis_transcoder.wasm', 'basis_transcoder.js']) {
        list.push([`/vendor/addons/libs/basis/${file}`, join(roots.web, 'vendor', 'addons', 'libs', 'basis', file)]);
      }
      return list;
    },
  });

  async function listScenes() {
    if (scenesCache) return scenesCache;
    let entries;
    try { entries = await readdir(roots.world, { withFileTypes: true }); } catch { return []; }
    const result = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      try { await stat(join(roots.world, entry.name, 'scene.json')); result.push(entry.name); } catch { /* no scene */ }
    }
    scenesCache = result;
    return result;
  }

  async function readNpcNames() {
    if (npcNamesCache) return npcNamesCache;
    try {
      const entries = JSON.parse(await readFile(join(roots.gamedata, 'npcname.json'), 'utf8'));
      npcNamesCache = Object.fromEntries(entries.map((entry) => {
        const color = String(entry.nickcolor || '').toUpperCase();
        const nick = entry.nick || '';
        const row = nick ? [entry.name || '', color, nick]
          : color && color !== NPC_NAME_DEFAULT_COLOR ? [entry.name || '', color]
            : entry.name || '';
        return [String(entry.id), row];
      }));
    } catch { npcNamesCache = {}; }
    return npcNamesCache;
  }

  async function readNpcMeshes() {
    if (npcMeshesCache) return npcMeshesCache;
    const result = {};
    try {
      const entries = JSON.parse(await readFile(join(roots.gamedata, 'npcgrp.json'), 'utf8'));
      for (const entry of entries) {
        const id = String(entry.npc_id);
        result[id] = { mesh: String(entry.mesh_name || '').split('.').pop() || '' };
      }
    } catch { /* keep empty */ }
    try {
      for (const file of await readdir(roots.npcXml)) {
        if (!file.endsWith('.xml')) continue;
        const xml = await readFile(join(roots.npcXml, file), 'utf8');
        for (const match of xml.matchAll(/<npc\s+id=["'](\d+)["'][\s\S]*?<\/npc>/g)) {
          const id = match[1];
          result[id] = { ...(result[id] || {}), ...parseNpcMetadata(match[0]) };
        }
      }
    } catch { /* optional server tree */ }
    npcMeshesCache = result;
    return result;
  }

  async function loadNpcJson(pathname) {
    const source = pathname.endsWith('npcname.json') ? await readNpcNames() : await readNpcMeshes();
    const cached = npcJsonCache.get(pathname);
    if (cached?.source === source) return cached;
    const body = Buffer.from(JSON.stringify(source));
    const result = { source, body, etag: makeBodyEtag(body), variants: {} };
    npcJsonCache.set(pathname, result);
    // Compress once, off the request path; identity is served until ready.
    precomputeVariants(body, result.etag)
      .then(variants => { if (npcJsonCache.get(pathname) === result) npcJsonCache.set(pathname, { ...result, variants }); })
      .catch(() => { /* keep serving identity */ });
    return result;
  }

  async function findUtxPackage(packageName) {
    const wanted = `${packageName.replace(/\.utx$/i, '')}.utx`.toLowerCase();
    for (const root of utxRoots) {
      try {
        const found = (await readdir(root)).find((entry) => entry.toLowerCase() === wanted);
        if (found) return resolveInside(root, found);
      } catch { /* try next root */ }
    }
    return null;
  }

  async function loadTexture(packageName, textureName) {
    const packagePath = await findUtxPackage(packageName);
    if (!packagePath) return null;
    const { bytes } = await decodeL2PackageFile(packagePath, { maxBytes: maxUtxBytes });
    const pkg = new Package(bytes, packagePath);
    const target = pkg.exports_by_class('Texture').find(
      (entry) => pkg.export_name(entry).toLowerCase() === textureName.toLowerCase(),
    );
    if (!target) return null;
    const texture = parse_texture(pkg, target);
    const firstMip = texture.mips[0];
    if (!firstMip || firstMip.u <= 0 || firstMip.v <= 0 || firstMip.u * firstMip.v > maxTexturePixels) {
      throw new Error('texture dimensions exceed the configured limit');
    }
    return { pkg, target };
  }

  function allowUtxRequest(req) {
    const key = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const current = (utxRate.get(key) || []).filter((stamp) => now - stamp < 60_000);
    if (current.length >= utxRequestsPerMinute) {
      utxRate.set(key, current);
      return false;
    }
    current.push(now);
    utxRate.set(key, current);
    return true;
  }

  async function sendNativeUtx(req, res, packageName, textureName, { head = false } = {}) {
    try {
      const result = await utxSemaphore.run(async () => {
        const loaded = await loadTexture(packageName, textureName);
        if (!loaded) { jsonError(res, 404, 'texture not found'); return; }
        const { w, h, rgba } = extract_texture_rgba(loaded.pkg, loaded.target);
        const png = Buffer.from(write_png(w, h, rgba));
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': png.length,
          'Cache-Control': 'public, max-age=86400',
        });
        if (head) res.end(); else res.end(png);
      });
      if (result?.rejected) jsonError(res, 429, 'texture decode queue is full');
    } catch (error) {
      const status = error?.name === 'UnsupportedEncryptionProtocolError' ? 501 : 500;
      jsonError(res, status, error?.name === 'UnsupportedEncryptionProtocolError'
        ? 'texture encryption protocol is not supported by this release'
        : 'texture decode failed');
    }
  }

  async function sendRawDds(req, res, packageName, textureName, { head = false } = {}) {
    try {
      const result = await utxSemaphore.run(async () => {
        const loaded = await loadTexture(packageName, textureName);
        if (!loaded) { jsonError(res, 404, 'texture not found'); return; }
        const texture = parse_texture(loaded.pkg, loaded.target);
        const mip = texture.mips[0];
        const format = FORMAT_NAMES[texture.format];
        const raw = Buffer.from(mip_bytes(loaded.pkg, mip));
        if (!['DXT1', 'DXT3', 'DXT5'].includes(format)) {
          const { w, h, rgba } = extract_texture_rgba(loaded.pkg, loaded.target);
          const png = Buffer.from(write_png(w, h, rgba));
          res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'public, max-age=86400' });
          if (head) res.end(); else res.end(png);
          return;
        }
        const blockBytes = format === 'DXT1' ? 8 : 16;
        const pitch = Math.max(1, Math.ceil(mip.u / 4)) * blockBytes;
        const header = Buffer.alloc(124);
        header.writeUInt32LE(124, 0);
        header.writeUInt32LE(0x1 | 0x2 | 0x4 | 0x1000, 4);
        header.writeUInt32LE(mip.v, 8);
        header.writeUInt32LE(mip.u, 12);
        header.writeUInt32LE(pitch, 16);
        header.writeUInt32LE(1, 24);
        header.writeUInt32LE(32, 76);
        header.writeUInt32LE(0x4, 80);
        header.write(format, 84, 4, 'ascii');
        header.writeUInt32LE(0x1000, 108);
        const dds = Buffer.concat([Buffer.from('DDS '), header, raw]);
        res.writeHead(200, { 'Content-Type': 'image/x-dds', 'Content-Length': dds.length, 'Cache-Control': 'public, max-age=86400' });
        if (head) res.end(); else res.end(dds);
      });
      if (result?.rejected) jsonError(res, 429, 'texture decode queue is full');
    } catch (error) {
      const status = error?.name === 'UnsupportedEncryptionProtocolError' ? 501 : 500;
      jsonError(res, status, error?.name === 'UnsupportedEncryptionProtocolError'
        ? 'texture encryption protocol is not supported by this release'
        : 'raw texture read failed');
    }
  }

  async function handleRequest(req, res) {
    const httpsTarget = httpsRedirectTarget(req);
    if (httpsTarget) {
      res.writeHead(301, { Location: httpsTarget, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (req.headers?.['cf-visitor'] || req.headers?.['x-forwarded-proto']) res.setHeader('Strict-Transport-Security', HSTS);
    const allowedOrigin = cors.apply(req, res);
    if (req.method === 'OPTIONS') { sendPreflight(req, res, allowedOrigin); return; }
    if ((req.url || '').split('?')[0] === PERF_PATH) { await perfIngest.handle(req, res); return; }
    if ((req.url || '').split('?')[0] === CLIENT_LOG_PATH) { await clientLog.handle(req, res); return; }
    if (!['GET', 'HEAD'].includes(req.method)) { jsonError(res, 405, 'method not allowed'); return; }
    const url = new URL(req.url || '/', 'http://asset-server.local');
    let pathname = url.pathname;
    // /r/<release>/<path> is the file at /<path>: index.html points its code
    // there (pinIndexHtml) so each release has new URLs and no CDN/browser
    // cache keyed on an older URL serves stale code. When releases/client/<release>/
    // exists, its code is served from there (immutable), so an open tab keeps its
    // own version after a publish. Otherwise the web root files keep their normal
    // (revalidating) caching, so code edited while the server runs still reaches
    // a reload under the same release id.
    const releasePrefix = RELEASE_PREFIX_RE.exec(pathname);
    if (releasePrefix) {
      pathname = releasePrefix[2];
      const folder = await releases.dirOf(releasePrefix[1]).catch(() => null);
      if (folder && await sendReleaseFile(req, res, folder, pathname, releasePrefix[1])) return;
    }
    if (pathname.startsWith('/c/')) {
      const folder = await releases.dirOfShared(pathname.slice('/c/'.length));
      if (folder && await sendReleaseFile(req, res, folder, pathname, null)) return;
      jsonError(res, 404, 'not found'); return;
    }
    const versioned = VERSION_PARAM_RE.test(url.searchParams.get('v') || '');
    if (pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"ok":true}'); return; }
    if (pathname === '/readyz') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"ready":true}'); return; }
    if (pathname === '/version') {
      const release = (await releases.current())?.release ?? await clientRelease();
      const body = Buffer.from(JSON.stringify({ release, region: process.env.ASSET_REGION || 'local' }));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length });
      if (req.method === 'HEAD') res.end(); else res.end(body);
      return;
    }
    if (pathname === '/asset-versions.json') {
      const body = Buffer.from(JSON.stringify(await assetVersions()));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length });
      if (req.method === 'HEAD') res.end(); else res.end(body);
      return;
    }
    if (pathname === '/scenes' || pathname === '/scenes/') {
      const body = Buffer.from(JSON.stringify(await listScenes()));
      const etag = makeBodyEtag(body);
      const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ETag: etag };
      if (etagMatches(req.headers['if-none-match'], etag)) { res.writeHead(304, headers); res.end(); return; }
      res.writeHead(200, { ...headers, 'Content-Length': body.length });
      if (req.method === 'HEAD') res.end(); else res.end(body);
      return;
    }
    if (pathname === '/scene-index.json') {
      const target = await resolveInside(roots.world, 'scene-index.json');
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo, revalidate: true }); return;
    }
    const sceneIndexPkg = /^\/scene-index\.([a-z0-9]+)\.json$/.exec(pathname);
    if (sceneIndexPkg) {
      if (!PKG_PROFILES.has(sceneIndexPkg[1])) { jsonError(res, 404, 'not found'); return; }
      const target = await resolveInside(roots.world, `scene-index.${sceneIndexPkg[1]}.json`);
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo, revalidate: true }); return;
    }
    const pkgRoute = /^\/ktx2-pkg\/([^/]+)\/(.+)$/.exec(pathname);
    if (pkgRoute) {
      const [, profile, rest] = pkgRoute;
      if (!PKG_PROFILES.has(profile) && profile !== MAP_PKG) { jsonError(res, 404, 'not found'); return; }
      if (rest === 'manifest.json') {
        const manifest = await pkgManifestCache(profile).load();
        if (!manifest) { jsonError(res, 404, 'not found'); return; }
        sendCachedJson(req, res, manifest); return;
      }
      if (rest === 'key') {
        // Obfuscation against CDN scraping, not DRM. Never logged, never cached.
        const site = req.headers['sec-fetch-site'];
        if (site !== undefined && site !== 'same-origin') { jsonError(res, 403, 'forbidden'); return; }
        let key = null;
        try { key = JSON.parse(await readFile(join(pkgRoot(profile), 'key.json'), 'utf8')); } catch { /* 404 below */ }
        if (!key?.kid || !key?.k) { jsonError(res, 404, 'not found'); return; }
        const body = Buffer.from(JSON.stringify({ kid: key.kid, k: key.k }));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length });
        if (req.method === 'HEAD') res.end(); else res.end(body);
        return;
      }
      const chunk = /^chunks\/(.+)$/.exec(rest);
      if (!chunk || !PKG_CHUNK_FILE.test(chunk[1])) { jsonError(res, 404, 'not found'); return; }
      const target = await resolveInside(join(pkgRoot(profile), 'chunks'), chunk[1]);
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo }); return;
    }
    if (pathname.startsWith('/scenes-hd/')) {
      const rel = pathname.slice('/scenes-hd/'.length);
      const target = await resolveInside(roots.worldHd, rel) || await resolveInside(roots.world, rel);
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo, versioned, revalidate: true }); return;
    }
    if (pathname === '/gamedata/npcname.json' || pathname === '/gamedata/npcgrp.json') {
      sendCachedJson(req, res, await loadNpcJson(pathname)); return;
    }
    if (pathname.startsWith('/gamedata/icons/')) {
      const target = await resolveInside(roots.gamedataIcons, pathname.slice('/gamedata/icons/'.length));
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo }); return;
    }
    if (pathname === '/asset-manifest-ktx2.json') {
      const manifestPath = resolve(options.ktx2Manifest || process.env.ASSET_KTX2_MANIFEST
        || join(PROJECT_ROOT, 'assets', 'rebuild', 'full', 'asset-manifest-ktx2.json'));
      const body = await readFile(manifestPath).catch(() => null);
      if (!body) { jsonError(res, 404, 'not found'); return; }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') res.end(); else res.end(body);
      return;
    }
    if (pathname.startsWith('/ktx2/')) {
      const target = await resolveInside(roots.ktx2, pathname.slice('/ktx2/'.length));
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo, versioned }); return;
    }
    if (pathname === '/ktx2-chunks/manifest.json') {
      const manifest = await runtimeManifestCache.load();
      if (!manifest) { jsonError(res, 404, 'not found'); return; }
      sendCachedJson(req, res, manifest); return;
    }
    if (pathname.startsWith('/fx-ktx2/')) {
      const requestPath = pathname.slice('/fx-ktx2/'.length);
      if (requestPath !== 'manifest.json' && !requestPath.toLowerCase().endsWith('.ktx2')) { jsonError(res, 404, 'not found'); return; }
      const target = await resolveInside(roots.fxKtx2, requestPath);
      if (!target) { jsonError(res, 404, 'not found'); return; }
      // .ktx2 are content-versioned by ?v= (immutable); the manifest revalidates by ETag unless requested as ?v=.
      await sendFile(req, res, target, { memo, versioned, ...(requestPath === 'manifest.json' ? { revalidate: true } : {}) }); return;
    }
    if (pathname.startsWith('/ktx2-chunks/')) {
      const target = await resolveRuntimeChunkPath(pathname.slice('/ktx2-chunks/'.length), roots.ktx2Chunks);
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo }); return;
    }
    const staticRoutes = [
      ['/scenes/', roots.world], ['/characters/', roots.characters],
      ['/gamedata/', roots.gamedata], ['/audio/', roots.audio], ['/minimap/', roots.minimap], ['/library/', roots.library],
    ];
    for (const [prefix, root] of staticRoutes) {
      if (pathname.startsWith(prefix)) {
        const requestPath = pathname.slice(prefix.length);
        let target = await resolveInside(root, requestPath);
        if (prefix === '/audio/' && (!target || !(await stat(target).catch(() => null))?.isFile())) {
          target = await resolveInside(roots.web, `audio/${requestPath}`);
        }
        if (!target) { jsonError(res, 404, 'not found'); return; }
        const versionable = prefix === '/scenes/' || prefix === '/characters/' || prefix === '/gamedata/'
          || (prefix === '/audio/' && requestPath === 'manifest.json');  // sound files keep their own caching
        await sendFile(req, res, target, {
          memo, ...(versionable ? { versioned } : {}), ...(prefix === '/scenes/' ? { revalidate: true } : {}),
        }); return;
      }
    }
    if (pathname === '/create') {
      const target = await resolveInside(roots.charcreate, 'index.html');
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo }); return;
    }
    if (pathname.startsWith('/create/')) {
      const target = await resolveInside(roots.charcreate, pathname.slice('/create/'.length) || 'index.html');
      if (!target) { jsonError(res, 404, 'not found'); return; }
      await sendFile(req, res, target, { memo }); return;
    }
    if (pathname === '/faces' || pathname.startsWith('/faces/')) {
      const facePath = pathname.slice('/faces/'.length);
      const target = await findCaseInsensitive(roots.library, facePath)
        || (facePath.toLowerCase().endsWith('.ktx2') ? await findCaseInsensitive(roots.libraryKtx2, facePath) : null);
      if (!target) { jsonError(res, 404, 'not found'); return; }
      // KTX2 faces are rebuilt in place (no hash in the name): revalidate by
      // ETag instead of a blind 1-day max-age so a rebuild reaches clients.
      await sendFile(req, res, target, { memo, ...(target.toLowerCase().endsWith('.ktx2') ? { revalidate: true } : {}) }); return;
    }
    if (pathname.startsWith('/native_utx/')) {
      if (!allowUtxRequest(req)) { jsonError(res, 429, 'texture request rate limit exceeded'); return; }
      const parts = pathname.slice('/native_utx/'.length).split('/').filter(Boolean);
      if (parts.length < 2) { jsonError(res, 404, 'not found'); return; }
      await sendNativeUtx(req, res, parts[0], parts[1].replace(/\.(png|dds)$/i, ''), { head: req.method === 'HEAD' }); return;
    }
    if (pathname.startsWith('/raw_dds/')) {
      if (!allowUtxRequest(req)) { jsonError(res, 429, 'texture request rate limit exceeded'); return; }
      const parts = pathname.slice('/raw_dds/'.length).split('/').filter(Boolean);
      if (parts.length < 2) { jsonError(res, 404, 'not found'); return; }
      await sendRawDds(req, res, parts[0], parts[1].replace(/\.(png|dds)$/i, ''), { head: req.method === 'HEAD' }); return;
    }
    // brpc-rs is the game at / (files in <web>/rs/; names carry the version, .br/.gz come ready).
    // The page asks for `a/...`, which is /a/ here and /rs/a/ in tabs opened at the old address.
    if (pathname === '/rs' || pathname === '/rs/' || pathname === '/rs/index.html') {
      res.writeHead(302, { Location: `/${url.search}`, 'Cache-Control': 'no-store' }); res.end(); return;
    }
    if (pathname.startsWith('/a/')) pathname = `/rs${pathname}`;
    if (pathname === '/' || pathname === '/index.html') {
      const game = await resolveInside(roots.web, 'rs/index.html');
      if (game) { await sendFile(req, res, game, { memo }); return; }
    }
    const isIndex = pathname === '/' || INDEX_HTML_RE.test(pathname);
    const active = isIndex ? await releases.current() : null;
    if (active && await sendReleaseFile(req, res, active.dir, pathname, active.release)) return;
    const target = await resolveInside(roots.web, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!target) { jsonError(res, 404, 'not found'); return; }
    if (isIndex) {
      await sendPinnedIndex(req, res, target, await clientRelease()); return;
    }
    // The basis transcoder (.wasm/.js) is requested as ?v=<hash> from /asset-versions.json.
    const versionedVendor = versioned && pathname.startsWith('/vendor/addons/libs/basis/');
    const published = pathname.startsWith('/rs/a/');
    await sendFile(req, res, target, { memo, ...(published ? { versioned: true, prebuilt: true } : versionedVendor ? { versioned } : {}) });
  }

  /** Serves a code file of one release folder; false when the folder does not have it. */
  async function sendReleaseFile(req, res, folder, pathname, release) {
    const target = await resolveInside(folder, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!target) return false;
    const rel = relative(await realpath(folder), target).split(sep).join('/');
    if (!RELEASE_FILE_RE.test(rel) || !(await stat(target)).isFile()) return false;
    if (INDEX_HTML_RE.test(`/${rel}`)) await sendPinnedIndex(req, res, target, release);
    else await sendFile(req, res, target, { memo, versioned: true });
    return true;
  }

  async function sendPinnedIndex(req, res, target, release) {
    const body = Buffer.from(pinIndexHtml(await readFile(target, 'utf8'), release), 'utf8');
    const etag = makeBodyEtag(body);
    const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ETag: etag };
    if (etagMatches(req.headers['if-none-match'], etag)) { res.writeHead(304, headers); res.end(); return; }
    res.writeHead(200, { ...headers, 'Content-Length': body.length });
    if (req.method === 'HEAD') res.end(); else res.end(body);
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      if (!res.headersSent) jsonError(res, 500, 'internal error');
      else res.destroy(error);
    });
  });
  const listen = (callback) => {
    // Warm the KTX2 manifest so its br/gzip variants are ready before the first client.
    runtimeManifestCache.load().catch(() => {});
    clientRelease().catch(() => {});
    assetVersions().catch(() => {});
    return server.listen(port, host, callback);
  };
  return { server, roots, host, port, listen, close: (callback) => server.close(callback) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const assetServer = createAssetServer();
  assetServer.listen(() => console.log(`cliente asset server listening on http://${assetServer.host}:${assetServer.server.address().port}`));
}
