// Conversion queue: download -> process -> upload to Roblox -> moderation polling -> optional auto-push.
import fs from 'node:fs';
import path from 'node:path';
import { db, save, newId, now, AUDIO_DIR } from './db.js';
import { decrypt } from './crypto.js';
import * as audio from './audio.js';
import * as rbx from './roblox.js';
import { pushJob } from './library.js';

const CONCURRENCY = 2;
let running = 0;

export function jobDir(job) {
  return path.join(AUDIO_DIR, job.id);
}

export function createJob({ sourceUrl, filePath, fileName, title, speed, amplifyDb, maxPartSeconds, accountId, autoUpload, autoPushMapId, autoPushAlbum }) {
  const src = sourceUrl ? audio.detectSource(sourceUrl).type : 'file';
  const job = {
    id: newId(),
    title: title || fileName?.replace(/\.[^.]+$/, '') || sourceUrl || 'Untitled',
    sourceType: src,
    sourceUrl: sourceUrl || null,
    speed: Number(speed) || 1,
    amplifyDb: amplifyDb ?? audio.amplifyFor(Number(speed) || 1, db.settings.dbPerTenth, db.settings.amplifyBase ?? 1.5),
    maxPartSeconds: Math.min(420, Math.max(30, Number(maxPartSeconds) || db.settings.maxPartSeconds || 400)),
    speedMode: db.settings.speedMode || 'resample',
    bitrate: db.settings.uploadBitrate || 192,
    status: 'QUEUED',
    live: 'queued',
    progress: 0,
    error: null,
    parts: [],
    accountId: autoUpload === false ? null : accountId || db.robloxAccounts.find((a) => a.isDefault)?.id || null,
    autoPushMapId: autoPushMapId || null,
    autoPushAlbum: autoPushAlbum || 'Custom',
    autoPushState: autoPushMapId ? 'waiting' : null,
    pushedMaps: [],
    timings: {},
    createdAt: now(),
  };
  fs.mkdirSync(jobDir(job), { recursive: true });
  if (filePath) {
    const dest = path.join(jobDir(job), 'source' + path.extname(fileName || filePath));
    fs.renameSync(filePath, dest);
    job.inputFile = dest;
  }
  db.jobs.unshift(job);
  save();
  pump();
  return job;
}

function pump() {
  while (running < CONCURRENCY) {
    const next = [...db.jobs].reverse().find((j) => j.status === 'QUEUED');
    if (!next) return;
    running++;
    next.status = 'DOWNLOADING';
    save();
    runJob(next).finally(() => { running--; pump(); });
  }
}

