// DataStore backups over Open Cloud: snapshots to ZIP, restore (skip/overwrite), schedules.
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { db, save, newId, now, SNAPSHOT_DIR, UPLOAD_DIR } from './db.js';
import { decrypt } from './crypto.js';
import * as rbx from './roblox.js';

export const MAX_STORES = 20;
const ENTRY_CONCURRENCY = 6;
const active = new Map(); // snapshotId|restoreId -> { cancel: bool }

const gameKey = (g) => decrypt(g.apiKeyEnc);

async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

export async function checkGameKey(apiKey, universeId) {
  const intro = await rbx.introspectKey(apiKey);
  let canList = false;
  let listError = null;
  try { await rbx.listDataStores(apiKey, universeId); canList = true; } catch (e) { listError = e.message; }
  const perms = {
    known: intro.known,
    read: canList || rbx.hasOp(intro, rbx.SCOPES.dsObjects, 'read', universeId),
    list: canList,
    create: rbx.hasOp(intro, rbx.SCOPES.dsObjects, 'create', universeId),
    update: rbx.hasOp(intro, rbx.SCOPES.dsObjects, 'update', universeId),
    ordered: rbx.hasOp(intro, rbx.SCOPES.ordered, 'read', universeId),
    expiration: intro.expiration || null,
  };
  return { ok: canList, perms, error: canList ? null : listError || intro.error };
}

export function storeSummary(game) {
  return (game.knownStores || []).map((s) => ({ ...s, excluded: game.excludedStores.includes(s.name) }));
}

export async function refreshStores(game) {
  const names = await rbx.listDataStores(gameKey(game), game.universeId);
  const known = new Map((game.knownStores || []).map((s) => [s.name, s]));
  game.knownStores = names.map((n) => known.get(n) || { name: n, isNew: true, records: null, size: null, lastBackup: null });
  save();
  return storeSummary(game);
}

// ---------------- snapshots ----------------

export function startSnapshot(game, trigger = 'manual') {
  if (db.snapshots.some((s) => s.gameId === game.id && s.status === 'running')) throw new Error('A snapshot of this game is already running.');
  const snap = {
    id: newId(), gameId: game.id, universeId: game.universeId, status: 'running', trigger,
    startedAt: now(), finishedAt: null, records: 0, size: 0, file: null,
    stores: [], progress: { done: 0, total: 0, keysDone: 0, keysExpected: 0 }, reasons: [], skipped: [],
  };
  db.snapshots.unshift(snap);
  save();
  const ctl = { cancel: false };
  active.set(snap.id, ctl);
  runSnapshot(game, snap, ctl).finally(() => active.delete(snap.id));
  return snap;
}

