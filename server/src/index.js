import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, save, newId, now, AUDIO_DIR, SNAPSHOT_DIR, UPLOAD_DIR, TMP_DIR } from './db.js';
import { encrypt, decrypt, keyHint } from './crypto.js';
import * as rbx from './roblox.js';
import * as audio from './audio.js';
import * as jobs from './jobs.js';
import * as lib from './library.js';
import * as backup from './backup.js';

const app = express();
app.use(express.json({ limit: '2mb' }));
const upload = multer({ dest: TMP_DIR, limits: { fileSize: 200 * 1024 * 1024 } });
const backupUpload = multer({ dest: TMP_DIR, limits: { fileSize: 100 * 1024 * 1024 } });

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  const status = e.code && e instanceof lib.LibError ? 400 : e.status && e.status < 600 ? (e.status >= 500 ? 502 : 400) : 500;
  if (status === 500) console.error(e);
  res.status(status).json({ error: e.message, code: e.code || null });
});
const bad = (res, msg, code) => res.status(400).json({ error: msg, code: code || null });
const find = (list, id) => list.find((x) => x.id === id);

// ---------------- public views (never expose keys) ----------------

const viewAccount = (a) => ({ id: a.id, type: a.type, userId: a.userId, groupId: a.groupId, username: a.username, groupName: a.groupName, isDefault: !!a.isDefault, keyHint: a.keyHint, perms: a.perms, createdAt: a.createdAt, lastValidated: a.lastValidated, keyInvalid: !!a.keyInvalid });
const viewMap = (m) => ({ id: m.id, universeId: m.universeId, name: m.name, creator: m.creator, keyHint: m.keyHint, perms: m.perms, lastPush: m.lastPush, needsAttention: !!m.needsAttention, createdAt: m.createdAt });
const viewJob = (j) => {
  const { inputFile, ...rest } = j;
  return { ...rest, parts: j.parts.map(({ file, ...p }) => ({ ...p, hasFile: !!file && fs.existsSync(path.join(AUDIO_DIR, file)) })) };
};

// ---------------- status / overview ----------------

app.get('/api/status', wrap(async (req, res) => res.json({ tools: await audio.toolStatus() })));

app.get('/api/overview', (req, res) => {
  const month = new Date().toISOString().slice(0, 7);
  res.json({
    totalConversions: db.jobs.length,
    thisMonth: db.jobs.filter((j) => j.createdAt.startsWith(month)).length,
    accounts: db.robloxAccounts.map(viewAccount),
    maps: db.maps.map(viewMap),
    plan: { name: 'Unlimited (local)', active: true },
  });
});

// ---------------- Roblox accounts ----------------

async function validateAccount(acc, apiKey) {
  const intro = await rbx.introspectKey(apiKey);
  if (intro.known && (!intro.enabled || intro.expired)) throw Object.assign(new Error('API key is invalid, disabled or expired'), { status: 400 });
  acc.perms = {
    known: intro.known,
    assetsWrite: rbx.hasOp(intro, rbx.SCOPES.asset, 'write'),
    assetsRead: rbx.hasOp(intro, rbx.SCOPES.asset, 'read'),
    assetPermissions: rbx.hasOp(intro, rbx.SCOPES.assetPermissions, 'write'),
    coversCreator: !intro.known ? null : intro.scopes.some((s) => s.name === 'asset' && s.operations.includes('write')
      && (acc.type === 'group'
        ? (!s.groupIds.length && !s.userIds.length) || s.groupIds.includes('*') || s.groupIds.includes(String(acc.groupId))
        : (!s.groupIds.length && !s.userIds.length) || s.userIds.includes('*') || s.userIds.includes(String(acc.userId)))),
    expiration: intro.expiration || null,
  };
  if (acc.type === 'group') acc.groupName = (await rbx.getGroupName(acc.groupId)) || acc.groupName || null;
  acc.username = (await rbx.getUsername(acc.userId)) || acc.username || null;
  if (acc.perms.assetsWrite === false) throw Object.assign(new Error('API key is invalid or has insufficient permissions: it needs the Assets API with Read and Write.'), { status: 400 });
  if (acc.perms.coversCreator === false) throw Object.assign(new Error(acc.type === 'group' ? 'This key does not cover that group. Create the key with the group selected in Creator Hub.' : 'This key belongs to a different Roblox user than the User ID you entered.'), { status: 400 });
  acc.lastValidated = now();
}

