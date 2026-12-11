// Download (yt-dlp) and process (ffmpeg) audio.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
export const PART_SECONDS = 400; // Roblox caps one audio asset at 7 minutes

function run(cmd, args, { onLine } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; onLine?.(String(d)); });
    p.stderr.on('data', (d) => { err += d; onLine?.(String(d)); });
    p.on('error', (e) => reject(new Error(`${cmd} could not be started: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(cmd)} exited ${code}: ${err.trim().split('\n').slice(-3).join(' ')}`))));
  });
}

export function detectSource(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\.|^m\./, '');
    if (h === 'youtu.be' || h.endsWith('youtube.com') || h === 'music.youtube.com') {
      if (u.searchParams.has('list') && !u.searchParams.has('v') && !h.startsWith('youtu.be')) return { type: 'playlist' };
      return { type: 'youtube' };
    }
    if (h.endsWith('soundcloud.com') || h === 'on.soundcloud.com') {
      if (u.pathname.includes('/sets/')) return { type: 'playlist' };
      return { type: 'soundcloud' };
    }
    return { type: 'other' };
  } catch {
    return { type: 'invalid' };
  }
}

export async function probeUrl(url) {
  const out = await run(YTDLP, ['-J', '--no-playlist', '--no-warnings', url]);
  const j = JSON.parse(out);
  return { title: j.title, uploader: j.uploader || j.channel || '', duration: j.duration || null, thumbnail: j.thumbnail || null };
}

export async function download(url, dir, onProgress) {
  const tpl = path.join(dir, 'source.%(ext)s');
  await run(YTDLP, ['--no-playlist', '--no-warnings', '-f', 'bestaudio/best', '-o', tpl, '--newline', url], {
    onLine: (l) => {
      const m = l.match(/(\d+(?:\.\d+)?)%/);
      if (m) onProgress?.(Number(m[1]));
    },
  });
  const f = fs.readdirSync(dir).find((n) => n.startsWith('source.'));
  if (!f) throw new Error('yt-dlp finished but no file was written');
  return path.join(dir, f);
}

export async function duration(file) {
  const out = await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  return Number(out.trim()) || 0;
}

/** Volume derived from speed: 1 dB quieter for every 0.1x faster than 1.0 (never louder). */
export const amplifyFor = (speed, dbPerTenth = 1, base = 1.5) => -Math.max(0, Math.round((speed - base) * 10 * dbPerTenth * 10) / 10);

function atempoChain(speed) {
  const parts = [];
  let s = speed;
  while (s > 2) { parts.push('atempo=2'); s /= 2; }
  while (s < 0.5) { parts.push('atempo=0.5'); s /= 0.5; }
  parts.push(`atempo=${s.toFixed(4)}`);
  return parts.join(',');
}

/** Speed + volume, encode OGG Vorbis, split into PART_SECONDS chunks. Returns [{file, duration}] */
/** 'resample' = speed + pitch together (like Roblox PlaybackSpeed, so 1/speed in-game restores the original exactly).
 *  'tempo'    = speed only, pitch kept (sounds lower when slowed in-game). */
function speedFilter(speed, mode) {
  if (mode === 'tempo') return atempoChain(speed);
  return `aresample=44100,asetrate=${Math.round(44100 * speed)},aresample=44100`;
}

export async function processAudio(input, outDir, { speed, amplifyDb, maxPartSeconds = PART_SECONDS, speedMode = 'resample', bitrate = 192 }) {
  const filters = [speedFilter(speed, speedMode), `volume=${amplifyDb}dB`].join(',');
  const pattern = path.join(outDir, 'part%02d.ogg');
  await run(FFMPEG, [
    '-y', '-i', input, '-vn', '-af', filters,
    '-c:a', 'libvorbis', '-b:a', `${[64, 96, 128, 160, 192].includes(bitrate) ? bitrate : 192}k`, '-ar', '44100', // matches the original site's output
    '-f', 'segment', '-segment_time', String(Math.min(420, Math.max(30, Number(maxPartSeconds) || PART_SECONDS))), '-reset_timestamps', '1',
    pattern,
  ]);
  const files = fs.readdirSync(outDir).filter((n) => /^part\d+\.ogg$/.test(n)).sort();
  const parts = [];
  for (const [i, n] of files.entries()) {
    const f = path.join(outDir, n);
    parts.push({ n: i + 1, file: f, duration: await duration(f) });
  }
  // drop a trailing sliver (<1s) that segmenting sometimes leaves
  if (parts.length > 1 && parts.at(-1).duration < 1) fs.rmSync(parts.pop().file);
  return parts;
}

export async function toolStatus() {
  const check = async (cmd, args) => { try { return (await run(cmd, args)).split('\n')[0].trim(); } catch { return null; } };
  return { ytdlp: await check(YTDLP, ['--version']), ffmpeg: await check(FFMPEG, ['-version']) };
}

/** Roblox rejects an upload that takes longer than ~8 min ("User not authenticated"), and it reads files at
 *  ~15 KB/s. A part bigger than ~4.5 MB is re-encoded at the highest bitrate that fits; smaller parts are untouched. */
export const MAX_UPLOAD_BYTES = 4_500_000;
export async function fitForUpload(file, durationSec) {
  const size = fs.statSync(file).size;
  if (size <= MAX_UPLOAD_BYTES) return { file, kbps: null };
  const kbps = Math.max(64, Math.floor(((MAX_UPLOAD_BYTES * 8) / Math.max(1, durationSec) / 1000) * 0.95));
  const out = file.replace(/\.ogg$/i, '') + `.up${kbps}.ogg`;
  if (!fs.existsSync(out)) await run(FFMPEG, ['-y', '-i', file, '-vn', '-c:a', 'libvorbis', '-b:a', `${kbps}k`, '-ar', '44100', out]);
  return { file: out, kbps };
}
