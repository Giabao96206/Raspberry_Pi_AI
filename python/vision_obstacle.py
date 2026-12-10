#!/usr/bin/env python3
"""Continuous local camera obstacle detection for robot navigation.

NanoDet inference/post-processing follows the Apache-2.0 OpenCV Zoo reference:
https://github.com/opencv/opencv_zoo/tree/main/models/object_detection_nanodet
"""

from __future__ import annotations

import os
import threading
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np


COCO_CLASSES = (
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train",
    "truck", "boat", "traffic light", "fire hydrant", "stop sign",
    "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep",
    "cow", "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella",
    "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard",
    "sports ball", "kite", "baseball bat", "baseball glove", "skateboard",
    "surfboard", "tennis racket", "bottle", "wine glass", "cup", "fork",
    "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair",
    "couch", "potted plant", "bed", "dining table", "toilet", "tv",
    "laptop", "mouse", "remote", "keyboard", "cell phone", "microwave",
    "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase",
    "scissors", "teddy bear", "hair drier", "toothbrush",
)

DEFAULT_OBSTACLE_CLASSES = {
    "person", "bicycle", "car", "motorcycle", "bus", "truck", "bench",
    "cat", "dog", "backpack", "suitcase", "sports ball", "skateboard",
    "bottle", "chair", "couch", "potted plant", "bed", "dining table",
    "toilet", "tv", "laptop", "refrigerator",
}


def env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