app.get('/api/roblox/accounts', (req, res) => res.json(db.robloxAccounts.map(viewAccount)));

app.post('/api/roblox/accounts', wrap(async (req, res) => {
  const { type = 'user', userId, groupId, apiKey } = req.body;
  if (!/^\d+$/.test(String(userId || ''))) return bad(res, 'Roblox User ID must be numeric');
  if (type === 'group' && !/^\d+$/.test(String(groupId || ''))) return bad(res, 'Group ID must be numeric');
  if (!apiKey) return bad(res, 'API key is required');
  const acc = { id: newId(), type, userId: String(userId), groupId: type === 'group' ? String(groupId) : null, createdAt: now() };
  await validateAccount(acc, apiKey.trim());
  acc.apiKeyEnc = encrypt(apiKey.trim());
  acc.keyHint = keyHint(apiKey.trim());
  acc.isDefault = !db.robloxAccounts.some((a) => a.isDefault);
  db.robloxAccounts.push(acc);
  save();
  res.json(viewAccount(acc));
}));

app.patch('/api/roblox/accounts/:id', wrap(async (req, res) => {
  const acc = find(db.robloxAccounts, req.params.id);
  if (!acc) return res.sendStatus(404);
  if (req.body.userId) acc.userId = String(req.body.userId);
  if (req.body.groupId && acc.type === 'group') acc.groupId = String(req.body.groupId);
  const newKey = req.body.apiKey?.trim();
  await validateAccount(acc, newKey || decrypt(acc.apiKeyEnc));
  if (newKey) { acc.apiKeyEnc = encrypt(newKey); acc.keyHint = keyHint(newKey); }
  acc.keyInvalid = false;
  save();
  if (newKey) retryFailedUploads(acc);
  res.json(viewAccount(acc));
}));

app.post('/api/roblox/accounts/:id/validate', wrap(async (req, res) => {
  const acc = find(db.robloxAccounts, req.params.id);
  if (!acc) return res.sendStatus(404);
  await validateAccount(acc, decrypt(acc.apiKeyEnc));
  acc.keyInvalid = false;
  save();
  res.json(viewAccount(acc));
}));

/** After the key is fixed, re-run every upload that failed for a reason other than moderation. */
function retryFailedUploads(acc) {
  for (const j of db.jobs) {
    if (j.status !== 'UPLOAD_FAILED' || j.accountId !== acc.id) continue;
    if (j.parts.some((p) => p.error === 'moderated')) continue;
    jobs.uploadJob(j).catch((e) => { j.status = 'UPLOAD_FAILED'; j.error = e.message; save(); });
  }
}

app.post('/api/roblox/accounts/:id/default', (req, res) => {
  const acc = find(db.robloxAccounts, req.params.id);
  if (!acc) return res.sendStatus(404);
  for (const a of db.robloxAccounts) a.isDefault = a.id === acc.id;
  save();
  res.json(viewAccount(acc));
});

app.delete('/api/roblox/accounts/:id', (req, res) => {
  const i = db.robloxAccounts.findIndex((a) => a.id === req.params.id);
  if (i < 0) return res.sendStatus(404);
  const [gone] = db.robloxAccounts.splice(i, 1);
  if (gone.isDefault && db.robloxAccounts[0]) db.robloxAccounts[0].isDefault = true;
  save();
  res.json({ ok: true });
});

// ---------------- maps (push targets) ----------------

