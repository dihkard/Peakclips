"""Thread-safe SQLite persistence layer for Peakclips local state.

Stores creator context profiles, local job intelligence history, live
streaming sessions, mid-stream generated clips, and non-credential AI routing
preferences. All cloud/SaaS billing paths remain completely separate.
"""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Iterator, List, Optional

_INIT_LOCK = threading.Lock()
_INITIALIZED_PATHS: set[str] = set()

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS creator_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    channel_handle TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT 'general',
    niche TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'auto',
    tone_style TEXT NOT NULL DEFAULT '',
    focus_rules TEXT NOT NULL DEFAULT '',
    keywords_json TEXT NOT NULL DEFAULT '[]',
    negative_rules TEXT NOT NULL DEFAULT '',
    default_min_duration INTEGER NOT NULL DEFAULT 15,
    default_max_duration INTEGER NOT NULL DEFAULT 60,
    chat_lag_seconds REAL NOT NULL DEFAULT 4.0,
    owner_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs_index (
    job_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    source_type TEXT NOT NULL DEFAULT 'video',
    status TEXT NOT NULL DEFAULT 'queued',
    creator_profile_id TEXT NOT NULL DEFAULT '',
    content_focus TEXT NOT NULL DEFAULT '',
    ai_provider TEXT NOT NULL DEFAULT '',
    ai_model TEXT NOT NULL DEFAULT '',
    duration_seconds REAL NOT NULL DEFAULT 0.0,
    clips_count INTEGER NOT NULL DEFAULT 0,
    episode_context_json TEXT NOT NULL DEFAULT '{}',
    signal_summary_json TEXT NOT NULL DEFAULT '{}',
    metadata_path TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    owner_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_index_created_at
    ON jobs_index (created_at DESC);

CREATE TABLE IF NOT EXISTS live_sessions (
    session_id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL,
    source_url TEXT NOT NULL DEFAULT '',
    ingest_url TEXT NOT NULL DEFAULT '',
    chat_source TEXT NOT NULL DEFAULT '',
    creator_profile_id TEXT NOT NULL DEFAULT '',
    content_focus TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'starting',
    auto_clip_enabled INTEGER NOT NULL DEFAULT 1,
    auto_clip_threshold REAL NOT NULL DEFAULT 0.68,
    min_clip_seconds INTEGER NOT NULL DEFAULT 20,
    max_clip_seconds INTEGER NOT NULL DEFAULT 55,
    post_peak_wait_seconds REAL NOT NULL DEFAULT 8.0,
    cooldown_seconds REAL NOT NULL DEFAULT 30.0,
    buffer_dir TEXT NOT NULL DEFAULT '',
    chat_messages_total INTEGER NOT NULL DEFAULT 0,
    chat_mps_current REAL NOT NULL DEFAULT 0.0,
    chat_explosion_peak REAL NOT NULL DEFAULT 0.0,
    clips_created INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    config_json TEXT NOT NULL DEFAULT '{}',
    owner_id TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_live_sessions_started_at
    ON live_sessions (started_at DESC);

CREATE TABLE IF NOT EXISTS live_clips (
    clip_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES live_sessions(session_id) ON DELETE CASCADE,
    job_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    trigger_type TEXT NOT NULL DEFAULT 'auto_peak',
    stream_start_sec REAL NOT NULL DEFAULT 0.0,
    stream_end_sec REAL NOT NULL DEFAULT 0.0,
    duration_sec REAL NOT NULL DEFAULT 0.0,
    overall_score REAL NOT NULL DEFAULT 0.0,
    scores_json TEXT NOT NULL DEFAULT '{}',
    clip_category TEXT NOT NULL DEFAULT '',
    why TEXT NOT NULL DEFAULT '',
    context_summary TEXT NOT NULL DEFAULT '',
    chat_reaction_summary TEXT NOT NULL DEFAULT '',
    transcript_excerpt TEXT NOT NULL DEFAULT '',
    video_path TEXT NOT NULL DEFAULT '',
    video_url TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'rendering',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_live_clips_session_created
    ON live_clips (session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS social_connections (
    id TEXT PRIMARY KEY,
    engine TEXT NOT NULL,
    platform TEXT NOT NULL,
    account_name TEXT NOT NULL DEFAULT '',
    handle TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    external_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'connected',
    credentials_json TEXT NOT NULL DEFAULT '{}',
    meta_json TEXT NOT NULL DEFAULT '{}',
    expires_at TEXT NOT NULL DEFAULT '',
    owner_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_social_connections_engine_platform
    ON social_connections (engine, platform);

CREATE TABLE IF NOT EXISTS publish_queue (
    post_id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL DEFAULT '',
    clip_index INTEGER NOT NULL DEFAULT 0,
    clip_title TEXT NOT NULL DEFAULT '',
    video_path TEXT NOT NULL DEFAULT '',
    connection_id TEXT NOT NULL DEFAULT '',
    engine TEXT NOT NULL DEFAULT 'direct',
    platform TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'now',
    scheduled_at TEXT NOT NULL DEFAULT '',
    timezone TEXT NOT NULL DEFAULT 'UTC',
    status TEXT NOT NULL DEFAULT 'queued',
    viral_copy_json TEXT NOT NULL DEFAULT '{}',
    post_url TEXT NOT NULL DEFAULT '',
    external_post_id TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '',
    owner_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    published_at TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_publish_queue_status_sched
    ON publish_queue (status, scheduled_at ASC);

CREATE INDEX IF NOT EXISTS idx_publish_queue_created
    ON publish_queue (created_at DESC);

CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    owner_id TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    expires_at REAL NOT NULL,
    created_at REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires
    ON oauth_states (expires_at);
"""


def utc_now_iso() -> str:
    """Return an ISO-8601 UTC timestamp string."""
    return datetime.now(timezone.utc).isoformat()


def default_db_path() -> str:
    """Resolve the active SQLite path from env or default workspace output dir."""
    env_path = os.environ.get("PEAKCLIPS_DB_PATH", "").strip()
    if env_path:
        return os.path.abspath(env_path)
    from peakclips.core.paths import ROOT_DIR

    return os.path.join(ROOT_DIR, "output", "peakclips.db")


def _ensure_initialized(db_path: str) -> None:
    norm_path = os.path.abspath(db_path)
    if norm_path in _INITIALIZED_PATHS and os.path.exists(norm_path):
        return
    with _INIT_LOCK:
        parent = os.path.dirname(norm_path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        conn = sqlite3.connect(norm_path, timeout=15.0)
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA synchronous=NORMAL;")
            conn.execute("PRAGMA foreign_keys=ON;")
            conn.execute("PRAGMA busy_timeout=5000;")
            conn.executescript(SCHEMA_SQL)
            for tbl in (
                "creator_profiles",
                "jobs_index",
                "live_sessions",
                "social_connections",
                "publish_queue",
            ):
                cols = {r[1] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
                if "owner_id" not in cols:
                    conn.execute(f"ALTER TABLE {tbl} ADD COLUMN owner_id TEXT NOT NULL DEFAULT ''")
            conn.commit()
        finally:
            conn.close()
        _INITIALIZED_PATHS.add(norm_path)


def reset_init_cache(db_path: Optional[str] = None) -> None:
    """Clear schema initialization cache (primarily for isolated tests)."""
    with _INIT_LOCK:
        if db_path is None:
            _INITIALIZED_PATHS.clear()
        else:
            _INITIALIZED_PATHS.discard(os.path.abspath(db_path))


@contextmanager
def get_connection(db_path: Optional[str] = None) -> Iterator[sqlite3.Connection]:
    """Yield a transactional SQLite connection configured for concurrency."""
    resolved = os.path.abspath(db_path or default_db_path())
    _ensure_initialized(resolved)
    conn = sqlite3.connect(resolved, timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=5000;")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _json_loads(raw: Optional[str], fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except Exception:
        return fallback


def _json_dumps(value: Any, fallback: Any = None) -> str:
    target = fallback if value is None else value
    return json.dumps(target, ensure_ascii=False)


_OWNED_TABLES: dict[str, str] = {
    "creator_profiles": "id",
    "jobs_index": "job_id",
    "live_sessions": "session_id",
    "social_connections": "id",
    "publish_queue": "post_id",
}


def scoped_ai_key(key: str, owner_id: Optional[str] = None) -> str:
    """Scope an ai_settings key to a tenant when ``owner_id`` is present."""
    clean = str(key or "").strip()
    if owner_id:
        return f"tenant:{str(owner_id).strip()}:{clean}"
    return clean


def set_record_owner(
    table: str,
    pk_val: str,
    owner_id: Optional[str],
    db_path: Optional[str] = None,
) -> None:
    if not owner_id or table not in _OWNED_TABLES or not pk_val:
        return
    pk_col = _OWNED_TABLES[table]
    with get_connection(db_path) as conn:
        conn.execute(
            f"UPDATE {table} SET owner_id = ? WHERE {pk_col} = ?",
            (str(owner_id), str(pk_val)),
        )


def get_record_owner(
    table: str,
    pk_val: str,
    db_path: Optional[str] = None,
) -> Optional[str]:
    if table not in _OWNED_TABLES or not pk_val:
        return None
    pk_col = _OWNED_TABLES[table]
    with get_connection(db_path) as conn:
        row = conn.execute(
            f"SELECT owner_id FROM {table} WHERE {pk_col} = ?",
            (str(pk_val),),
        ).fetchone()
    if not row:
        return None
    return str(row["owner_id"] or "")


def list_owned_ids(
    table: str,
    owner_id: str,
    db_path: Optional[str] = None,
) -> set[str]:
    if table not in _OWNED_TABLES:
        return set()
    pk_col = _OWNED_TABLES[table]
    with get_connection(db_path) as conn:
        rows = conn.execute(
            f"SELECT {pk_col} FROM {table} WHERE owner_id = ?",
            (str(owner_id),),
        ).fetchall()
    return {str(r[0]) for r in rows}


def cleanup_expired_oauth_states(db_path: Optional[str] = None) -> int:
    now = time.time()
    with get_connection(db_path) as conn:
        cur = conn.execute("DELETE FROM oauth_states WHERE expires_at < ?", (now,))
        return int(cur.rowcount or 0)


def save_oauth_state(
    state: str,
    platform: str,
    payload: Dict[str, Any],
    *,
    owner_id: str = "",
    ttl_seconds: int = 900,
    db_path: Optional[str] = None,
) -> None:
    now = time.time()
    expires = now + max(60, int(ttl_seconds))
    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM oauth_states WHERE expires_at < ?", (now,))
        conn.execute(
            """
            INSERT INTO oauth_states (state, platform, owner_id, payload_json, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(state) DO UPDATE SET
                platform = excluded.platform,
                owner_id = excluded.owner_id,
                payload_json = excluded.payload_json,
                expires_at = excluded.expires_at,
                created_at = excluded.created_at
            """,
            (
                str(state),
                str(platform),
                str(owner_id or ""),
                _json_dumps(payload, {}),
                expires,
                now,
            ),
        )


def consume_oauth_state(
    state: str,
    platform: Optional[str] = None,
    *,
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    now = time.time()
    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM oauth_states WHERE expires_at < ?", (now,))
        row = conn.execute(
            "SELECT state, platform, owner_id, payload_json, expires_at, created_at FROM oauth_states WHERE state = ?",
            (str(state or ""),),
        ).fetchone()
        if not row:
            return None
        if platform and row["platform"] != platform:
            return None
        conn.execute("DELETE FROM oauth_states WHERE state = ?", (str(state),))
    payload = _json_loads(row["payload_json"], {})
    if not isinstance(payload, dict):
        payload = {}
    payload.setdefault("platform", row["platform"])
    payload.setdefault("owner_id", row["owner_id"])
    payload.setdefault("created_at", float(row["created_at"]))
    return payload


def delete_owner_studio_data(owner_id: str, db_path: Optional[str] = None) -> None:
    """Erase all local SQLite studio rows and scoped settings owned by ``owner_id``."""
    oid = str(owner_id or "").strip()
    if not oid:
        return
    prefix = f"tenant:{oid}:%"
    with get_connection(db_path) as conn:
        for tbl in _OWNED_TABLES:
            conn.execute(f"DELETE FROM {tbl} WHERE owner_id = ?", (oid,))
        conn.execute("DELETE FROM oauth_states WHERE owner_id = ?", (oid,))
        conn.execute("DELETE FROM ai_settings WHERE key LIKE ?", (prefix,))


# ---------------------------------------------------------------------------
# Creator Profiles
# ---------------------------------------------------------------------------


def _row_to_profile(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "channel_handle": row["channel_handle"],
        "platform": row["platform"],
        "niche": row["niche"],
        "language": row["language"],
        "tone_style": row["tone_style"],
        "focus_rules": row["focus_rules"],
        "keywords": _json_loads(row["keywords_json"], []),
        "negative_rules": row["negative_rules"],
        "default_min_duration": int(row["default_min_duration"]),
        "default_max_duration": int(row["default_max_duration"]),
        "chat_lag_seconds": float(row["chat_lag_seconds"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def list_creator_profiles(
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        if owner_id is not None:
            rows = conn.execute(
                "SELECT * FROM creator_profiles WHERE owner_id = ? ORDER BY updated_at DESC, name ASC",
                (str(owner_id),),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM creator_profiles ORDER BY updated_at DESC, name ASC"
            ).fetchall()
    return [_row_to_profile(r) for r in rows]


def get_creator_profile(
    profile_id: str,
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    if not profile_id:
        return None
    with get_connection(db_path) as conn:
        if owner_id is not None:
            row = conn.execute(
                "SELECT * FROM creator_profiles WHERE id = ? AND owner_id = ?",
                (profile_id, str(owner_id)),
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT * FROM creator_profiles WHERE id = ?",
                (profile_id,),
            ).fetchone()
    return _row_to_profile(row) if row else None


def create_creator_profile(
    payload: Dict[str, Any],
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    name = str(payload.get("name", "")).strip()
    if not name:
        raise ValueError("Creator profile name is required")
    profile_id = str(payload.get("id") or f"prof_{uuid.uuid4().hex[:10]}")
    now = utc_now_iso()
    eff_owner = str(owner_id if owner_id is not None else (payload.get("owner_id") or "")).strip()
    keywords = payload.get("keywords") or []
    if isinstance(keywords, str):
        keywords = [k.strip() for k in keywords.split(",") if k.strip()]
    min_dur = max(5, int(payload.get("default_min_duration", 15)))
    max_dur = max(min_dur, int(payload.get("default_max_duration", 60)))
    chat_lag = max(0.0, min(30.0, float(payload.get("chat_lag_seconds", 4.0))))

    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO creator_profiles (
                id, name, channel_handle, platform, niche, language,
                tone_style, focus_rules, keywords_json, negative_rules,
                default_min_duration, default_max_duration, chat_lag_seconds,
                owner_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                profile_id,
                name,
                str(payload.get("channel_handle", "")).strip(),
                str(payload.get("platform", "general")).strip() or "general",
                str(payload.get("niche", "")).strip(),
                str(payload.get("language", "auto")).strip() or "auto",
                str(payload.get("tone_style", "")).strip(),
                str(payload.get("focus_rules", "")).strip(),
                _json_dumps(keywords, []),
                str(payload.get("negative_rules", "")).strip(),
                min_dur,
                max_dur,
                chat_lag,
                eff_owner,
                now,
                now,
            ),
        )
    return get_creator_profile(profile_id, db_path=db_path)  # type: ignore[return-value]


def update_creator_profile(
    profile_id: str,
    updates: Dict[str, Any],
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    existing = get_creator_profile(profile_id, db_path=db_path, owner_id=owner_id)
    if not existing:
        return None
    merged = {**existing, **updates}
    name = str(merged.get("name", "")).strip()
    if not name:
        raise ValueError("Creator profile name cannot be empty")
    keywords = merged.get("keywords") or []
    if isinstance(keywords, str):
        keywords = [k.strip() for k in keywords.split(",") if k.strip()]
    min_dur = max(5, int(merged.get("default_min_duration", 15)))
    max_dur = max(min_dur, int(merged.get("default_max_duration", 60)))
    chat_lag = max(0.0, min(30.0, float(merged.get("chat_lag_seconds", 4.0))))

    with get_connection(db_path) as conn:
        if owner_id is not None:
            conn.execute(
                """
                UPDATE creator_profiles
                SET name = ?, channel_handle = ?, platform = ?, niche = ?,
                    language = ?, tone_style = ?, focus_rules = ?,
                    keywords_json = ?, negative_rules = ?,
                    default_min_duration = ?, default_max_duration = ?,
                    chat_lag_seconds = ?, updated_at = ?
                WHERE id = ? AND owner_id = ?
                """,
                (
                    name,
                    str(merged.get("channel_handle", "")).strip(),
                    str(merged.get("platform", "general")).strip() or "general",
                    str(merged.get("niche", "")).strip(),
                    str(merged.get("language", "auto")).strip() or "auto",
                    str(merged.get("tone_style", "")).strip(),
                    str(merged.get("focus_rules", "")).strip(),
                    _json_dumps(keywords, []),
                    str(merged.get("negative_rules", "")).strip(),
                    min_dur,
                    max_dur,
                    chat_lag,
                    utc_now_iso(),
                    profile_id,
                    str(owner_id),
                ),
            )
        else:
            conn.execute(
                """
                UPDATE creator_profiles
                SET name = ?, channel_handle = ?, platform = ?, niche = ?,
                    language = ?, tone_style = ?, focus_rules = ?,
                    keywords_json = ?, negative_rules = ?,
                    default_min_duration = ?, default_max_duration = ?,
                    chat_lag_seconds = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    name,
                    str(merged.get("channel_handle", "")).strip(),
                    str(merged.get("platform", "general")).strip() or "general",
                    str(merged.get("niche", "")).strip(),
                    str(merged.get("language", "auto")).strip() or "auto",
                    str(merged.get("tone_style", "")).strip(),
                    str(merged.get("focus_rules", "")).strip(),
                    _json_dumps(keywords, []),
                    str(merged.get("negative_rules", "")).strip(),
                    min_dur,
                    max_dur,
                    chat_lag,
                    utc_now_iso(),
                    profile_id,
                ),
            )
    return get_creator_profile(profile_id, db_path=db_path, owner_id=owner_id)


def delete_creator_profile(
    profile_id: str,
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> bool:
    with get_connection(db_path) as conn:
        if owner_id is not None:
            cur = conn.execute(
                "DELETE FROM creator_profiles WHERE id = ? AND owner_id = ?",
                (profile_id, str(owner_id)),
            )
        else:
            cur = conn.execute("DELETE FROM creator_profiles WHERE id = ?", (profile_id,))
        return cur.rowcount > 0


# ---------------------------------------------------------------------------
# Jobs Index (Local History & Intelligence Reports)
# ---------------------------------------------------------------------------


def _row_to_job(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "job_id": row["job_id"],
        "title": row["title"],
        "source_url": row["source_url"],
        "source_type": row["source_type"],
        "status": row["status"],
        "creator_profile_id": row["creator_profile_id"],
        "content_focus": row["content_focus"],
        "ai_provider": row["ai_provider"],
        "ai_model": row["ai_model"],
        "duration_seconds": float(row["duration_seconds"]),
        "clips_count": int(row["clips_count"]),
        "episode_context": _json_loads(row["episode_context_json"], {}),
        "signal_summary": _json_loads(row["signal_summary_json"], {}),
        "metadata_path": row["metadata_path"],
        "thumbnail_url": row["thumbnail_url"],
        "error": row["error"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def upsert_job_record(
    job_id: str,
    fields: Dict[str, Any],
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    if not job_id:
        raise ValueError("job_id is required")
    existing = get_job_record(job_id, db_path=db_path)
    now = utc_now_iso()
    eff_owner = str(
        owner_id
        if owner_id is not None
        else (fields.get("owner_id") or ((existing or {}).get("owner_id") if isinstance(existing, dict) else "") or "")
    ).strip()
    base = existing or {
        "job_id": job_id,
        "title": "",
        "source_url": "",
        "source_type": "video",
        "status": "queued",
        "creator_profile_id": "",
        "content_focus": "",
        "ai_provider": "",
        "ai_model": "",
        "duration_seconds": 0.0,
        "clips_count": 0,
        "episode_context": {},
        "signal_summary": {},
        "metadata_path": "",
        "thumbnail_url": "",
        "error": "",
        "created_at": now,
    }
    merged = {**base, **fields}
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO jobs_index (
                job_id, title, source_url, source_type, status,
                creator_profile_id, content_focus, ai_provider, ai_model,
                duration_seconds, clips_count, episode_context_json,
                signal_summary_json, metadata_path, thumbnail_url, error,
                owner_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(job_id) DO UPDATE SET
                title = excluded.title,
                source_url = excluded.source_url,
                source_type = excluded.source_type,
                status = excluded.status,
                creator_profile_id = excluded.creator_profile_id,
                content_focus = excluded.content_focus,
                ai_provider = excluded.ai_provider,
                ai_model = excluded.ai_model,
                duration_seconds = excluded.duration_seconds,
                clips_count = excluded.clips_count,
                episode_context_json = excluded.episode_context_json,
                signal_summary_json = excluded.signal_summary_json,
                metadata_path = excluded.metadata_path,
                thumbnail_url = excluded.thumbnail_url,
                error = excluded.error,
                owner_id = CASE WHEN excluded.owner_id != '' THEN excluded.owner_id ELSE jobs_index.owner_id END,
                updated_at = excluded.updated_at
            """,
            (
                job_id,
                str(merged.get("title", "")),
                str(merged.get("source_url", "")),
                str(merged.get("source_type", "video")),
                str(merged.get("status", "queued")),
                str(merged.get("creator_profile_id", "")),
                str(merged.get("content_focus", "")),
                str(merged.get("ai_provider", "")),
                str(merged.get("ai_model", "")),
                float(merged.get("duration_seconds", 0.0) or 0.0),
                int(merged.get("clips_count", 0) or 0),
                _json_dumps(merged.get("episode_context"), {}),
                _json_dumps(merged.get("signal_summary"), {}),
                str(merged.get("metadata_path", "")),
                str(merged.get("thumbnail_url", "")),
                str(merged.get("error", "")),
                eff_owner,
                str(merged.get("created_at") or now),
                now,
            ),
        )
    return get_job_record(job_id, db_path=db_path)  # type: ignore[return-value]


def get_job_record(
    job_id: str,
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        if owner_id is not None:
            row = conn.execute(
                "SELECT * FROM jobs_index WHERE job_id = ? AND owner_id = ?",
                (job_id, str(owner_id)),
            ).fetchone()
        else:
            row = conn.execute("SELECT * FROM jobs_index WHERE job_id = ?", (job_id,)).fetchone()
    return _row_to_job(row) if row else None


def list_job_records(
    limit: int = 50,
    status: Optional[str] = None,
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    limit = max(1, min(200, int(limit)))
    clauses = []
    params: List[Any] = []
    if status:
        clauses.append("status = ?")
        params.append(status)
    if owner_id is not None:
        clauses.append("owner_id = ?")
        params.append(str(owner_id))
    where_sql = f"WHERE {' AND '.join(clauses)} " if clauses else ""
    params.append(limit)
    with get_connection(db_path) as conn:
        rows = conn.execute(
            f"SELECT * FROM jobs_index {where_sql}ORDER BY created_at DESC LIMIT ?",
            tuple(params),
        ).fetchall()
    return [_row_to_job(r) for r in rows]


def delete_job_record(
    job_id: str,
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> bool:
    with get_connection(db_path) as conn:
        if owner_id is not None:
            cur = conn.execute(
                "DELETE FROM jobs_index WHERE job_id = ? AND owner_id = ?",
                (job_id, str(owner_id)),
            )
        else:
            cur = conn.execute("DELETE FROM jobs_index WHERE job_id = ?", (job_id,))
        return cur.rowcount > 0


# ---------------------------------------------------------------------------
# Live Sessions & Live Clips
# ---------------------------------------------------------------------------


def _row_to_live_session(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "session_id": row["session_id"],
        "title": row["title"],
        "platform": row["platform"],
        "source_url": row["source_url"],
        "ingest_url": row["ingest_url"],
        "chat_source": row["chat_source"],
        "creator_profile_id": row["creator_profile_id"],
        "content_focus": row["content_focus"],
        "status": row["status"],
        "auto_clip_enabled": bool(row["auto_clip_enabled"]),
        "auto_clip_threshold": float(row["auto_clip_threshold"]),
        "min_clip_seconds": int(row["min_clip_seconds"]),
        "max_clip_seconds": int(row["max_clip_seconds"]),
        "post_peak_wait_seconds": float(row["post_peak_wait_seconds"]),
        "cooldown_seconds": float(row["cooldown_seconds"]),
        "buffer_dir": row["buffer_dir"],
        "chat_messages_total": int(row["chat_messages_total"]),
        "chat_mps_current": float(row["chat_mps_current"]),
        "chat_explosion_peak": float(row["chat_explosion_peak"]),
        "clips_created": int(row["clips_created"]),
        "last_error": row["last_error"],
        "config": _json_loads(row["config_json"], {}),
        "started_at": row["started_at"],
        "ended_at": row["ended_at"],
        "updated_at": row["updated_at"],
    }


def _row_to_live_clip(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "clip_id": row["clip_id"],
        "session_id": row["session_id"],
        "job_id": row["job_id"],
        "title": row["title"],
        "trigger_type": row["trigger_type"],
        "stream_start_sec": float(row["stream_start_sec"]),
        "stream_end_sec": float(row["stream_end_sec"]),
        "duration_sec": float(row["duration_sec"]),
        "overall_score": float(row["overall_score"]),
        "scores": _json_loads(row["scores_json"], {}),
        "clip_category": row["clip_category"],
        "why": row["why"],
        "context_summary": row["context_summary"],
        "chat_reaction_summary": row["chat_reaction_summary"],
        "transcript_excerpt": row["transcript_excerpt"],
        "video_path": row["video_path"],
        "video_url": row["video_url"],
        "thumbnail_url": row["thumbnail_url"],
        "status": row["status"],
        "created_at": row["created_at"],
    }


def create_live_session(
    payload: Dict[str, Any],
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    session_id = str(payload.get("session_id") or f"live_{uuid.uuid4().hex[:10]}")
    now = utc_now_iso()
    eff_owner = str(owner_id if owner_id is not None else (payload.get("owner_id") or "")).strip()
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO live_sessions (
                session_id, title, platform, source_url, ingest_url, chat_source,
                creator_profile_id, content_focus, status, auto_clip_enabled,
                auto_clip_threshold, min_clip_seconds, max_clip_seconds,
                post_peak_wait_seconds, cooldown_seconds, buffer_dir,
                chat_messages_total, chat_mps_current, chat_explosion_peak,
                clips_created, last_error, config_json, owner_id, started_at, ended_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                str(payload.get("title", "")).strip() or f"Live Session {session_id[-6:]}",
                str(payload.get("platform", "hls")).strip(),
                str(payload.get("source_url", "")).strip(),
                str(payload.get("ingest_url", "")).strip(),
                str(payload.get("chat_source", "")).strip(),
                str(payload.get("creator_profile_id", "")).strip(),
                str(payload.get("content_focus", "")).strip(),
                str(payload.get("status", "starting")),
                1 if payload.get("auto_clip_enabled", True) else 0,
                float(payload.get("auto_clip_threshold", 0.68)),
                int(payload.get("min_clip_seconds", 20)),
                int(payload.get("max_clip_seconds", 55)),
                float(payload.get("post_peak_wait_seconds", 8.0)),
                float(payload.get("cooldown_seconds", 30.0)),
                str(payload.get("buffer_dir", "")),
                int(payload.get("chat_messages_total", 0)),
                float(payload.get("chat_mps_current", 0.0)),
                float(payload.get("chat_explosion_peak", 0.0)),
                int(payload.get("clips_created", 0)),
                str(payload.get("last_error", "")),
                _json_dumps(payload.get("config"), {}),
                eff_owner,
                now,
                "",
                now,
            ),
        )
    return get_live_session(session_id, db_path=db_path)  # type: ignore[return-value]


def update_live_session(
    session_id: str,
    updates: Dict[str, Any],
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    existing = get_live_session(session_id, db_path=db_path, owner_id=owner_id)
    if not existing:
        return None
    merged = {**existing, **updates}
    with get_connection(db_path) as conn:
        conn.execute(
            """
            UPDATE live_sessions
            SET title = ?, status = ?, ingest_url = ?, chat_source = ?,
                auto_clip_enabled = ?, auto_clip_threshold = ?,
                buffer_dir = ?, chat_messages_total = ?, chat_mps_current = ?,
                chat_explosion_peak = ?, clips_created = ?, last_error = ?,
                config_json = ?, ended_at = ?, updated_at = ?
            WHERE session_id = ?
            """,
            (
                str(merged.get("title", "")),
                str(merged.get("status", "live")),
                str(merged.get("ingest_url", "")),
                str(merged.get("chat_source", "")),
                1 if merged.get("auto_clip_enabled", True) else 0,
                float(merged.get("auto_clip_threshold", 0.68)),
                str(merged.get("buffer_dir", "")),
                int(merged.get("chat_messages_total", 0)),
                float(merged.get("chat_mps_current", 0.0)),
                float(merged.get("chat_explosion_peak", 0.0)),
                int(merged.get("clips_created", 0)),
                str(merged.get("last_error", "")),
                _json_dumps(merged.get("config"), {}),
                str(merged.get("ended_at", "")),
                utc_now_iso(),
                session_id,
            ),
        )
    return get_live_session(session_id, db_path=db_path)


def get_live_session(
    session_id: str,
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        if owner_id is not None:
            row = conn.execute(
                "SELECT * FROM live_sessions WHERE session_id = ? AND owner_id = ?",
                (session_id, str(owner_id)),
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT * FROM live_sessions WHERE session_id = ?",
                (session_id,),
            ).fetchone()
    return _row_to_live_session(row) if row else None


def list_live_sessions(
    limit: int = 30,
    db_path: Optional[str] = None,
    *,
    owner_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    limit = max(1, min(100, int(limit)))
    with get_connection(db_path) as conn:
        if owner_id is not None:
            rows = conn.execute(
                "SELECT * FROM live_sessions WHERE owner_id = ? ORDER BY started_at DESC LIMIT ?",
                (str(owner_id), limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM live_sessions ORDER BY started_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
    return [_row_to_live_session(r) for r in rows]


def create_live_clip(payload: Dict[str, Any], db_path: Optional[str] = None) -> Dict[str, Any]:
    clip_id = str(payload.get("clip_id") or f"lclip_{uuid.uuid4().hex[:10]}")
    now = utc_now_iso()
    start_sec = float(payload.get("stream_start_sec", 0.0))
    end_sec = float(payload.get("stream_end_sec", 0.0))
    duration_sec = float(payload.get("duration_sec", max(0.0, end_sec - start_sec)))

    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO live_clips (
                clip_id, session_id, job_id, title, trigger_type,
                stream_start_sec, stream_end_sec, duration_sec, overall_score,
                scores_json, clip_category, why, context_summary,
                chat_reaction_summary, transcript_excerpt, video_path,
                video_url, thumbnail_url, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                clip_id,
                str(payload["session_id"]),
                str(payload.get("job_id", "")),
                str(payload.get("title", "")),
                str(payload.get("trigger_type", "auto_peak")),
                start_sec,
                end_sec,
                duration_sec,
                float(payload.get("overall_score", 0.0)),
                _json_dumps(payload.get("scores"), {}),
                str(payload.get("clip_category", "")),
                str(payload.get("why", "")),
                str(payload.get("context_summary", "")),
                str(payload.get("chat_reaction_summary", "")),
                str(payload.get("transcript_excerpt", "")),
                str(payload.get("video_path", "")),
                str(payload.get("video_url", "")),
                str(payload.get("thumbnail_url", "")),
                str(payload.get("status", "rendering")),
                now,
            ),
        )
        conn.execute(
            """
            UPDATE live_sessions
            SET clips_created = (SELECT COUNT(*) FROM live_clips WHERE session_id = ?),
                updated_at = ?
            WHERE session_id = ?
            """,
            (payload["session_id"], now, payload["session_id"]),
        )
    return get_live_clip(clip_id, db_path=db_path)  # type: ignore[return-value]


def update_live_clip(
    clip_id: str,
    updates: Dict[str, Any],
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    existing = get_live_clip(clip_id, db_path=db_path)
    if not existing:
        return None
    merged = {**existing, **updates}
    with get_connection(db_path) as conn:
        conn.execute(
            """
            UPDATE live_clips
            SET job_id = ?, title = ?, overall_score = ?, scores_json = ?,
                clip_category = ?, why = ?, context_summary = ?,
                chat_reaction_summary = ?, transcript_excerpt = ?,
                video_path = ?, video_url = ?, thumbnail_url = ?, status = ?
            WHERE clip_id = ?
            """,
            (
                str(merged.get("job_id", "")),
                str(merged.get("title", "")),
                float(merged.get("overall_score", 0.0)),
                _json_dumps(merged.get("scores"), {}),
                str(merged.get("clip_category", "")),
                str(merged.get("why", "")),
                str(merged.get("context_summary", "")),
                str(merged.get("chat_reaction_summary", "")),
                str(merged.get("transcript_excerpt", "")),
                str(merged.get("video_path", "")),
                str(merged.get("video_url", "")),
                str(merged.get("thumbnail_url", "")),
                str(merged.get("status", "ready")),
                clip_id,
            ),
        )
    return get_live_clip(clip_id, db_path=db_path)


def get_live_clip(clip_id: str, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM live_clips WHERE clip_id = ?", (clip_id,)).fetchone()
    return _row_to_live_clip(row) if row else None


def list_live_clips(session_id: str, db_path: Optional[str] = None) -> List[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM live_clips WHERE session_id = ? ORDER BY created_at DESC",
            (session_id,),
        ).fetchall()
    return [_row_to_live_clip(r) for r in rows]


# ---------------------------------------------------------------------------
# AI Settings (Key-Value JSON)
# ---------------------------------------------------------------------------


def set_ai_setting(key: str, value: Any, db_path: Optional[str] = None) -> None:
    if not key:
        raise ValueError("Setting key is required")
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO ai_settings (key, value_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                value_json = excluded.value_json,
                updated_at = excluded.updated_at
            """,
            (key, _json_dumps(value, None), utc_now_iso()),
        )


def get_ai_setting(key: str, default: Any = None, db_path: Optional[str] = None) -> Any:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT value_json FROM ai_settings WHERE key = ?",
            (key,),
        ).fetchone()
    if not row:
        return default
    return _json_loads(row["value_json"], default)


def get_all_ai_settings(db_path: Optional[str] = None) -> Dict[str, Any]:
    with get_connection(db_path) as conn:
        rows = conn.execute("SELECT key, value_json FROM ai_settings").fetchall()
    return {row["key"]: _json_loads(row["value_json"], None) for row in rows}


# ---------------------------------------------------------------------------
# Social Connections & Auto-Publish Queue
# ---------------------------------------------------------------------------


def _row_to_social_connection(row: sqlite3.Row, *, include_secrets: bool = False) -> Dict[str, Any]:
    item = {
        "id": row["id"],
        "engine": row["engine"],
        "platform": row["platform"],
        "account_name": row["account_name"],
        "handle": row["handle"],
        "avatar_url": row["avatar_url"],
        "external_id": row["external_id"],
        "status": row["status"],
        "meta": _json_loads(row["meta_json"], {}),
        "expires_at": row["expires_at"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    if include_secrets:
        item["credentials"] = _json_loads(row["credentials_json"], {})
    return item


def upsert_social_connection(
    payload: Dict[str, Any],
    *,
    connection_id: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    now = utc_now_iso()
    cid = (connection_id or payload.get("id") or f"conn_{uuid.uuid4().hex[:12]}").strip()
    existing = get_social_connection(cid, include_secrets=True, db_path=db_path)
    creds = payload.get("credentials")
    if creds is None and existing:
        creds = existing.get("credentials") or {}
    meta = payload.get("meta")
    if meta is None and existing:
        meta = existing.get("meta") or {}

    created_at = existing["created_at"] if existing else now
    engine = str(payload.get("engine") or (existing["engine"] if existing else "direct")).strip().lower()
    platform = str(payload.get("platform") or (existing["platform"] if existing else "")).strip().lower()
    account_name = str(payload.get("account_name") if payload.get("account_name") is not None else (existing["account_name"] if existing else ""))
    handle = str(payload.get("handle") if payload.get("handle") is not None else (existing["handle"] if existing else ""))
    avatar_url = str(payload.get("avatar_url") if payload.get("avatar_url") is not None else (existing["avatar_url"] if existing else ""))
    external_id = str(payload.get("external_id") if payload.get("external_id") is not None else (existing["external_id"] if existing else ""))
    status = str(payload.get("status") or (existing["status"] if existing else "connected")).strip().lower()
    expires_at = str(payload.get("expires_at") if payload.get("expires_at") is not None else (existing["expires_at"] if existing else ""))

    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO social_connections (
                id, engine, platform, account_name, handle, avatar_url,
                external_id, status, credentials_json, meta_json, expires_at,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                engine = excluded.engine,
                platform = excluded.platform,
                account_name = excluded.account_name,
                handle = excluded.handle,
                avatar_url = excluded.avatar_url,
                external_id = excluded.external_id,
                status = excluded.status,
                credentials_json = excluded.credentials_json,
                meta_json = excluded.meta_json,
                expires_at = excluded.expires_at,
                updated_at = excluded.updated_at
            """,
            (
                cid, engine, platform, account_name, handle, avatar_url,
                external_id, status, _json_dumps(creds, {}), _json_dumps(meta, {}),
                expires_at, created_at, now,
            ),
        )
    return get_social_connection(cid, include_secrets=False, db_path=db_path) or {}


def get_social_connection(
    connection_id: str,
    *,
    include_secrets: bool = False,
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM social_connections WHERE id = ?",
            (connection_id,),
        ).fetchone()
    return _row_to_social_connection(row, include_secrets=include_secrets) if row else None


def list_social_connections(
    *,
    engine: Optional[str] = None,
    platform: Optional[str] = None,
    include_secrets: bool = False,
    db_path: Optional[str] = None,
) -> List[Dict[str, Any]]:
    clauses: List[str] = []
    params: List[Any] = []
    if engine:
        clauses.append("engine = ?")
        params.append(engine.strip().lower())
    if platform:
        clauses.append("platform = ?")
        params.append(platform.strip().lower())
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    with get_connection(db_path) as conn:
        rows = conn.execute(
            f"SELECT * FROM social_connections {where} ORDER BY updated_at DESC",
            tuple(params),
        ).fetchall()
    return [_row_to_social_connection(r, include_secrets=include_secrets) for r in rows]


def delete_social_connection(connection_id: str, db_path: Optional[str] = None) -> bool:
    with get_connection(db_path) as conn:
        cur = conn.execute("DELETE FROM social_connections WHERE id = ?", (connection_id,))
        return cur.rowcount > 0


def _parse_iso_utc(raw: Optional[str]) -> Optional[datetime]:
    val = str(raw or "").strip()
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _row_to_publish_post(row: sqlite3.Row) -> Dict[str, Any]:
    vc = _json_loads(row["viral_copy_json"], {})
    if not isinstance(vc, dict):
        vc = {}
    meta = vc.get("meta") if isinstance(vc.get("meta"), dict) else {}
    if row["post_url"] and not meta.get("post_url"):
        meta = {**meta, "post_url": row["post_url"]}
    vp = row["video_path"] or ""
    return {
        "id": row["post_id"],
        "post_id": row["post_id"],
        "job_id": row["job_id"],
        "clip_index": row["clip_index"],
        "clip_title": row["clip_title"],
        "title": row["clip_title"],
        "clip_filename": vc.get("clip_filename") or (os.path.basename(vp) if vp else ""),
        "clip_path": vp,
        "video_path": vp,
        "clip_url": vc.get("clip_url") or "",
        "connection_id": row["connection_id"],
        "engine": row["engine"],
        "platform": row["platform"],
        "mode": row["mode"],
        "scheduled_at": row["scheduled_at"],
        "timezone": row["timezone"],
        "status": row["status"],
        "caption": vc.get("caption") or "",
        "tags": vc.get("tags") or [],
        "hook_text": vc.get("hook_text") or "",
        "viral_copy": vc,
        "meta": meta,
        "post_url": row["post_url"],
        "remote_post_id": row["external_post_id"],
        "external_post_id": row["external_post_id"],
        "attempts": row["attempts"],
        "last_error": row["error"],
        "error": row["error"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "published_at": row["published_at"],
    }


def _build_viral_copy_blob(payload: Dict[str, Any], existing_vc: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    vc = dict(existing_vc or {})
    if isinstance(payload.get("viral_copy"), dict):
        vc.update(payload["viral_copy"])
    for key in ("caption", "tags", "hook_text", "clip_filename", "clip_url", "meta"):
        if key in payload and payload[key] is not None:
            vc[key] = payload[key]
    return vc


def enqueue_publish_post(
    payload: Dict[str, Any],
    *,
    post_id: Optional[str] = None,
    db_path: Optional[str] = None,
) -> Dict[str, Any]:
    now = utc_now_iso()
    pid = (post_id or payload.get("id") or payload.get("post_id") or f"pub_{uuid.uuid4().hex[:12]}").strip()
    sched = payload.get("scheduled_at")
    scheduled_at = str(sched) if sched else ""
    clip_title = str(payload.get("title") if payload.get("title") is not None else (payload.get("clip_title") or ""))
    video_path = str(payload.get("clip_path") if payload.get("clip_path") is not None else (payload.get("video_path") or ""))
    meta_dict = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
    mode = str(payload.get("mode") or meta_dict.get("mode") or "now")
    vc = _build_viral_copy_blob(payload)
    post_url = str(payload.get("post_url") or meta_dict.get("post_url") or "")
    ext_id = str(payload.get("remote_post_id") or payload.get("external_post_id") or "")
    err = str(payload.get("last_error") or payload.get("error") or "")

    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO publish_queue (
                post_id, job_id, clip_index, clip_title, video_path,
                connection_id, engine, platform, mode, scheduled_at,
                timezone, status, viral_copy_json, post_url, external_post_id,
                attempts, error, created_at, updated_at, published_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                pid,
                str(payload.get("job_id") or ""),
                int(payload.get("clip_index") or 0),
                clip_title,
                video_path,
                str(payload.get("connection_id") or ""),
                str(payload.get("engine") or "direct"),
                str(payload.get("platform") or ""),
                mode,
                scheduled_at,
                str(payload.get("timezone") or "UTC"),
                str(payload.get("status") or "queued"),
                _json_dumps(vc, {}),
                post_url,
                ext_id,
                int(payload.get("attempts") or 0),
                err,
                now,
                now,
                str(payload.get("published_at") or ""),
            ),
        )
    return get_publish_post(pid, db_path=db_path) or {}


def get_publish_post(post_id: str, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM publish_queue WHERE post_id = ?", (post_id,)).fetchone()
    return _row_to_publish_post(row) if row else None


def update_publish_post(
    post_id: str,
    updates: Dict[str, Any],
    db_path: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    existing = get_publish_post(post_id, db_path=db_path)
    if not existing:
        return None
    merged = {**existing, **updates}
    clip_title = str(
        updates["title"]
        if "title" in updates
        else merged.get("clip_title") or merged.get("title") or ""
    )
    meta_val = updates.get("meta") if isinstance(updates.get("meta"), dict) else merged.get("meta")
    post_url = str(
        updates.get("post_url")
        if "post_url" in updates
        else (meta_val.get("post_url") if isinstance(meta_val, dict) and meta_val.get("post_url") else merged.get("post_url") or "")
    )
    ext_id = str(
        updates["remote_post_id"]
        if "remote_post_id" in updates
        else (updates["external_post_id"] if "external_post_id" in updates else merged.get("external_post_id") or "")
    )
    err = str(
        updates["last_error"]
        if "last_error" in updates
        else (updates["error"] if "error" in updates else merged.get("error") or "")
    )
    sched = updates["scheduled_at"] if "scheduled_at" in updates else merged.get("scheduled_at")
    vc = _build_viral_copy_blob(updates, existing.get("viral_copy") if isinstance(existing.get("viral_copy"), dict) else {})
    with get_connection(db_path) as conn:
        conn.execute(
            """
            UPDATE publish_queue
            SET clip_title = ?, scheduled_at = ?, timezone = ?, status = ?,
                viral_copy_json = ?, post_url = ?, external_post_id = ?,
                attempts = ?, error = ?, updated_at = ?, published_at = ?
            WHERE post_id = ?
            """,
            (
                clip_title,
                str(sched) if sched else "",
                str(merged.get("timezone") or "UTC"),
                str(merged.get("status") or "queued"),
                _json_dumps(vc, {}),
                post_url,
                ext_id,
                int(merged.get("attempts") or 0),
                err,
                utc_now_iso(),
                str(merged.get("published_at") or ""),
                post_id,
            ),
        )
    return get_publish_post(post_id, db_path=db_path)


def list_publish_posts(
    *,
    status: Optional[str] = None,
    job_id: Optional[str] = None,
    limit: int = 100,
    db_path: Optional[str] = None,
) -> List[Dict[str, Any]]:
    clauses: List[str] = []
    params: List[Any] = []
    if status:
        clauses.append("status = ?")
        params.append(status.strip().lower())
    if job_id:
        clauses.append("job_id = ?")
        params.append(job_id.strip())
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    params.append(max(1, min(int(limit), 500)))
    with get_connection(db_path) as conn:
        rows = conn.execute(
            f"SELECT * FROM publish_queue {where} ORDER BY created_at DESC LIMIT ?",
            tuple(params),
        ).fetchall()
    return [_row_to_publish_post(r) for r in rows]


def list_due_publish_posts(now_iso: Optional[str] = None, *, limit: int = 20, db_path: Optional[str] = None) -> List[Dict[str, Any]]:
    cutoff_dt = _parse_iso_utc(now_iso) or datetime.now(timezone.utc)
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT * FROM publish_queue
            WHERE status IN ('queued', 'scheduled') AND mode != 'draft'
            ORDER BY scheduled_at ASC, created_at ASC
            """
        ).fetchall()
    due: List[Dict[str, Any]] = []
    for row in rows:
        item = _row_to_publish_post(row)
        sched_dt = _parse_iso_utc(item.get("scheduled_at"))
        if sched_dt is None or sched_dt <= cutoff_dt:
            due.append(item)
            if len(due) >= max(1, min(int(limit), 100)):
                break
    return due


def delete_publish_post(post_id: str, db_path: Optional[str] = None) -> bool:
    with get_connection(db_path) as conn:
        cur = conn.execute("DELETE FROM publish_queue WHERE post_id = ?", (post_id,))
        return cur.rowcount > 0
