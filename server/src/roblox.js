// Thin client for the official Roblox Open Cloud APIs used by the app.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';

const API = 'https://apis.roblox.com';

export class RobloxError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(apiKey, method, url, { json, body, headers = {}, raw = false, retries = 4, retry5xx = true } = {}) {
  for (let attempt = 0; ; attempt++) {
    const h = { ...headers };
    if (apiKey) h['x-api-key'] = apiKey;
    let payload = body;
    if (json !== undefined) {
      payload = JSON.stringify(json);
      h['content-type'] = 'application/json';
    }
    const res = await fetch(url.startsWith('http') ? url : API + url, { method, headers: h, body: payload });
    if ((res.status === 429 || (res.status >= 500 && retry5xx)) && attempt < retries) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 1000 * 2 ** attempt;
      console.warn(`[roblox] ${method} ${url.split('?')[0]} -> ${res.status}, retry in ${Math.min(wait, 30000)} ms`);
      await sleep(Math.min(wait, 30000));
      continue;
    }
    const text = await res.text();
    let data = text;
    try { data = text ? JSON.parse(text) : null; } catch { /* keep text */ }
    if (!res.ok) {
      const msg = (data && (data.message || data.errors?.[0]?.message || data.error)) || `Roblox respondió ${res.status}${res.statusText ? ' ' + res.statusText : ''}${typeof data === 'string' && data ? ': ' + data.slice(0, 200) : ''}`;
      throw new RobloxError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg), data);
    }
    return raw ? { data, headers: res.headers, status: res.status } : data;
  }
}

// ---------- identity / key checks ----------

export async function introspectKey(apiKey) {
  try {
    const d = await call(null, 'POST', '/api-keys/v1/introspect', { json: { apiKey }, retries: 1 });
    // Documented shape: { name, authorizedUserId, scopes: [{ name, operations, userIds?, groupIds?, universeIds?, universeDatastores? }], enabled, expired, expirationTimeUtc }
    const scopes = (d.scopes || []).map((s) => {
      let name = String(s.name || '');
      let operations = (s.operations || []).map(String);
      if (name.includes(':')) { const [n, op] = name.split(':'); name = n; operations = [...operations, op]; }
      const universeIds = [
        ...(s.universeIds || []),
        ...(s.universeId ? [s.universeId] : []),
        ...(s.universeDatastores || []).map((u) => u.universeId),
      ].map(String);
      return { name: name.toLowerCase(), operations: operations.map((o) => o.toLowerCase()), universeIds, userIds: (s.userIds || []).map(String), groupIds: (s.groupIds || []).map(String) };
    });
    return { known: true, enabled: d.enabled !== false, expired: !!d.expired, expiration: d.expirationTimeUtc || null, authorizedUserId: d.authorizedUserId ? String(d.authorizedUserId) : null, scopes };
  } catch (e) {
    if (e.status === 401 || e.status === 403 || e.status === 400) return { known: true, enabled: false, scopes: [], error: e.message };
    return { known: false, scopes: [], error: e.message };
  }
}

// Exact Open Cloud scope names (create.roblox.com/docs/cloud/reference/scopes)
export const SCOPES = {
  asset: ['asset'],
  assetPermissions: ['asset-permissions'],
  dsObjects: ['universe-datastores.objects'],
  dsControl: ['universe-datastores.control'],
  ordered: ['universe.ordered-data-store.scope.entry', 'universe.ordered-data-store'],
  messaging: ['universe-messaging-service', 'universe-messaging-service.publish'],
};

/** true / false, or null when the key could not be introspected. Optional universeId restricts to scopes covering it. */
export function hasOp(intro, names, op, universeId) {
  if (!intro?.known) return null;
  const list = Array.isArray(names) ? names : [names];
  return intro.scopes.some((s) => list.includes(s.name)
    && (s.operations.includes(op) || s.operations.includes('*'))
    && (!universeId || !s.universeIds.length || s.universeIds.includes('*') || s.universeIds.includes(String(universeId))));
}

export async function getUsername(userId) {
  try { return (await call(null, 'GET', `https://users.roblox.com/v1/users/${userId}`)).name; } catch { return null; }
}
export async function getGroupName(groupId) {
  try { return (await call(null, 'GET', `https://groups.roblox.com/v1/groups/${groupId}`)).name; } catch { return null; }
}
export async function getUniverseInfo(universeId) {
  try {
    const d = await call(null, 'GET', `https://games.roblox.com/v1/games?universeIds=${universeId}`, { retries: 1 });
    const g = d.data?.[0];
    if (!g) return null;
    return { name: g.name, rootPlaceId: g.rootPlaceId, playing: g.playing, creator: g.creator ? { id: String(g.creator.id), type: g.creator.type, name: g.creator.name } : null };
  } catch { return null; }
}
export async function getUniverseName(universeId) {
  return (await getUniverseInfo(universeId))?.name || null;
}

