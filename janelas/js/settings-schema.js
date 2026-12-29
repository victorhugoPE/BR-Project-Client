// Persisted-settings schema version. Every one-off cleanup of stale browser
// storage lives here as an ordered migration, so a returning player (whose
// localStorage may be years old) is brought to the current layout in one place
// before any module reads its settings. NOT touched here: the asset epoch
// (brpc-asset-epoch) and the KTX2 recovery flag (brpc-ktx2-recovery); they
// have their own lifecycle (streamer/asset-epoch.js, streamer/ktx2-recovery.js).

export const SETTINGS_SCHEMA_KEY = 'brpc-settings-schema';
const OPTIONS_KEY = 'brpc_options';
// Same values as OptionWnd's defaults (optionwnd.js).
export const BRPC_OPACITY_DEFAULTS = Object.freeze({ chatOpacity: 0.3, shortcutOpacity: 0.6, windowsOpacity: 0.8 });

/**
 * Ordered migrations; `version` is the schema version a migration produces.
 * Only append. Each `run(storage)` must be idempotent.
 */
export const SETTINGS_MIGRATIONS = Object.freeze([
  Object.freeze({
    version: 1,
    name: 'drop retired HD pilot flag and legacy login credentials',
    run(storage) {
      // The HD texture pilot is gone; a persisted 'brpc.hd=1' once turned the
      // whole world magenta under KTX2-only (894 no-alias).
      storage.removeItem('brpc.hd');
      // Credentials are never persisted any more (main.js login screen).
      storage.removeItem('brpc.account');
      storage.removeItem('brpc.password');
    },
  }),
  Object.freeze({
    version: 2,
    name: 'cliente window opacities: untouched 0.95 defaults move to the approved look',
    run(storage) {
      // The old 0.95 default painted the chat almost opaque and hid its side
      // fade. Only values still at that default move; a player's own choice stays.
      const raw = storage.getItem(OPTIONS_KEY);
      if (!raw) return;
      let options;
      try { options = JSON.parse(raw); } catch { return; }
      if (!options || typeof options !== 'object') return;
      let changed = false;
      for (const [k, v] of Object.entries(BRPC_OPACITY_DEFAULTS)) {
        if (options[k] === 0.95) { options[k] = v; changed = true; }
      }
      if (changed) storage.setItem(OPTIONS_KEY, JSON.stringify(options));
    },
  }),
]);

export const SETTINGS_SCHEMA_VERSION = SETTINGS_MIGRATIONS[SETTINGS_MIGRATIONS.length - 1].version;

function safeStorage(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/**
 * Run the pending migrations. Never throws. A failing migration stops the run
 * and leaves the stored version at the last good step, so the next boot retries.
 * A stored version newer than this build (older tab, rollback) is left alone.
 * @returns {{ from: number, to: number, applied: number[] }}
 */
export function migrateSettings(storage, migrations = SETTINGS_MIGRATIONS, key = SETTINGS_SCHEMA_KEY) {
  const store = safeStorage(storage);
  if (!store) return { from: 0, to: 0, applied: [] };
  let from = 0;
  try {
    const parsed = Number.parseInt(store.getItem(key) ?? '0', 10);
    from = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch { return { from: 0, to: 0, applied: [] }; }
  let current = from;
  const applied = [];
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    try {
      migration.run(store);
      store.setItem(key, String(migration.version));
    } catch (error) {
      console.warn(`[settings] migration ${migration.version} failed; will retry next boot`, error);
      break;
    }
    current = migration.version;
    applied.push(migration.version);
  }
  if (applied.length) console.info(`[settings] schema ${from} -> ${current}`);
  return { from, to: current, applied };
}
