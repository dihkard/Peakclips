"""Unified BlazeFace face-detector adapter across MediaPipe 0.10.14 and 0.10.30+.

Older MediaPipe releases expose ``mp.solutions.face_detection``, whereas newer
releases (0.10.30+) expose ``mp.tasks.vision.FaceDetector``. This module wraps
both behind ``.process(rgb_frame)`` returning objects whose ``.detections``
always carry ``location_data.relative_bounding_box.{xmin,ymin,width,height}``.
"""

from __future__ import annotations

import os
import threading
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import numpy as np

from peakclips.core.paths import PROJECT_ROOT

MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/face_detector/"
    "blaze_face_short_range/float16/1/blaze_face_short_range.tflite"
)
MODEL_FILENAME = "blaze_face_short_range.tflite"
_DOWNLOAD_LOCK = threading.Lock()


@dataclass(frozen=True)
class RelativeBoundingBox:
    xmin: float
    ymin: float
    width: float
    height: float


@dataclass(frozen=True)
class LocationData:
    relative_bounding_box: RelativeBoundingBox


@dataclass(frozen=True)
class NormalizedDetection:
    location_data: LocationData


@dataclass(frozen=True)
class DetectionResult:
    detections: list


def resolve_face_model_path() -> str:
    """Return a local path to the BlazeFace TFLite model, downloading once if needed."""
    env_path = os.environ.get("MEDIAPIPE_FACE_MODEL_PATH", "").strip()
    candidates = [
        Path(env_path) if env_path else None,
        Path("/opt/models") / MODEL_FILENAME,
        PROJECT_ROOT / "assets" / MODEL_FILENAME,
        Path.home() / ".cache" / "peakclips" / MODEL_FILENAME,
    ]
    for candidate in candidates:
        if candidate is not None and candidate.is_file() and candidate.stat().st_size > 0:
            return str(candidate)

    target = Path(env_path) if env_path else (Path.home() / ".cache" / "peakclips" / MODEL_FILENAME)
    with _DOWNLOAD_LOCK:
        if target.is_file() and target.stat().st_size > 0:
            return str(target)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = target.with_suffix(".tmp")
        urllib.request.urlretrieve(MODEL_URL, str(tmp_path))
        os.replace(tmp_path, target)
    return str(target)


class TasksFaceDetectorAdapter:
    """Adapts ``mediapipe.tasks.vision.FaceDetector`` to the legacy ``.process(rgb)`` API."""

    def __init__(self, min_detection_confidence: float = 0.5, model_path: Optional[str] = None):
        import mediapipe as mp

        resolved_model = model_path or resolve_face_model_path()
        options = mp.tasks.vision.FaceDetectorOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=resolved_model),
            min_detection_confidence=float(min_detection_confidence),
        )
        self._mp = mp
        self._detector = mp.tasks.vision.FaceDetector.create_from_options(options)

    def process(self, rgb_frame: np.ndarray) -> DetectionResult:
        if rgb_frame is None or rgb_frame.ndim < 2:
            return DetectionResult(detections=[])
        h, w = rgb_frame.shape[:2]
        if h <= 0 or w <= 0:
            return DetectionResult(detections=[])
        contiguous = np.ascontiguousarray(rgb_frame, dtype=np.uint8)
        mp_image = self._mp.Image(image_format=self._mp.ImageFormat.SRGB, data=contiguous)
        raw = self._detector.detect(mp_image)
        detections = []
        for det in getattr(raw, "detections", None) or []:
            bb = det.bounding_box
            detections.append(
                NormalizedDetection(
                    location_data=LocationData(
                        relative_bounding_box=RelativeBoundingBox(
                            xmin=max(0.0, float(bb.origin_x) / float(w)),
                            ymin=max(0.0, float(bb.origin_y) / float(h)),
                            width=max(0.0, float(bb.width) / float(w)),
                            height=max(0.0, float(bb.height) / float(h)),
                        )
                    )
                )
            )
        return DetectionResult(detections=detections)

    def close(self) -> None:
        close_fn = getattr(self._detector, "close", None)
        if callable(close_fn):
            close_fn()


def create_face_detector(
    model_selection: int = 1,
    min_detection_confidence: float = 0.5,
):
    """Create a face detector supporting both legacy ``solutions`` and Tasks APIs."""
    import mediapipe as mp

    solutions = getattr(mp, "solutions", None)
    if solutions is not None and hasattr(solutions, "face_detection"):
        return solutions.face_detection.FaceDetection(
            model_selection=model_selection,
            min_detection_confidence=min_detection_confidence,
        )
    return TasksFaceDetectorAdapter(min_detection_confidence=min_detection_confidence)
