// Content versions for unhashed static files (/gamedata/*.json, the audio
// manifest, the Basis transcoder). The server publishes `{ '/path': '<hash>' }`
// at /asset-versions.json; requests then carry `?v=<hash>` and the server serves
// them immutable, so a rebuilt file reaches players without a 1-day stale window.
// Missing or unreachable map => URLs stay as they are (the old behaviour).

export const ASSET_VERSIONS_URL = '/asset-versions.json';
const LOAD_TIMEOUT_MS = 2500;
const HASH_RE = /^[a-f0-9]{8,64}$/i;

let versions = null;       // { path: hash } once loaded
let pending = null;        // in-flight load
let settled = true;        // true when nobody is waiting (never started, or finished)

/** Start loading the map once. Safe to call repeatedly; never rejects. */
export function startAssetVersions(fetchImpl = globalThis.fetch) {
  if (pending || versions) return pending ?? Promise.resolve(versions);
  settled = false;
  const timeout = new Promise(resolve => setTimeout(() => resolve(null), LOAD_TIMEOUT_MS));
  const load = Promise.resolve().then(() => fetchImpl(ASSET_VERSIONS_URL, { cache: 'no-store' }))
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);
  pending = Promise.race([load, timeout]).then((map) => {
    versions = map && typeof map === 'object' ? map : {};
    settled = true;
    return versions;
  });
  return pending;
}

/** Resolves once the map is loaded (or immediately when loading never started). */
export function assetVersionsReady() {
  return pending ?? Promise.resolve(versions);
}

export function assetVersionsSettled() { return settled; }

/**
 * Append ?v=<hash> to a known URL (relative path or absolute same-origin URL).
 * Unknown paths, URLs already carrying `v`, and a missing map are returned unchanged.
 */
export function versionedAssetUrl(url, map = versions) {
  if (!map || typeof url !== 'string') return url;
  let parsed;
  try { parsed = new URL(url, 'http://asset.local'); } catch { return url; }
  const hash = map[parsed.pathname];
  if (typeof hash !== 'string' || !HASH_RE.test(hash) || parsed.searchParams.has('v')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}v=${hash}`;
}

/** For tests. */
export function resetAssetVersions() { versions = null; pending = null; settled = true; }

// Hook for modules that fetch /gamedata/ directly and cannot take an import
// (skillmesh, skillvfx, skillclass, armor, equipment, drops): they call
// `globalThis.__brpcAssetUrl?.(url) ?? url`. Unchanged URL until the map loads.
globalThis.__brpcAssetUrl = (url) => versionedAssetUrl(url);
// Companion hook: those modules await this before fetching, so a load that
// starts during boot does not go out unversioned and get a stale browser-cache
// copy (the skillmesh .json/.bin mismatch that blanked every MeshEmitter).
globalThis.__brpcAssetsReady = () => assetVersionsReady();
