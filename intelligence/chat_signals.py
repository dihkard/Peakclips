"""Chat Explosion Indicator (VOD replay + live streaming chat connectors).

Detects sudden spikes in chat velocity, hype emote/keyword density, unique
viewer consensus, and laugh/shock elongation across Twitch, YouTube Live,
Kick, and exported live-chat replays with configurable stream-to-chat lag.
"""

from __future__ import annotations

import collections
import dataclasses
import json
import math
import os
import random
import re
import socket
import statistics
import subprocess
import threading
import time
from typing import Any, Callable, Deque, Dict, List, Optional, Sequence, Tuple

import httpx

_EN_HYPE_TOKENS = {
    "kekw", "omegalul", "lul", "lulw", "pog", "poggers", "pogu", "pogchamp",
    "clutch", "gg", "w", "ww", "www", "wwww", "insane", "crazy", "unreal",
    "clip", "clipped", "omg", "bro", "what", "huh", "monkas", "monkaw",
    "pepega", "ez", "goat", "real", "lmao", "lmfao", "holy", "no way",
    "cinema", "peak", "fire", "lit", "cooked", "rip", "f",
}

_AR_HYPE_TOKENS = (
    "كفو", "كفوو", "اسطوره", "اسطورة", "اسطوري", "مستحيل", "والله",
    "جلد", "نار", "مجنون", "واو", "ضحك", "لقطة", "كليب", "يا ساتر",
    "ياساتر", "وحش", "فنان", "رهيب", "قوي", "موت", "عالمي", "خرافي",
)

_LAUGH_RE = re.compile(
    r"(?:(?:ha){2,}|(?:he){2,}|(?:lol)+|(?:lmao)+|w{3,}|h{3,}|"
    r"[هـ]{3,}|(?:هه)+|(?:خهه)+|؟{2,}|!{2,}|😂|🤣|🔥|💀|🤯|😱|👏|⚡|👑|💯)",
    re.IGNORECASE,
)

_WORD_CLEAN_RE = re.compile(r"[^\w]+", re.UNICODE)


def _clamp01(val: float) -> float:
    return max(0.0, min(1.0, float(val)))


@dataclasses.dataclass
class ChatMessage:
    timestamp: float  # seconds relative to stream/VOD start (or epoch if live)
    author: str
    text: str
    emotes: int = 0


@dataclasses.dataclass
class ChatBurstEvent:
    start_sec: float
    end_sec: float
    peak_sec: float
    peak_mps: float
    baseline_mps: float
    peak_z: float
    explosion_score: float  # 0..100
    dominant_reaction: str
    top_messages: List[str]
    unique_authors: int

    def to_dict(self) -> Dict[str, Any]:
        return dataclasses.asdict(self)


def score_message_hype(text: str, emotes: int = 0) -> Tuple[float, List[str]]:
    """Return `(hype_score 0..1, matched_tokens)` for a single chat message."""
    if not text:
        return (0.35 if emotes > 0 else 0.0), []
    raw = text.strip()
    lower = raw.lower()
    score = 0.0
    hits: List[str] = []

    tokens = [t for t in _WORD_CLEAN_RE.split(lower) if t]
    for tok in tokens:
        if tok in _EN_HYPE_TOKENS:
            score += 0.38
            hits.append(tok)
        elif any(tok.startswith(ar) for ar in _AR_HYPE_TOKENS):
            score += 0.40
            hits.append(tok)

    for ar in _AR_HYPE_TOKENS:
        if ar in lower and ar not in hits:
            score += 0.40
            hits.append(ar)

    laugh_hits = _LAUGH_RE.findall(raw)
    if laugh_hits:
        score += min(0.48, 0.25 * len(laugh_hits))
        hits.extend(laugh_hits[:2])

    # All-caps excitement for Latin chat messages of >= 4 alpha chars.
    alpha_chars = [c for c in raw if c.isalpha()]
    if len(alpha_chars) >= 4 and all(c.isupper() for c in alpha_chars):
        score += 0.22

    if emotes > 0:
        score += min(0.35, 0.15 * emotes)

    return _clamp01(score), hits[:4]


