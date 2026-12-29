// perf-ingest.js — POST /perf/ingest: performance capture from clients opened
// with ?perf=1 (editor/world/js/perf/), stored in the separate brpc_perf
// MariaDB database (schema: tools/perf/schema.sql).
//
// Off unless BRPC_PERF_DB_USER (TCP) or BRPC_PERF_DB_SOCKET (local Unix
// socket) is set: the endpoint then answers 503 and the client stops sending.
// The asset server has no npm dependencies of its own, so mysql2 is loaded
// lazily from here or, failing that, from the gateway's node_modules (the
// gateway already ships it for account registration).
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

export const PERF_PATH = '/perf/ingest';
const MAX_BODY_BYTES = 256 * 1024;
const MAX_SAMPLES = 120;
const MAX_EVENTS = 200;
const REQUESTS_PER_MINUTE = 120;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SAMPLE_NUMBERS = [
  'fps', 'frame_p50_ms', 'frame_p95_ms', 'frame_p99_ms', 'frame_max_ms', 'long_frames',
  'cpu_avg_ms', 'render_avg_ms', 'gpu_avg_ms', 'draw_calls', 'triangles', 'textures',
  'geometries', 'programs', 'point_lights', 'entities', 'heap_mb', 'pixel_ratio',
  'canvas_w', 'canvas_h', 'x', 'y', 'z',
];
const SESSION_NUMBERS = ['screen_w', 'screen_h', 'dpr', 'cores', 'memory_gb', 'max_texture'];

export class PerfInputError extends Error {}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
const json = (v) => (v && typeof v === 'object' ? JSON.stringify(v).slice(0, 8192) : null);
const int = (v, min, max) => {
  const n = num(v);
  return n === null ? null : Math.max(min, Math.min(max, Math.round(n)));
};

/** Validates and normalises one client batch -> { session, samples, events }. */
export function parsePerfBatch(body) {
  if (!body || typeof body !== 'object') throw new PerfInputError('body must be an object');
  const s = body.session;
  if (!s || typeof s !== 'object' || !UUID_RE.test(String(s.id))) throw new PerfInputError('session.id must be a uuid');
  const session = {
    id: String(s.id).toLowerCase(),
    client_release: str(s.client_release, 32),
    user_agent: str(s.user_agent, 512),
    gpu: str(s.gpu, 256),
    mobile: s.mobile ? 1 : 0,
    char_name: str(s.char_name, 32),
    info: json(s.info),
  };
  for (const k of SESSION_NUMBERS) session[k] = num(s[k]);

  const rawSamples = Array.isArray(body.samples) ? body.samples : [];
  const rawEvents = Array.isArray(body.events) ? body.events : [];
  if (rawSamples.length > MAX_SAMPLES || rawEvents.length > MAX_EVENTS) throw new PerfInputError('batch too large');

  const samples = rawSamples.map((r) => {
    if (!r || typeof r !== 'object') throw new PerfInputError('sample must be an object');
    const frames = int(r.frames, 0, 32767);
    if (frames === null || num(r.fps) === null) throw new PerfInputError('sample needs frames and fps');
    const out = {
      t_ms: int(r.t_ms, 0, 2_000_000_000) ?? 0,
      variant: str(r.variant, 96) || 'base',
      tile: str(r.tile, 32),
      frames,
      extra: json(r.extra),
    };
    for (const k of SAMPLE_NUMBERS) out[k] = num(r[k]);
    return out;
  });
  const events = rawEvents.map((e) => {
    if (!e || typeof e !== 'object' || typeof e.kind !== 'string' || !e.kind) throw new PerfInputError('event needs a kind');
    return { t_ms: int(e.t_ms, 0, 2_000_000_000) ?? 0, kind: e.kind.slice(0, 32), data: json(e.data) };
  });
  return { session, samples, events };
}

function loadMysql(projectRoot) {
  const tries = [
    () => createRequire(import.meta.url)('mysql2/promise'),
    () => createRequire(resolve(projectRoot, 'gateway', 'package.json'))('mysql2/promise'),
  ];
  for (const t of tries) { try { return t(); } catch { /* next */ } }
  throw new Error('mysql2 not found (install it in server/ or gateway/)');
}

