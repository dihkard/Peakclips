import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import { v4 as uuidv4 } from "uuid";
import { z } from "zod";
import { initBundle } from "./bundle.js";
import { executeRender } from "./render-worker.js";

// --- Render status types ---

export type RenderStatus = "queued" | "rendering" | "done" | "error";

export interface RenderJob {
  renderId: string;
  jobId: string;
  clipIndex: number;
  status: RenderStatus;
  progress: number;
  outputUrl?: string;
  error?: string;
}

// In-memory render job map
export const renderJobs = new Map<string, RenderJob>();

// --- Request validation schema ---

export const renderRequestSchema = z.object({
  // Becomes a directory under OUTPUT_DIR: an id, never a path.
  jobId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .refine((v) => !v.includes(".."), "jobId must not contain '..'"),
  clipIndex: z.number().int().min(0),
  props: z.object({
    videoUrl: z.string(),
    durationInFrames: z.number().int().positive(),
    fps: z.number().positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    subtitles: z.any().nullable().optional(),
    hook: z.any().nullable().optional(),
    effects: z.any().nullable().optional(),
  }),
});

// --- Express app ---

const app = express();
app.use(express.json({ limit: "10mb" }));

const PORT = parseInt(process.env.PORT || "3100", 10);
const OUTPUT_DIR = process.env.OUTPUT_DIR || "/output";

// Serve video files from the shared output volume so Remotion can access them via HTTP
app.use("/output", express.static(OUTPUT_DIR));

export function resolveRenderVideoUrl(rawUrl: string, port: number): string {
  const cleanRaw = String(rawUrl || "").trim();
  if (!cleanRaw) {
    throw new Error("videoUrl is required");
  }
  let stripped = cleanRaw.split("#", 1)[0].split("?", 1)[0];
  if (stripped.includes("\\") || /%2e/i.test(stripped)) {
    throw new Error("Invalid path characters in videoUrl");
  }
  // Handle both relative /videos/<jobId>/<file> and full URLs ending in /videos/<jobId>/<file>
  let parsedPathname = stripped;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(stripped)) {
    const parsed = new URL(stripped);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported videoUrl protocol: ${parsed.protocol}`);
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "169.254.169.254" ||
      host === "metadata.google.internal" ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
    ) {
      throw new Error(`Blocked host in videoUrl: ${host}`);
    }
    parsedPathname = parsed.pathname;
  } else if (!stripped.startsWith("/")) {
    throw new Error("Relative videoUrl must start with /videos/");
  }

  const videoPathMatch = parsedPathname.match(/^\/videos\/([^/]+)\/([^/]+)$/);
  if (parsedPathname.includes("..")) {
    throw new Error("Path traversal not permitted in videoUrl");
  }
  if (parsedPathname.startsWith("/videos/") && !videoPathMatch) {
    throw new Error("Malformed /videos/ path in videoUrl");
  }
  if (videoPathMatch) {
    const [, jid, fileName] = videoPathMatch;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(jid) || !fileName || fileName === "." || fileName === "..") {
      throw new Error("Invalid /videos/ segment");
    }
    return `http://localhost:${port}/output/${jid}/${fileName}`;
  }

  return cleanRaw;
}

// Health check
app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// Submit a render job
app.post("/render", (req, res) => {
  const parsed = renderRequestSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid request body",
      details: parsed.error.issues,
    });
    return;
  }

  const { jobId, clipIndex, props } = parsed.data;
  const renderId = uuidv4();

  const job: RenderJob = {
    renderId,
    jobId,
    clipIndex,
    status: "queued",
    progress: 0,
  };

  renderJobs.set(renderId, job);

  console.log(
    `[render] Queued render ${renderId} for job=${jobId} clip=${clipIndex}`
  );

  let resolvedVideoUrl: string;
  try {
    resolvedVideoUrl = resolveRenderVideoUrl(props.videoUrl, PORT);
    if (resolvedVideoUrl !== props.videoUrl) {
      console.log(`[render] Resolved video URL: ${props.videoUrl} -> ${resolvedVideoUrl}`);
    }
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Invalid videoUrl",
    });
    return;
  }

  // Fire and forget - render runs in background
  executeRender({
    renderId,
    jobId,
    clipIndex,
    props: {
      videoUrl: resolvedVideoUrl,
      durationInFrames: props.durationInFrames,
      fps: props.fps,
      width: props.width,
      height: props.height,
      subtitles: props.subtitles ?? null,
      hook: props.hook ?? null,
      effects: props.effects ?? null,
    },
  }).catch((err) => {
    console.error(`[render] Unhandled error for ${renderId}:`, err);
    const existingJob = renderJobs.get(renderId);
    if (existingJob) {
      existingJob.status = "error";
      existingJob.error =
        err instanceof Error ? err.message : "Unknown error";
    }
  });

  res.status(202).json({ renderId, status: "queued" });
});

// Get render status
app.get("/render/:renderId", (req, res) => {
  const { renderId } = req.params;
  const job = renderJobs.get(renderId);

  if (!job) {
    res.status(404).json({ error: "Render not found" });
    return;
  }

  const response: Record<string, unknown> = {
    renderId: job.renderId,
    status: job.status,
  };

  if (job.progress !== undefined) {
    response.progress = job.progress;
  }
  if (job.outputUrl) {
    response.outputUrl = job.outputUrl;
  }
  if (job.error) {
    response.error = job.error;
  }

  res.json(response);
});

// --- Start server ---

async function main() {
  console.log("[render-service] Initializing Remotion bundle...");
  await initBundle();
  console.log("[render-service] Bundle ready.");

  app.listen(PORT, () => {
    console.log(`[render-service] Listening on port ${PORT}`);
  });
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error("[render-service] Fatal error during startup:", err);
    process.exit(1);
  });
}