class ChatExplosionDetector:
    """Batch & window analyzer that locates Chat Explosion bursts over time."""

    def __init__(self, *, lag_seconds: float = 4.0, bin_sec: float = 1.0) -> None:
        self.lag_seconds = max(0.0, float(lag_seconds))
        self.bin_sec = max(0.5, float(bin_sec))

    def analyze(
        self,
        messages: Sequence[ChatMessage],
        duration: Optional[float] = None,
    ) -> Dict[str, Any]:
        """Analyze VOD or buffered chat messages into a 1s timeline & burst events."""
        if not messages:
            n_bins = max(1, int(math.ceil(max(0.0, float(duration or 0.0)) / self.bin_sec)))
            return {
                "total_messages": 0,
                "baseline_mps": 0.0,
                "peak_mps": 0.0,
                "peak_explosion_score": 0.0,
                "bursts": [],
                "timeline": [
                    {"t": round(i * self.bin_sec, 2), "mps": 0.0, "hype": 0.0, "z": 0.0, "score": 0.0}
                    for i in range(n_bins)
                ],
            }

        shifted = []
        for msg in messages:
            t_video = max(0.0, float(msg.timestamp) - self.lag_seconds)
            shifted.append((t_video, msg))

        max_msg_t = max((t for t, _ in shifted), default=0.0)
        eff_dur = max(float(duration or 0.0), max_msg_t + self.bin_sec, self.bin_sec)
        n_bins = max(1, int(math.ceil(eff_dur / self.bin_sec)))

        counts = [0] * n_bins
        authors_per_bin: List[set[str]] = [set() for _ in range(n_bins)]
        hype_sums = [0.0] * n_bins
        msgs_per_bin: List[List[ChatMessage]] = [[] for _ in range(n_bins)]
        bin_tokens: List[collections.Counter[str]] = [collections.Counter() for _ in range(n_bins)]

        for t_video, msg in shifted:
            idx = min(n_bins - 1, max(0, int(t_video / self.bin_sec)))
            counts[idx] += 1
            if msg.author:
                authors_per_bin[idx].add(msg.author)
            hype, toks = score_message_hype(msg.text, emotes=msg.emotes)
            hype_sums[idx] += hype
            msgs_per_bin[idx].append(msg)
            for tok in toks:
                bin_tokens[idx][tok] += 1

        raw_mps = [c / self.bin_sec for c in counts]
        # 3-second centered smoothing reduces single-frame timestamp jitter.
        smoothed_mps = [
            statistics.fmean(raw_mps[max(0, i - 1) : min(n_bins, i + 2)])
            for i in range(n_bins)
        ]

        sorted_mps = sorted(smoothed_mps)
        # Use median across ALL timeline bins so infrequent quiet-then-burst chats
        # do not treat the burst itself as the baseline.
        baseline_mps = statistics.median(sorted_mps) if sorted_mps else 0.0
        abs_devs = [abs(m - baseline_mps) for m in smoothed_mps]
        mad = statistics.median(abs_devs) if abs_devs else 0.0
        std = statistics.pstdev(smoothed_mps) if len(smoothed_mps) > 1 else 0.0
        scale = max(mad * 1.4826, std * 0.65, 0.45)

        timeline: List[Dict[str, Any]] = []
        scores_seq: List[float] = []
        z_seq: List[float] = []

        for i in range(n_bins):
            mps = smoothed_mps[i]
            z = (mps - baseline_mps) / scale
            hype_avg = (hype_sums[i] / counts[i]) if counts[i] > 0 else 0.0
            consensus = (len(authors_per_bin[i]) / max(1, counts[i])) if counts[i] > 1 else 0.7
            # Combine relative surge (z), hype lexicon, and author diversity.
            velocity_norm = _clamp01(max(0.0, z) / 4.2)
            abs_bonus = _clamp01(mps / max(3.5, baseline_mps * 3.0)) * 0.25 if counts[i] >= 2 else 0.0
            raw_score = (velocity_norm * 0.62 + hype_avg * 0.28 + abs_bonus) * (0.65 + 0.35 * consensus)
            score = _clamp01(raw_score)
            scores_seq.append(score)
            z_seq.append(z)
            timeline.append(
                {
                    "t": round(i * self.bin_sec, 2),
                    "mps": round(raw_mps[i], 2),
                    "hype": round(hype_avg, 3),
                    "z": round(z, 2),
                    "score": round(score, 3),
                }
            )

        # Group contiguous bins where chat explosion score exceeds threshold into bursts.
        burst_thresh = 0.52
        bursts: List[ChatBurstEvent] = []
        idx = 0
        while idx < n_bins:
            if scores_seq[idx] < burst_thresh or counts[idx] == 0:
                idx += 1
                continue
            start_i = idx
            end_i = idx
            gap = 0
            j = idx + 1
            while j < n_bins:
                if scores_seq[j] >= burst_thresh * 0.72:
                    end_i = j
                    gap = 0
                else:
                    gap += 1
                    if gap > 2:
                        break
                j += 1

            peak_i = max(range(start_i, end_i + 1), key=lambda k: scores_seq[k])
            window_msgs = [m for k in range(start_i, end_i + 1) for m in msgs_per_bin[k]]
            uniq_authors = len({m.author for m in window_msgs if m.author}) or len(window_msgs)
            tok_counter: collections.Counter[str] = collections.Counter()
            for k in range(start_i, end_i + 1):
                tok_counter.update(bin_tokens[k])

            dominant = tok_counter.most_common(1)[0][0] if tok_counter else "chat surge"
            top_msgs: List[str] = []
            seen_txt: set[str] = set()
            ranked_msgs = sorted(
                window_msgs,
                key=lambda m: score_message_hype(m.text, m.emotes)[0],
                reverse=True,
            )
            for m in ranked_msgs:
                clean = m.text.strip()
                if clean and clean.lower() not in seen_txt:
                    seen_txt.add(clean.lower())
                    top_msgs.append(f"{m.author}: {clean}" if m.author else clean)
                if len(top_msgs) >= 5:
                    break

            bursts.append(
                ChatBurstEvent(
                    start_sec=round(max(0.0, start_i * self.bin_sec - 3.0), 2),
                    end_sec=round((end_i + 1) * self.bin_sec + 2.0, 2),
                    peak_sec=round(peak_i * self.bin_sec, 2),
                    peak_mps=round(max(raw_mps[k] for k in range(start_i, end_i + 1)), 2),
                    baseline_mps=round(baseline_mps, 2),
                    peak_z=round(max(z_seq[k] for k in range(start_i, end_i + 1)), 2),
                    explosion_score=round(max(scores_seq[k] for k in range(start_i, end_i + 1)) * 100.0, 1),
                    dominant_reaction=dominant,
                    top_messages=top_msgs,
                    unique_authors=uniq_authors,
                )
            )
            idx = end_i + 3

        bursts.sort(key=lambda b: b.explosion_score, reverse=True)
        return {
            "total_messages": len(messages),
            "baseline_mps": round(baseline_mps, 2),
            "peak_mps": round(max(raw_mps, default=0.0), 2),
            "peak_explosion_score": round(max(scores_seq, default=0.0) * 100.0, 1),
            "bursts": [b.to_dict() for b in bursts],
            "timeline": timeline,
        }


