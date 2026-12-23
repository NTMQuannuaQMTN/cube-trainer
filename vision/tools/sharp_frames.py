"""Save the sharpest frame near each given time (cube area crop): python tools/sharp_frames.py VIDEO OUTDIR T1 T2 ..."""
import sys
from pathlib import Path

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cubevision.video import frames  # noqa: E402

video, out, *times = sys.argv[1:]
Path(out).mkdir(parents=True, exist_ok=True)
for t in map(float, times):
    best = None
    for f in frames(video, start=max(0, t - 0.15), end=t + 0.15):
        h, w = f.image.shape[:2]
        crop = f.image[int(h * 0.38) : int(h * 0.78), int(w * 0.1) : int(w * 0.95)]
        sharp = cv2.Laplacian(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var()
        if best is None or sharp > best[0]:
            best = (sharp, f.t, f.image, crop)
    p = Path(out) / f"sharp-{best[1]:06.2f}.jpg"
    cv2.imwrite(str(p), best[2], [cv2.IMWRITE_JPEG_QUALITY, 92])
    cv2.imwrite(str(Path(out) / f"crop-{best[1]:06.2f}.jpg"), best[3], [cv2.IMWRITE_JPEG_QUALITY, 92])
    print(f"{t:6.2f} -> {best[1]:6.3f}  sharpness {best[0]:.0f}  {p}")