async function runJob(job) {
  const t0 = Date.now();
  try {
    const dir = jobDir(job);
    let input = job.inputFile;
    if (!input) {
      job.live = 'downloading';
      save();
      try {
        const info = await audio.probeUrl(job.sourceUrl);
        if (info.title) job.title = info.title;
        job.uploader = info.uploader;
        job.thumbnail = info.thumbnail;
      } catch { /* title is cosmetic */ }
      input = await audio.download(job.sourceUrl, dir, (p) => { job.progress = p; save(); });
    }
    job.timings.download = (Date.now() - t0) / 1000;
    job.status = 'PROCESSING';
    job.live = 'processing';
    job.progress = 0;
    save();
    const t1 = Date.now();
    const outDir = path.join(dir, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    const parts = await audio.processAudio(input, outDir, { speed: job.speed, amplifyDb: job.amplifyDb, maxPartSeconds: job.maxPartSeconds, speedMode: job.speedMode, bitrate: job.bitrate });
    job.parts = parts.map((p) => ({ n: p.n, file: path.relative(AUDIO_DIR, p.file), duration: p.duration, assetId: null, moderation: null, error: null }));
    job.timings.process = (Date.now() - t1) / 1000;
    if (!job.keepSource) fs.rmSync(input, { force: true });
    save();

    if (job.accountId) await uploadJob(job);
    else job.status = 'COMPLETED';
  } catch (e) {
    console.error('job failed', job.id, e);
    job.status = 'FAILED';
    job.error = e.message;
  } finally {
    job.live = null;
    job.timings.total = (Date.now() - t0) / 1000;
    save();
  }
}

export async function uploadJob(job) {
  const acc = db.robloxAccounts.find((a) => a.id === job.accountId);
  if (!acc) throw new Error('Link a Roblox account first');
  const key = decrypt(acc.apiKeyEnc);
  job.status = 'UPLOADING';
  job.live = 'uploading_roblox';
  job.error = null;
  save();
  let failed = 0;
  const t0 = Date.now();
  // All parts go up at the same time (max 3 in flight); each asset ID is saved the moment Roblox returns it.
  // Moderation is NOT awaited here: the asset is already on the profile, moderation is polled later.
  const todo = job.parts.filter((p) => !p.assetId);
  for (const p of todo) p.error = null; // clear errors from the previous attempt
  // Roblox ingests uploads at ~15 KB/s, so show an estimated % instead of a frozen 'uploading'.
  const totalBytes = todo.reduce((n, p) => { try { return n + Math.min(audio.MAX_UPLOAD_BYTES, fs.statSync(path.join(AUDIO_DIR, p.file)).size); } catch { return n; } }, 0);
  const est = Math.max(3, totalBytes / 2 / 15000);
  job.progress = 0;
  const tick = setInterval(() => { job.progress = Math.min(95, ((Date.now() - t0) / 1000 / est) * 100); }, 1000);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++];
      const tp = Date.now();
      try {
        const name = job.parts.length > 1 ? `${job.title.slice(0, 40)} P${p.n}` : job.title;
        // Resume a POST that already went through (e.g. after a restart) instead of uploading a duplicate.
        const op = p.operation
          ? { path: p.operation, done: false }
          : await rbx.uploadAudio(key, {
            filePath: await (async () => {
              const fit = await audio.fitForUpload(path.join(AUDIO_DIR, p.file), p.duration);
              p.uploadKbps = fit.kbps; // set when the part had to be lightened to fit Roblox's upload time limit
              if (fit.kbps) console.log(`[upload] ${job.id.slice(0, 8)} part ${p.n}: too big for one Roblox upload, sending it at ${fit.kbps} kbps`);
              return fit.file;
            })(),
            displayName: name,
            description: 'Uploaded with DekaStudio (local)',
            creator: acc.type === 'group' ? { groupId: acc.groupId } : { userId: acc.userId },
          });
        const tPost = Date.now() - tp;
        if (!op.done) { p.operation = op.path; save(); }
        console.log(`[upload] ${job.id.slice(0, 8)} part ${p.n}: POST ${tPost} ms, waiting for Roblox to process it`);
        const resp = op.done ? op.response : await rbx.waitOperation(key, op.path, 600000, (ms) => { p.robloxSeconds = Math.round(ms / 1000); });
        p.assetId = String(resp.assetId);
        p.moderation = rbx.mapModeration(resp.moderationResult?.moderationState);
        p.error = null;
        p.uploadSeconds = (Date.now() - tp) / 1000;
        console.log(`[upload] ${job.id.slice(0, 8)} part ${p.n}: POST ${tPost} ms, asset ${p.assetId} after ${Date.now() - tp} ms (${p.moderation})`);
      } catch (e) {
        failed++;
        if (e.status === 401 || /invalid api key/i.test(e.message)) {
          acc.keyInvalid = true;
          p.error = 'Tu API key de Roblox ya no es válida. Crea una nueva en Roblox y ponla en Cuenta de Roblox → Cambiar key (las fallidas se reintentan solas).';
        } else p.error = /moderat|banned/i.test(e.message) ? 'moderated' : e.message;
        console.warn(`[upload] ${job.id.slice(0, 8)} part ${p.n} failed after ${Date.now() - tp} ms: ${e.message}`);
      }
      save();
    }
  };
  await Promise.all(Array.from({ length: Math.min(2, todo.length) }, worker)).finally(() => clearInterval(tick));
  job.progress = null;
  job.timings = { ...job.timings, upload: (Date.now() - t0) / 1000 };
  job.status = failed ? 'UPLOAD_FAILED' : 'UPLOADED';
  // Roblox sometimes approves the audio in the same response: nothing left to wait for.
  if (!failed && !job.autoPushMapId && job.parts.every((p) => p.moderation === 'ACCEPTED')) job.status = 'COMPLETED';
  job.error = failed ? job.parts.find((p) => p.error)?.error : null;
  job.uploadedWith = acc.id;
  job.live = null;
  save();
  if (!failed) await maybeAutoPush(job);
  if (job.parts.some((p) => p.moderation === 'PENDING')) fastModerationWatch(job, key);
}