async function validateMap(map, apiKey) {
  const intro = await rbx.introspectKey(apiKey);
  let canRead = false;
  try { await rbx.getEntry(apiKey, map.universeId, lib.LIB_STORE, lib.LIB_KEY); canRead = true; } catch (e) { map.lastError = e.message; }
  map.perms = {
    known: intro.known,
    read: canRead,
    create: rbx.hasOp(intro, rbx.SCOPES.dsObjects, 'create', map.universeId),
    update: rbx.hasOp(intro, rbx.SCOPES.dsObjects, 'update', map.universeId),
    publish: rbx.hasOp(intro, rbx.SCOPES.messaging, 'publish', map.universeId),
  };
  const info = await rbx.getUniverseInfo(map.universeId);
  if (info) { map.name = info.name; map.creator = info.creator; }
  map.needsAttention = !canRead;
  return canRead;
}

app.get('/api/maps', (req, res) => res.json(db.maps.map(viewMap)));

app.post('/api/maps', wrap(async (req, res) => {
  const { universeId, apiKey } = req.body;
  if (!/^\d+$/.test(String(universeId || ''))) return bad(res, 'Universe ID must be numeric');
  if (!apiKey) return bad(res, 'API key is required');
  const map = { id: newId(), universeId: String(universeId), createdAt: now(), lastPush: null };
  const ok = await validateMap(map, apiKey.trim());
  if (!ok) return bad(res, `That API key was rejected: ${map.lastError}`, 'invalid_key');
  map.apiKeyEnc = encrypt(apiKey.trim());
  map.keyHint = keyHint(apiKey.trim());
  db.maps.push(map);
  save();
  res.json(viewMap(map));
}));

app.post('/api/maps/:id/validate', wrap(async (req, res) => {
  const map = find(db.maps, req.params.id);
  if (!map) return res.sendStatus(404);
  await validateMap(map, decrypt(map.apiKeyEnc));
  save();
  res.json(viewMap(map));
}));

app.delete('/api/maps/:id', (req, res) => {
  const i = db.maps.findIndex((m) => m.id === req.params.id);
  if (i < 0) return res.sendStatus(404);
  db.maps.splice(i, 1);
  save();
  res.json({ ok: true });
});

/** Can this upload account grant the map access to its audio? */
app.post('/api/maps/:id/access-check', wrap(async (req, res) => {
  const map = find(db.maps, req.params.id);
  const acc = find(db.robloxAccounts, req.body.accountId) || db.robloxAccounts.find((a) => a.isDefault);
  if (!map || !acc) return res.json({ ok: false, reason: 'missing' });
  if (acc.perms?.assetPermissions === false) return res.json({ ok: false, reason: 'key_no_permission' });
  const c = map.creator;
  if (c) {
    const sameUser = c.type === 'User' && acc.type === 'user' && c.id === acc.userId;
    const sameGroup = c.type === 'Group' && acc.type === 'group' && c.id === acc.groupId;
    if (!sameUser && !sameGroup) return res.json({ ok: false, reason: c.type === 'Group' ? 'not_in_group' : 'not_owner' });
  }
  res.json({ ok: true, unknown: !c || acc.perms?.assetPermissions == null });
}));

// ---------------- default conversion settings ----------------

app.get('/api/settings', (req, res) => res.json(db.settings));

