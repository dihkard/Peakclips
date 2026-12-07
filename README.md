<img alt="Peakclips. Long streams in. Short clips out. Three vertical clips fan out beside the logo: Shroud, Tarik and Kai Cenat." src=".github/assets/banner.png" width="100%">

<p align="center">
  Peakclips finds the best moments in a long stream, podcast or VOD and turns them into finished vertical, square and wide clips, right on your own machine.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-FFE500?style=flat-square&labelColor=09090d"></a>
  <img alt="Python 3.11" src="https://img.shields.io/badge/python-3.11-FFE500?style=flat-square&logo=python&logoColor=f4f1ea&labelColor=09090d">
  <img alt="Runs with Docker Compose" src="https://img.shields.io/badge/docker-compose-FFE500?style=flat-square&logo=docker&logoColor=f4f1ea&labelColor=09090d">
  <img alt="MCP server with 8 tools" src="https://img.shields.io/badge/MCP-8_tools-FFE500?style=flat-square&labelColor=09090d">
</p>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a> &nbsp;·&nbsp;
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#system-map">System map</a> &nbsp;·&nbsp;
  <a href="#agents-and-the-cli">Agents &amp; CLI</a>
</p>

<br>

<img alt="Six vertical clips Peakclips made from Twitch streams by Ninja, Shroud, Tarik, Kai Cenat and xQc, playing side by side. Each has the game on top, the streamer's webcam enlarged below, a hook title and word-timed captions." src=".github/assets/clips-reel.webp" width="100%">

<sub>Source clips from the public Twitch channels of Tarik, Shroud, xQc, Ninja and Kai Cenat, used only to show the output. All rights stay with the streamers.</sub>

## Why Peakclips

Cutting on volume or silence alone tends to split a punchline from its setup. Peakclips reads several signals at once and keeps the lead-in together with the payoff.

It also runs on your own hardware. There is no watermark, and you choose the AI: a local model through Ollama, or your own keys for a hosted one.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/how-it-works-dark.svg">
  <img alt="Four steps. Listen: reads audio energy, chat spikes and on-screen motion. Choose: scores each moment and keeps the setup with the payoff. Frame: tracks faces and reframes to 9:16, 1:1 or 16:9. Finish: adds word-timed captions and titles, then posts." src=".github/assets/how-it-works-light.svg" width="100%">
</picture>

<br>

<img alt="A 16:9 Valorant stream from Tarik with the webcam outlined in purple and the game in yellow, next to the 9:16 clip Peakclips made from it: the whole game on top and Tarik's webcam enlarged below." src=".github/assets/reframe.webp" width="100%">

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Moment detection</b><br>
      Audio peaks, speech bursts, motion and Twitch or Kick chat velocity, scored together.
    </td>
    <td width="50%" valign="top">
      <b>Reframing that follows the speaker</b><br>
      MediaPipe and YOLOv8 keep faces in frame and stack two speakers for podcasts.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Captions</b><br>
      Word-level timing from faster-whisper and 18 caption styles to start from.
    </td>
    <td valign="top">
      <b>A real editor</b><br>
      Source and program monitors, cuts from the transcript, re-render in one click.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Bring your own AI</b><br>
      Ollama or LM Studio locally, or Gemini, Groq, OpenRouter, OpenAI and Claude with your keys.
    </td>
    <td valign="top">
      <b>Publishing</b><br>
      Titles, captions and hashtags, then post through Postiz, direct OAuth, Bluesky, Discord, Telegram or a webhook.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Live mode</b><br>
      Watches Twitch, Kick, YouTube Live or an OBS feed and clips peaks while the stream is still running.
    </td>
    <td valign="top">
      <b>Agents and automation</b><br>
      An MCP server, a terminal CLI and signed webhooks for n8n or your own pipeline.
    </td>
  </tr>
</table>

<img alt="A vertical Tarik clip that switches between five caption styles, Default, Hormozi, Lime box, One word and Pill, while a list beside it highlights the active one." src=".github/assets/captions.webp" width="100%">

## The studio

Every clip opens in a full editor. Fix the cut from the transcript, swap the caption style, change the frame, and render again without starting a new job.

<img alt="The Peakclips editor playing a Tarik clip: the Twitch source and its transcript on the left, with each word lighting up as it is said, the 9:16 clip in the middle, and a cursor switching caption presets on the right before clicking re-render." src=".github/assets/studio-editor.webp" width="100%">

<img alt="The Peakclips clip list with Tarik, Shroud, xQc, Ninja and Kai Cenat clips. A cursor opens three of them in turn, each with its title, YouTube and TikTok captions and the clip's audio energy, then clicks post and a toast confirms it is queued for TikTok, YouTube Shorts and Instagram Reels." src=".github/assets/studio-clips.webp" width="100%">

## System map

One `docker compose up` starts all of it. The Studio and your agents talk to the same engine, and the AI router decides whether a prompt goes to a local model or a hosted one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/system-map-dark.svg">
  <img alt="Peakclips system map. Long videos and live streams feed the signal reader. Signals go to the clip engine, which asks the AI router (Ollama, LM Studio or your own keys) and writes clips in 9:16, 1:1 and 16:9. Clips can be scheduled through Postiz, direct OAuth, Bluesky or webhooks. The Studio web app on port 5175 and agents or the CLI talk to the engine on port 8000." src=".github/assets/system-map-light.svg" width="100%">
