// Per-tile geodata (blockstream-v1) — true ground heights, incl. multi-level
// structures (bridges, two-floor buildings, dungeon floors).
//
// FROZEN contract (tools/world/README.md,:
//   geodata.json: {tile, cellSize: 16, origin: [x0, y0], cells: 2048,
//                  blockCells: 8, blocks: 256, layers: [{data, encoding,
//                  bytes}], stats}
//   geodata.bin:  u32 magic 0x4C324731 ('L2G1'), u16 tileX, u16 tileY
//   then 256x256 blocks (X outer, Y inner), each 8x8 cells ALSO X outer,
//   Y inner -- cell index inside a block is (cx % 8) * 8 + (cy % 8):
//     u8 0 FLAT       -> i16 height (nswe implied 0x0F, open)
//     u8 1 COMPLEX    -> 64 x i16 packed cell words
//     u8 2 MULTILAYER -> per cell: u8 layerCount (1..127),
//                        layerCount x i16 packed cell words
//   packed cell word: nswe = w & 0x000F (E1 W2 S4 N8 — a bit allows moving
//                     OUT of the cell that way)
//                     height = int16(w & 0xFFF0) >> 1  (arithmetic shift)
//   origin = world X/Y of cell (0,0)'s CORNER == scene.json.origin[:2];
//   cell of a world point: cx = floor((x - origin[0]) / cellSize), clamp.
//
// THE MULTI-LAYER QUERY RULE (the whole point): height is a function of
// (x, y, z) — pick the layer height NEAREST to the current z. A z-less
// lookup picks the wrong floor in every bridge/two-floor structure.
//
// NSWE passage flags are exposed via passable() and consumed by the
// click-to-move pathing (NavGrid below): coarse A* over the geodata, with
// the same walking rule as movement (heightAt maxUp + from-cell nswe).

const MAGIC = 0x4C324731;
let sharedZstdPoolPromise = null;

function hasBlockstreamMagic(buffer) {
  return buffer instanceof ArrayBuffer && buffer.byteLength >= 8
    && new DataView(buffer).getUint32(0, true) === MAGIC;
}

