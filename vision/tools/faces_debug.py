"""Draw found cells and faces on frames: python tools/faces_debug.py VIDEO OUT.jpg T1 T2 ..."""
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cubevision.faces import draw, read_faces  # noqa: E402
from cubevision.video import frame_at  # noqa: E402

video, out, *times = sys.argv[1:]
tiles = []
for t in map(float, times):
    f = frame_at(video, t)
    img, cells, faces = read_faces(f.image)
    vis = draw(img, cells, faces)
    # Crop to the lower-middle part where the cube usually is, to keep the sheet readable.
    h = vis.shape[0]
    vis = vis[int(h * 0.38) : int(h * 0.78)]
    cv2.putText(vis, f"{f.t:.2f}s faces={len(faces)} " + " ".join(str(x.matched) for x in faces), (8, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
    print(f"{f.t:6.2f}s cells={len(cells):3d} faces=" + "; ".join(f"{x.matched}:{['/'.join((g or '-')[:1] for g in row) for row in x.grid]}" for x in faces))
    tiles.append(vis)
cols = 4
while len(tiles) % cols:
    tiles.append(np.zeros_like(tiles[0]))
sheet = np.vstack([np.hstack(tiles[i : i + cols]) for i in range(0, len(tiles), cols)])
Path(out).parent.mkdir(parents=True, exist_ok=True)
cv2.imwrite(out, sheet, [cv2.IMWRITE_JPEG_QUALITY, 85])
