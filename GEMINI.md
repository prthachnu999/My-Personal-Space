# My-Personal-Space (Studio OS V10) — Project Guide for AI Assistants

## 1. Overview & 3-Repo Architecture
**My-Personal-Space / Studio OS V10** (`prthachnu999/My-Personal-Space`) is a personal web dashboard, PWA, and media downloader suite (React + Vite + TypeScript) hosted on **GitHub Pages**. Cloud media downloads run through the shared **Railway Cloud Media Downloader** backend (paired with **GitHub Actions** for long/4K clips), so downloads work from any device without needing to run a local `.bat` server.

| Role | GitHub Repo | Local Path (Windows) | Live URL |
| :--- | :--- | :--- | :--- |
| **My-Personal-Space (this repo)** | `prthachnu999/My-Personal-Space` | `D:\MyProject\My-Personal-Space-main` | `https://prthachnu999.github.io/My-Personal-Space/` |
| **Pinora (Notes & Media Boards)** | `prthachnu999/pinora` | `D:\MyProject\pinora` | `https://prthachnu999.github.io/pinora/` |
| **Cloud Backend (Railway + Actions)** | `prthachnu999/media-cloud-downloader` (Private) | `D:\MyProject\media-cloud-downloader` | `https://media-cloud-downloader-production.up.railway.app` |

## 2. Cloud Media Downloader Integration
- **Module file:** `src/modules/downloader/DownloaderModule.tsx`
- **Base URL resolution:** Reads build-time `VITE_RAILWAY_MEDIA_API_URL` (injected from GitHub Actions Repository Variable in `.github/workflows/deploy-pages.yml`) with fallback to `localStorage` key `mps_railway_media_api_url`.
- **Endpoints used:**
  - `GET /health` — Checks Railway backend online status (`checkRailwayHealth`).
  - `POST /info` — Fetches media title, thumbnail, duration, available MP4/MP3 formats, and `recommend_actions` flag (`fetchRailwayInfo`).
  - `POST /download` (`target: "device"`) — Streams downloaded MP4/MP3 directly to the browser with progress tracking via `X-File-Size` and `X-Filename` headers (`downloadViaRailwayCloud`).
  - `POST /actions/dispatch` — Triggers or opens the `yt-download.yml` GitHub Actions workflow (`gdrive:Media_Downloads`) for long/4K downloads (`triggerGithubActionsFallback`). Uses auto-dispatch when `GH_TOKEN` is configured on Railway, or falls back cleanly to opening the workflow URL in manual mode.
- **Optional Local Companion:** `เปิด_Local_Downloader.bat` remains only as an optional offline fallback and is hidden in the UI when offline; primary downloads always run via Railway Cloud.

## 3. Environment Variables & Secrets (Names Only — NEVER Commit Values)
| Variable / Secret Name | Where It Is Set | Purpose |
| :--- | :--- | :--- |
| `VITE_RAILWAY_MEDIA_API_URL` | GitHub Actions Variables (`prthachnu999/My-Personal-Space`) | Points Studio OS V10 to the Railway Cloud Media Downloader API at build time. |
| `RCLONE_CONF` / `YT_COOKIES` / `GH_TOKEN` | Railway Variables & GitHub Secrets on `media-cloud-downloader` | Managed exclusively in the private backend repo — never stored in this frontend repo. |

## 4. Build, Deploy & Maintenance
1. **Local dev:** `npm install` then `npm run dev`.
2. **Production deploy:** Commit and push to `origin main`. `.github/workflows/deploy-pages.yml` builds with `VITE_RAILWAY_MEDIA_API_URL` and deploys `./dist` to GitHub Pages automatically.
3. **Backend updates:** Changes to `/health`, `/info`, `/download`, or `/actions/dispatch` live in `D:\MyProject\media-cloud-downloader\main.py` (auto-deployed on Railway from `main`).

## 5. Security Rules
- **NEVER** commit `.env`, `cookies.txt`, `rclone.conf`, OAuth `client_secret`, or raw tokens/PATs to Git.
- Keep all secrets exclusively in Railway Variables or GitHub Actions Secrets on the backend repo.