</picture>

## Quick start

You need Docker with Compose.

```bash
git clone https://github.com/dihkard/Peakclips.git
cd Peakclips
cp .env.example .env   # optional, keys can also be added in Settings
docker compose up -d
```

Open **http://localhost:5175**. The API runs on port 8000.

> [!TIP]
> No paid keys needed to start. Transcription runs locally with faster-whisper, and Ollama can handle the language model.

<details>
<summary><b>Run without Docker</b></summary>
<br>

Needs Python 3.11+, Node.js 18+ and `ffmpeg` on your `PATH`.

```bash
# 1. backend (port 8000)
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app:app --host 127.0.0.1 --port 8000

# 2. optional Remotion render worker (port 3100, in a second terminal)
cd render-service
npm install && npm run build
PORT=3100 OUTPUT_DIR=../output node dist/server.js

# 3. frontend (port 5173, in a third terminal)
cd dashboard
npm install
VITE_PROXY_TARGET=http://127.0.0.1:8000 VITE_RENDER_TARGET=http://127.0.0.1:3100 npm run dev -- --port 5173
```

Open http://127.0.0.1:5173 and launch the studio from `/#app`.

Run the checks with `pytest tests/ -q`, `cd dashboard && npm run lint && npm run build`, and `cd render-service && npm test && npm run build`.

</details>

<details>
<summary><b>Optional: self-hosted Postiz for publishing</b></summary>
<br>

```bash
docker compose -f docker-compose.yml -f docker-compose.postiz.yml up -d
```

Open Postiz on http://localhost:4007, copy the key from **Settings → Public API**, and paste it into Peakclips under **Auto Publish → Auto-Publish Settings**. You can skip this if you only use the built-in Bluesky, Discord, Telegram, webhook, direct OAuth or Upload-Post connectors.

</details>

<details>
<summary><b>Configuration</b></summary>
<br>

Everything works from the Settings screen. These are the variables worth knowing if you prefer `.env`:

| Variable | What it does |
| --- | --- |
| `LLM_BASE_URL`, `LLM_MODEL` | Send moment picking to any OpenAI-compatible server, such as Ollama, LM Studio or vLLM |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Hosted models, if you want them |
| `WHISPER_MODEL` | Transcription model size. `small` handles non-English audio better, `base` is faster |
| `TRANSCRIBE_BACKEND` | `whisper` by default, or `parakeet` on a GPU image |
| `FFMPEG_ENCODER` | `x264` by default, `nvenc` for NVIDIA cards, or `auto` |
| `CAPTION_OFFSET_SECONDS` | Shifts caption timing earlier or later without transcribing again |
| `POSTIZ_API_URL`, `POSTIZ_API_KEY` | Connects the optional Postiz publisher |

The full list, with comments, is in [`.env.example`](.env.example).

</details>

## Agents and the CLI

Peakclips includes an MCP server, so Claude, Cursor or any MCP client can run it for you. Its 8 tools cover the whole loop: process or upload a video, check a job, list clips, add subtitles, recut, publish and read your quota. It speaks HTTP at `/mcp` and stdio:

```bash
claude mcp add peakclips -- python mcp_stdio.py
```

Prefer the terminal? The CLI talks to the same API and has no third-party dependencies.

```bash
pip install -e ./cli
peakclips process "https://youtube.com/watch?v=..." --wait
peakclips clips <job_id>
```

Ready-made n8n workflows live in [`examples/n8n`](examples/n8n).

## Built with

FastAPI · SQLite · React · Vite · Tailwind · Three.js · Remotion · MediaPipe · YOLOv8 · faster-whisper · FFmpeg with NVENC

<details>
<summary><b>Project layout</b></summary>
<br>

```text
app.py                 FastAPI backend, job queue and API
main.py                the clipping pipeline, from download to export
peakclips/core/        paths, SQLite store, SSRF guards and media auth
peakclips/storage/     source cache, S3 archival and static fallback
peakclips/ai/          model router, transcription and AI copy
peakclips/video/       reframing, face tracking, layouts, captions and hooks
peakclips/publishing/  Postiz v1, OAuth2, direct connectors and queue worker
peakclips/api/         modular Studio, AI, Live and Auto Publish routers
peakclips/workers/     remote worker protocol and auto-publish delivery
peakclips/mcp/         MCP server for agents
intelligence/          audio, chat and context signals
live/                  live stream monitor and clipper
dashboard/             landing page and studio UI
remotion/              shared video compositions
render-service/        Remotion render worker
cli/                   headless command line
docs/architecture/     architecture notes and package boundaries
tests/                 pytest suite
```

See [docs/architecture/package-layout.md](docs/architecture/package-layout.md) for module boundaries.

</details>

## Status

Peakclips is in active development by one person, so expect things to change between versions.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

<br>

<p align="center">
  <sub>Made by <a href="https://github.com/dihkard">Jozai</a> &nbsp;·&nbsp; <a href="https://jozai.xo.je">jozai.xo.je</a></sub>
</p>
