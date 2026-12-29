// Side-effect module: imported FIRST by main.js so the settings migrations run
// before any other module reads localStorage.
import { migrateSettings } from './settings-schema.js';

migrateSettings();
