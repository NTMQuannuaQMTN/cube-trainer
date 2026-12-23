"""Score whole-face reading on synthetic images: python tools/eval_synth.py WEIGHTS [N]

For each visible face with at least 5 squares not under a finger, find the read face
whose centre square is nearest the true one and compare all 9 colours (in upright order).
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cubevision.reader import FaceReader, _peaks, _upright  # noqa: E402
from cubevision.render import COLOURS, render  # noqa: E402

weights = sys.argv[1]
n = int(sys.argv[2]) if len(sys.argv) > 2 else 300
reader = FaceReader(weights)
rng = np.random.default_rng(777)
faces = found = squares = right = whole = 0
centres = peaked = 0
for _ in range(n):
    s = render(rng, size=288)
    r = reader.read(s.image)
    for g in s.faces:
        g = _upright(g)
        if g is None:
            continue  # seen exactly edge-on
        xy = g[..., :2].round().astype(int)
        inside = (xy[..., 0] >= 0) & (xy[..., 0] < 288) & (xy[..., 1] >= 0) & (xy[..., 1] < 288)
        seen = inside & (s.seg[np.clip(xy[..., 1], 0, 287), np.clip(xy[..., 0], 0, 287)] > 0)
        side = np.linalg.norm(g[1, 2, :2] - g[1, 0, :2]) / 2
        if seen.sum() < 5 or side < 6:
            continue  # mostly hidden, or seen edge-on
        faces += 1
        pk = _peaks(r.heat) * r.scale
        for i in range(3):
            for j in range(3):
                if seen[i, j]:
                    centres += 1
                    peaked += bool(len(pk)) and np.min(np.linalg.norm(pk - g[i, j, :2], axis=1)) < side * 0.4
        best = min(r.faces, key=lambda f: np.linalg.norm(f.centres[1, 1] - g[1, 1, :2]), default=None)
        if best is None or np.linalg.norm(best.centres[1, 1] - g[1, 1, :2]) > side * 0.5:
            continue
        found += 1
        ok = [best.colours[i][j] == COLOURS[int(g[i, j, 2])] for i in range(3) for j in range(3) if seen[i, j]]
        squares += len(ok)
        right += sum(ok)
        whole += all(ok)
print(f"visible square centres with a heat peak: {peaked}/{centres} ({peaked / max(1, centres):.0%})")
print(f"faces worth reading: {faces}; found {found} ({found / max(1, faces):.0%})")
print(f"visible squares read right (on found faces): {right}/{squares} ({right / max(1, squares):.1%})")
print(f"faces with every visible square right: {whole}/{faces} ({whole / max(1, faces):.0%})")