class StreamingChatExplosionTracker:
    """Thread-safe real-time Chat Explosion tracker for live streams."""

    def __init__(self, *, lag_seconds: float = 4.0, baseline_window_sec: float = 90.0) -> None:
        self.lag_seconds = max(0.0, float(lag_seconds))
        self.baseline_window_sec = max(20.0, float(baseline_window_sec))
        self._lock = threading.Lock()
        self._messages: Deque[ChatMessage] = collections.deque(maxlen=8000)
        self._total_count = 0

    def push(self, msg: ChatMessage) -> None:
        with self._lock:
            self._messages.append(msg)
            self._total_count += 1

    def snapshot(self, now_sec: float) -> Dict[str, Any]:
        """Compute current MPS, trailing baseline, Z-score, explosion 0..100, and top lines."""
        with self._lock:
            cutoff = now_sec - self.baseline_window_sec
            while self._messages and self._messages[0].timestamp < cutoff - 30.0:
                self._messages.popleft()
            recent = list(self._messages)
            total = self._total_count

        win_short = 4.0
        cur_msgs = [m for m in recent if (now_sec - win_short) <= m.timestamp <= now_sec]
        cur_mps = len(cur_msgs) / win_short

        # Build 2s bucket counts over the baseline window before cur window.
        hist_buckets: List[float] = []
        bucket_step = 2.0
        t = max(0.0, now_sec - self.baseline_window_sec)
        while t < now_sec - win_short:
            cnt = sum(1 for m in recent if t <= m.timestamp < (t + bucket_step))
            hist_buckets.append(cnt / bucket_step)
            t += bucket_step

        baseline_mps = statistics.median(hist_buckets) if hist_buckets else 0.25
        std_mps = statistics.pstdev(hist_buckets) if len(hist_buckets) > 1 else 0.35
        scale = max(std_mps, 0.35)
        z = (cur_mps - baseline_mps) / scale

        if cur_msgs:
            hype_scores = [score_message_hype(m.text, m.emotes)[0] for m in cur_msgs]
            hype_avg = statistics.fmean(hype_scores)
            uniq_ratio = len({m.author for m in cur_msgs if m.author}) / max(1, len(cur_msgs))
        else:
            hype_avg = 0.0
            uniq_ratio = 1.0

        explosion_01 = _clamp01(
            (_clamp01(max(0.0, z) / 4.0) * 0.65 + hype_avg * 0.35) * (0.65 + 0.35 * uniq_ratio)
        )
        # Require at least a real trickle of messages so 1 stray msg never spikes 100%.
        if len(cur_msgs) < 3:
            explosion_01 *= 0.45

        top_msgs = [
            f"{m.author}: {m.text}" if m.author else m.text
            for m in sorted(
                cur_msgs,
                key=lambda item: score_message_hype(item.text, item.emotes)[0],
                reverse=True,
            )[:5]
        ]
        return {
            "t": round(now_sec, 2),
            "target_video_t": round(max(0.0, now_sec - self.lag_seconds), 2),
            "total_messages": total,
            "mps": round(cur_mps, 2),
            "baseline_mps": round(baseline_mps, 2),
            "z_score": round(z, 2),
            "hype_ratio": round(hype_avg, 3),
            "explosion_score": round(explosion_01 * 100.0, 1),
            "score": round(explosion_01, 3),
            "top_messages": top_msgs,
        }


