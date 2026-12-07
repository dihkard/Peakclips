import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderRequestSchema, resolveRenderVideoUrl } from "./server.js";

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
});
