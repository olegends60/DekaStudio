// In-map music library stored in a DataStore entry. Own schema (our own format):
// datastore DekaMusic_v1_Global, scope global, key "Library":
// { version: 1, updatedAt, albums: { [name]: { cover } }, tracks: [{ id, name, album, parts: [assetId], speed, cover, addedAt, source }] }
import crypto from 'node:crypto';
import * as rbx from './roblox.js';
import { decrypt } from './crypto.js';
import { db, save, now } from './db.js';

export const LIB_STORE = 'DekaMusic_v1_Global';
export const LIB_KEY = 'Library';
export const LIB_TOPIC = 'DekaMusic';
export const MAX_PARTS = 20;
const NAME_RE = /^[\p{L}\p{N} \-_'&.]{1,50}$/u;

export class LibError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

const emptyLib = () => ({ version: 1, updatedAt: now(), albums: {}, tracks: [] });

function normalize(v) {
  let repaired = 0;
  const lib = v && typeof v === 'object' ? v : emptyLib();
  if (!Array.isArray(lib.tracks)) { lib.tracks = []; repaired++; }
  if (!lib.albums || typeof lib.albums !== 'object') { lib.albums = {}; repaired++; }
  lib.tracks = lib.tracks.filter((t) => {
    const ok = t && typeof t.name === 'string' && Array.isArray(t.parts) && t.parts.length;
    if (!ok) repaired++;
    return ok;
  });
  for (const t of lib.tracks) {
    if (!t.id) { t.id = crypto.randomUUID(); repaired++; }
    if (!t.album) t.album = 'Custom';
    if (!lib.albums[t.album]) lib.albums[t.album] = { cover: null };
  }
  return { lib, repaired };
}

export function mapKey(map) {
  const k = decrypt(map.apiKeyEnc);
  if (!k) throw new LibError('no_key', 'This map has no API key stored');
  return k;
}

export async function readLibrary(map) {
  const e = await rbx.getEntry(mapKey(map), map.universeId, LIB_STORE, LIB_KEY);
  const { lib, repaired } = normalize(e?.value);
  return { lib, version: e?.version || null, repaired };
}

/** Read-modify-write with optimistic concurrency (matchVersion). fn may throw LibError. */
export async function mutateLibrary(map, fn) {
  const key = mapKey(map);
  for (let attempt = 0; attempt < 4; attempt++) {
    const e = await rbx.getEntry(key, map.universeId, LIB_STORE, LIB_KEY);
    const { lib, repaired } = normalize(e?.value);
    const result = await fn(lib);
    lib.updatedAt = now();
    // drop albums nobody uses
    const used = new Set(lib.tracks.map((t) => t.album));
    for (const a of Object.keys(lib.albums)) if (!used.has(a)) delete lib.albums[a];
    try {
      if (e?.version) await rbx.setEntry(key, map.universeId, LIB_STORE, LIB_KEY, lib, { matchVersion: e.version });
      else await rbx.setEntry(key, map.universeId, LIB_STORE, LIB_KEY, lib, { exclusiveCreate: true });
    } catch (err) {
      if (err.status === 412 || err.status === 409) continue; // someone else wrote; retry
      throw err;
    }
    let synced = true;
    try { await rbx.publishMessage(key, map.universeId, LIB_TOPIC, { type: 'library_updated', at: lib.updatedAt }); } catch { synced = false; }
    map.lastPush = now();
    map.needsAttention = false;
    save();
    return { result, lib, synced, repaired };
  }
  throw new LibError('cas_conflict', 'Your map changed its library at the same time. Please try again.');
}

export function validName(n) {
  return NAME_RE.test(String(n || '').trim());
}

/** Push a finished job into a map. Grants the universe Use permission on every part first. */
export async function pushJob(job, map, { album, name, allowPending = false } = {}) {
  const parts = job.parts.filter((p) => p.assetId);
  if (!parts.length) throw new LibError('not_uploaded', 'This song has not been uploaded to Roblox yet.');
  if (parts.some((p) => p.moderation === 'REJECTED')) throw new LibError('rejected', 'Roblox rejected this audio in moderation, so it cannot be added to a map.');
  if (!allowPending && parts.some((p) => p.moderation !== 'ACCEPTED')) throw new LibError('pending', 'This audio is still awaiting Roblox moderation.');
  const acc = db.robloxAccounts.find((a) => a.id === job.accountId);
  if (!acc) throw new LibError('upload_account_missing', 'The Roblox account that uploaded this audio is no longer linked.');

  const assetIds = parts.slice(0, MAX_PARTS).map((p) => p.assetId);
  try {
    await rbx.grantUniverseUse(decrypt(acc.apiKeyEnc), assetIds, map.universeId);
  } catch (e) {
    if (e.partial) throw new LibError('grant_partial', `Roblox only granted permission for some parts of this song (${e.codes}), so nothing was sent. Try again shortly.`);
    if (e.codes && /CannotManage/.test(e.codes)) throw new LibError('grant_not_owner', `The Roblox account ${acc.username || acc.userId} is not allowed to grant this map access to the audio. Roblox only allows this when the same account or group owns both the audio and the map.`);
    if (e.status === 403 || e.status === 401) throw new LibError('grant_scope', `The uploading account's key cannot grant audio access (${e.message}). Add "asset-permissions: write" to it, and make sure the same user/group owns the map.`);
    if (e.status === 429) throw new LibError('grant_rate_limited', 'Too many audio permission requests. Please wait a minute.');
    throw new LibError('grant_upstream', `Could not grant audio access: ${e.message}`);
  }

  const trackName = (name || job.title || 'Untitled').slice(0, 50);
  const albumName = (album || 'Custom').trim();
  if (!validName(albumName)) throw new LibError('bad_album', "Album names allow letters, numbers, spaces and - _ ' & . only.");

  const { result, synced } = await mutateLibrary(map, (lib) => {
    const dup = lib.tracks.find((t) => t.parts[0] === assetIds[0]);
    if (dup) return { duplicate: true, track: dup };
    const track = {
      id: crypto.randomUUID(), name: trackName, album: albumName, parts: assetIds,
      speed: Math.round((1 / job.speed) * 1000) / 1000, cover: null, addedAt: now(), source: job.sourceUrl || 'file',
    };
    lib.tracks.push(track);
    if (!lib.albums[albumName]) lib.albums[albumName] = { cover: null };
    return { duplicate: false, track };
  });
  if (!job.pushedMaps.includes(map.id)) job.pushedMaps.push(map.id);
  save();
  return { ...result, synced, truncated: parts.length > MAX_PARTS };
}