# ---------------------------------------------------------------------------
# VOD chat file loaders (YouTube live_chat.json / Twitch JSON / generic JSON)
# ---------------------------------------------------------------------------


def _parse_youtube_chat_action(obj: Dict[str, Any]) -> Optional[ChatMessage]:
    replay = obj.get("replayChatItemAction") or {}
    actions = replay.get("actions") or ([obj] if "addChatItemAction" in obj else [])
    offset_msec = replay.get("videoOffsetTimeMsec")
    for act in actions:
        item = (act.get("addChatItemAction") or {}).get("item") or {}
        renderer = (
            item.get("liveChatTextMessageRenderer")
            or item.get("liveChatPaidMessageRenderer")
        )
        if not isinstance(renderer, dict):
            continue
        runs = (renderer.get("message") or {}).get("runs") or []
        parts: List[str] = []
        emotes = 0
        for run in runs:
            if not isinstance(run, dict):
                continue
            if "text" in run:
                parts.append(str(run["text"]))
            elif "emoji" in run:
                emotes += 1
                emoji_txt = (run["emoji"].get("shortcuts") or [""])[0]
                if emoji_txt:
                    parts.append(str(emoji_txt))
        text = "".join(parts).strip()
        if not text and emotes == 0:
            continue
        author = str((renderer.get("authorName") or {}).get("simpleText") or "")
        if offset_msec is not None:
            ts = max(0.0, float(offset_msec) / 1000.0)
        else:
            usec = float(renderer.get("timestampUsec") or 0.0)
            ts = usec / 1_000_000.0 if usec > 1e12 else 0.0
        return ChatMessage(timestamp=ts, author=author, text=text, emotes=emotes)
    return None


