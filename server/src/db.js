// Tiny JSON-file database. Single process, so a write queue is enough.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DEKA_DATA_DIR || process.env.Deka_DATA_DIR || path.resolve(here, '..', 'data');
export const AUDIO_DIR = path.join(DATA_DIR, 'audio');
export const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshots');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const TMP_DIR = path.join(DATA_DIR, 'tmp');
for (const d of [DATA_DIR, AUDIO_DIR, SNAPSHOT_DIR, UPLOAD_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'db.json');
const EMPTY = {
  robloxAccounts: [],
  maps: [],
  jobs: [],
  backupGames: [],
  snapshots: [],
  backupUploads: [],
  restores: [],
  settings: {
    // Default conversion settings used for every new song (editable from the Convert page).
    defaultPreset: 'long',
    presets: [
      { id: 'slow', label: 'Lento', speed: 0.8 },
      { id: 'default', label: 'Normal', speed: 1.0 },
      { id: 'fast', label: 'Rápido', speed: 1.25 },
      { id: 'faster', label: 'Más rápido', speed: 1.5 },
      { id: 'ultra', label: 'Ultra', speed: 2.0 },
      { id: 'long', label: 'Default', speed: 2.3 },
    ],
    dbPerTenth: 0.95, // 2.3x -> -7.6 dB: matches the original site file within 0.1 dB (shown rounded as -8 dB) // volume: 1 dB quieter per 0.1x faster than amplifyBase (original site: Default · 2.3x · -8 dB)
    amplifyBase: 1.5,
    maxPartSeconds: 400, // Roblox caps one audio asset at 7 min
    uploadBitrate: 192, // same as the original site (Vorbis nominal 192k = -q:a 6) // kbps. Roblox stores what it receives and ingests uploads at ~15 KB/s, so smaller = faster upload
    speedMode: 'resample', // speed+pitch together, undone exactly by PlaybackSpeed in-game
    autoUpload: true,
    defaultAlbum: 'Custom',
  },
};

let state = structuredClone(EMPTY);
if (fs.existsSync(DB_FILE)) {
  try {
    state = { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) };
  } catch (e) {
    console.error('db.json is corrupt, starting empty (old file kept as db.json.bak)', e);
    fs.copyFileSync(DB_FILE, DB_FILE + '.bak');
  }
}
// migrations for settings saved by older versions
state.settings = { ...EMPTY.settings, ...state.settings };
if (!state.settings.migratedLong) {
  if (!state.settings.presets.some((p) => p.id === 'long')) state.settings.presets.push({ id: 'long', label: 'Audio largo', speed: 2.3 });
  state.settings.migratedLong = true;
}
if (!state.settings.migratedDefault) {
  const s = state.settings;
  s.dbPerTenth = 1; s.amplifyBase = 1.5; s.migratedVol = true;
  const long = s.presets.find((p) => p.id === 'long');
  if (long) { long.label = 'Default'; long.speed = 2.3; s.defaultPreset = 'long'; }
  s.migratedDefault = true;
}
if (!state.settings.migratedOrigFile) {
  // measured against an .ogg downloaded from the original site (No Es Mi Problema): 192k Vorbis, ~0.4 dB louder
  if (!state.settings.uploadBitrate || state.settings.uploadBitrate === 160) state.settings.uploadBitrate = 192;
  if (state.settings.dbPerTenth === 1) state.settings.dbPerTenth = 0.95;
  state.settings.migratedOrigFile = true;
}
if (!state.settings.migratedVol) {
  if (state.settings.dbPerTenth === 1) state.settings.dbPerTenth = 0.6;
  state.settings.migratedVol = true;
}

let timer = null;
function flush() {
  timer = null;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
export function save() {
  if (!timer) timer = setTimeout(flush, 50);
}
process.on('exit', () => { if (timer) { clearTimeout(timer); flush(); } });

export const db = new Proxy({}, { get: (_, k) => state[k] });
export const newId = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
