"""Score the face reader on hand-labelled points of real frames, and draw what it reads.

python tools/eval_real.py WEIGHTS LABELS.json OUT.jpg [extra times to draw...]
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cubevision.reader import FaceReader, draw  # noqa: E402
from cubevision.render import COLOURS  # noqa: E402
from cubevision.video import frame_at  # noqa: E402

weights, labels, out, *extra = sys.argv[1:]
spec = json.loads(Path(labels).read_text())
video = spec["video"]
reader = FaceReader(weights)
names = ["none", *COLOURS, "none"]  # class 7 (gap) counts as cube but no colour; treat as none for scoring
hits = total = 0
confusion: dict[tuple[str, str], int] = {}
tiles = []
times = [float(t) for t in spec["frames"]] + [float(t) for t in extra]
for t in times:
    f = frame_at(video, t)
    r = reader.read(f.image)
    pts = spec["frames"].get(str(t)) or spec["frames"].get(f"{t:g}") or []
    for x, y, want in pts:
        got = names[int(r.seg[min(r.seg.shape[0] - 1, int(y / f.image.shape[0] * r.seg.shape[0])), int(x / r.scale)])]
        hits += got == want
        total += 1
        if got != want:
            confusion[(want, got)] = confusion.get((want, got), 0) + 1
    vis = draw(f.image, r)
    for x, y, want in pts:
        cv2.circle(vis, (x, y), 10, (0, 0, 0), 3)
    h = vis.shape[0]
    vis = cv2.resize(vis[int(h * 0.3) : int(h * 0.8)], None, fx=0.45, fy=0.45)
    cv2.putText(vis, f"{f.t:.2f}s faces {len(r.faces)}", (8, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
    tiles.append(vis)
    print(f"{f.t:6.2f}s faces={len(r.faces)} " + " | ".join(
        f"found {fc.found}: " + " / ".join("".join((c or "-")[0] for c in row) for row in fc.colours) for fc in r.faces))
if total:
    print(f"labelled points: {hits}/{total} correct ({hits / total:.0%})")
    for (w, g), n in sorted(confusion.items(), key=lambda kv: -kv[1]):
        print(f"  {w} read as {g}: {n}")
cols = 4
while len(tiles) % cols:
    tiles.append(np.zeros_like(tiles[0]))
cv2.imwrite(out, np.vstack([np.hstack(tiles[i : i + cols]) for i in range(0, len(tiles), cols)]), [cv2.IMWRITE_JPEG_QUALITY, 85])