/** Right after an upload, ask Roblox for the moderation result every 3 s for 10 minutes
 *  (the global poller keeps checking every 15 s after that). */
function fastModerationWatch(job, key) {
  const start = Date.now();
  const tick = async () => {
    if (!db.jobs.includes(job)) return;
    let changed = false;
    for (const p of job.parts) {
      if (!p.assetId || p.moderation !== 'PENDING') continue;
      try {
        const m = await rbx.getModeration(key, p.assetId);
        if (m !== p.moderation) { p.moderation = m; p.moderatedAfter = (Date.now() - start) / 1000; changed = true; }
      } catch { /* retry next tick */ }
    }
    if (changed) {
      if (job.parts.every((p) => p.moderation === 'ACCEPTED') && !job.autoPushMapId) job.status = 'COMPLETED';
      save();
      await maybeAutoPush(job);
    }
    if (job.parts.some((p) => p.moderation === 'PENDING') && Date.now() - start < 600_000) setTimeout(tick, 3000);
  };
  setTimeout(tick, 3000);
}

async function maybeAutoPush(job) {
  if (!job.autoPushMapId || job.autoPushState === 'done') return;
  const parts = job.parts.filter((p) => p.assetId);
  if (!parts.length) return;
  if (parts.some((p) => p.moderation === 'REJECTED')) { job.autoPushState = 'failed'; job.autoPushError = 'rejected'; save(); return; }
  if (parts.some((p) => p.moderation !== 'ACCEPTED')) { job.autoPushState = 'waiting'; save(); return; }
  const map = db.maps.find((m) => m.id === job.autoPushMapId);
  if (!map) { job.autoPushState = 'failed'; job.autoPushError = 'map removed'; save(); return; }
  try {
    await pushJob(job, map, { album: job.autoPushAlbum });
    job.autoPushState = 'done';
    job.autoPushError = null;
  } catch (e) {
    job.autoPushState = 'failed';
    job.autoPushError = e.message;
    map.needsAttention = true;
  }
  if (job.status === 'UPLOADED' && parts.every((p) => p.moderation === 'ACCEPTED')) job.status = 'COMPLETED';
  save();
}

/** Poll Roblox moderation for parts still pending. Runs every minute. */
export async function pollModeration() {
  const pending = db.jobs.filter((j) => j.parts.some((p) => p.assetId && p.moderation === 'PENDING'));
  for (const job of pending) {
    const acc = db.robloxAccounts.find((a) => a.id === (job.uploadedWith || job.accountId));
    if (!acc) continue;
    const key = decrypt(acc.apiKeyEnc);
    for (const p of job.parts) {
      if (!p.assetId || p.moderation !== 'PENDING') continue;
      try { p.moderation = await rbx.getModeration(key, p.assetId); } catch { /* try again next tick */ }
    }
    if (job.parts.every((p) => p.moderation === 'ACCEPTED') && !job.autoPushMapId) job.status = 'COMPLETED';
    save();
    await maybeAutoPush(job);
  }
}

export function deleteJob(job) {
  fs.rmSync(jobDir(job), { recursive: true, force: true });
  const i = db.jobs.indexOf(job);
  if (i >= 0) db.jobs.splice(i, 1);
  save();
}

/** Resume work interrupted by a restart. */
export function recover() {
  for (const j of db.jobs) {
    if (j.status === 'UPLOADED' && !j.autoPushMapId && j.parts.every((p) => p.moderation === 'ACCEPTED')) j.status = 'COMPLETED';
    if (['DOWNLOADING', 'PROCESSING'].includes(j.status)) { j.status = 'QUEUED'; j.live = 'queued'; }
    if (j.status === 'UPLOADING') {
      // Parts whose POST already reached Roblox resume waiting on their operation; no duplicate upload.
      if (j.parts.every((p) => p.assetId || p.operation)) uploadJob(j).catch((e) => { j.status = 'UPLOAD_FAILED'; j.error = e.message; save(); });
      else { j.status = 'UPLOAD_FAILED'; j.error = 'Interrupted by a restart — retry the upload.'; j.live = null; }
    }
  }
  save();
  pump();
}
