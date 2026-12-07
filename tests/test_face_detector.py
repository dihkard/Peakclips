"""Tests for peakclips.video.face_detector dual Solutions/Tasks compatibility."""

from types import SimpleNamespace

import numpy as np

from peakclips.video import face_detector


def test_create_face_detector_prefers_solutions_when_present(monkeypatch):
    calls = []

    class FakeSolutionsDetector:
        def __init__(self, **kwargs):
            calls.append(kwargs)

    fake_mp = SimpleNamespace(
        solutions=SimpleNamespace(
            face_detection=SimpleNamespace(FaceDetection=FakeSolutionsDetector)
        )
    )
    monkeypatch.setitem(__import__("sys").modules, "mediapipe", fake_mp)
    det = face_detector.create_face_detector(model_selection=1, min_detection_confidence=0.6)
    assert isinstance(det, FakeSolutionsDetector)
    assert calls == [{"model_selection": 1, "min_detection_confidence": 0.6}]


def test_tasks_adapter_converts_pixel_boxes_to_relative(monkeypatch, tmp_path):
    model_file = tmp_path / "blaze_face_short_range.tflite"
    model_file.write_bytes(b"fake-tflite")
    monkeypatch.setenv("MEDIAPIPE_FACE_MODEL_PATH", str(model_file))

    closed = []

    class FakeTasksDetector:
        def detect(self, mp_image):
            return SimpleNamespace(
                detections=[
                    SimpleNamespace(
                        bounding_box=SimpleNamespace(origin_x=50, origin_y=30, width=100, height=60)
                    )
                ]
            )

        def close(self):
            closed.append(True)

    fake_mp = SimpleNamespace(
        ImageFormat=SimpleNamespace(SRGB="SRGB"),
        Image=lambda **kw: kw,
        tasks=SimpleNamespace(
            BaseOptions=lambda **kw: kw,
            vision=SimpleNamespace(
                FaceDetectorOptions=lambda **kw: kw,
                FaceDetector=SimpleNamespace(create_from_options=lambda opts: FakeTasksDetector()),
            ),
        ),
    )
    monkeypatch.setitem(__import__("sys").modules, "mediapipe", fake_mp)

    det = face_detector.create_face_detector(model_selection=1, min_detection_confidence=0.5)
    res = det.process(np.zeros((150, 200, 3), dtype=np.uint8))
    assert len(res.detections) == 1
    rel = res.detections[0].location_data.relative_bounding_box
    assert rel.xmin == 0.25
    assert rel.ymin == 0.20
    assert rel.width == 0.50
    assert rel.height == 0.40

    det.close()
    assert closed == [True]
