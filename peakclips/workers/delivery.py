"""Post-render delivery and auto-publishing helper functions."""

from __future__ import annotations

import asyncio
import json
from typing import Any, Optional

import peakclips.core.db as peakclips_db


def safe_parse_auto_publish(raw: Any) -> Optional[dict]:
    """Decode an auto_publish JSON blob or pass through an existing dict."""
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None
    return None


async def auto_publish_job_finished(job_id: str, job: Any) -> None:
    """Run viral copy generation and social auto-publishing after a completed job."""
    if not isinstance(job, dict) or job.get("status") != "completed":
        return
    try:
        import peakclips.publishing.publisher as social_publisher

        owner = str(job["user_id"]) if job.get("user_id") is not None else None
        summary = await asyncio.to_thread(
            social_publisher.handle_job_auto_publish,
            job_id,
            job,
            owner_id=owner,
        )
        if summary.get("enabled"):
            peakclips_db.upsert_job_record(
                job_id,
                {"result": job.get("result")},
            )
    except Exception as exc:
        print(f"⚠️ [AutoPublish] Job {job_id} post-render hook error: {exc}")