// ---------- assets ----------

export async function uploadAudio(apiKey, { filePath, displayName, description = '', creator }) {
  const request = {
    assetType: 'Audio',
    displayName: displayName.slice(0, 50) || 'Audio',
    description: description.slice(0, 1000),
    creationContext: { creator: creator.groupId ? { groupId: String(creator.groupId) } : { userId: String(creator.userId) } },
  };
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === '.mp3' ? 'audio/mpeg' : 'audio/ogg';
  // Roblox reads uploads at ~15 KB/s, so a 400 s part (~8.5 MB) takes ~9 min. fetch() aborts after 5 min
  // ("fetch failed"), so the file is sent with node:https, which has no such limit.
  for (let attempt = 0; ; attempt++) {
    const r = await postMultipart(apiKey, '/assets/v1/assets', JSON.stringify(request), filePath, mime);
    if (r.status === 429 && attempt < 3) { await sleep((Number(r.headers['retry-after']) || 2 ** attempt) * 1000); continue; }
    let data = r.text;
    try { data = r.text ? JSON.parse(r.text) : null; } catch { /* keep text */ }
    if (r.status < 200 || r.status >= 300) {
      const msg = (data && (data.message || data.errors?.[0]?.message || data.error)) || `Roblox respondió ${r.status}${typeof data === 'string' && data ? ': ' + data.slice(0, 200) : ''}`;
      throw new RobloxError(r.status, typeof msg === 'string' ? msg : JSON.stringify(msg), data);
    }
    return data; // { path: 'operations/<id>', done, response? }
  }
}

