"""Synthetic training images of a stickerless cube, with per-pixel answers.

Each sample is a random scrambled cube, posed at random in front of a busy background,
partly covered by finger-like shapes, with random lighting, blur and noise. Targets:
  seg:    0 = not cube (background or finger), 1–6 = colour (COLOURS order), 7 = gap between pieces
  normal: the visible face's direction in camera coordinates (x right, y down, z away), per cube pixel
  heat:   a peak at the centre of every square of every visible face (also under fingers)
Rendering is flat polygons with OpenCV; a convex cube needs no depth sorting.
"""
from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

COLOURS = ("white", "yellow", "green", "blue", "red", "orange")
# The six face normals in cube coordinates, and the colour of each face when solved.
FACE_NORMALS = np.array([[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0]], float)  # U D F B R L
SOLVED_COLOUR = np.array([0, 1, 2, 3, 4, 5])  # U white, D yellow, F green, B blue, R red, L orange
# Base plastic colours (BGR) of a typical bright stickerless cube.
BASE_BGR = np.array([[225, 222, 222], [0, 215, 250], [60, 215, 40], [215, 110, 10], [45, 35, 225], [10, 110, 255]], float)
SKIN_BGR = np.array([[105, 135, 185], [80, 110, 165], [125, 155, 205], [70, 95, 140]], float)


def _facelets() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Solved cube: per facelet its centre (cube units, cube spans −1.5..1.5), normal and colour index."""
    pos, nor, col = [], [], []
    for f, n in enumerate(FACE_NORMALS):
        a = np.roll(np.abs(n), 1)  # an in-plane axis
        b = np.cross(n, a)
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                pos.append(1.5 * n + i * a + j * b)
                nor.append(n)
                col.append(SOLVED_COLOUR[f])
    return np.array(pos), np.array(nor), np.array(col)


SOLVED = _facelets()


def _rot(axis: int, quarter: int) -> np.ndarray:
    c, s = [(1, 0), (0, 1), (-1, 0), (0, -1)][quarter % 4]
    R = np.eye(3)
    i, j = [(1, 2), (2, 0), (0, 1)][axis]
    R[i, i], R[i, j], R[j, i], R[j, j] = c, -s, s, c
    return R


def scrambled(n_moves: int, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Apply random outer-layer quarter/half turns to the solved cube."""
    pos, nor, col = (x.copy() for x in SOLVED)
    for _ in range(n_moves):
        axis, layer, q = rng.integers(3), rng.choice([-1, 1]), rng.integers(1, 4)
        sel = pos[:, axis] * layer > 0.9  # facelets on that outer layer (coordinate ±1 or ±1.5)
        R = _rot(axis, q)
        pos[sel] = np.round(pos[sel] @ R.T * 2) / 2
        nor[sel] = np.round(nor[sel] @ R.T)
    return pos, nor, col


def random_rotation(rng: np.random.Generator) -> np.ndarray:
    q = rng.normal(size=4)
    q /= np.linalg.norm(q)
    w, x, y, z = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


@dataclass
class Sample:
    image: np.ndarray  # H×W×3 uint8 BGR
    seg: np.ndarray  # H×W uint8
    normal: np.ndarray  # H×W×3 float32 (0 where not cube)
    heat: np.ndarray  # H×W float32 0–1
    faces: list  # per visible face: 3×3×3 array of (x, y, colour index), not yet ordered


# Real cube-free backgrounds (photos of the room, made with tools/extract_backgrounds.py).
# Set CUBE_BACKGROUNDS to a folder of images; used for a share of samples when present.
_REAL: list[np.ndarray] | None = None


def _real_backgrounds() -> list[np.ndarray]:
    global _REAL
    if _REAL is None:
        import os
        from pathlib import Path

        folder = os.environ.get("CUBE_BACKGROUNDS")
        paths = sorted(Path(folder).glob("*.jpg")) if folder else []
        _REAL = [im for im in (cv2.imread(str(p)) for p in paths) if im is not None]
    return _REAL