/** MariaDB writer, or null when the env does not configure one. */
export function createMariaDbPerfSink({ env = process.env, projectRoot } = {}) {
  if (!env.BRPC_PERF_DB_USER && !env.BRPC_PERF_DB_SOCKET) return null;
  let pool = null;
  const getPool = () => {
    if (pool) return pool;
    const mysql = loadMysql(projectRoot);
    pool = mysql.createPool({
      ...(env.BRPC_PERF_DB_SOCKET
        ? { socketPath: env.BRPC_PERF_DB_SOCKET }
        : { host: env.BRPC_PERF_DB_HOST || '127.0.0.1', port: Number(env.BRPC_PERF_DB_PORT) || 3306,
          password: env.BRPC_PERF_DB_PASSWORD || '' }),
      ...(env.BRPC_PERF_DB_USER ? { user: env.BRPC_PERF_DB_USER } : {}),
      database: env.BRPC_PERF_DB_NAME || 'brpc_perf',
      connectionLimit: 2,
    });
    return pool;
  };
  return {
    async write({ session, samples, events }) {
      const db = getPool();
      const sCols = ['id', 'client_release', 'user_agent', 'gpu', 'mobile', 'char_name', 'info', ...SESSION_NUMBERS];
      // INSERT IGNORE: the client resends its session header with every batch.
      await db.query(`INSERT IGNORE INTO perf_session (${sCols.join(',')}) VALUES (?)`, [sCols.map(k => session[k])]);
      // the character name is only known after login: fill it once it arrives
      if (session.char_name) {
        await db.query('UPDATE perf_session SET char_name = ? WHERE id = ? AND char_name IS NULL', [session.char_name, session.id]);
      }
      if (samples.length) {
        const cols = ['session_id', 't_ms', 'variant', 'tile', 'frames', 'extra', ...SAMPLE_NUMBERS];
        await db.query(`INSERT INTO perf_sample (${cols.join(',')}) VALUES ?`,
          [samples.map(r => [session.id, r.t_ms, r.variant, r.tile, r.frames, r.extra, ...SAMPLE_NUMBERS.map(k => r[k])])]);
      }
      if (events.length) {
        await db.query('INSERT INTO perf_event (session_id, t_ms, kind, data) VALUES ?',
          [events.map(e => [session.id, e.t_ms, e.kind, e.data])]);
      }
    },
    close: () => pool?.end(),
  };
}

function readBody(req, limit) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new PerfInputError('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Request handler for PERF_PATH. sink: { write(batch) } or null (disabled).
 * now: clock for the per-IP rate limit (tests).
 */
export function createPerfIngest({ sink, now = Date.now, log = console.warn } = {}) {
  const hits = new Map();   // ip -> { windowStart, count }
  const send = (res, status, body) => {
    const buf = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
    res.end(buf);
  };
  const limited = (ip) => {
    const t = now();
    const h = hits.get(ip);
    if (!h || t - h.windowStart >= 60_000) { hits.set(ip, { windowStart: t, count: 1 }); return false; }
    h.count++;
    return h.count > REQUESTS_PER_MINUTE;
  };
  return {
    enabled: !!sink,
    async handle(req, res) {
      if (req.method !== 'POST') { send(res, 405, { error: 'method not allowed' }); return; }
      if (!sink) { send(res, 503, { error: 'perf capture disabled' }); return; }
      const ip = req.headers['cf-connecting-ip'] || req.socket?.remoteAddress || '?';
      if (limited(String(ip))) { send(res, 429, { error: 'too many requests' }); return; }
      let batch;
      try {
        const text = await readBody(req, MAX_BODY_BYTES);
        batch = parsePerfBatch(JSON.parse(text));
      } catch (error) {
        send(res, 400, { error: error instanceof PerfInputError ? error.message : 'invalid json' });
        return;
      }
      try {
        await sink.write(batch);
      } catch (error) {
        log(`[perf] write failed: ${error?.message ?? error}`);
        send(res, 500, { error: 'write failed' });
        return;
      }
      send(res, 200, { ok: true, samples: batch.samples.length, events: batch.events.length });
    },
  };
}
