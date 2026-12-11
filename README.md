# DekaStudio

Your audio pipeline for Roblox, rebuilt with **React + Tailwind** (frontend) and **Node/Express** (backend).
Local single-user instance: no Discord, no payments, no quotas, with every feature of all three plans turned on.

## Requirements
- Node.js 20+ · `ffmpeg`/`ffprobe` and `yt-dlp` on the PATH (or `FFMPEG_PATH`, `FFPROBE_PATH`, `YTDLP_PATH`).

## Install and use
```powershell
npm run install:all
npm run dev        # development: client http://localhost:5173 (proxy to the API on :5174)
npm run build      # compile the client
npm start          # production: everything at http://localhost:5174
```

## Sections
| Route | Function |
|---|---|
| `/dashboard` | Convert audio: link (YouTube/SoundCloud) or file up to 200 MB, speed presets, auto volume, batches of 5, auto upload, send to map |
| `/dashboard/history` | Jobs, live status, moderation, OGG downloads per part, Lua format, retry, send to map |
| `/dashboard/library` | Map library editor (DataStore `DekaMusic_v1_Global`, key `Library`) |
| `/dashboard/album` | Your own songs already accepted by Roblox; re-convert with the same settings |
| `/dashboard/backup` | DataStore snapshots (manual/scheduled), ordered stores, download, restore, restore from file |
| `/dashboard/account` | Personal/group accounts, default account, maps |

## Data
Everything lives in `server/data/` (`db.json`, audio, snapshots). Keys are encrypted with AES-256-GCM using
`server/data/secret.key`: **don't share that folder**.

## In-map library format (custom)
```json
{ "version": 1, "albums": { "Custom": { "cover": null } },
  "tracks": [{ "id": "…", "name": "Song", "album": "Custom", "parts": ["123"], "speed": 0.8, "cover": null }] }
```
After every change it publishes `{"type":"library_updated"}` to the Messaging Service topic `DekaMusic`.
Your in-game music system has to read this format (the original Deka format isn't public).

Analysis and plan: `docs/ANALISIS.md`, `docs/PLAN.md`.
