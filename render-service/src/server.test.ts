import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderRequestSchema, resolveRenderVideoUrl } from "./server.js";
import { resolveBrowserExecutable } from "./render-worker.js";

describe("render-service request validation & video URL resolution", () => {
  it("accepts UUID jobIds and live_* session jobIds", () => {
    const baseProps = {
      videoUrl: "/videos/live_abc123/clip_1.mp4",
      durationInFrames: 900,
      fps: 30,
      width: 1080,
      height: 1920,
    };
    const parsed = renderRequestSchema.safeParse({
      jobId: "live_abc123",
      clipIndex: 0,
      props: baseProps,
    });
    assert.equal(parsed.success, true);
  });

  it("rejects path traversal in jobId", () => {
    const parsed = renderRequestSchema.safeParse({
      jobId: "../etc",
      clipIndex: 0,
      props: { videoUrl: "/videos/abc/clip.mp4" },
    });
    assert.equal(parsed.success, false);
  });

  it("rewrites valid /videos/{job}/{file} URLs to localhost /output path", () => {
    const resolved = resolveRenderVideoUrl("/videos/live_abc123/clip_1.mp4?mt=tok", 3100);
    assert.equal(resolved, "http://localhost:3100/output/live_abc123/clip_1.mp4");
  });

  it("rejects traversal and metadata SSRF URLs in videoUrl", () => {
    for (const bad of [
      "/videos/abc/../../etc/passwd",
      "/videos/..%2fetc/passwd.mp4",
      "file:///etc/passwd",
      "http://169.254.169.254/latest/meta-data",
      "http://100.64.0.1/clip.mp4",
    ]) {
      assert.throws(() => resolveRenderVideoUrl(bad, 3100));
    }
  });

  it("resolves browserExecutable from REMOTION_BROWSER_EXECUTABLE or PUPPETEER_EXECUTABLE_PATH when present", () => {
    const tmpExe = path.join(os.tmpdir(), `fake-chrome-${Date.now()}`);
    fs.writeFileSync(tmpExe, "");
    const prevRemotion = process.env.REMOTION_BROWSER_EXECUTABLE;
    const prevPuppeteer = process.env.PUPPETEER_EXECUTABLE_PATH;
    try {
      delete process.env.REMOTION_BROWSER_EXECUTABLE;
      process.env.PUPPETEER_EXECUTABLE_PATH = tmpExe;
      assert.equal(resolveBrowserExecutable(), tmpExe);

      process.env.PUPPETEER_EXECUTABLE_PATH = path.join(os.tmpdir(), "nonexistent-browser-xyz");
      const resolvedFallback = resolveBrowserExecutable();
      assert.ok(resolvedFallback === null || fs.existsSync(resolvedFallback));
    } finally {
      if (prevRemotion === undefined) delete process.env.REMOTION_BROWSER_EXECUTABLE;
      else process.env.REMOTION_BROWSER_EXECUTABLE = prevRemotion;
      if (prevPuppeteer === undefined) delete process.env.PUPPETEER_EXECUTABLE_PATH;
      else process.env.PUPPETEER_EXECUTABLE_PATH = prevPuppeteer;
      try { fs.unlinkSync(tmpExe); } catch {}
    }
  });
});