// Only hash-named assets (.zst carries the content hash) are immutable, so only
// they may be served cache-first. geodata.json/.bin keep a stable name across
// regenerations: go to the network first and fall back to Cache Storage only
// when offline, so a regenerated tile never uses stale data.
const isImmutableGeodataAsset = url => /\.zst(?:[?#]|$)/.test(url);

async function fetchGeodataAsset(url, fetcher, cacheStorage) {
  const fromCache = async () => {
    if (!cacheStorage) return null;
    try {
      const cache = await cacheStorage.open('brpc-asset-cache-v4');
      const absolute = new URL(url, globalThis.location?.href || 'http://asset-server.local/').href;
      const cached = await cache.match(absolute) || await cache.match(url);
      return cached?.ok ? cached : null;
    } catch {
      return null; // Cache Storage is an optimization; network remains the source of truth.
    }
  };
  if (isImmutableGeodataAsset(url)) {
    const cached = await fromCache();
    if (cached) return cached;
    return fetcher(url);
  }
  try {
    const response = await fetcher(url, { cache: 'no-cache' });
    if (response?.ok) return response;
    return (await fromCache()) || response;
  } catch (error) {
    const cached = await fromCache();
    if (cached) return cached;
    throw error;
  }
}

// Path of a URL (no query/hash), so a versioned hint (`...zst?v=x`) compares
// equal to the name geodata.json gives for the same file.
const urlPath = url => new URL(url, 'http://asset-server.local/').pathname;

// A2 (analise 08): the zst sidecar fetched speculatively, in parallel with
// geodata.json, from a URL known up front (the per-scene manifest). Has its
// own AbortController (linked to the load's signal) so a mismatch can drop it
// alone. `bytes` never rejects unhandled; `abort()` is idempotent.
function startSpeculativeZst(url, makeFetcher, cacheStorage, outerSignal) {
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort(outerSignal.reason);
  if (outerSignal?.aborted) onOuterAbort();
  else outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
  const bytes = fetchGeodataAsset(url, makeFetcher(controller.signal), cacheStorage)
    .then(response => {
      if (!response.ok) throw new Error(`geodata Zstd fetch failed: ${response.status}`);
      return response.arrayBuffer();
    })
    .finally(() => outerSignal?.removeEventListener('abort', onOuterAbort));
  bytes.catch(() => {});
  return {
    path: urlPath(url),
    bytes,
    abort: () => controller.abort(new DOMException('speculative geodata zst discarded', 'AbortError')),
  };
}

async function decodeZstdWithSharedPool(compressed) {
  if (!sharedZstdPoolPromise) {
    sharedZstdPoolPromise = import('./streamer/zstd-worker-pool.js')
      .then(({ ZstdWorkerPool }) => new ZstdWorkerPool({ size: 1, timeoutMs: 15000 }));
  }
  const pool = await sharedZstdPoolPromise;
  return pool.decode(compressed);
}

// Cell-index epsilon: L2 coordinates reach queries as float round-trips
// (x * 0.01 -> / 0.01), and at exact cell boundaries the division lands
// ~1e-12 below the integer — floor() then flips into the ADJACENT cell,
// whose layer differs by meters at cliffs/walls/stair edges (measured on
// 17_25: -3728 vs -4144 at (-78336, 239616), a 3.9m sink). 1e-6 cells
// (1.6e-5 L2 units) is orders of magnitude above the float noise and
// orders below any real position change.
const CELL_EPS = 1e-6;

// Server walking rule, taken from the authority we actually talk to (server):
// game/config/geodata.properties MinLayerHeight=64 / MaxZDiff=64, and
// GeoEngine.NgetHeight picks the highest layer strictly below z + MinLayerHeight.
// (server used 48; server is the server, so this is 64.) Callers may request a
// SMALLER step, never a larger one.
export const MAX_STEP_UP = 64;

// ClientZShift=16 (geodata.properties): the Z the server states for a pawn is
// the geodata FLOOR plus this head shift. This is the ONLY place that converts
// server Z <-> floor Z; everything that feeds a server Z into a layer lookup
// goes through serverZToFloorZ.
export const SERVER_Z_SHIFT = 16;
export const serverZToFloorZ = z => (z == null ? z : z - SERVER_Z_SHIFT);
export const floorZToServerZ = z => (z == null ? z : z + SERVER_Z_SHIFT);

// How far the geodata ground layer may sit from the drawn terrain and still
// be taken for the same surface (anchoredHeightAt below). MEASURED, not
// chosen for looks: the geodata-over-terrain band on flat ground is
// +26.9..+34.2 (one CELL_HEIGHT quantum wide), and on real ground the
// per-point gap |nearest layer - drawn terrain| has p95 = 33..43 on the
// open tiles (16_21, 16_24) and 110..148 on the town tiles, where the two
// surfaces genuinely disagree (stale heightmap rectangles, building floors
// and roofs that no terrain vertex describes). 64 = 8 x CELL_HEIGHT sits
// above the whole open-ground distribution and below the structure
// population: it accepts 98%/97% of the sampled points on 16_21/16_24 and
// 84% on Giran (22_22), leaving the rest on the raw geodata height, which
// is the correct answer where there is no terrain counterpart.
export const GEO_ANCHOR_MAX = 64;
const DRAWN_TO_GEODATA_L2 = 32;   // measured geodata-over-drawn offset on open ground (see above)

export class Geodata {
  constructor(meta, buf) {
    this.meta = meta;
    this.origin = meta.origin;
    this.cellSize = meta.cellSize || 16;
    this.cells = meta.cells || 2048;
    this.blockCells = meta.blockCells || 8;
    this.blocks = meta.blocks || 256;
    this.view = new DataView(buf);
    this.blockCache = new Map();   // blockIndex -> Int16Array-like cell data
    this.offsets = null;           // Uint32Array blockIndex -> byte offset
  }

  // fetchAsset(url, {priority, signal, tile}) — the streaming fetch (request
  // scheduler + persistent tile-asset store). When given it replaces both the
  // fetcher and the legacy Cache Storage read (the store owns persistence).
  // zstUrl — optional hint: the tile's zst sidecar URL as the per-scene
  // manifest lists it. When given, it is fetched in parallel with
  // geodata.json; it is used only if geodata.json names the same path,
  // otherwise it is aborted and the named file is fetched (old chain).
  static async load(baseUrl, sceneDef, {
    fetcher = (...args) => fetch(...args),
    decodeZstd = decodeZstdWithSharedPool,
    cacheStorage = globalThis.caches,
    fetchAsset = null,
    signal = undefined,
    priority = 0,
    tile = null,
    zstUrl = null,
  } = {}) {
    const ref = sceneDef && sceneDef.geodata;
    if (!ref) return null;
    let makeFetcher;
    if (fetchAsset) {
      // front: geodata blocks the reveal and is small; it must not wait behind
      // the hundreds of P0 prop glTFs queued in the same instant (analise 08).
      makeFetcher = sig => url => fetchAsset(url, { priority, signal: sig, tile, front: true });
      cacheStorage = null;
    } else {
      const base = fetcher;
      makeFetcher = sig => (sig ? (url, init = {}) => base(url, { ...init, signal: sig }) : base);
    }
    fetcher = makeFetcher(signal);
    const speculative = zstUrl ? startSpeculativeZst(zstUrl, makeFetcher, cacheStorage, signal) : null;
    let meta;
    try {
      const metaResponse = await fetchGeodataAsset(baseUrl + ref, fetcher, cacheStorage);
      if (!metaResponse.ok) throw new Error(`geodata manifest fetch failed: ${metaResponse.status}`);
      meta = await metaResponse.json();
    } catch (error) {
      speculative?.abort();
      throw error;
    }
    const layer = meta.layers && meta.layers[0];
    const zstdData = layer?.encoding === 'blockstream-v1' && layer.zstd?.encoding === 'zstd'
      ? layer.zstd.data : null;
    const useSpeculative = !!speculative && !!zstdData
      && speculative.path === urlPath(baseUrl + zstdData);
    if (speculative && !useSpeculative) speculative.abort();
    if (!layer || layer.encoding !== 'blockstream-v1') return null;

    // A tile manifest with a Zstd layer is read only from it: a failed .zst is
    // an error, never a retry on the raw geodata.bin (removed from the assets
    // on 2026-12-09). Only a manifest without Zstd reads the raw layer.
    let buf;
    if (zstdData) {
      let compressed;
      if (useSpeculative) {
        compressed = await speculative.bytes;
      } else {
        const response = await fetchGeodataAsset(baseUrl + zstdData, fetcher, cacheStorage);
        if (!response.ok) throw new Error(`geodata Zstd fetch failed: ${response.status}`);
        compressed = await response.arrayBuffer();
      }
      if (Number.isInteger(layer.zstd.bytes) && compressed.byteLength !== layer.zstd.bytes) {
        throw new Error('compressed geodata size mismatch');
      }
      buf = await decodeZstd(compressed);
      if (!(buf instanceof ArrayBuffer)) {
        buf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      }
      if (Number.isInteger(layer.zstd.uncompressedBytes)
        && buf.byteLength !== layer.zstd.uncompressedBytes) {
        throw new Error('uncompressed geodata size mismatch');
      }
    } else {
      const response = await fetchGeodataAsset(baseUrl + layer.data, fetcher, cacheStorage);
      if (!response.ok) throw new Error(`geodata raw fetch failed: ${response.status}`);
      buf = await response.arrayBuffer();
      if (Number.isInteger(layer.bytes) && buf.byteLength !== layer.bytes) {
        throw new Error('raw geodata size mismatch');
      }
    }
    if (!hasBlockstreamMagic(buf)) throw new Error('geodata blockstream magic mismatch');
    return new Geodata(meta, buf);
  }

  // One sequential pass to index block offsets (variable-length blocks).
  // Measured: single-digit ms for a 4-9 MB tile — done once, on first query.
  _index() {
    const n = this.blocks * this.blocks;
    const offsets = new Uint32Array(n);
    let p = 8;   // magic u32 + tileX u16 + tileY u16
    const v = this.view;
    for (let i = 0; i < n; i++) {
      offsets[i] = p;
      const type = v.getUint8(p);
      if (type === 0) p += 1 + 2;
      else if (type === 1) p += 1 + 128;
      else if (type === 2) {
        p += 1;
        for (let c = 0; c < 64; c++) {
          const layers = v.getUint8(p);
          p += 1 + layers * 2;
        }
      } else throw new Error(`geodata: bad block type ${type} at block ${i}`);
    }
    this.offsets = offsets;
  }

  _block(bx, by) {
    const idx = bx * this.blocks + by;   // X outer, Y inner
    let block = this.blockCache.get(idx);
    if (block) return block;
    if (!this.offsets) this._index();
    const v = this.view;
    let p = this.offsets[idx];
    const type = v.getUint8(p++);
    const cells = new Array(64);
    if (type === 0) {
      const h = v.getInt16(p, true);
      for (let c = 0; c < 64; c++) cells[c] = [{ nswe: 0x0F, height: h }];
    } else if (type === 1) {
      for (let c = 0; c < 64; c++) cells[c] = [decodeWord(v.getInt16(p + c * 2, true))];
    } else {
      for (let c = 0; c < 64; c++) {
        const layers = v.getUint8(p++);
        const arr = new Array(layers);
        for (let l = 0; l < layers; l++) {
          arr[l] = decodeWord(v.getInt16(p, true));
          p += 2;
        }
        cells[c] = arr;
      }
    }
    block = { type, cells };
    this.blockCache.set(idx, block);
    return block;
  }

  _layersAt(x, y) {
    const cx = Math.max(0, Math.min(this.cells - 1,
      Math.floor((x - this.origin[0]) / this.cellSize + CELL_EPS)));
    const cy = Math.max(0, Math.min(this.cells - 1,
      Math.floor((y - this.origin[1]) / this.cellSize + CELL_EPS)));
    const block = this._block(cx >> 3, cy >> 3);
    // 8x8 cells per block, X OUTER / Y INNER -- the same order as the blocks
    // themselves, and NOT the transpose this line used to compute.
    //
    // SOURCE (the server's own reader, which is what the geodata was authored
    // for): server BlockComplex.getHeightNearest / getNsweNearest and
    // BlockMultilayer.getIndex* all address a cell as
    //   index = (geoX % BLOCK_CELLS_X) * BLOCK_CELLS_Y + (geoY % BLOCK_CELLS_Y)
    // (geoengine/geodata/BlockComplex.java:53,63,72,79,92;
    //  BlockMultilayer.java:113,151,184) with BLOCK_CELLS_X = BLOCK_CELLS_Y = 8
    // (GeoStructure.java:32-33). geodata.py re-emits the 64 cell records in
    // FILE order, so the .bin carries that order untouched and only this index
    // was wrong -- no asset regeneration is involved in the fix.
    //
    // MEASURED against the live server (the server is the oracle: teleport to a
    // point, then ValidatePosition -> ValidateLocation carries the server's own
    // z). 22_22, the Giran plaza staircase at y=148618, x 82900..83476 step 32:
    // the server climbs -3464 -3448 -3432 -3416 -3400 in 16-unit steps; this
    // line as written answered a flat -3464 across the whole ramp and then
    // -3408, disagreeing at 8 of 19 points by up to 48 units, while the X-outer
    // index reproduces all 19 exactly. A second scan (x=83074, y 148300..148700
    // step 16, server flat -3464 throughout) missed on 20 of 26 points with a
    // 128-unit-period sawtooth -- one block edge, the transposition's
    // signature -- and 0 of 26 with this index.
    //
    // That is the "I walk through the stairs in Giran" defect: the walker was
    // reading a neighbouring cell's height inside every non-FLAT block.
    return block.cells[(cx & 7) * this.blockCells + (cy & 7)];
  }

  /** Ground height (L2 world units) at (x, y, z): the layer height NEAREST
   *  to z. Without z, the LOWEST layer (a deliberate, safe default).
   *
   *  maxUp (L2 units, optional): walking rule — a walker may only GAIN
   * maxUp in one step (capped at MAX_STEP_UP, the server per-cell limit);
   * layers at or above z + step are walls, not floors (server getIndexBelow
   *  uses a strict inequality).
   *  Among the remaining candidates the HIGHEST is the floor. When NO
   *  layer is within reach (walking into a wall/cliff face) the walker is
   *  blocked: the result is z itself, so height never snaps up mid-walk.
   *  Descents are unbounded (falling is legitimate). Without maxUp the
   *  historical nearest-layer semantics apply (spawn/teleport lookups). */
  heightAt(x, y, z = null, maxUp = null) {
    const layers = this._layersAt(x, y);
    if (!layers || !layers.length) return null;
    if (z == null) return layers.reduce((m, l) => Math.min(m, l.height), Infinity);
    if (maxUp != null) {
      const step = Math.min(maxUp, MAX_STEP_UP);
      let floor = null;
      for (const l of layers) {
        if (l.height < z + step && (floor == null || l.height > floor)) {
          floor = l.height;
        }
      }
      return floor == null ? z : floor;
    }
    if (layers.length === 1) return layers[0].height;
    let best = layers[0].height, bestD = Math.abs(layers[0].height - z);
    for (let i = 1; i < layers.length; i++) {
      const d = Math.abs(layers[i].height - z);
      // server BlockMultilayer.getIndexNearest resolves a midpoint downward.
      if (d < bestD || (d === bestD && layers[i].height < best)) {
        bestD = d; best = layers[i].height;
      }
    }
    return best;
  }

  /** Client-side TEMPLATE check for a click destination (the server geodata is
   *  the authority and re-validates / pathfinds). Returns:
   *   - null when no layer data exists for the cell (unknown: do not refuse);
   *   - { floor } with the layer nearest to the picked height when the cell
   *     has an open (NSWE != 0) layer within `tolerance` L2 units of it;
   *   - { floor: null } when the cell is clearly not floor there: every layer
   *     is fully closed (NSWE == 0) or none lies near the picked height. */
  clickFloor(x, y, pickedZ, tolerance = 128) {
    const layers = this._layersAt(x, y);
    if (!layers || !layers.length) return null;
    // The picked point is on the DRAWN surface, which sits ~32 below the
    // geodata floor on open ground (see anchoredHeightAt): compare in that frame.
    const reference = pickedZ + DRAWN_TO_GEODATA_L2;
    let floor = null;
    for (const layer of layers) {
      if (layer.nswe === 0) continue;
      const d = Math.abs(layer.height - reference);
      if (d <= tolerance && (floor == null || d < Math.abs(floor - reference))) floor = layer.height;
    }
    return { floor };
  }

  /** Walking height RE-ANCHORED onto the terrain the client actually draws.
   *
   *  The geodata surface and the .unr terrain surface are NOT the same
   *  surface. Measured (tools/world/verify_terrain_z.py, section B) over
   *  50 453 dead-flat cells inside FLAT geodata blocks on 16_21, and
   *  reproduced on every tile tried: the geodata height stands
   *  +26.9 .. +34.2 L2 units above the decoded heightmap surface — a band
   *  exactly one CELL_HEIGHT (8) wide, i.e. one constant offset of ~30 plus
   *  the 8-unit quantisation of the packed cell word. It is a constant, not
   *  a scale error: fitting it against (h - 32768) over the full 22 000-unit
   *  height range of 17_22 gives a slope of -1.3e-3, 0.4% of heightScale.
   *
   *  The heightmap surface is the one that is right for RENDERING: it
   *  reproduces the .unr's own TerrainSector bounding boxes to within one
   *  G16 step (verify_terrain_z.py section A, 33-95% of sectors landing on
   *  exactly +1 step), and retail flat-bottomed props rest on it — the 49
   *  V_Obj_S.O_Box01 crates of 17_25 sit +0.5 above it and -68.6 below
   *  geodata. Putting the model's feet on the geodata height therefore
   *  floats it ~30 units, 0.6 of a 46-unit character, over the ground the
   *  player is looking at.
   *
   *  So: geodata still chooses the LEVEL (walking rule, bridges, floors),
   *  and the drawn terrain supplies the Z of the ground level. No constant
   *  is subtracted — the offset is taken from the cell itself: the layer
   *  NEAREST the drawn terrain IS this cell's ground layer, so replacing it
   *  by terrainZ and carrying every other layer's relative offset removes
   *  the bias wherever the two surfaces describe the same ground, and
   *  leaves multi-level geometry intact.
   *
   *  terrainZ: the drawn terrain height at (x, y), L2 units.
   *  anchorMax: how far the ground layer may sit from the drawn terrain and
   *    still be the same surface. Beyond it the cell has no terrain
   *    counterpart (under a building, a stale-heightmap rectangle, a
   *    dungeon) and the raw geodata height is returned unchanged.
   *  Returns null only when the cell has no geodata at all.
   *
   *  FRAMES. Anchoring makes the returned height live on the DRAWN terrain
   *  surface, and the walker feeds that height back in as the next step's z.
   *  The layer heights, MAX_STEP_UP and the whole walking rule live on the
   *  GEODATA surface, `delta = ground - terrainZ` above it. So z has to be
   *  lifted into the geodata frame before the layer query and the answer
   *  dropped back afterwards — the two are exact inverses, for every layer,
   *  not just the ground one, so bridges and building floors round-trip.
   *
   *  Querying the raw z against raw layers (as this did when it was written)
   *  is a runaway, not a small error: on any cell where delta exceeds
   *  MAX_STEP_UP the walking rule sees every layer as a wall and returns z
   *  itself, and `terrainZ + (z - ground)` then subtracts delta from the
   *  walker's height — once per frame, compounding, with the growing gap
   *  making the next step worse. Measured on 17_23 at (-910.2, -1818.4):
   *  the per-step height change goes -0.8 -> -48.8 -> -49.6 -> -51.9 L2
   *  units the instant delta crosses 48, and the character is 200 m under
   *  the world inside a second. The camera follows it below the (front-side
   *  only) terrain, which then draws nothing, and the sky dome fills the
   *  screen: the reported "the whole screen suddenly goes blue".
   *  Regression gate: editor/world/verify_walkfall.js. */
  anchoredHeightAt(x, y, z, maxUp, terrainZ, anchorMax = GEO_ANCHOR_MAX) {
    const layers = this._layersAt(x, y);
    if (!layers || !layers.length) return null;
    let ground = null, best = Infinity;
    for (const l of layers) {
      const d = Math.abs(l.height - terrainZ);
      if (d < best) { best = d; ground = l.height; }
    }
    // No terrain counterpart here: the raw geodata height is the answer, and
    // the incoming z is already in the geodata frame.
    if (ground == null || best > anchorMax) return this.heightAt(x, y, z, maxUp);
    const delta = ground - terrainZ;
    const picked = this.heightAt(x, y, z == null ? null : z + delta, maxUp);
    if (picked == null) return null;
    return terrainZ + (picked - ground);
  }

  /** NSWE passage check between ADJACENT cells (consumed by the NavGrid
   * edge tests below — the server canMove from-cell check, `nswe & dir`,
   *  GeoEngine.java:892). A bit in the FROM cell's nswe flags allows
   *  moving OUT of the cell that way. z is in the raw geodata frame, not
   *  the rendered/anchored foot height. Omit it to use the lowest floor,
   *  matching heightAt's z-less lookup. Diagonal callers must check each
   *  crossed edge; NavGrid walks the cells in server order below. */
  passable(fromX, fromY, toX, toY, z = null) {
    const layers = this._layersAt(fromX, fromY);
    if (!layers || !layers.length) return false;
    const fx = Math.floor((fromX - this.origin[0]) / this.cellSize + CELL_EPS);
    const fy = Math.floor((fromY - this.origin[1]) / this.cellSize + CELL_EPS);
    const dx = Math.sign(Math.floor((toX - this.origin[0]) / this.cellSize + CELL_EPS) - fx);
    const dy = Math.sign(Math.floor((toY - this.origin[1]) / this.cellSize + CELL_EPS) - fy);
    let flag = 0;
    if (dx > 0) flag = 0x1;        // E
    else if (dx < 0) flag = 0x2;   // W
    else if (dy > 0) flag = 0x4;   // S
    else if (dy < 0) flag = 0x8;   // N
    else return true;              // same cell
    const height = this.heightAt(fromX, fromY, z);
    const layer = layers.find(l => l.height === height);
    return !!layer && (layer.nswe & flag) !== 0;
  }

  /** Decoded-block count and rough bytes held (perf reporting). */
  stats() {
    let bytes = 0;
    for (const b of this.blockCache.values()) {
      bytes += b.cells.reduce((s, c) => s + c.length * 4, 0);
    }
    return { blocksDecoded: this.blockCache.size, bytesHeld: bytes };
  }
}

function decodeWord(w) {
  // height = int16(w & 0xFFF0) >> 1: sign-extend the masked 16-bit value,
  // THEN arithmetic-shift (JS `&` zero-extends into int32 — naive masking
  // turns negative heights into huge positives)
  const m = w & 0xFFF0;
  const s = m >= 0x8000 ? m - 65536 : m;
  return { nswe: w & 0x000F, height: s >> 1 };
}

// --- Coarse navigation grid + A* (click-to-move pathing) -------------------
//
// Why coarse: a tile is 2048x2048 geodata cells (4M) — per-click A* at that
// resolution is too heavy for a browser. Nav cells are NAV_CELL L2 units
// (8x8 geodata cells, 256x256 = 65k per tile); geodata cells align with nav
// cells globally (cellSize 16 divides NAV_CELL, tile origins are multiples
// of 32768), so one global cell grid spans tiles without re-anchoring.
//
// The grid is IMPLICIT — nothing is prebuilt. geoAt(x, y) answers the
// Geodata covering a world point (the center tile plus whatever neighbor
// geodata has loaded); points without geodata are blocked, so a path never
// leaves loaded ground and the caller re-paths when more of it lands.
//
// An edge between nav cells visits the underlying geodata cells, mirroring
// server canMove (GeoEngine.java:892-913): the current FLOOR supplies each
// from-cell exit flag, and the next floor must be below z + MAX_STEP_UP.
// Descents are unbounded; the floor is part of each A* state, so a bridge
// and its underpass can both be visited at the same horizontal coordinates.
//   Diagonals additionally require both orthogonal edges (no cutting wall
//   corners).
//
// findPath is budgeted (expansion count + wall clock). When the goal is
// unreachable within budget/loaded ground, it returns the path to the
// reachable cell CLOSEST to the goal with complete:false — walking that
// far either lands on newly loaded geodata (re-path continues) or
// confirms the stall. null means no route at all (no geodata under the
// start, no walkable ground near the click, zero progress): the caller
// falls back to straight legs.
export const NAV_CELL = 128;          // L2 units per nav cell
const NAV_MAX_EXPANSIONS = 60000;     // A* work caps per click
const NAV_TIME_MS = 150;
const NAV_SMOOTH_MS = 300;            // separate cap for string pulling
const NAV_FINE_EXTENT = 1024;          // operational local-search bound, not a movement rule
const NAV_GOAL_SNAP_RINGS = 4;        // click on a wall -> walk next to it

export class NavGrid {
  // geoAt(x, y): world L2 coords -> Geodata (or null when unloaded). The
  // grid only reads heightAt() + passable(), so tests may stub it.
  constructor(geoAt) {
    this.geoAt = geoAt;
  }

  // Walking floor at world (x, y) approached at height z: the walking-rule
  // layer, or null when the point is a wall (every layer above z + step)
  // or has no geodata.
  _floorAt(x, y, z) {
    const geo = this.geoAt(x, y);
    if (!geo) return null;
    const lowest = geo.heightAt(x, y);              // z-less: lowest layer
    if (lowest == null || lowest >= z + MAX_STEP_UP) return null;
    return geo.heightAt(x, y, z, MAX_STEP_UP);
  }

  // Edge from nav cell (ix, iy) toward (dx, dy) (each in {-1,0,1}, not
  // both 0), walked at height z: the target cell's floor z, or null.
  _trans(ix, iy, z, dx, dy, cellSize = NAV_CELL) {
    const cx = ix * cellSize + cellSize / 2;
    const cy = iy * cellSize + cellSize / 2;
    const from = { x: cx, y: cy, z };
    if (dx && dy) {
      // Preserve the corner-cut guard, including each floor's exit flags.
      if (this._lineOk(from, { x: cx + dx * cellSize, y: cy }) == null) return null;
      if (this._lineOk(from, { x: cx, y: cy + dy * cellSize }) == null) return null;
    }
    // Check the intervening 16-unit cells too. A staircase can gain more
    // than 48 over a nav cell while each individual step remains legal.
    return this._lineOk(from, { x: cx + dx * cellSize, y: cy + dy * cellSize });
  }

  // Straight-line walkability between world points a{x,y,z} and b{x,y},
  // Visit crossed cells in server GeoEngine.canMove order (integer world
  // coordinates, positive cell border at +15). Distance-based sampling can
  // skip an orthogonal cell at a diagonal corner, missing its wall flags.
  // With b.z supplied, arriving below/above its requested floor is failure.
  _lineOk(a, b) {
    const ox = Math.round(a.x), oy = Math.round(a.y);
    const tx = Math.round(b.x), ty = Math.round(b.y);
    let cx = Math.floor(ox / 16), cy = Math.floor(oy / 16);
    const gx = Math.floor(tx / 16), gy = Math.floor(ty / 16);
    const sx = Math.sign(gx - cx), sy = Math.sign(gy - cy);
    const slope = (ty - oy) / (tx - ox);
    let z = this.geoAt(ox, oy)?.heightAt(ox, oy, a.z);
    if (z == null) return null;
    while (cx !== gx || cy !== gy) {
      const px = cx * 16 + 8, py = cy * 16 + 8;
      const checkX = cx * 16 + (sx >= 0 ? 15 : 0);
      const checkY = Math.trunc(oy + slope * (checkX - ox));
      if (cx !== gx && sx && Math.floor(checkY / 16) === cy) cx += sx;
      else if (cy !== gy) cy += sy;
      else cx += sx;
      const x = cx * 16 + 8, y = cy * 16 + 8;
      const geo = this.geoAt(px, py);
      if (!geo || !geo.passable(px, py, x, y, z)) return null;
      z = this._floorAt(x, y, z);
      if (z == null) return null;
    }
    if (b.z != null && z !== this.geoAt(tx, ty)?.heightAt(tx, ty, b.z)) return null;
    return z;
  }

  // A* from (sx, sy, sz) to (gx, gy, gz), world L2 coords. Returns
  // {points: [{x, y, z}], complete, expansions, ms} (points smoothed by
  // string pulling on coarse routes; fine fallback retains source-cell turns.
  // First = exact start, last = exact goal when complete),
  // or null when there is no route at all.
  findPath(sx, sy, sz, gx, gy, gz) {
    const started = performance.now();
    const coarse = this._findPath(sx, sy, sz, gx, gy, gz);
    if (coarse?.complete) return coarse;
    // A coarse center can miss a real narrow staircase. Retry only the local
    // unfinished tail at the configured geodata's 16-unit resolution. Keep the
    // existing unloaded-goal policy and coarse partial path if this bounded
    // search fails; this is a route-planner choice, not native-client parity.
    const targetX = Math.round(gx), targetY = Math.round(gy);
    if (this.geoAt(targetX, targetY)?.heightAt(targetX, targetY, gz) == null) return coarse;
    const tail = coarse?.points.at(-1) || { x: sx, y: sy, z: sz };
    if (Math.abs(gx - tail.x) > NAV_FINE_EXTENT || Math.abs(gy - tail.y) > NAV_FINE_EXTENT) return coarse;
    const fine = this._findPath(tail.x, tail.y, tail.z, gx, gy, gz, 16);
    if (!fine?.complete) return coarse;
    return {
      ...fine, points: [...(coarse?.points.slice(0, -1) || []), ...fine.points],
      expansions: (coarse?.expansions || 0) + fine.expansions,
      ms: performance.now() - started, fineFallback: true,
    };
  }

  _findPath(sx, sy, sz, gx, gy, gz, cellSize = NAV_CELL) {
    const t0 = performance.now();
    // Use the same integer world coordinates as _lineOk. Browser coordinate
    // round trips can land just below a source-cell border; flooring that
    // noise would seed an adjacent wall even though the line checker rounds.
    const ox = Math.round(sx), oy = Math.round(sy), tx = Math.round(gx), ty = Math.round(gy);
    const six = Math.floor(ox / cellSize), siy = Math.floor(oy / cellSize);
    // Match Java canMove's initial getHeightNearest. The caller may supply
    // rendered feet ~30 units below a layer; path state stays in raw geodata.
    sz = this.geoAt(ox, oy)?.heightAt(ox, oy, sz);
    if (sz == null) return null;

    // A click beyond loaded geodata aims at the nearest loaded walkable cell.
    let gix = Math.floor(tx / cellSize), giy = Math.floor(ty / cellSize);
    const goalHeight = this.geoAt(tx, ty)?.heightAt(tx, ty, gz);
    if (goalHeight == null) {
      let found = null;
      for (let r = 1; r <= NAV_GOAL_SNAP_RINGS && !found; r++) {
        for (let dy = -r; dy <= r && !found; dy++) {
          for (let dx = -r; dx <= r && !found; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const nx = gix + dx, ny = giy + dy;
            if (this._floorAt(nx * cellSize + cellSize / 2,
                              ny * cellSize + cellSize / 2, gz) != null) {
              found = [nx, ny];
            }
          }
        }
      }
      if (!found) return null;
      [gix, giy] = found;
      gx = gix * cellSize + cellSize / 2;
      gy = giy * cellSize + cellSize / 2;
      gz = this._floorAt(gx, gy, gz);
    } else {
      gz = goalHeight;
    }

    const start = { x: sx, y: sy, z: sz }, goal = { x: gx, y: gy, z: gz };
    if (six === gix && siy === giy && this._lineOk(start, goal) != null) {
      return { points: [start, goal], complete: true, expansions: 0, ms: performance.now() - t0 };
    }
    // A bridge and its underpass share x/y but are different graph states.
    const key = (ix, iy, z) => `${ix},${iy},${z}`;
    // The actual start is a separate graph endpoint. A coarse cell's center
    // may be behind a wall, or on another floor, even inside the same cell.
    const startKey = 'start';
    const hOct = (ix, iy) => {
      const dx = Math.abs(ix - gix), dy = Math.abs(iy - giy);
      return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy);
    };
    const gScore = new Map();
    const cameFrom = new Map();
    const closed = new Set();
    const heap = [];   // [f, key] binary heap
    const push = (item) => {
      heap.push(item);
      for (let i = heap.length - 1; i > 0;) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0;;) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };

    // Connect only centers reachable from the actual position. Checking the
    // surrounding cells allows an off-center walker to leave through an open
    // side when its own center is obstructed. No endpoint is silently moved.
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        // Fine search starts at its own source-cell center, so no initial
        // diagonal connector can erase a required cardinal turn.
        if (cellSize === 16 && (dx || dy)) continue;
        const ix = six + dx, iy = siy + dy;
        const x = ix * cellSize + cellSize / 2;
        const y = iy * cellSize + cellSize / 2;
        const z = this._lineOk(start, { x, y });
        if (z == null) continue;
        const k = key(ix, iy, z), cost = Math.hypot(x - sx, y - sy) / cellSize;
        gScore.set(k, cost);
        cameFrom.set(k, startKey);
        push([cost + hOct(ix, iy), k]);
      }
    }

    let bestKey = startKey, bestH = hOct(six, siy);
    let expansions = 0, complete = false;
    while (heap.length) {
      const [, ck] = pop();
      if (closed.has(ck)) continue;
      closed.add(ck);
      if (++expansions > NAV_MAX_EXPANSIONS) break;
      if ((expansions & 1023) === 0 && performance.now() - t0 > NAV_TIME_MS) break;
      const [cix, ciy, cz] = ck.split(',').map(Number);
      if (cix === gix && ciy === giy && this._lineOk({
        x: cix * cellSize + cellSize / 2, y: ciy * cellSize + cellSize / 2, z: cz,
      }, goal) != null) { complete = true; bestKey = ck; break; }
      const ch = hOct(cix, ciy);
      if (ch < bestH) { bestH = ch; bestKey = ck; }
      const cg = gScore.get(ck);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          if (cellSize === 16 && dx && dy) continue; // preserve fine-cell cardinal turns
          const x = (cix + dx) * cellSize + cellSize / 2;
          const y = (ciy + dy) * cellSize + cellSize / 2;
          if (cellSize === 16 && (Math.abs(x - sx) > NAV_FINE_EXTENT
              || Math.abs(y - sy) > NAV_FINE_EXTENT)) continue;
          const nz = this._trans(cix, ciy, cz, dx, dy, cellSize);
          if (nz == null) continue;
          const nk = key(cix + dx, ciy + dy, nz);
          if (closed.has(nk)) continue;
          const ng = cg + (dx && dy ? 1.4142 : 1);
          if (ng < (gScore.get(nk) ?? Infinity)) {
            gScore.set(nk, ng);
            cameFrom.set(nk, ck);
            push([ng + hOct(cix + dx, ciy + dy), nk]);
          }
        }
      }
    }

    if (!complete && bestKey === startKey) return null;   // zero progress

    // reconstruct (world points at cell centers, z = path floor per node)
    const cells = [];
    for (let ck = bestKey; ck != null && ck !== startKey; ck = cameFrom.get(ck)) {
      const [cix, ciy, z] = ck.split(',').map(Number);
      cells.push({
        x: cix * cellSize + cellSize / 2,
        y: ciy * cellSize + cellSize / 2,
        z,
      });
    }
    cells.reverse();
    cells.unshift(start);
    // The final center-to-click turn is a checked edge too; replacing the
    // center can create a blocked shortcut, or erase start on a one-node path.
    if (complete) cells.push(goal);

    // Fine fallback retains every source-cell turn. Static long-line validity
    // does not imply validity of the server's rounded incremental positions.
    if (cellSize === 16) return {
      points: cells.filter((p, i) => !i || p.x !== cells[i-1].x || p.y !== cells[i-1].y || p.z !== cells[i-1].z),
      complete, expansions, ms: performance.now() - t0,
    };

    // string pulling: drop every waypoint the walker can skip in a
    // straight line — every emitted segment is re-validated at geodata
    // walk resolution (_lineOk). If even the next A* cell fails that (a
    // coarse-grid false positive), the route ends here, short of the goal.
    const points = [cells[0]];
    let tries = 0;
    for (let i = 0; i < cells.length - 1;) {
      let j = cells.length - 1, z = null;
      for (; j > i; j--) {
        // smoothing budget: past it, stop trying long pulls (each is a
        // 16u-resolution scan) and emit adjacent, still-validated segments
        if (j > i + 1 && (tries++ & 31) === 0
            && performance.now() - t0 > NAV_SMOOTH_MS) j = i + 1;
        z = this._lineOk(cells[i], cells[j]);
        if (z != null) break;
      }
      if (z == null) {
        return {
          points, complete: false, expansions,
          ms: performance.now() - t0,
        };
      }
      if (!(j === cells.length - 1 && complete)) cells[j] = { ...cells[j], z };
      points.push(cells[j]);
      i = j;
    }

    return {
      points, complete, expansions,
      ms: performance.now() - t0,
    };
  }
}
