"""Preview synthetic samples with their targets: python tools/render_preview.py OUT.jpg [N] [SEED]"""
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cubevision.render import BASE_BGR, render  # noqa: E402

out = sys.argv[1]
n = int(sys.argv[2]) if len(sys.argv) > 2 else 8
rng = np.random.default_rng(int(sys.argv[3]) if len(sys.argv) > 3 else 0)
seg_bgr = np.vstack([[0, 0, 0], BASE_BGR, [90, 90, 90]]).astype(np.uint8)
rows = []
for _ in range(n):
    s = render(rng)
    nrm = ((s.normal * 0.5 + 0.5) * 255 * (s.seg > 0)[..., None]).astype(np.uint8)
    heat = cv2.cvtColor((s.heat * 255).astype(np.uint8), cv2.COLOR_GRAY2BGR)
    rows.append(np.hstack([s.image, seg_bgr[s.seg], nrm, heat]))
cv2.imwrite(out, np.vstack(rows))
# Check the scrambler keeps a legal cube: 9 of each colour and 54 distinct positions.
from cubevision.render import scrambled  # noqa: E402
pos, nor, col = scrambled(50, rng)
assert len({tuple(p) for p in pos}) == 54 and np.bincount(col).tolist() == [9] * 6
print("ok")