app.put('/api/settings', (req, res) => {
  const b = req.body || {};
  const s = db.settings;
  if (Array.isArray(b.presets)) {
    const presets = b.presets
      .map((p, idx) => ({ id: String(p.id || 'p' + idx), label: String(p.label || '').slice(0, 20) || 'Preset', speed: Number(p.speed) }))
      .filter((p) => p.speed >= 0.5 && p.speed <= 4);
    if (!presets.length) return bad(res, 'At least one preset with a speed between 0.5 and 4 is required');
    s.presets = presets.slice(0, 8);
  }
  if (b.defaultPreset !== undefined) {
    if (!s.presets.some((p) => p.id === b.defaultPreset)) return bad(res, 'Unknown preset');
    s.defaultPreset = b.defaultPreset;
  }
  if (!s.presets.some((p) => p.id === s.defaultPreset)) s.defaultPreset = s.presets[0].id;
  if (b.amplifyBase !== undefined) { const v = Number(b.amplifyBase); if (!(v >= 0.5 && v <= 4)) return bad(res, 'Volume base speed must be 0.5–4'); s.amplifyBase = v; }
  if (b.dbPerTenth !== undefined) { const v = Number(b.dbPerTenth); if (!(v >= 0 && v <= 5)) return bad(res, 'Volume step must be 0–5 dB'); s.dbPerTenth = v; }
  if (b.maxPartSeconds !== undefined) { const v = Number(b.maxPartSeconds); if (!(v >= 30 && v <= 420)) return bad(res, 'Max duration per part must be 30–420 s (Roblox limit is 7 min)'); s.maxPartSeconds = v; }
  if (b.uploadBitrate !== undefined) { if (![64, 96, 128, 160, 192].includes(Number(b.uploadBitrate))) return bad(res, 'Unknown upload quality'); s.uploadBitrate = Number(b.uploadBitrate); }
  if (b.speedMode !== undefined) { if (!['resample', 'tempo'].includes(b.speedMode)) return bad(res, 'Unknown speed mode'); s.speedMode = b.speedMode; }
  if (b.autoUpload !== undefined) s.autoUpload = !!b.autoUpload;
  if (b.defaultAlbum !== undefined) s.defaultAlbum = String(b.defaultAlbum).slice(0, 50) || 'Custom';
  save();
  res.json(s);
});

// ---------------- convert ----------------

app.post('/api/preview', wrap(async (req, res) => {
  const { url } = req.body;
  const src = audio.detectSource(url);
  if (src.type === 'invalid') return bad(res, 'That link could not be read', 'bad_link');
  if (src.type === 'playlist') return bad(res, 'Playlist URLs are not supported. Please provide a single song URL.', 'playlist');
  const info = await audio.probeUrl(url);
  res.json({ ...info, source: src.type });
}));

app.post('/api/jobs', upload.single('file'), wrap(async (req, res) => {
  const b = req.body;
  const speed = Math.min(4, Math.max(0.5, Number(b.speed) || 1));
  if (!req.file && !b.url) return bad(res, 'Paste a link or choose a file to continue');
  if (b.url) {
    const t = audio.detectSource(b.url).type;
    if (t === 'invalid') return bad(res, 'That link could not be read');
    if (t === 'playlist') return bad(res, 'Playlist URLs are not supported.');
  }
  const job = jobs.createJob({
    sourceUrl: b.url || null,
    filePath: req.file?.path,
    fileName: req.file?.originalname,
    title: b.title || null,
    speed,
    amplifyDb: b.amplifyDb !== undefined && b.amplifyDb !== '' ? Number(b.amplifyDb) : undefined,
    maxPartSeconds: b.maxPartSeconds,
    accountId: b.accountId || null,
    autoUpload: b.autoUpload !== 'false' && b.autoUpload !== false,
    autoPushMapId: b.mapId || null,
    autoPushAlbum: b.album || 'Custom',
  });
  res.json(viewJob(job));
}));

// ---------------- history ----------------

app.get('/api/jobs', (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = Math.min(100, Number(req.query.pageSize) || 10);
  const total = db.jobs.length;
  res.json({ items: db.jobs.slice((page - 1) * size, page * size).map(viewJob), page, pages: Math.max(1, Math.ceil(total / size)), total });
});

app.get('/api/jobs/:id', (req, res) => {
  const j = find(db.jobs, req.params.id);
  j ? res.json(viewJob(j)) : res.sendStatus(404);
});

app.post('/api/jobs/:id/upload', wrap(async (req, res) => {
  const j = find(db.jobs, req.params.id);
  if (!j) return res.sendStatus(404);
  const accId = req.body.accountId || j.accountId || db.robloxAccounts.find((a) => a.isDefault)?.id;
  if (!accId) return bad(res, 'You need to link your Roblox account first.', 'roblox_required');
  if (j.uploadedWith && j.uploadedWith !== accId) for (const p of j.parts) { p.assetId = null; p.moderation = null; }
  j.accountId = accId;
  jobs.uploadJob(j).catch((e) => { j.status = 'UPLOAD_FAILED'; j.error = e.message; save(); });
  res.json(viewJob(j));
}));

