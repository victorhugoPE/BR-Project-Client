// Tells a long-lived tab that the server now runs a newer client release.
// Records the release seen at boot, re-checks /version when the tab becomes
// visible again and on a slow timer, and calls onUpdate ONCE when it differs.
// It never reloads anything itself: the player decides. No per-frame cost.

export const RELEASE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
export const RELEASE_MIN_GAP_MS = 60 * 1000;     // visibility flips never poll tighter than this
const UNKNOWN = 'unversioned';

export function createReleaseWatcher({
  onUpdate,
  fetchImpl = globalThis.fetch,
  doc = globalThis.document,
  intervalMs = RELEASE_CHECK_INTERVAL_MS,
  minGapMs = RELEASE_MIN_GAP_MS,
  now = () => Date.now(),
  setIntervalImpl = globalThis.setInterval,
  clearIntervalImpl = globalThis.clearInterval,
  url = '/version',
} = {}) {
  let bootRelease = null;
  let notified = false;
  let lastCheck = -Infinity;
  let inFlight = false;
  let timer = null;

  async function readRelease() {
    try {
      const response = await fetchImpl(url, { cache: 'no-store' });
      if (!response.ok) return null;
      const body = await response.json();
      const release = typeof body?.release === 'string' ? body.release : null;
      return release && release !== UNKNOWN ? release : null;   // unversioned server: nothing to compare
    } catch { return null; }
  }

  /** @returns {Promise<boolean>} true when an update was just announced. */
  async function check({ force = false } = {}) {
    if (notified || inFlight) return false;
    if (!force && now() - lastCheck < minGapMs) return false;
    inFlight = true;
    lastCheck = now();
    try {
      const release = await readRelease();
      if (!release) return false;
      if (bootRelease === null) { bootRelease = release; return false; }
      if (release === bootRelease) return false;
      notified = true;
      stop();
      onUpdate?.(release, bootRelease);
      return true;
    } finally { inFlight = false; }
  }

  function onVisibility() {
    if (doc?.visibilityState === 'visible') void check();
  }

  function start() {
    if (timer !== null) return;
    void check({ force: true });                   // records the boot release
    doc?.addEventListener?.('visibilitychange', onVisibility);
    timer = setIntervalImpl(() => { if (doc?.visibilityState !== 'hidden') void check(); }, intervalMs);
    timer?.unref?.();
  }

  function stop() {
    if (timer !== null) { clearIntervalImpl(timer); timer = null; }
    doc?.removeEventListener?.('visibilitychange', onVisibility);
  }

  return { start, stop, check, get bootRelease() { return bootRelease; } };
}