def load_vod_chat_file(path: str) -> List[ChatMessage]:
    """Load chat messages from YouTube `.live_chat.json`, Twitch JSON, or generic JSON."""
    if not path or not os.path.exists(path):
        return []

    messages: List[ChatMessage] = []
    with open(path, "r", encoding="utf-8", errors="ignore") as fh:
        content = fh.read().strip()
    if not content:
        return []

    # Try full JSON first (Twitch downloader `{comments: [...]}` or generic list `[...]`).
    try:
        data = json.loads(content)
        rows = data.get("comments", []) if isinstance(data, dict) else (data if isinstance(data, list) else [])
        for row in rows:
            if not isinstance(row, dict):
                continue
            if "replayChatItemAction" in row or "addChatItemAction" in row:
                msg = _parse_youtube_chat_action(row)
                if msg:
                    messages.append(msg)
                continue
            ts = row.get("content_offset_seconds")
            if ts is None:
                ts = row.get("timestamp", row.get("time", row.get("offset", 0.0)))
            author = row.get("author") or (row.get("commenter") or {}).get("display_name") or ""
            body = row.get("text")
            if body is None:
                body = (row.get("message") or {}).get("body") if isinstance(row.get("message"), dict) else row.get("message")
            fragments = (row.get("message") or {}).get("fragments") if isinstance(row.get("message"), dict) else None
            emotes = sum(1 for f in (fragments or []) if isinstance(f, dict) and f.get("emoticon"))
            text = str(body or "").strip()
            if text or emotes:
                messages.append(
                    ChatMessage(timestamp=max(0.0, float(ts or 0.0)), author=str(author), text=text, emotes=emotes)
                )
        if messages:
            messages.sort(key=lambda m: m.timestamp)
            return messages
    except json.JSONDecodeError:
        pass

    # NDJSON line-by-line (standard YouTube `yt-dlp` `.live_chat.json`).
    raw_lines: List[ChatMessage] = []
    for line in content.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue
        if isinstance(obj, dict):
            msg = _parse_youtube_chat_action(obj)
            if msg:
                raw_lines.append(msg)
            elif "text" in obj or "message" in obj:
                raw_lines.append(
                    ChatMessage(
                        timestamp=max(0.0, float(obj.get("timestamp", obj.get("offset", 0.0)) or 0.0)),
                        author=str(obj.get("author", "")),
                        text=str(obj.get("text", obj.get("message", ""))),
                    )
                )
    if raw_lines:
        raw_lines.sort(key=lambda m: m.timestamp)
    return raw_lines


def fetch_vod_chat_with_ytdlp(url: str, output_dir: str) -> Optional[str]:
    """Attempt best-effort download of YouTube/VOD live chat replay via yt-dlp."""
    if not url or not output_dir:
        return None
    os.makedirs(output_dir, exist_ok=True)
    out_tpl = os.path.join(output_dir, "vod_chat.%(ext)s")
    cmd = [
        "yt-dlp",
        "--skip-download",
        "--write-subs",
        "--sub-langs",
        "live_chat",
        "--no-warnings",
        "-o",
        out_tpl,
        url,
    ]
    try:
        subprocess.run(cmd, capture_output=True, check=False, timeout=45)
    except Exception:
        return None
    for name in os.listdir(output_dir):
        if "live_chat" in name and name.endswith(".json"):
            return os.path.join(output_dir, name)
    return None


def analyze_vod_chat(
    chat_path: Optional[str] = None,
    *,
    messages: Optional[Sequence[ChatMessage]] = None,
    duration: Optional[float] = None,
    lag_seconds: float = 4.0,
) -> Dict[str, Any]:
    """Convenience entry point combining file loading and explosion detection."""
    loaded = list(messages) if messages is not None else (load_vod_chat_file(chat_path or "") if chat_path else [])
    detector = ChatExplosionDetector(lag_seconds=lag_seconds)
    return detector.analyze(loaded, duration=duration)


# ---------------------------------------------------------------------------
# Live Chat Connectors (Twitch IRC, YouTube Live Innertube, Kick Pusher)
# ---------------------------------------------------------------------------