app.post('/api/jobs/:id/push', wrap(async (req, res) => {
  const j = find(db.jobs, req.params.id);
  const map = find(db.maps, req.body.mapId);
  if (!j) return res.sendStatus(404);
  if (!map) return bad(res, 'Link a Roblox map first.', 'no_game');
  const r = await lib.pushJob(j, map, { album: req.body.album, name: req.body.name, allowPending: !!req.body.allowPending });
  res.json(r);
}));

app.delete('/api/jobs/:id', (req, res) => {
  const j = find(db.jobs, req.params.id);
  if (!j) return res.sendStatus(404);
  jobs.deleteJob(j);
  res.json({ ok: true });
});

app.get('/api/jobs/:id/parts/:n/download', (req, res) => {
  const j = find(db.jobs, req.params.id);
  const p = j?.parts.find((x) => String(x.n) === req.params.n);
  if (!p?.file) return res.sendStatus(404);
  const f = path.join(AUDIO_DIR, p.file);
  if (!fs.existsSync(f)) return res.status(410).json({ error: 'File was deleted' });
  const safe = (j.title || 'audio').replace(/[^\w\- ]+/g, '').slice(0, 60) || 'audio';
  res.download(f, j.parts.length > 1 ? `${safe} - part ${p.n}.ogg` : `${safe}.ogg`);
});

app.get('/api/jobs/:id/lua', (req, res) => {
  const j = find(db.jobs, req.params.id);
  if (!j) return res.sendStatus(404);
  // Lua table layout used by the in-game music script
  const parts = j.parts.filter((p) => p.assetId);
  const name = (j.title || 'Untitled').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const speed = Math.round((1 / j.speed) * 100) / 100;
  const lua = [
    '{',
    `    SongName = "${name}",`,
    '    SoundIds = {',
    ...parts.map((p) => `        "rbxassetid://${p.assetId}", -- Part ${p.n}`),
    '    },',
    '    ImageId = "",',
    `    PlaybackSpeed = ${speed},`,
    '},',
  ].join('\n');
  res.type('text/plain').send(lua);
});

// ---------------- map library ----------------

const withMap = (fn) => wrap(async (req, res) => {
  const map = find(db.maps, req.params.id);
  if (!map) return res.sendStatus(404);
  return fn(req, res, map);
});

app.get('/api/maps/:id/library', withMap(async (req, res, map) => {
  const r = await lib.readLibrary(map);
  res.json(r);
}));

app.patch('/api/maps/:id/library/tracks/:trackId', withMap(async (req, res, map) => {
  const { name, speed, cover, album } = req.body;
  const out = await lib.mutateLibrary(map, (l) => {
    const t = l.tracks.find((x) => x.id === req.params.trackId);
    if (!t) throw new lib.LibError('track_not_found', 'That song is no longer in the map library. Refresh and try again.');
    if (name !== undefined) { if (!String(name).trim()) throw new lib.LibError('bad_name', 'Title cannot be empty'); t.name = String(name).slice(0, 50); }
    if (speed !== undefined) { const s = Number(speed); if (!(s >= 0.1 && s <= 2)) throw new lib.LibError('bad_speed', 'Speed must be between 0.1 and 2.0'); t.speed = s; }
    if (cover !== undefined) { if (cover && !/^\d+$/.test(String(cover))) throw new lib.LibError('bad_cover', 'Cover must be numbers only'); t.cover = cover ? String(cover) : null; }
    if (album !== undefined) {
      if (!lib.validName(album)) throw new lib.LibError('bad_album', "Album names allow letters, numbers, spaces and - _ ' & . only.");
      t.album = album.trim();
      if (!l.albums[t.album]) l.albums[t.album] = { cover: null };
    }
    return t;
  });
  res.json(out);
}));

