<p align="center">
  <img src="./assets/peakclips-readme-banner.svg" alt="Peakclips — Context-Intelligent AI Clip Studio" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-c98a3b.svg?style=flat-square" alt="License: MIT" /></a>
  <a href="requirements.txt"><img src="https://img.shields.io/badge/Python-3.11-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.11" /></a>
  <a href="dashboard/package.json"><img src="https://img.shields.io/badge/React-18-20232A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 18" /></a>
  <a href="app.py"><img src="https://img.shields.io/badge/FastAPI-Backend-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" /></a>
  <a href="https://dihkard.github.io"><img src="https://img.shields.io/badge/Author-Jozai%20(%40dihkard)-18181c?style=flat-square" alt="Engineered by Jozai (@dihkard)" /></a>
</p>

---

## Overview

**Peakclips** is a local-first, context-intelligent AI clip studio engineered by **[Jozai (@dihkard)](https://github.com/dihkard)** ([Portfolio](https://dihkard.github.io)) to turn long live streams, podcasts, and VODs into finished **9:16**, **1:1**, and **16:9** highlights — **no watermark, no subscription lock-in**.

Unlike naive silence splitters, Peakclips aligns three signal layers before cutting:
1. **Voice & Audio Energy Peaks** (`intelligence/signals.py`)
2. **Twitch & Kick Chat Velocity Explosions** (`intelligence/chat_signals.py`)
3. **Narrative Setup & Punchline Stitching** (`intelligence/context_engine.py`, `ai_router.py`)

---

## Visual Showcase

<table>
  <tr>
    <td width="50%">
      <img src="dashboard/public/screens/ribbon-1.webp" alt="Peakclips creator clip selection & tracking" width="100%" />
      <p align="center"><sub>Creator 9:16 / 1:1 / 16:9 highlight tracking & scoring</sub></p>
    </td>
    <td width="50%">
      <img src="dashboard/public/screens/app-editor.webp" alt="Peakclips Studio timeline and split monitor editor" width="100%" />
      <p align="center"><sub>Peakclips Studio dual monitor & transcript word-cut editor</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="dashboard/public/screens/app-clipcard.webp" alt="Peakclips ranked clip card and social metadata" width="100%" />
      <p align="center"><sub>Ranked highlight card with viral score & titles</sub></p>
    </td>
    <td width="50%">
      <img src="dashboard/public/screens/connect-an-agent.webp" alt="Peakclips Model Context Protocol integration" width="100%" />
      <p align="center"><sub>Built-in MCP server for Claude, ChatGPT & Cursor agents</sub></p>
    </td>
  </tr>
</table>

---

## Key Capabilities

- **Interactive Landing & 3D Video Ribbon (`Three.js` + `React`)**: Hardware-accelerated WebGL ribbon hero transitioning into a responsive creator showcase grid, paired with an interactive `9:16 | 1:1 | 16:9` signal workbench and weekly publishing queue.
- **Multimodal Signal Fusion (`intelligence/`)**: Fuses acoustic bursts, live stream chat spikes, and topic boundaries to prevent abrupt mid-sentence cuts.
- **Face-Tracked Reframing (`YOLOv8` + `MediaPipe`)**: Smoothly tracks active speakers, stacks dual speakers for podcasts, and anchors word-synced ASS subtitles along clean visual seams.
- **Multi-Provider AI Routing (`peakclips/ai/router.py`)**: Run locally with **Ollama** and `faster-whisper`, or route requests across **Gemini**, **OpenRouter**, **Groq**, **OpenAI**, and **Anthropic Claude** backed by SQLite configuration (`output/peakclips.db`).
- **Peakclips Studio (`#app`) & Publishing**: Source/program monitors, segment recutting, thumbnail generation, voice dubbing, and scheduled exports.
- **Auto Publish & Social Distribution (`peakclips/publishing/`)**: Generate 3-second opening hooks, YouTube Shorts titles and tags, platform captions, and hashtags, then publish immediately or stagger posts via smart queues across **Postiz** (`gitroomhq/postiz-app` Public API v1 / optional Docker sidecar), **Direct OAuth2** (YouTube, TikTok, Instagram, Threads, X, LinkedIn), and **Instant Channels** (Bluesky ATProto, Discord Webhooks, Telegram Bots, HMAC Webhooks).
- **Headless CLI (`cli/`) & MCP (`peakclips/mcp/server.py`, `mcp_stdio.py`)**: Run batch jobs from the terminal or connect coding agents over HTTP or stdio MCP.

---

## Architecture

```text
Peakclips/
├── app.py                   # FastAPI backend, job queue, worker scheduler & HTTP entrypoints
├── main.py                  # Video clipping & render pipeline entrypoint
├── serve.py                 # Uvicorn server launcher
├── worker.py                # Remote render worker daemon
├── front.py                 # Lightweight front-door proxy entrypoint
├── mcp_stdio.py             # Stdio transport entrypoint for MCP clients
├── quality_probe.py         # Standalone quality inspection script
├── peakclips/
│   ├── core/                # Paths, SQLite persistence, SSRF/URL guards, media tokens & logging
│   ├── storage/             # Source cache, S3 archival, restoring static handler & file hosts
│   ├── ai/                  # Provider router, Gemini, OpenRouter/local LLM, Whisper & viral copy
│   ├── video/               # MediaPipe/YOLO reframing, ASS captions, thumbnails, hooks & recutting
│   ├── publishing/          # Postiz v1 client, OAuth2 PKCE, direct APIs & scheduled delivery loop
│   ├── api/                 # Studio router split by auth, profiles, AI config, live capture & publish
│   ├── workers/             # Remote worker protocol & post-render auto-publish delivery helpers
│   └── mcp/                 # Model Context Protocol HTTP handlers & UI metadata
├── intelligence/            # Audio z-score, Twitch/Kick chat velocity & narrative context engine
├── live/                    # Live stream monitor, recorder & rolling clip detector
├── cloud/                   # Optional SaaS billing, tenant ledger, log archive & alerting
├── dashboard/               # React 18 + Vite + Tailwind + Three.js landing & Studio workspace
├── remotion/                # Shared Remotion compositions, styles & fonts
├── render-service/          # Express + Remotion server-side render worker
├── cli/                     # Headless Python CLI
└── tests/                   # Automated pytest test suite
```

---

## Docker (Self-Hosted)

```bash
git clone https://github.com/dihkard/Peakclips.git
cd Peakclips
cp .env.example .env   # optional — keys can also be saved directly in Settings UI
docker compose up -d
```

Open `http://localhost:5175/` for the web UI (`http://localhost:8000` for the FastAPI backend).

### Optional Postiz Self-Hosted Social Bridge

To launch the optional self-hosted [Postiz](https://github.com/gitroomhq/postiz-app) social publishing stack alongside Peakclips:

```bash
docker compose -f docker-compose.yml -f docker-compose.postiz.yml up -d
```

Open Postiz on `http://localhost:4007`, copy your Public API Key from **Settings -> Public API**, and paste it inside Peakclips under **Auto Publish -> Connections & Guides**. Zero extra containers are required if using Peakclips' built-in Bluesky, Discord, Telegram, Webhook, Direct OAuth2, or Upload-Post connectors.

> **Persistence & Windows Docker Notes:**
> - API keys configured in **Settings -> AI Hub** (or Quick Setup / Social Integrations) are saved directly to `./output/peakclips.db` inside the mounted volume, persisting across browser reloads and container restarts.
> - If `git clone` encounters transient Windows TLS errors on slow networks, increase the HTTP buffer or do a shallow clone:
>   `git config --global http.postBuffer 524288000` then `git clone --depth 1 https://github.com/dihkard/Peakclips.git`.

---

## Quick Start (Local Development)

### Prerequisites
- **Python 3.11+** with `ffmpeg` installed on `PATH`
- **Node.js 18+** (`npm`)

### 1. Backend (FastAPI)

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --host 127.0.0.1 --port 8000
```

### 2. Frontend (React + Vite)

```bash
cd dashboard
npm install
npm run dev -- --port 5173
```

Open `http://localhost:5173/` to explore the landing page and launch **Peakclips Studio** (`/#app`).

### 3. Verification

```bash
pytest tests/ -q
cd dashboard && npm run lint && npm run build
```

---

## License

**Peakclips** is open-source software released under the **[MIT License](LICENSE)** — `Copyright (c) 2026 Jozai (https://github.com/dihkard)`.
See [NOTICE](NOTICE) for repository licensing notes.