class NanoDet:
    """Small COCO detector adapted from OpenCV Zoo's NanoDet implementation."""

    def __init__(
        self,
        model_path: str,
        probability_threshold: float = 0.35,
        iou_threshold: float = 0.6,
    ) -> None:
        self.strides = (8, 16, 32, 64)
        self.image_shape = (416, 416)
        self.reg_max = 7
        self.probability_threshold = probability_threshold
        self.iou_threshold = iou_threshold
        self.project = np.arange(self.reg_max + 1)
        self.mean = np.array(
            [103.53, 116.28, 123.675], dtype=np.float32
        ).reshape(1, 1, 3)
        self.std = np.array(
            [57.375, 57.12, 58.395], dtype=np.float32
        ).reshape(1, 1, 3)
        self.net = cv2.dnn.readNet(model_path)
        self.anchors: list[np.ndarray] = []
        for stride in self.strides:
            height = self.image_shape[0] // stride
            width = self.image_shape[1] // stride
            x_grid, y_grid = np.meshgrid(
                np.arange(width) * stride,
                np.arange(height) * stride,
            )
            center_x = x_grid.flatten() + 0.5 * (stride - 1)
            center_y = y_grid.flatten() + 0.5 * (stride - 1)
            self.anchors.append(np.column_stack((center_x, center_y)))

    @staticmethod
    def letterbox(image: np.ndarray) -> tuple[np.ndarray, tuple[int, int, int, int]]:
        target_height, target_width = 416, 416
        height, width = image.shape[:2]
        top = 0
        left = 0
        new_height = target_height
        new_width = target_width
        if height != width:
            scale = height / width
            if scale > 1:
                new_width = int(target_width / scale)
                resized = cv2.resize(image, (new_width, new_height))
                left = (target_width - new_width) // 2
                image = cv2.copyMakeBorder(
                    resized,
                    0,
                    0,
                    left,
                    target_width - new_width - left,
                    cv2.BORDER_CONSTANT,
                    value=0,
                )
            else:
                new_height = int(target_height * scale)
                resized = cv2.resize(image, (new_width, new_height))
                top = (target_height - new_height) // 2
                image = cv2.copyMakeBorder(
                    resized,
                    top,
                    target_height - new_height - top,
                    0,
                    0,
                    cv2.BORDER_CONSTANT,
                    value=0,
                )
        else:
            image = cv2.resize(image, (target_width, target_height))
        return image, (top, left, new_height, new_width)

    @staticmethod
    def unletterbox(
        box: np.ndarray,
        original_shape: tuple[int, int],
        scale: tuple[int, int, int, int],
    ) -> tuple[int, int, int, int]:
        height, width = original_shape
        top, left, new_height, new_width = scale
        result = box.copy()
        height_ratio = height / new_height
        width_ratio = width / new_width
        result[0] = max((result[0] - left) * width_ratio, 0)
        result[1] = max((result[1] - top) * height_ratio, 0)
        result[2] = min((result[2] - left) * width_ratio, width - 1)
        result[3] = min((result[3] - top) * height_ratio, height - 1)
        return tuple(int(value) for value in result)

    def infer(self, image: np.ndarray) -> list[dict[str, Any]]:
        original_shape = image.shape[:2]
        rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        resized, scale = self.letterbox(rgb)
        normalized = (resized.astype(np.float32) - self.mean) / self.std
        self.net.setInput(cv2.dnn.blobFromImage(normalized))
        outputs = self.net.forward(self.net.getUnconnectedOutLayersNames())
        predictions = self._post_process(outputs)
        detections: list[dict[str, Any]] = []
        for prediction in predictions:
            class_id = int(prediction[-1])
            if not 0 <= class_id < len(COCO_CLASSES):
                continue
            box = self.unletterbox(prediction[:4], original_shape, scale)
            detections.append(
                {
                    "label": COCO_CLASSES[class_id],
                    "confidence": round(float(prediction[-2]), 4),
                    "box": list(box),
                }
            )
        return detections

    def _post_process(self, outputs: list[np.ndarray]) -> np.ndarray:
        # OpenCV versions differ in output ordering. Identify heads by their
        # final dimension (80 COCO classes versus 4 * (reg_max + 1) boxes).
        class_scores = sorted(
            (output for output in outputs if output.shape[-1] == len(COCO_CLASSES)),
            key=lambda output: output.shape[-2],
            reverse=True,
        )
        box_predictions = sorted(
            (
                output
                for output in outputs
                if output.shape[-1] == 4 * (self.reg_max + 1)
            ),
            key=lambda output: output.shape[-2],
            reverse=True,
        )
        if not class_scores or len(class_scores) != len(box_predictions):
            raise RuntimeError("unexpected NanoDet output layout")
        all_boxes: list[np.ndarray] = []
        all_scores: list[np.ndarray] = []
        for stride, scores, boxes, anchors in zip(
            self.strides[: len(class_scores)],
            class_scores,
            box_predictions,
            self.anchors[: len(class_scores)],
        ):
            if scores.ndim == 3:
                scores = scores.squeeze(axis=0)
            if boxes.ndim == 3:
                boxes = boxes.squeeze(axis=0)
            exponent = np.exp(
                boxes.reshape(-1, self.reg_max + 1)
                - np.max(boxes.reshape(-1, self.reg_max + 1), axis=1, keepdims=True)
            )
            distribution = exponent / np.sum(exponent, axis=1, keepdims=True)
            distances = np.dot(distribution, self.project).reshape(-1, 4) * stride
            if scores.shape[0] > 1000:
                selected = scores.max(axis=1).argsort()[::-1][:1000]
                scores = scores[selected]
                distances = distances[selected]
                anchors = anchors[selected]
            x1 = np.clip(anchors[:, 0] - distances[:, 0], 0, 416)
            y1 = np.clip(anchors[:, 1] - distances[:, 1], 0, 416)
            x2 = np.clip(anchors[:, 0] + distances[:, 2], 0, 416)
            y2 = np.clip(anchors[:, 1] + distances[:, 3], 0, 416)
            all_boxes.append(np.column_stack((x1, y1, x2, y2)))
            all_scores.append(scores)
        boxes = np.concatenate(all_boxes, axis=0)
        scores = np.concatenate(all_scores, axis=0)
        class_ids = np.argmax(scores, axis=1)
        confidences = np.max(scores, axis=1)
        boxes_xywh = boxes.copy()
        boxes_xywh[:, 2:4] -= boxes_xywh[:, 0:2]
        indices = cv2.dnn.NMSBoxes(
            boxes_xywh.tolist(),
            confidences.tolist(),
            self.probability_threshold,
            self.iou_threshold,
        )
        if len(indices) == 0:
            return np.empty((0, 6), dtype=np.float32)
        indices = np.asarray(indices).reshape(-1)
        return np.concatenate(
            (
                boxes[indices],
                confidences[indices].reshape(-1, 1),
                class_ids[indices].reshape(-1, 1),
            ),
            axis=1,
        )