app.delete('/api/maps/:id/library/tracks/:trackId', withMap(async (req, res, map) => {
  const out = await lib.mutateLibrary(map, (l) => {
    const i = l.tracks.findIndex((x) => x.id === req.params.trackId);
    if (i < 0) throw new lib.LibError('track_not_found', 'That song is no longer in the map library.');
    return l.tracks.splice(i, 1)[0];
  });
  res.json(out);
}));

app.post('/api/maps/:id/library/albums/rename', withMap(async (req, res, map) => {
  const { from, to } = req.body;
  if (!lib.validName(to)) return bad(res, "Album names allow letters, numbers, spaces and - _ ' & . only.");
  const out = await lib.mutateLibrary(map, (l) => {
    if (!l.tracks.some((t) => t.album === from)) throw new lib.LibError('album_not_found', 'That album no longer exists.');
    if (from === to.trim()) throw new lib.LibError('album_unchanged', 'That is already the album name.');
    for (const t of l.tracks) if (t.album === from) t.album = to.trim();
    l.albums[to.trim()] = { ...(l.albums[to.trim()] || {}), ...(l.albums[from] || {}) };
    delete l.albums[from];
    return { from, to };
  });
  res.json(out);
}));

app.post('/api/maps/:id/library/albums/cover', withMap(async (req, res, map) => {
  const { album, cover } = req.body;
  if (cover && !/^\d+$/.test(String(cover))) return bad(res, 'Cover must be numbers only');
  const out = await lib.mutateLibrary(map, (l) => {
    if (!l.tracks.some((t) => t.album === album)) throw new lib.LibError('album_not_found', 'That album no longer exists.');
    l.albums[album] = { ...(l.albums[album] || {}), cover: cover ? String(cover) : null };
    return l.albums[album];
  });
  res.json(out);
}));

// ---------------- album (own accepted songs) ----------------

app.get('/api/album', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const source = req.query.source || 'all';
  const page = Math.min(10, Math.max(1, Number(req.query.page) || 1));
  const size = 12;
  let items = db.jobs.filter((j) => j.sourceUrl && j.parts.length && j.parts.every((p) => p.moderation === 'ACCEPTED'));
  if (source !== 'all') items = items.filter((j) => j.sourceType === source);
  if (q) items = items.filter((j) => `${j.title} ${j.uploader || ''}`.toLowerCase().includes(q));
  const seen = new Set();
  items = items.filter((j) => (seen.has(j.sourceUrl) ? false : seen.add(j.sourceUrl)));
  const pages = Math.max(1, Math.min(10, Math.ceil(items.length / size)));
  res.json({
    total: items.length, page, pages, capped: Math.ceil(items.length / size) > 10,
    items: items.slice((page - 1) * size, page * size).map((j) => ({ id: j.id, title: j.title, uploader: j.uploader, source: j.sourceType, url: j.sourceUrl, speed: j.speed, amplifyDb: j.amplifyDb, thumbnail: j.thumbnail, parts: j.parts.length, acceptedAt: j.createdAt })),
  });
});

// ---------------- backup ----------------

const viewGame = (g) => {
  const snaps = db.snapshots.filter((s) => s.gameId === g.id);
  const running = snaps.find((s) => s.status === 'running');
  const last = snaps.find((s) => ['complete', 'incomplete'].includes(s.status));
  const st = (g.knownStores || []);
  return {
    id: g.id, universeId: g.universeId, name: g.customName || g.name, robloxName: g.name, customName: g.customName || '', players: g.players ?? null,
    keyHint: g.keyHint, perms: g.perms, keyProblem: !!g.keyProblem, schedule: g.schedule, nextScheduled: g.nextScheduled || null,
    excludedStores: g.excludedStores, orderedStores: g.orderedStores, stores: backup.storeSummary(g),
    activeStores: st.filter((s) => !g.excludedStores.includes(s.name)).length, newStores: st.filter((s) => s.isNew).length,
    lastSnapshot: last || null, running: running || null, snapshotCount: snaps.length, createdAt: g.createdAt,
  };
};