class TwitchIRCChatReader:
    """Read-only anonymous Twitch IRC listener (`justinfan`)."""

    _PRIVMSG_RE = re.compile(r"PRIVMSG\s+#\S+\s+:(.*)$")
    _USER_RE = re.compile(r"(?:display-name=([^;\s]*)|^:([^!]+)!)")

    def __init__(
        self,
        channel: str,
        on_message: Callable[[ChatMessage], None],
        *,
        start_time_fn: Callable[[], float],
        on_status: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.channel = channel.lstrip("#@").strip().lower()
        self.on_message = on_message
        self.start_time_fn = start_time_fn
        self.on_status = on_status
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run, daemon=True, name=f"twitch-chat-{self.channel}")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        nick = f"justinfan{random.randint(10000, 99999)}"
        while not self._stop.is_set():
            sock: Optional[socket.socket] = None
            try:
                sock = socket.create_connection(("irc.chat.twitch.tv", 6667), timeout=15.0)
                sock.settimeout(5.0)
                sock.sendall(
                    (
                        "CAP REQ :twitch.tv/tags twitch.tv/commands\r\n"
                        f"PASS SCHMOOPIIE\r\n"
                        f"NICK {nick}\r\n"
                        f"JOIN #{self.channel}\r\n"
                    ).encode("utf-8")
                )
                if self.on_status:
                    self.on_status(f"Connected to Twitch chat #{self.channel}")
                buf = ""
                while not self._stop.is_set():
                    try:
                        chunk = sock.recv(4096)
                    except socket.timeout:
                        continue
                    if not chunk:
                        break
                    buf += chunk.decode("utf-8", errors="ignore")
                    while "\r\n" in buf:
                        line, buf = buf.split("\r\n", 1)
                        if line.startswith("PING"):
                            sock.sendall(b"PONG :tmi.twitch.tv\r\n")
                            continue
                        if "PRIVMSG" not in line:
                            continue
                        m_msg = self._PRIVMSG_RE.search(line)
                        if not m_msg:
                            continue
                        text = m_msg.group(1).strip()
                        author = ""
                        dn = re.search(r"display-name=([^;\s]*)", line)
                        if dn and dn.group(1):
                            author = dn.group(1)
                        else:
                            u = re.search(r":([^!\s]+)!", line)
                            if u:
                                author = u.group(1)
                        em_match = re.search(r"(?:^|;)emotes=([^;\s]*)", line)
                        emote_count = len([e for e in em_match.group(1).split("/") if e]) if em_match and em_match.group(1) else 0
                        self.on_message(
                            ChatMessage(
                                timestamp=max(0.0, self.start_time_fn()),
                                author=author or "viewer",
                                text=text,
                                emotes=emote_count,
                            )
                        )
            except Exception as exc:
                if self.on_status:
                    self.on_status(f"Twitch chat reconnecting ({exc})")
                self._stop.wait(3.0)
            finally:
                if sock:
                    try:
                        sock.close()
                    except Exception:
                        pass


class YouTubeLiveChatPoller:
    """Innertube-based live chat poller for active YouTube Live broadcasts."""

    def __init__(
        self,
        video_url_or_id: str,
        on_message: Callable[[ChatMessage], None],
        *,
        start_time_fn: Callable[[], float],
        on_status: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.target = video_url_or_id.strip()
        self.on_message = on_message
        self.start_time_fn = start_time_fn
        self.on_status = on_status
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run, daemon=True, name="yt-live-chat")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    @staticmethod
    def _extract_watch_url(target: str) -> str:
        if target.startswith("http://") or target.startswith("https://"):
            return target
        return f"https://www.youtube.com/watch?v={target}"

    def _bootstrap(self, client: httpx.Client) -> Tuple[Optional[str], Optional[str]]:
        resp = client.get(
            self._extract_watch_url(self.target),
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
        )
        html = resp.text
        key_m = re.search(r'"INNERTUBE_API_KEY":"([^"]+)"', html)
        cont_m = re.search(r'"continuation":"([^"]+)"', html)
        return (key_m.group(1) if key_m else None, cont_m.group(1) if cont_m else None)

    def _run(self) -> None:
        seen_ids: Deque[str] = collections.deque(maxlen=2000)
        try:
            with httpx.Client(timeout=15.0, follow_redirects=True) as client:
                api_key, continuation = self._bootstrap(client)
                if not api_key or not continuation:
                    if self.on_status:
                        self.on_status("YouTube live chat continuation unavailable (chat may be disabled).")
                    return
                if self.on_status:
                    self.on_status("Connected to YouTube Live Chat")
                endpoint = f"https://www.youtube.com/youtubei/v1/live_chat/get_chat?key={api_key}"
                while not self._stop.is_set() and continuation:
                    body = {
                        "context": {"client": {"clientName": "WEB", "clientVersion": "2.20260101.00.00"}},
                        "continuation": continuation,
                    }
                    r = client.post(endpoint, json=body)
                    if r.status_code != 200:
                        self._stop.wait(4.0)
                        continue
                    data = r.json()
                    cont_contents = (data.get("continuationContents") or {}).get("liveChatContinuation") or {}
                    for act in cont_contents.get("actions") or []:
                        item = (act.get("addChatItemAction") or {}).get("item") or {}
                        renderer = item.get("liveChatTextMessageRenderer") or item.get("liveChatPaidMessageRenderer")
                        if not isinstance(renderer, dict):
                            continue
                        msg_id = str(renderer.get("id") or "")
                        if msg_id and msg_id in seen_ids:
                            continue
                        if msg_id:
                            seen_ids.append(msg_id)
                        parsed = _parse_youtube_chat_action(act)
                        if parsed:
                            parsed.timestamp = max(0.0, self.start_time_fn())
                            self.on_message(parsed)

                    next_cont = None
                    wait_ms = 2500
                    for c_obj in cont_contents.get("continuations") or []:
                        holder = (
                            c_obj.get("invalidationContinuationData")
                            or c_obj.get("timedContinuationData")
                            or c_obj.get("liveChatReplayContinuationData")
                        )
                        if isinstance(holder, dict) and holder.get("continuation"):
                            next_cont = holder["continuation"]
                            wait_ms = int(holder.get("timeoutMs", 2500))
                            break
                    continuation = next_cont
                    self._stop.wait(max(1.0, min(8.0, wait_ms / 1000.0)))
        except Exception as exc:
            if self.on_status:
                self.on_status(f"YouTube live chat stopped ({exc})")


