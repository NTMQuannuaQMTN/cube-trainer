"""Reading frames from a solve video, with their times."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

import cv2
import numpy as np


@dataclass
class Frame:
    index: int
    t: float  # seconds
    image: np.ndarray  # BGR, upright


def open_video(path: str | Path) -> cv2.VideoCapture:
    cap = cv2.VideoCapture(str(Path(path).expanduser()))
    if not cap.isOpened():
        raise SystemExit(f"Can't open video: {path}")
    return cap


def frames(path: str | Path, start: float = 0.0, end: float | None = None, every: int = 1, width: int | None = None) -> Iterator[Frame]:
    """Decode frames in order from start to end (seconds), keeping every n-th, optionally resized to a width."""
    cap = open_video(path)
    if start > 0:
        cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
    i = 0
    while True:
        ok, img = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
        if end is not None and t > end:
            break
        if i % every == 0:
            if width and img.shape[1] != width:
                img = cv2.resize(img, (width, round(img.shape[0] * width / img.shape[1])), interpolation=cv2.INTER_AREA)
            yield Frame(int(cap.get(cv2.CAP_PROP_POS_FRAMES)) - 1, t, img)
        i += 1
    cap.release()


def frame_at(path: str | Path, t: float, width: int | None = None) -> Frame:
    for f in frames(path, start=max(0.0, t - 0.05), width=width):
        if f.t >= t - 1e-3:
            return f
    raise SystemExit(f"No frame at {t:.2f} s")