app.get('/api/backup', (req, res) => {
  const used = db.snapshots.reduce((a, s) => a + (s.size || 0), 0) + db.backupUploads.reduce((a, u) => a + (u.size || 0), 0);
  res.json({
    games: db.backupGames.map(viewGame),
    storage: { used, total: null },
    uploads: db.backupUploads,
    restores: db.restores.slice(0, 50),
    maxStores: backup.MAX_STORES,
  });
});

app.get('/api/backup/games/:id', (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  res.json({ ...viewGame(g), snapshots: db.snapshots.filter((s) => s.gameId === g.id), restores: db.restores.filter((r) => r.targetGameId === g.id) });
});

app.post('/api/backup/games', wrap(async (req, res) => {
  const { universeId, apiKey, name } = req.body;
  if (!/^\d+$/.test(String(universeId || ''))) return bad(res, 'Universe ID must be numeric');
  if (!apiKey) return bad(res, 'API key is required');
  const check = await backup.checkGameKey(apiKey.trim(), String(universeId));
  if (!check.ok) return bad(res, `Roblox did not accept this key for that game: ${check.error}`, 'invalid_key');
  const existing = db.backupGames.find((g) => g.universeId === String(universeId));
  const g = existing || {
    id: newId(), universeId: String(universeId), createdAt: now(), excludedStores: [], orderedStores: [],
    knownStores: [], schedule: { freq: 'daily', day: 0, hour: 3 },
  };
  g.apiKeyEnc = encrypt(apiKey.trim());
  g.keyHint = keyHint(apiKey.trim());
  g.perms = check.perms;
  g.keyProblem = false;
  if (name) g.customName = name;
  const info = await rbx.getUniverseInfo(g.universeId);
  if (info) { g.name = info.name; g.players = info.playing; }
  if (!existing) db.backupGames.push(g);
  g.nextScheduled = backup.nextRun(g.schedule)?.toISOString() || null;
  save();
  try { await backup.refreshStores(g); } catch { /* listed later */ }
  res.json({ ...viewGame(g), replaced: !!existing });
}));

app.patch('/api/backup/games/:id', wrap(async (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  const { name, schedule, apiKey } = req.body;
  if (name !== undefined) g.customName = String(name).slice(0, 60);
  if (schedule) {
    g.schedule = { freq: ['daily', 'weekly', 'off'].includes(schedule.freq) ? schedule.freq : 'off', day: Number(schedule.day) || 0, hour: Math.min(23, Math.max(0, Number(schedule.hour) || 0)) };
    g.nextScheduled = backup.nextRun(g.schedule)?.toISOString() || null;
  }
  if (apiKey) {
    const check = await backup.checkGameKey(apiKey.trim(), g.universeId);
    if (!check.ok) return bad(res, `Roblox did not accept this key: ${check.error}`, 'invalid_key');
    g.apiKeyEnc = encrypt(apiKey.trim());
    g.keyHint = keyHint(apiKey.trim());
    g.perms = check.perms;
    g.keyProblem = false;
  }
  save();
  res.json(viewGame(g));
}));

app.delete('/api/backup/games/:id', (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  for (const s of db.snapshots.filter((x) => x.gameId === g.id)) { backup.cancel(s.id); backup.deleteSnapshot(s); }
  db.backupGames.splice(db.backupGames.indexOf(g), 1);
  save();
  res.json({ ok: true });
});

app.post('/api/backup/games/:id/stores/refresh', wrap(async (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  res.json(await backup.refreshStores(g));
}));

app.post('/api/backup/games/:id/stores/toggle', (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  const { name, excluded } = req.body;
  g.excludedStores = g.excludedStores.filter((n) => n !== name);
  if (excluded) g.excludedStores.push(name);
  const ks = (g.knownStores || []).find((s) => s.name === name);
  if (ks) ks.isNew = false;
  save();
  res.json(viewGame(g));
});