/** Streams a multipart/form-data POST (fields "request" + "fileContent") with no overall time limit. */
function postMultipart(apiKey, urlPath, requestJson, filePath, mime) {
  const boundary = '----deka' + crypto.randomBytes(12).toString('hex');
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="request"\r\n\r\n${requestJson}\r\n`
    + `--${boundary}\r\nContent-Disposition: form-data; name="fileContent"; filename="${path.basename(filePath).replace(/"/g, '')}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const size = fs.statSync(filePath).size;
  return new Promise((resolve, reject) => {
    const req = https.request(API + urlPath, {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': head.length + size + tail.length },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    // Only give up if nothing at all moves for 3 minutes (a dead connection), never because the upload is long.
    req.setTimeout(180_000, () => req.destroy(new Error('La conexión con Roblox se quedó parada 3 min')));
    req.on('error', reject);
    req.write(head);
    const rs = fs.createReadStream(filePath);
    rs.on('error', (e) => req.destroy(e));
    rs.on('end', () => req.end(tail));
    rs.pipe(req, { end: false });
  });
}

export async function waitOperation(apiKey, opPath, timeoutMs = 600000, onPoll) {
  const id = String(opPath).split('/').pop();
  const start = Date.now();
  let polls = 0;
  while (Date.now() - start < timeoutMs) {
    const op = await call(apiKey, 'GET', `/assets/v1/operations/${id}`, { retries: 8 });
    polls++;
    if (op.done) {
      if (op.error) throw new RobloxError(400, op.error.message || 'Upload failed', op.error);
      console.log(`[roblox] operation ${id.slice(0, 8)} done after ${Date.now() - start} ms, ${polls} polls`);
      return op.response;
    }
    if (polls % 10 === 0) console.log(`[roblox] operation ${id.slice(0, 8)} still processing at Roblox (${Math.round((Date.now() - start) / 1000)} s)`);
    onPoll?.(Date.now() - start);
    await sleep(Date.now() - start < 20000 ? 1000 : 2000);
  }
  throw new RobloxError(504, 'Timed out waiting for Roblox to finish the upload');
}

export function mapModeration(state) {
  const s = String(state || '').toLowerCase();
  if (s.includes('approved') || s.includes('accepted')) return 'ACCEPTED';
  if (s.includes('rejected')) return 'REJECTED';
  return 'PENDING';
}

export async function getModeration(apiKey, assetId) {
  const a = await call(apiKey, 'GET', `/assets/v1/assets/${assetId}`);
  return mapModeration(a.moderationResult?.moderationState); // Reviewing | Approved | Rejected
}

/** Batch grant (PATCH /asset-permissions-api/v1/assets/permissions). Throws on any per-asset error. */
export async function grantUniverseUse(apiKey, assetIds, universeId) {
  const r = await call(apiKey, 'PATCH', '/asset-permissions-api/v1/assets/permissions', {
    json: {
      subjectType: 'Universe',
      subjectId: String(universeId),
      action: 'Use',
      requests: assetIds.map((id) => ({ assetId: Number(id), grantToDependencies: false })),
    },
  });
  const ok = (r?.successAssetIds || []).map(String);
  const errors = r?.errors || [];
  if (errors.length) {
    const codes = [...new Set(errors.map((e) => e.code))].join(', ');
    const err = new RobloxError(errors.some((e) => /CannotManage/.test(e.code)) ? 403 : 400, `Roblox refused the grant for ${errors.length} part(s): ${codes}`, r);
    err.partial = ok.length > 0;
    err.codes = codes;
    throw err;
  }
  return ok;
}

// ---------- standard DataStores (v1) ----------

const ds = (u) => `/datastores/v1/universes/${u}/standard-datastores`;
const q = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();

export async function listDataStores(apiKey, universeId) {
  const out = [];
  let cursor;
  do {
    const d = await call(apiKey, 'GET', `${ds(universeId)}?${q({ limit: 50, cursor })}`);
    out.push(...(d.datastores || []).map((x) => x.name));
    cursor = d.nextPageCursor;
  } while (cursor);
  return out;
}

export async function listEntryKeys(apiKey, universeId, datastoreName, onPage) {
  let cursor;
  const keys = [];
  do {
    const d = await call(apiKey, 'GET', `${ds(universeId)}/datastore/entries?${q({ datastoreName, allScopes: true, limit: 100, cursor })}`);
    const page = (d.keys || []).map((k) => ({ scope: k.scope || 'global', key: k.key }));
    keys.push(...page);
    onPage?.(keys.length);
    cursor = d.nextPageCursor;
  } while (cursor);
  return keys;
}

export async function getEntry(apiKey, universeId, datastoreName, entryKey, scope = 'global') {
  try {
    const r = await call(apiKey, 'GET', `${ds(universeId)}/datastore/entries/entry?${q({ datastoreName, entryKey, scope })}`, { raw: true });
    return {
      value: r.data,
      attributes: safeJson(r.headers.get('roblox-entry-attributes')),
      userIds: safeJson(r.headers.get('roblox-entry-userids')) || [],
      version: r.headers.get('roblox-entry-version'),
    };
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

export async function setEntry(apiKey, universeId, datastoreName, entryKey, value, { scope = 'global', exclusiveCreate = false, matchVersion, attributes, userIds } = {}) {
  const body = JSON.stringify(value);
  const headers = {
    'content-type': 'application/json',
    'content-md5': crypto.createHash('md5').update(body).digest('base64'),
  };
  if (attributes) headers['roblox-entry-attributes'] = JSON.stringify(attributes);
  if (userIds?.length) headers['roblox-entry-userids'] = JSON.stringify(userIds);
  return call(apiKey, 'POST', `${ds(universeId)}/datastore/entries/entry?${q({ datastoreName, entryKey, scope, exclusiveCreate: exclusiveCreate || undefined, matchVersion })}`, { body, headers, retries: 4 });
}

// ---------- ordered DataStores (v1) ----------

const ods = (u, n, s) => `/ordered-data-stores/v1/universes/${u}/orderedDataStores/${encodeURIComponent(n)}/scopes/${encodeURIComponent(s || 'global')}/entries`;

export async function listOrdered(apiKey, universeId, name, scope, max = Infinity) {
  const out = [];
  let token;
  do {
    const d = await call(apiKey, 'GET', `${ods(universeId, name, scope)}?${q({ max_page_size: 100, page_token: token })}`);
    out.push(...(d.entries || []).map((e) => ({ key: e.id, value: e.value })));
    token = d.nextPageToken;
  } while (token && out.length < max);
  return out;
}

export async function createOrdered(apiKey, universeId, name, scope, key, value) {
  return call(apiKey, 'POST', `${ods(universeId, name, scope)}?${q({ id: key })}`, { json: { value } });
}
export async function upsertOrdered(apiKey, universeId, name, scope, key, value) {
  return call(apiKey, 'PATCH', `${ods(universeId, name, scope)}/${encodeURIComponent(key)}?allow_missing=true`, { json: { value } });
}

// ---------- messaging ----------

export async function publishMessage(apiKey, universeId, topic, message) {
  return call(apiKey, 'POST', `/messaging-service/v1/universes/${universeId}/topics/${encodeURIComponent(topic)}`, {
    json: { message: typeof message === 'string' ? message : JSON.stringify(message) },
    retries: 1,
  });
}

function safeJson(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
}
