# Package Layout & Module Boundaries

Peakclips keeps runtime entrypoints at the repository root and organizes library code into domain packages under `peakclips/` alongside the existing `intelligence/`, `live/`, and `cloud/` packages. On the frontend, the publishing workspace and job runner logic live outside the root `App` and tab monoliths under `dashboard/src/`.

## Root Entrypoints

Seven Python scripts remain at the repository root so CLI invocations, Procfiles, Dockerfiles, and local commands keep the same targets:

- `app.py` — FastAPI application, job queue, worker lifecycle, and HTTP API surface
- `main.py` — end-to-end download, scoring, reframing, subtitle burn-in, and export pipeline
- `serve.py` — production Uvicorn wrapper and process configuration
- `worker.py` — remote render worker polling daemon
- `front.py` — optional front proxy for multi-worker deployments
- `mcp_stdio.py` — Model Context Protocol server over stdio
- `quality_probe.py` — standalone diagnostic probe for clip and audio quality checks

## Python Packages (`peakclips/`)

Library code under `peakclips/` is grouped by runtime responsibility:

| Package | Purpose | Key Modules |
| --- | --- | --- |
| `peakclips.core` | Shared root resolution, SQLite state, SSRF checks, path validation, media tokens | `paths.py`, `db.py`, `security.py`, `ssrf.py`, `media_auth.py`, `jsonfile.py`, `api_role.py`, `log_view.py` |
| `peakclips.storage` | Source video caching, R2/S3 offload, fallback static serving | `source_cache.py`, `s3.py`, `restoring_static.py`, `file_hosts.py` |
| `peakclips.ai` | LLM/VLM provider routing, transcription, translation, viral copy generation | `router.py`, `gemini.py`, `llm_backend.py`, `transcribe.py`, `translate.py`, `viral_copy.py` |
| `peakclips.video` | Framing, active-speaker detection, ASS captions, thumbnails, hooks, recutting | `reframe.py`, `burned_subtitles.py`, `subtitles.py`, `layout_picker.py`, `thumbnail.py`, `pro_mode.py`, `ffmpeg.py` |
| `peakclips.publishing` | Social configuration, Postiz Public API v1, OAuth2 PKCE, direct APIs, retry scheduler | `config.py`, `postiz.py`, `oauth.py`, `direct.py`, `accounts.py`, `publisher.py`, `platforms.py`, `metrics.py` |
| `peakclips.api` | FastAPI studio router split by concern plus compatibility shim | `auth.py`, `profiles.py`, `ai_config.py`, `live.py`, `publish.py`, `studio.py`, `studio_router.py` |
| `peakclips.workers` | Remote worker claim protocol and post-render auto-publish delivery helpers | `remote_worker.py`, `delivery.py` |
| `peakclips.mcp` | MCP HTTP server endpoints and embedded UI bridge | `server.py`, `ui.py` |

### Compatibility Shims

To keep callers and tests importing older combined modules working without circular imports:

- `peakclips.publishing.accounts` re-exports the cohesive API assembled from `config.py`, `postiz.py`, `oauth.py`, and `direct.py`.
- `peakclips.api.studio_router` re-exports the combined router assembled in `peakclips.api.studio`.

## Frontend & Render Service

- `dashboard/src/lib/` — client-side utilities (`clientCrypto.js`, `pendingJob.js`, `api.js`, `socialPlatforms.js`)
- `dashboard/src/hooks/useJobRunner.js` — job submission, polling, cancellation, and active job state
- `dashboard/src/components/publish/` — modular publishing UI (`PublishStudioView.jsx`, `ConnectionsSettingsView.jsx`, `ClipStudioCard.jsx`, `PostComposerPanel.jsx`, `PublishQueuePanel.jsx`, `PublishPrimitives.jsx`, `constants.js`) wired through `AutoPublishTab.jsx`
- `remotion/src/` & `remotion/public/fonts/` — shared Remotion compositions and bundled typography synced with `dashboard/remotion/`
- `render-service/src/` — headless Chromium/Remotion render server with `clipId` allowlist validation and path-traversal/SSRF checks around internal video URLs
