"""Turn the model's per-pixel output into faces: 3×3 colours of each visible face.

  1. Square centres are peaks of the heat map.
  2. Centres are grouped into faces by the predicted face direction (normal).
  3. Each group is fitted with a 3×3 lattice (a homography), so missing squares
     (under a finger, or a missed peak) still get a position.
  4. Each square's colour is the model's colour at that position, or None where it
     sees no cube (a finger).
Grids are ordered as seen in the image: row 0 at the top, column 0 at the left.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn.functional as F

from .model import FaceNet, split, to_input
from .render import COLOURS

INPUT_WIDTH = 288


@dataclass
class Face:
    normal: np.ndarray  # camera coordinates
    centres: np.ndarray  # 3×3×2, original frame pixels
    colours: list[list[str | None]]
    found: int  # squares with their own heat peak
    confidence: np.ndarray  # 3×3 colour probability


@dataclass
class Reading:
    faces: list[Face]
    seg: np.ndarray  # per-pixel class at model resolution
    heat: np.ndarray
    scale: float  # original pixels per model pixel


class FaceReader:
    def __init__(self, weights: str | Path, device: str | None = None):
        self.dev = torch.device(device or ("mps" if torch.backends.mps.is_available() else "cpu"))
        self.model = FaceNet().to(self.dev)
        self.model.load_state_dict(torch.load(weights, map_location=self.dev)["model"])
        self.model.eval()

    @torch.no_grad()
    def read(self, bgr: np.ndarray) -> Reading:
        scale = bgr.shape[1] / INPUT_WIDTH
        h = int(round(bgr.shape[0] / scale / 32)) * 32
        img = cv2.resize(bgr, (INPUT_WIDTH, h), interpolation=cv2.INTER_AREA)
        sy = bgr.shape[0] / h
        out = self.model(to_input(img[None]).to(self.dev)).float().cpu()
        seg, normal, heat = split(out)
        prob = F.softmax(seg, 1)[0].numpy()
        normal = normal[0].permute(1, 2, 0).numpy()
        heat = torch.sigmoid(heat[0]).numpy()
        faces = _faces(prob, normal, heat)
        for f in faces:
            f.centres = f.centres * np.array([scale, sy])
        return Reading(faces, prob.argmax(0), heat, scale)


def _peaks(heat: np.ndarray, thresh: float = 0.35) -> np.ndarray:
    mx = cv2.dilate(heat, np.ones((5, 5), np.uint8))
    ys, xs = np.where((heat >= mx) & (heat > thresh))
    return np.stack([xs, ys], 1).astype(float)


GROUP_DEG = 60.0  # loose: the window scoring separates faces better than noisy directions do
LATTICES_PER_GROUP = 3


def _faces(prob: np.ndarray, normal: np.ndarray, heat: np.ndarray, max_faces: int = 3) -> list[Face]:
    pts = _peaks(heat)
    if len(pts) < 3:
        return []
    H, W = heat.shape
    nrm = []
    for x, y in pts.astype(int):
        n = normal[max(0, y - 1) : y + 2, max(0, x - 1) : x + 2].reshape(-1, 3).mean(0)
        nrm.append(n / max(1e-6, np.linalg.norm(n)))
    nrm = np.array(nrm)
    # Group by direction, strongest peaks first.
    order = np.argsort(-heat[pts[:, 1].astype(int), pts[:, 0].astype(int)])
    groups: list[list[int]] = []
    means: list[np.ndarray] = []
    for i in order:
        for g, m in zip(groups, means):
            if np.dot(nrm[i], m) > np.cos(np.radians(GROUP_DEG)):
                g.append(i)
                break
        else:
            groups.append([i])
            means.append(nrm[i])

    # Candidate faces: up to two lattices per direction group (the cube and, say, a
    # patterned wall can share a direction), each scored on how cube-like it is.
    cands: list[tuple[float, Face, float]] = []
    for g in groups:
        left = list(g)
        for _ in range(LATTICES_PER_GROUP):
            if len(left) < 3:
                break
            lat = _lattice(pts[left], normal, prob)
            if lat is None:
                break
            centres, found, used = lat
            face, cube = _read(prob, centres, found, np.mean(nrm[left], 0))
            if cube >= 0.5:
                spacing = float(np.mean([np.linalg.norm(centres[1, 2] - centres[1, 0]), np.linalg.norm(centres[2, 1] - centres[0, 1])]) / 2)
                cands.append((found + 4 * cube, face, spacing))
            left = [k for j, k in enumerate(left) if j not in used]
    # The best face, then faces that touch the ones chosen (a cube's faces share edges).
    cands.sort(key=lambda c: -c[0])
    chosen: list[tuple[Face, float]] = []
    for _, face, spacing in cands:
        if len(chosen) >= max_faces:
            break
        if chosen:
            near = min(np.min(np.linalg.norm(face.centres.reshape(-1, 1, 2) - f.centres.reshape(1, -1, 2), axis=2)) for f, _ in chosen)
            overlap = min(np.linalg.norm(face.centres[1, 1] - f.centres[1, 1]) for f, _ in chosen)
            if near > 1.8 * spacing or overlap < 1.5 * spacing:
                continue
        chosen.append((face, spacing))
    return [f for f, _ in chosen]


def _read(prob: np.ndarray, centres: np.ndarray, found: int, n: np.ndarray) -> tuple[Face, float]:
    """Colours at the lattice positions, and the share of positions that look like cube."""
    H, W = prob.shape[1:]
    colours: list[list[str | None]] = [[None] * 3 for _ in range(3)]
    conf = np.zeros((3, 3))
    cube = 0.0
    for r in range(3):
        for q in range(3):
            x, y = centres[r, q].round().astype(int)
            if not (0 <= x < W and 0 <= y < H):
                continue
            p = prob[:, max(0, y - 1) : y + 2, max(0, x - 1) : x + 2].reshape(prob.shape[0], -1).mean(1)
            cube += 1 - p[0]
            k = int(np.argmax(p))
            if 1 <= k <= 6:
                colours[r][q] = COLOURS[k - 1]
                conf[r, q] = p[k]
    return Face(n / max(1e-6, np.linalg.norm(n)), centres, colours, found, conf), cube / 9


def _lattice(p: np.ndarray, normal: np.ndarray, prob: np.ndarray) -> tuple[np.ndarray, int, set[int]] | None:
    """Fit a 3×3 lattice to square centres of one face. Returns (3×3×2 centres, number matched, indices used).

    Next to a face, the neighbouring face's squares continue roughly in line with its
    lattice across the cube's edge, so a window can straddle the edge. Windows are
    scored on peaks matched and on the model's per-pixel direction and cube-ness at all
    nine positions: a real face points one way and is cube everywhere."""
    H, W = normal.shape[:2]
    best = None
    for a in range(len(p)):
        d = np.linalg.norm(p - p[a], axis=1)
        near = [b for b in np.argsort(d)[1:6] if d[b] > 1]
        for i, b in enumerate(near):
            for c in near[i + 1 :]:
                u, v = p[b] - p[a], p[c] - p[a]
                if abs(np.dot(u, v)) / (np.linalg.norm(u) * np.linalg.norm(v)) > 0.7:
                    continue
                tol = 0.35 * min(np.linalg.norm(u), np.linalg.norm(v))
                for i0 in (-2, -1, 0):
                    for j0 in (-2, -1, 0):
                        grid = np.array([[p[a] + (i0 + q) * u + (j0 + r) * v for q in range(3)] for r in range(3)]).reshape(9, 2)
                        dd = np.linalg.norm(grid[:, None, :] - p[None, :, :], axis=2)
                        k = dd.argmin(1)
                        ok = dd[np.arange(9), k] < tol
                        if ok.sum() < 3:
                            continue
                        xi = np.clip(grid[:, 0].round().astype(int), 0, W - 1)
                        yi = np.clip(grid[:, 1].round().astype(int), 0, H - 1)
                        inside = (grid[:, 0] >= 0) & (grid[:, 0] < W) & (grid[:, 1] >= 0) & (grid[:, 1] < H)
                        n9 = normal[yi, xi]
                        m = n9[inside].mean(0)
                        m /= max(1e-6, np.linalg.norm(m))
                        same = ((n9 @ m) > np.cos(np.radians(35))) & inside
                        cube = (1 - prob[0, yi, xi]) * inside
                        score = ok.sum() + 3 * same.mean() + 2 * cube.mean() - 0.001 * (np.linalg.norm(u) + np.linalg.norm(v))
                        if best is None or score > best[0]:
                            src = [(q, r) for r in range(3) for q in range(3)]
                            best = (score, [src[t] for t in range(9) if ok[t]], [p[k[t]] for t in range(9) if ok[t]], [int(k[t]) for t in range(9) if ok[t]])
    if best is None or len(best[1]) < 3:
        return None
    _, src, dst, idx = best
    src_a, dst_a = np.float32(src), np.float32(dst)
    Hm = cv2.findHomography(src_a, dst_a)[0] if len(src) >= 4 else None
    if Hm is None:
        A, _ = cv2.estimateAffine2D(src_a, dst_a)
        if A is None:
            return None
        Hm = np.vstack([A, [0, 0, 1]])
    grid = cv2.perspectiveTransform(np.float32([[(q, r) for q in range(3)] for r in range(3)]).reshape(-1, 1, 2), Hm).reshape(3, 3, 2)
    # A face in perspective has neighbouring squares of similar spacing; a wild
    # homography from few or wrong matches stretches the grid into a line.
    steps = np.concatenate([np.linalg.norm(np.diff(grid, axis=0), axis=2).ravel(), np.linalg.norm(np.diff(grid, axis=1), axis=2).ravel()])
    if steps.min() < 1 or steps.max() / steps.min() > 2.5:
        return None
    up = _upright(grid)
    return None if up is None else (up, len(src), set(idx))


def _upright(g: np.ndarray) -> np.ndarray | None:
    """Reorder a 3×3 grid so rows run down the image and columns run right (no mirror flips).
    The first two channels are image x, y; any further channels move with them."""
    cands = []
    x = g
    for flip in (False, True):
        y = x.transpose(1, 0, 2) if flip else x
        for k in range(4):
            y = np.rot90(y)
            col = y[1, 2, :2] - y[1, 0, :2]
            row = y[2, 1, :2] - y[0, 1, :2]
            if col[0] * row[1] - col[1] * row[0] <= 0:
                continue  # mirrored
            cands.append((row[1] / (np.linalg.norm(row) + 1e-6) + col[0] / (np.linalg.norm(col) + 1e-6), y.copy()))
    # A real face seen from outside is never mirrored; if every ordering is, the fit is wrong.
    return max(cands, key=lambda c: c[0])[1] if cands else None


BGR = {"white": (255, 255, 255), "yellow": (0, 230, 255), "green": (60, 200, 60), "blue": (220, 110, 20), "red": (40, 40, 220), "orange": (0, 140, 255)}
SEG_BGR = np.array([(0, 0, 0)] + [BGR[c] for c in COLOURS] + [(90, 90, 90)], np.uint8)


def draw(bgr: np.ndarray, reading: Reading) -> np.ndarray:
    out = (bgr * 0.5).astype(np.uint8)
    seg = cv2.resize(SEG_BGR[reading.seg], (bgr.shape[1], bgr.shape[0]), interpolation=cv2.INTER_NEAREST)
    mask = cv2.resize((reading.seg > 0).astype(np.uint8), (bgr.shape[1], bgr.shape[0]), interpolation=cv2.INTER_NEAREST) > 0
    out[mask] = (out[mask] * 0.5 + seg[mask] * 0.5).astype(np.uint8)
    rad = max(4, int(bgr.shape[1] / 60))
    for n, f in enumerate(reading.faces):
        ring = ((0, 255, 255), (255, 0, 255), (255, 255, 0))[n % 3]
        cv2.polylines(out, [f.centres[[0, 0, 2, 2], [0, 2, 2, 0]].round().astype(np.int32)], True, ring, max(1, rad // 3))
        for r in range(3):
            for q in range(3):
                p = tuple(int(v) for v in f.centres[r, q])
                c = f.colours[r][q]
                cv2.circle(out, p, rad, BGR[c] if c else (60, 60, 60), -1)
                cv2.circle(out, p, rad, ring, max(1, rad // 4))
        cv2.circle(out, tuple(int(v) for v in f.centres[0, 0]), rad // 2, (0, 0, 0), -1)  # marks row 0, column 0
    return out