def _real_crop(h: int, w: int, rng: np.random.Generator) -> np.ndarray | None:
    pool = _real_backgrounds()
    if not pool:
        return None
    src = pool[rng.integers(len(pool))]
    side = int(min(src.shape[:2]) * rng.uniform(0.25, 1.0))
    y, x = rng.integers(0, src.shape[0] - side + 1), rng.integers(0, src.shape[1] - side + 1)
    img = cv2.resize(src[y : y + side, x : x + side], (w, h), interpolation=cv2.INTER_AREA)
    if rng.random() < 0.5:
        img = img[:, ::-1]
    return np.clip(img * rng.uniform(0.8, 1.2, 3) + rng.normal(0, 6, 3), 0, 255).astype(np.uint8)


def _background(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    if rng.random() < 0.4:
        real = _real_crop(h, w, rng)
        if real is not None:
            return real
    c0, c1 = rng.uniform(20, 235, 3), rng.uniform(20, 235, 3)
    t = np.linspace(0, 1, h)[:, None, None] if rng.random() < 0.5 else np.linspace(0, 1, w)[None, :, None]
    img = (c0 * (1 - t) + c1 * t) * np.ones((h, w, 1))
    img = img.astype(np.uint8).copy()
    for _ in range(rng.integers(4, 30)):
        r = rng.random()
        if r < 0.35:
            colour = BASE_BGR[rng.integers(6)] * rng.uniform(0.4, 1.05)  # cube colours in the background
        elif r < 0.5:
            colour = SKIN_BGR[rng.integers(4)] * rng.uniform(0.6, 1.1)
        else:
            colour = rng.uniform(0, 255, 3)
        colour = tuple(float(x) for x in np.clip(colour, 0, 255))
        x, y = int(rng.uniform(-0.2, 1.2) * w), int(rng.uniform(-0.2, 1.2) * h)
        s = int(rng.uniform(0.03, 0.6) * w)
        kind = rng.integers(4)
        if kind == 0:
            cv2.ellipse(img, (x, y), (s, max(2, int(s * rng.uniform(0.15, 1)))), float(rng.uniform(0, 180)), 0, 360, colour, -1, cv2.LINE_AA)
        elif kind == 1:
            cv2.rectangle(img, (x, y), (x + s, y + int(s * rng.uniform(0.2, 2))), colour, -1)
        elif kind == 2:
            cv2.line(img, (x, y), (x + int(rng.normal() * s), y + int(rng.normal() * s)), colour, int(rng.integers(1, 12)), cv2.LINE_AA)
        else:  # a grid of small squares: a decoy that looks a bit like a cube face
            n, d = int(rng.integers(2, 5)), max(3, s // 4)
            for i in range(n):
                for j in range(n):
                    cv2.rectangle(img, (x + i * d, y + j * d), (x + i * d + d - 2, y + j * d + d - 2), tuple(float(v) for v in rng.uniform(0, 255, 3)), -1)
    for _ in range(rng.choice([0, 1, 2], p=[0.3, 0.4, 0.3])):
        _surface(img, rng)
    if rng.random() < 0.7:
        k = int(rng.integers(1, 6)) * 2 + 1
        img = cv2.GaussianBlur(img, (k, k), 0)
    return img


def _surface(img: np.ndarray, rng: np.random.Generator) -> None:
    """A large region in a cube colour (a pale wall with a pattern, a red shirt with folds,
    a wooden table): big areas the model must learn are not the cube."""
    h, w = img.shape[:2]
    pts = []
    cx, cy = rng.uniform(0, w), rng.uniform(0, h)
    for a in np.sort(rng.uniform(0, 2 * np.pi, int(rng.integers(4, 8)))):
        r = rng.uniform(0.3, 0.9) * w
        pts.append((cx + r * np.cos(a), cy + r * np.sin(a)))
    mask = np.zeros((h, w), np.uint8)
    cv2.fillPoly(mask, [np.int32(pts)], 255, cv2.LINE_AA)
    kind = rng.choice(["wall", "cloth", "wood"], p=[0.4, 0.4, 0.2])
    if kind == "wall":
        base = np.array([rng.uniform(170, 245)] * 3) + rng.normal(0, 8, 3)
    elif kind == "cloth":
        base = BASE_BGR[rng.integers(6)] * rng.uniform(0.35, 1.0)
    else:
        base = np.array([120, 140, 165]) * rng.uniform(0.7, 1.2)
    # Low-frequency shading (folds, light falloff).
    sh = cv2.resize(rng.uniform(0.6, 1.15, (4, 4)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    layer = np.clip(base[None, None, :] * sh[..., None], 0, 255)
    if kind == "wall" and rng.random() < 0.8:  # leaf or print pattern on a pale wall
        for _ in range(rng.integers(5, 30)):
            c = tuple(float(v) for v in np.clip(rng.choice([np.array([120, 150, 90]), np.array([90, 110, 70]), base * 0.8]) * rng.uniform(0.6, 1.2), 0, 255))
            cv2.ellipse(layer, (int(rng.uniform(0, w)), int(rng.uniform(0, h))), (int(rng.uniform(4, 40)), int(rng.uniform(2, 12))), float(rng.uniform(0, 180)), 0, 360, c, -1, cv2.LINE_AA)
    if kind == "wood":
        for y in range(0, h, int(rng.integers(3, 9))):
            cv2.line(layer, (0, y), (w, y + int(rng.normal(0, 10))), tuple(float(v) for v in base * rng.uniform(0.8, 1.1)), 1, cv2.LINE_AA)
    if kind == "cloth" and rng.random() < 0.5:  # a dark panel, like the shirt's black yoke
        cv2.fillPoly(layer, [np.int32([(rng.uniform(0, w), 0), (w, 0), (w, rng.uniform(0, h)), (rng.uniform(0, w), rng.uniform(0, h))])], (20.0, 20.0, 25.0))
    m = (mask.astype(np.float32) / 255)[..., None]
    img[:] = (img * (1 - m) + layer * m).astype(np.uint8)


def _palm(img: np.ndarray, seg: np.ndarray, centre: np.ndarray, size: float, rng: np.random.Generator) -> None:
    """A large skin-coloured blob covering part of the cube from one side (the hand holding it)."""
    ang = rng.uniform(0, 2 * np.pi)
    p = centre + np.array([np.cos(ang), np.sin(ang)]) * size * rng.uniform(0.75, 1.1)
    axes = (int(size * rng.uniform(0.4, 0.8)), int(size * rng.uniform(0.25, 0.5)))
    base = SKIN_BGR[rng.integers(4)] * rng.uniform(0.7, 1.15)
    centre_i, rot = tuple(int(v) for v in p), float(np.degrees(ang) + 90)
    cv2.ellipse(img, centre_i, axes, rot, 0, 360, tuple(float(v) for v in np.clip(base, 0, 255)), -1, cv2.LINE_AA)
    cv2.ellipse(img, centre_i, (int(axes[0] * 0.7), int(axes[1] * 0.6)), rot, 0, 360, tuple(float(v) for v in np.clip(base * 1.1, 0, 255)), -1, cv2.LINE_AA)
    cv2.ellipse(seg, centre_i, axes, rot, 0, 360, 0, -1)


def _finger(img: np.ndarray, seg: np.ndarray, centre: np.ndarray, size: float, rng: np.random.Generator) -> None:
    """A skin-coloured capsule entering over the cube from outside it."""
    ang = rng.uniform(0, 2 * np.pi)
    d = np.array([np.cos(ang), np.sin(ang)])
    start = centre + d * size * rng.uniform(0.7, 1.3)
    end = centre + d * size * rng.uniform(0.0, 0.6) + rng.normal(size=2) * size * 0.15
    thick = max(3, int(size * rng.uniform(0.2, 0.38)))
    base = SKIN_BGR[rng.integers(4)] * rng.uniform(0.7, 1.15)
    p0, p1 = tuple(int(v) for v in start), tuple(int(v) for v in end)
    for k, shade in ((1.0, 0.8), (0.7, 1.0), (0.35, 1.12)):
        cv2.line(img, p0, p1, tuple(float(v) for v in np.clip(base * shade, 0, 255)), max(1, int(thick * k)), cv2.LINE_AA)
    cv2.line(seg, p0, p1, 0, thick)


def render(rng: np.random.Generator, size: int = 256) -> Sample:
    h = w = size
    img = _background(h, w, rng)
    seg = np.zeros((h, w), np.uint8)
    normal = np.zeros((h, w, 3), np.float32)
    heat = np.zeros((h, w), np.float32)
    faces: list = []

    # Mostly scrambled, sometimes near-solved (big single-colour areas, as late in a solve).
    pos, nor, col = scrambled(int(rng.choice([0, 1, 2, 3, 25], p=[0.08, 0.08, 0.08, 0.08, 0.68]) if rng.random() < 0.5 else rng.integers(4, 30)), rng)
    R = random_rotation(rng)
    f = size * rng.uniform(1.0, 3.0)
    px = size * rng.uniform(0.22, 0.65)  # cube width in pixels
    z = f * 3.2 / px
    cx, cy = rng.uniform(0.2, 0.8) * w, rng.uniform(0.2, 0.8) * h
    T = np.array([(cx - w / 2) * z / f, (cy - h / 2) * z / f, z])

    def project(p: np.ndarray) -> np.ndarray:
        q = p @ R.T + T
        return np.stack([f * q[..., 0] / q[..., 2] + w / 2, f * q[..., 1] / q[..., 2] + h / 2], -1)

    light = np.array([rng.normal(0, 0.6), rng.normal(-0.5, 0.6), -1.0])
    light /= np.linalg.norm(light)
    amb, dif = rng.uniform(0.55, 0.95), rng.uniform(0.0, 0.45)
    gain = rng.uniform(0.88, 1.12, 3) * rng.uniform(0.8, 1.2)  # white balance and exposure
    palette = np.clip(BASE_BGR * rng.uniform(0.88, 1.08, (6, 1)) + rng.normal(0, 8, (6, 3)), 0, 255)
    gap = rng.uniform(0.03, 0.09)
    corner = rng.uniform(0.05, 0.2)
    body = rng.uniform(15, 50)
    SHIFT = 4  # sub-pixel polygon coordinates
    S = float(1 << SHIFT)

    for fn in FACE_NORMALS:
        n_cam = R @ fn
        centre_cam = R @ (1.5 * fn) + T
        if np.dot(n_cam, centre_cam) >= 0:
            continue  # facing away
        a = np.roll(np.abs(fn), 1)
        b = np.cross(fn, a)
        shade = min(1.15, amb + dif * max(0.0, -float(np.dot(n_cam, light))))
        quad = project(np.array([1.5 * fn + s * 1.5 * a + t * 1.5 * b for s, t in ((-1, -1), (1, -1), (1, 1), (-1, 1))]))
        qi = np.round(quad * S).astype(np.int32)
        cv2.fillPoly(img, [qi], tuple(float(v) for v in np.clip(body * shade * gain, 0, 255)), cv2.LINE_AA, SHIFT)
        cv2.fillPoly(seg, [qi], 7, 8, SHIFT)
        cv2.fillPoly(normal, [qi], tuple(float(v) for v in n_cam), 8, SHIFT)
        on_face = np.where(np.all(np.isclose(nor, fn), axis=1))[0]
        grid = np.zeros((3, 3, 3))
        for k in on_face:
            q, r = int(round(np.dot(pos[k], a))) + 1, int(round(np.dot(pos[k], b))) + 1
            grid[r, q, :2] = project(pos[k])
            grid[r, q, 2] = col[k]
        faces.append(grid)
        cell_px = np.linalg.norm(project(1.5 * fn + a) - project(1.5 * fn))
        sigma = max(1.0, 0.16 * cell_px)
        for k in on_face:
            c = pos[k]
            hs = 0.5 - gap / 2
            r = corner * hs
            octa = [(-hs + r, -hs), (hs - r, -hs), (hs, -hs + r), (hs, hs - r), (hs - r, hs), (-hs + r, hs), (-hs, hs - r), (-hs, -hs + r)]
            poly = project(np.array([c + s * a + t * b for s, t in octa]))
            pi = np.round(poly * S).astype(np.int32)
            colour = palette[col[k]] * shade * gain * rng.uniform(0.93, 1.05)
            cv2.fillPoly(img, [pi], tuple(float(v) for v in np.clip(colour, 0, 255)), cv2.LINE_AA, SHIFT)
            cv2.fillPoly(seg, [pi], int(col[k]) + 1, 8, SHIFT)
            u, v = project(c)
            x0, x1 = int(max(0, u - 3 * sigma)), int(min(w, u + 3 * sigma + 1))
            y0, y1 = int(max(0, v - 3 * sigma)), int(min(h, v + 3 * sigma + 1))
            if x0 < x1 and y0 < y1:
                xs, ys = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
                heat[y0:y1, x0:x1] = np.maximum(heat[y0:y1, x0:x1], np.exp(-((xs - u) ** 2 + (ys - v) ** 2) / (2 * sigma**2)))
        # Glossy highlight across part of the face.
        if rng.random() < 0.4:
            m = np.zeros((h, w), np.uint8)
            cv2.fillPoly(m, [qi], 255, 8, SHIFT)
            blob = np.zeros((h, w), np.float32)
            p = quad[rng.integers(4)] * 0.5 + quad.mean(0) * 0.5
            cv2.ellipse(blob, tuple(int(v) for v in p), (int(cell_px * rng.uniform(0.5, 2)), int(cell_px * rng.uniform(0.2, 0.8))), float(rng.uniform(0, 180)), 0, 360, 1.0, -1)
            blob = cv2.GaussianBlur(blob, (0, 0), cell_px * 0.4) * (m > 0) * rng.uniform(0.15, 0.5)
            img = np.clip(img * (1 - blob[..., None]) + 255 * blob[..., None], 0, 255).astype(np.uint8)

    centre_px = project(np.zeros(3))
    if rng.random() < 0.5:
        _palm(img, seg, centre_px, px, rng)
    for _ in range(rng.choice([0, 1, 2, 3, 4, 5], p=[0.15, 0.15, 0.2, 0.2, 0.15, 0.15])):
        _finger(img, seg, centre_px, px, rng)
    normal[seg == 0] = 0

    # Camera: motion blur, focus blur, noise, compression.
    if rng.random() < 0.55:
        L = int(rng.integers(3, 22))
        k = np.zeros((L, L), np.float32)
        ang = rng.uniform(0, np.pi)
        c = (L - 1) / 2
        cv2.line(k, (int(c - np.cos(ang) * c), int(c - np.sin(ang) * c)), (int(c + np.cos(ang) * c), int(c + np.sin(ang) * c)), 1.0, 1)
        img = cv2.filter2D(img, -1, k / max(1e-6, k.sum()))
    if rng.random() < 0.4:
        img = cv2.GaussianBlur(img, (0, 0), rng.uniform(0.5, 1.8))
    img = np.clip(img.astype(np.float32) + rng.normal(0, rng.uniform(1, 7), img.shape), 0, 255).astype(np.uint8)
    if rng.random() < 0.7:
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(40, 95))])
        img = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    return Sample(img, seg, normal, heat, faces)
