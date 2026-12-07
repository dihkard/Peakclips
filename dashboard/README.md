# Peakclips Studio Dashboard

React 18 + Vite frontend for the Peakclips landing pages, `#app` clipping workspace, Live Studio, and Auto Publish dashboard.

## Structure

- `src/App.jsx` — Studio workspace shell, generator workflow, editor overlay, and navigation
- `src/hooks/useJobRunner.js` — Job polling loop and pending-job recovery
- `src/components/publish/` — Modular publishing UI (`PublishStudioView.jsx`, `ConnectionsSettingsView.jsx`, `ClipStudioCard.jsx`, `PostComposerPanel.jsx`, `PublishQueuePanel.jsx`, `PublishPrimitives.jsx`, `constants.js`)
- `src/lib/` — API client, media tokens, platform metadata, and browser rendering helpers
- `src/remotion/` — Shared Remotion compositions kept in sync with `../remotion/src/`
- `seo/` & `vite-plugin-seo.js` — Static SEO landing and legal page generation at build time

## Development & Build

Set the backend and render-service proxy targets when running outside Docker:

```bash
VITE_PROXY_TARGET=http://127.0.0.1:8000 VITE_RENDER_TARGET=http://127.0.0.1:3100 npm run dev
```

Verify formatting, linting, and production bundling:

```bash
npm run lint
npm run build
```