async function runSnapshot(game, snap, ctl) {
  const key = gameKey(game);
  const zip = new AdmZip();
  const errors = [];
  try {
    let names = await rbx.listDataStores(key, game.universeId);
    names = names.filter((n) => !game.excludedStores.includes(n));
    if (names.length > MAX_STORES) { snap.reasons.push('TOO_MANY_STORES'); names = names.slice(0, MAX_STORES); }
    const ordered = game.orderedStores || [];
    snap.progress.total = names.length + ordered.length;
    save();

    for (const name of names) {
      if (ctl.cancel) throw new Error('DISCONNECTED');
      const keys = await rbx.listEntryKeys(key, game.universeId, name);
      snap.progress.keysExpected += keys.length;
      const rows = new Array(keys.length);
      await pool(keys, ENTRY_CONCURRENCY, async (k, i) => {
        try {
          const e = await rbx.getEntry(key, game.universeId, name, k.key, k.scope);
          rows[i] = { scope: k.scope, key: k.key, value: e?.value ?? null, attributes: e?.attributes || null, userIds: e?.userIds || [] };
        } catch (err) {
          if (err.status === 401 || err.status === 403) throw Object.assign(new Error('KEY_REFUSED'), { fatal: true });
          rows[i] = { scope: k.scope, key: k.key, error: err.message };
          errors.push(`${name}/${k.key}`);
        }
        snap.progress.keysDone++;
        if (snap.progress.keysDone % 50 === 0) save();
      });
      const json = JSON.stringify(rows);
      zip.addFile(`standard/${encodeURIComponent(name)}.json`, Buffer.from(json));
      snap.stores.push({ name, type: 'standard', records: rows.length, size: json.length });
      const ks = (game.knownStores || []).find((s) => s.name === name);
      if (ks) Object.assign(ks, { records: rows.length, size: json.length, lastBackup: now(), isNew: false });
      snap.records += rows.length;
      snap.progress.done++;
      save();
    }

    for (const o of ordered) {
      if (ctl.cancel) throw new Error('DISCONNECTED');
      try {
        const rows = await rbx.listOrdered(key, game.universeId, o.name, o.scope || 'global');
        const json = JSON.stringify(rows);
        zip.addFile(`ordered/${encodeURIComponent(o.name)}@${encodeURIComponent(o.scope || 'global')}.json`, Buffer.from(json));
        snap.stores.push({ name: o.name, scope: o.scope || 'global', type: 'ordered', records: rows.length, size: json.length });
        snap.records += rows.length;
      } catch (e) {
        errors.push(`ordered:${o.name}`);
      }
      snap.progress.done++;
      save();
    }

    if (errors.length) snap.reasons.push('KEY_ERRORS');
    const prev = db.snapshots.find((s) => s.gameId === game.id && s.id !== snap.id && ['complete', 'incomplete'].includes(s.status));
    if (prev && prev.records > 50 && snap.records < prev.records * 0.5) snap.reasons.push('SHRANK');

    const manifest = { format: 'deka-studio-backup', version: 1, universeId: game.universeId, gameName: game.name, createdAt: snap.startedAt, stores: snap.stores, errors };
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    const file = path.join(SNAPSHOT_DIR, `${snap.id}.zip`);
    zip.writeZip(file);
    snap.file = path.basename(file);
    snap.size = fs.statSync(file).size;
    snap.status = snap.reasons.length ? 'incomplete' : 'complete';
    game.lastSnapshotAt = now();
  } catch (e) {
    snap.status = 'failed';
    const code = e.message === 'KEY_REFUSED' || e.status === 401 || e.status === 403 ? 'KEY_REFUSED' : e.message === 'DISCONNECTED' ? 'DISCONNECTED' : null;
    if (code) snap.reasons.push(code);
    else snap.error = e.message;
    if (code === 'KEY_REFUSED') game.keyProblem = true;
  } finally {
    snap.finishedAt = now();
    save();
  }
}

export function deleteSnapshot(snap) {
  if (snap.file) fs.rmSync(path.join(SNAPSHOT_DIR, snap.file), { force: true });
  db.snapshots.splice(db.snapshots.indexOf(snap), 1);
  save();
}

// ---------------- uploads (restore from file) ----------------

export function importUpload(tmpFile, originalName) {
  const zip = new AdmZip(tmpFile);
  const mf = zip.getEntry('manifest.json');
  if (!mf) throw new Error('Not a backup file: manifest.json is missing.');
  const manifest = JSON.parse(mf.getData().toString('utf8'));
  if (!Array.isArray(manifest.stores)) throw new Error('Not a backup file: manifest has no stores.');
  const id = newId();
  const file = `${id}.zip`;
  fs.renameSync(tmpFile, path.join(UPLOAD_DIR, file));
  const up = {
    id, file, name: originalName, createdAt: now(),
    records: manifest.stores.reduce((a, s) => a + (s.records || 0), 0),
    size: fs.statSync(path.join(UPLOAD_DIR, file)).size,
    stores: manifest.stores, verified: ['deka-studio-backup', 'deka-studio-backup'].includes(manifest.format),
  };
  db.backupUploads.unshift(up);
  save();
  return up;
}

// ---------------- restore ----------------

function openSource(source) {
  if (source.snapshotId) {
    const s = db.snapshots.find((x) => x.id === source.snapshotId);
    if (!s?.file) throw new Error('Snapshot not found');
    return { zip: new AdmZip(path.join(SNAPSHOT_DIR, s.file)), label: s };
  }
  const u = db.backupUploads.find((x) => x.id === source.uploadId);
  if (!u) throw new Error('Uploaded file not found');
  return { zip: new AdmZip(path.join(UPLOAD_DIR, u.file)), label: u };
}

export function startRestore({ source, targetGameId, stores, mode }) {
  const target = db.backupGames.find((g) => g.id === targetGameId);
  if (!target) throw new Error('Choose a game to restore into');
  const r = {
    id: newId(), source, targetGameId, stores, mode: mode === 'overwrite' ? 'overwrite' : 'skip',
    status: 'ready', createdAt: now(), startedAt: null, finishedAt: null,
    counts: { written: 0, skipped: 0, failed: 0 }, progress: { done: 0, total: 0 }, failedKeys: [],
  };
  db.restores.unshift(r);
  save();
  const ctl = { cancel: false };
  active.set(r.id, ctl);
  runRestore(r, target, ctl).finally(() => active.delete(r.id));
  return r;
}