app.post('/api/backup/games/:id/ordered', wrap(async (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  const name = String(req.body.name || '').trim();
  const scope = String(req.body.scope || '').trim() || 'global';
  if (!name) return bad(res, "Enter the board's name.");
  if (name.length > 50 || scope.length > 50) return bad(res, 'Names and scopes are at most 50 characters.');
  if (g.orderedStores.some((o) => o.name === name && o.scope === scope)) return bad(res, 'That board is already in the list.');
  g.orderedStores.push({ name, scope, addedAt: now() });
  save();
  res.json(viewGame(g));
}));

app.delete('/api/backup/games/:id/ordered', (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  g.orderedStores = g.orderedStores.filter((o) => !(o.name === req.body.name && o.scope === (req.body.scope || 'global')));
  save();
  res.json(viewGame(g));
});

app.post('/api/backup/games/:id/ordered/check', wrap(async (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  try {
    const rows = await rbx.listOrdered(decrypt(g.apiKeyEnc), g.universeId, req.body.name, req.body.scope || 'global', 100);
    res.json({ status: rows.length ? 'data' : 'empty', count: rows.length });
  } catch (e) {
    res.json({ status: 'error', error: e.message });
  }
}));

app.post('/api/backup/games/:id/snapshot', wrap(async (req, res) => {
  const g = find(db.backupGames, req.params.id);
  if (!g) return res.sendStatus(404);
  res.json(backup.startSnapshot(g, 'manual'));
}));

app.get('/api/backup/snapshots/:id/download', (req, res) => {
  const s = find(db.snapshots, req.params.id);
  if (!s?.file) return res.sendStatus(404);
  const g = find(db.backupGames, s.gameId);
  const name = `${(g?.customName || g?.name || s.universeId).replace(/[^\w\- ]+/g, '')}-${s.startedAt.slice(0, 16).replace(/[:T]/g, '-')}.zip`;
  res.download(path.join(SNAPSHOT_DIR, s.file), name);
});

app.delete('/api/backup/snapshots/:id', (req, res) => {
  const s = find(db.snapshots, req.params.id);
  if (!s) return res.sendStatus(404);
  backup.cancel(s.id);
  backup.deleteSnapshot(s);
  res.json({ ok: true });
});

app.post('/api/backup/uploads', backupUpload.single('file'), wrap(async (req, res) => {
  if (!req.file) return bad(res, 'Choose a backup file');
  try {
    res.json(backup.importUpload(req.file.path, req.file.originalname));
  } catch (e) {
    fs.rmSync(req.file.path, { force: true });
    return bad(res, `Could not import the file: ${e.message}`);
  }
}));

app.delete('/api/backup/uploads/:id', (req, res) => {
  const u = find(db.backupUploads, req.params.id);
  if (!u) return res.sendStatus(404);
  fs.rmSync(path.join(UPLOAD_DIR, u.file), { force: true });
  db.backupUploads.splice(db.backupUploads.indexOf(u), 1);
  save();
  res.json({ ok: true });
});

app.post('/api/backup/restores', wrap(async (req, res) => {
  const { source, targetGameId, stores, mode } = req.body;
  if (!source || !targetGameId || !stores?.length) return bad(res, 'Choose a game and at least one DataStore.');
  res.json(backup.startRestore({ source, targetGameId, stores, mode }));
}));

app.post('/api/backup/restores/:id/cancel', (req, res) => {
  const r = find(db.restores, req.params.id);
  if (!r) return res.sendStatus(404);
  if (!backup.cancel(r.id) && ['ready', 'running'].includes(r.status)) { r.status = 'cancelled'; save(); }
  res.json(r);
});

// ---------------- static client (production) ----------------

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return bad(res, err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : err.message);
  console.error(err);
  res.status(500).json({ error: err.message });
});

// ---------------- boot ----------------

jobs.recover();
backup.recover();
setInterval(() => jobs.pollModeration().catch((e) => console.warn('moderation poll:', e.message)), 15_000);
setInterval(() => { try { backup.tickScheduler(); } catch (e) { console.warn('scheduler:', e.message); } }, 60_000);

const PORT = Number(process.env.PORT) || 5174;
app.listen(PORT, '127.0.0.1', () => console.log(`DekaStudio API on http://127.0.0.1:${PORT}`));
