"""Save frames at given times: python tools/dump_frames.py VIDEO OUTDIR T1 T2 ..."""
import sys
from pathlib import Path

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cubevision.video import frame_at  # noqa: E402

video, out, *times = sys.argv[1:]
Path(out).mkdir(parents=True, exist_ok=True)
for t in map(float, times):
    f = frame_at(video, t)
    p = Path(out) / f"frame-{f.t:06.2f}.jpg"
    cv2.imwrite(str(p), f.image, [cv2.IMWRITE_JPEG_QUALITY, 90])
    print(p, f.image.shape)