class VisionObstacleDetector:
    def __init__(self, frame_path: Path) -> None:
        project_root = Path(__file__).resolve().parent.parent
        self.enabled = env_bool("ROBOT_VISION_ENABLED", True)
        self.frame_path = frame_path
        self.model_path = Path(
            os.getenv(
                "ROBOT_VISION_MODEL",
                str(project_root / "data/models/object_detection_nanodet_2022nov.onnx"),
            )
        )
        self.interval = max(
            0.15, float(os.getenv("ROBOT_VISION_INTERVAL_MS", "500")) / 1000
        )
        self.minimum_area = max(
            0.001, float(os.getenv("ROBOT_VISION_MIN_AREA_RATIO", "0.018"))
        )
        self.center_threshold = max(
            0.001, float(os.getenv("ROBOT_VISION_CENTER_THRESHOLD", "0.035"))
        )
        configured_classes = os.getenv("ROBOT_VISION_OBSTACLE_CLASSES", "")
        self.obstacle_classes = (
            {
                item.strip().lower()
                for item in configured_classes.split(",")
                if item.strip()
            }
            if configured_classes.strip()
            else DEFAULT_OBSTACLE_CLASSES
        )
        self.active = False
        self.running = False
        self.available = False
        self.error = ""
        self.detector: NanoDet | None = None
        self.lock = threading.Lock()
        self.thread: threading.Thread | None = None
        self.result: dict[str, Any] = {
            "active": False,
            "available": False,
            "center_blocked": False,
            "suggested_direction": "R",
            "zones": {"left": 0.0, "center": 0.0, "right": 0.0},
            "detections": [],
            "inference_ms": None,
            "updated_at": 0.0,
        }

    def start(self) -> None:
        if not self.enabled or self.running:
            return
        if not self.model_path.exists():
            self.error = f"vision model not found: {self.model_path}"
            return
        try:
            self.detector = NanoDet(str(self.model_path))
            self.available = True
        except Exception as exc:
            self.error = str(exc)
            return
        self.running = True
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def set_active(self, active: bool) -> None:
        self.active = bool(active and self.enabled and self.available)
        with self.lock:
            self.result["active"] = self.active

    def snapshot(self) -> dict[str, Any]:
        with self.lock:
            value = dict(self.result)
            value["zones"] = dict(self.result["zones"])
            value["detections"] = list(self.result["detections"])
        value["enabled"] = self.enabled
        value["available"] = self.available
        value["error"] = self.error
        return value

    def close(self) -> None:
        self.running = False
        if self.thread is not None:
            self.thread.join(timeout=1.0)

    def _loop(self) -> None:
        while self.running:
            if not self.active or self.detector is None:
                time.sleep(0.1)
                continue
            started = time.monotonic()
            try:
                # Timestamp the source frame, not when inference finishes.
                frame_at = self.frame_path.stat().st_mtime
                frame = cv2.imread(str(self.frame_path))
                if frame is None:
                    raise RuntimeError("camera frame is unavailable")
                detections = self.detector.infer(frame)
                result = self._analyse(frame.shape[:2], detections)
                result["inference_ms"] = round(
                    (time.monotonic() - started) * 1000, 1
                )
                result["updated_at"] = time.time()
                result["frame_at"] = frame_at
                result["active"] = True
                result["available"] = True
                with self.lock:
                    self.result = result
                self.error = ""
            except Exception as exc:
                self.error = str(exc)
            elapsed = time.monotonic() - started
            time.sleep(max(0.02, self.interval - elapsed))

    def _analyse(
        self,
        image_shape: tuple[int, int],
        detections: list[dict[str, Any]],
    ) -> dict[str, Any]:
        height, width = image_shape
        zones = {"left": 0.0, "center": 0.0, "right": 0.0}
        obstacles: list[dict[str, Any]] = []
        zone_ranges = {
            "left": (0.0, width * 0.38),
            "center": (width * 0.30, width * 0.70),
            "right": (width * 0.62, float(width)),
        }
        for detection in detections:
            label = str(detection["label"])
            if label not in self.obstacle_classes:
                continue
            x1, y1, x2, y2 = (float(value) for value in detection["box"])
            area_ratio = max(0.0, x2 - x1) * max(0.0, y2 - y1) / (width * height)
            bottom_ratio = y2 / height
            if area_ratio < self.minimum_area or bottom_ratio < 0.48:
                continue
            confidence = float(detection["confidence"])
            proximity_weight = max(0.2, bottom_ratio**2)
            score = area_ratio * confidence * proximity_weight
            for zone, (zone_left, zone_right) in zone_ranges.items():
                overlap = max(0.0, min(x2, zone_right) - max(x1, zone_left))
                if overlap > 0:
                    zones[zone] += score * overlap / max(1.0, x2 - x1)
            item = dict(detection)
            item["area_ratio"] = round(area_ratio, 4)
            obstacles.append(item)

        zones = {key: round(value, 4) for key, value in zones.items()}
        left_clearer = zones["left"] <= zones["right"]
        return {
            "center_blocked": zones["center"] >= self.center_threshold,
            "suggested_direction": "L" if left_clearer else "R",
            "zones": zones,
            "detections": obstacles[:12],
        }
