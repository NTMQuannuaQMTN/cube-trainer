"""Save cube-free parts of frames as training backgrounds.

python tools/extract_backgrounds.py VIDEO OUTDIR T0 T1 [YMAX]
Saves the top YMAX (fraction of height, default 0.6) of every 3rd frame from T0 to T1.
Only use a time range and region where the cube is not visible: it is taught as "not cube".
"""
import sys
from pathlib import Path

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cubevision.video import frames  # noqa: E402

video, out, t0, t1, *rest = sys.argv[1:]
ymax = float(rest[0]) if rest else 0.6
Path(out).mkdir(parents=True, exist_ok=True)
n = 0
for f in frames(video, start=float(t0), end=float(t1), every=3):
    region = f.image[: int(f.image.shape[0] * ymax)]
    cv2.imwrite(str(Path(out) / f"{Path(video).stem}-{f.t:06.2f}.jpg"), region, [cv2.IMWRITE_JPEG_QUALITY, 90])
    n += 1
print(n, "backgrounds saved to", out)