class KickPusherChatReader:
    """Kick chatroom listener using Kick Pusher WebSocket."""

    def __init__(
        self,
        channel_slug: str,
        on_message: Callable[[ChatMessage], None],
        *,
        start_time_fn: Callable[[], float],
        on_status: Optional[Callable[[str], None]] = None,
    ) -> None:
        self.slug = channel_slug.strip().rstrip("/").split("/")[-1].lower()
        self.on_message = on_message
        self.start_time_fn = start_time_fn
        self.on_status = on_status
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run, daemon=True, name=f"kick-chat-{self.slug}")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _resolve_chatroom_id(self) -> Optional[int]:
        url = f"https://kick.com/api/v2/channels/{self.slug}"
        try:
            with httpx.Client(timeout=12.0, follow_redirects=True) as client:
                r = client.get(url, headers={"User-Agent": "Mozilla/5.0"})
                if r.status_code != 200:
                    return None
                data = r.json()
                chatroom = data.get("chatroom") or {}
                cid = chatroom.get("id")
                return int(cid) if cid else None
        except Exception:
            return None

    def _run(self) -> None:
        chatroom_id = self._resolve_chatroom_id()
        if not chatroom_id:
            if self.on_status:
                self.on_status(f"Kick chatroom lookup unavailable for '{self.slug}'.")
            return
        try:
            from websockets.sync.client import connect

            ws_url = "wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=7.6.0&flash=false"
            with connect(ws_url, open_timeout=10) as ws:
                ws.send(
                    json.dumps(
                        {
                            "event": "pusher:subscribe",
                            "data": {"auth": "", "channel": f"chatrooms.{chatroom_id}.v2"},
                        }
                    )
                )
                if self.on_status:
                    self.on_status(f"Connected to Kick chat ({self.slug})")
                while not self._stop.is_set():
                    try:
                        raw = ws.recv(timeout=2.0)
                    except TimeoutError:
                        continue
                    pkt = json.loads(raw)
                    if pkt.get("event") == "pusher:ping":
                        ws.send(json.dumps({"event": "pusher:pong", "data": {}}))
                        continue
                    if "ChatMessageEvent" in str(pkt.get("event", "")):
                        payload = pkt.get("data")
                        if isinstance(payload, str):
                            payload = json.loads(payload)
                        if isinstance(payload, dict):
                            sender = (payload.get("sender") or {}).get("username") or "viewer"
                            text = str(payload.get("content") or "").strip()
                            if text:
                                self.on_message(
                                    ChatMessage(
                                        timestamp=max(0.0, self.start_time_fn()),
                                        author=str(sender),
                                        text=text,
                                    )
                                )
        except Exception as exc:
            if self.on_status:
                self.on_status(f"Kick chat closed ({exc})")