async function runRestore(r, target, ctl) {
  const key = gameKey(target);
  r.status = 'running';
  r.startedAt = now();
  save();
  try {
    const { zip } = openSource(r.source);
    const work = [];
    for (const s of r.stores) {
      const isOrdered = s.type === 'ordered';
      const entryName = isOrdered
        ? `ordered/${encodeURIComponent(s.name)}@${encodeURIComponent(s.scope || 'global')}.json`
        : `standard/${encodeURIComponent(s.name)}.json`;
      const e = zip.getEntry(entryName);
      if (!e) continue;
      for (const row of JSON.parse(e.getData().toString('utf8'))) if (!row.error) work.push({ store: s, row });
    }
    r.progress.total = work.length;
    save();
    await pool(work, ENTRY_CONCURRENCY, async ({ store, row }) => {
      if (ctl.cancel) return;
      try {
        if (store.type === 'ordered') {
          if (r.mode === 'skip') await rbx.createOrdered(key, target.universeId, store.name, store.scope, row.key, row.value);
          else await rbx.upsertOrdered(key, target.universeId, store.name, store.scope, row.key, row.value);
        } else {
          await rbx.setEntry(key, target.universeId, store.name, row.key, row.value, {
            scope: row.scope, exclusiveCreate: r.mode === 'skip', attributes: row.attributes, userIds: row.userIds,
          });
        }
        r.counts.written++;
      } catch (e) {
        if (r.mode === 'skip' && (e.status === 409 || e.status === 412 || /exist/i.test(e.message))) r.counts.skipped++;
        else {
          r.counts.failed++;
          if (r.failedKeys.length < 200) r.failedKeys.push({ store: store.name, key: row.key, error: e.message });
          if (e.status === 401 || e.status === 403) { ctl.cancel = true; r.failReason = 'key'; }
        }
      }
      r.progress.done++;
      if (r.progress.done % 25 === 0) save();
    });
    r.status = ctl.cancel ? (r.failReason ? 'failed' : 'cancelled') : 'done';
  } catch (e) {
    r.status = 'failed';
    r.error = e.message;
  } finally {
    r.finishedAt = now();
    save();
  }
}

export function cancel(id) {
  const c = active.get(id);
  if (c) c.cancel = true;
  return !!c;
}

// ---------------- scheduler ----------------

export function nextRun(schedule, from = new Date()) {
  if (!schedule || schedule.freq === 'off') return null;
  const d = new Date(from);
  d.setMinutes(0, 0, 0);
  d.setHours(schedule.hour ?? 3);
  if (schedule.freq === 'daily') {
    if (d <= from) d.setDate(d.getDate() + 1);
  } else {
    const day = schedule.day ?? 0;
    let add = (day - d.getDay() + 7) % 7;
    if (add === 0 && d <= from) add = 7;
    d.setDate(d.getDate() + add);
  }
  return d;
}

export function tickScheduler() {
  const t = new Date();
  for (const g of db.backupGames) {
    if (!g.schedule || g.schedule.freq === 'off' || g.keyProblem) continue;
    if (!g.nextScheduled) { g.nextScheduled = nextRun(g.schedule, t)?.toISOString(); save(); continue; }
    if (new Date(g.nextScheduled) <= t) {
      g.nextScheduled = nextRun(g.schedule, new Date(t.getTime() + 60000))?.toISOString();
      save();
      try { startSnapshot(g, 'schedule'); } catch (e) { console.warn('scheduled snapshot skipped:', e.message); }
    }
  }
  // retention: daily kept 7 days, weekly kept 30 days (scheduled snapshots only)
  for (const s of [...db.snapshots]) {
    if (s.trigger !== 'schedule' || s.status === 'running') continue;
    const g = db.backupGames.find((x) => x.id === s.gameId);
    const days = g?.schedule?.freq === 'weekly' ? 30 : 7;
    if (Date.now() - new Date(s.startedAt).getTime() > days * 864e5) deleteSnapshot(s);
  }
}

export function recover() {
  for (const s of db.snapshots) if (s.status === 'running') { s.status = 'failed'; s.error = 'Interrupted by a restart'; }
  for (const r of db.restores) if (['running', 'ready'].includes(r.status)) { r.status = 'failed'; r.error = 'Interrupted by a restart'; }
  save();
}
