"""Finding cube faces in a frame: cells between seams, grouped into 3×3 lattices.

Baseline, classical approach (no learning):
  1. Edges from lightness and colour; the regions between edges are candidate cells.
  2. Keep regions shaped like a facelet (convex, roughly four-sided, even colour).
  3. Group cells into faces: a face is a 3×3 lattice of cells of similar size. The
     background rarely makes such a lattice, which is what separates the cube's white
     from a white wall, or its red from a red shirt.
Each face comes with its 3×3 colours (None where nothing was seen, e.g. under a finger).
Which way up a face is, and which face of the cube it is, are left to later stages.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

WORK_WIDTH = 540

# Reference colours (OpenCV Lab, 0–255) of this cube's plastic, measured from a clip.
# Classification is nearest reference in a/b (hue) plus lightness for white.
COLOURS = ("white", "yellow", "green", "blue", "red", "orange")


@dataclass
class Cell:
    centre: np.ndarray  # (x, y) in work pixels
    size: float  # sqrt(area)
    colour: str | None
    lab: np.ndarray
    contour: np.ndarray


@dataclass
class Face:
    grid: list[list[str | None]]  # 3×3, row-major in lattice order
    centres: np.ndarray  # 3×3×2 predicted cell centres
    matched: int  # cells actually found on the lattice
    cells: list[Cell] = field(default_factory=list)


def classify(lab: np.ndarray, hsv: np.ndarray) -> str | None:
    """A cell's colour from its median Lab and HSV, or None if it isn't a cube colour."""
    h, s, v = (float(x) for x in hsv)
    if s < 60:
        return "white" if v > 150 else None
    if v < 70:
        return None
    # OpenCV hue is 0–180.
    if h < 6 or h >= 165:
        return "red"
    if h < 19:
        return "orange"
    if h < 38:
        return "yellow"
    if h < 88:
        return "green"
    if h < 135:
        return "blue"
    return None


def find_cells(img: np.ndarray) -> list[Cell]:
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    smooth = cv2.bilateralFilter(img, 7, 40, 7)
    slab = cv2.cvtColor(smooth, cv2.COLOR_BGR2LAB)
    edges = np.zeros(img.shape[:2], np.uint8)
    for ch, (lo, hi) in zip(cv2.split(slab), ((18, 50), (10, 30), (10, 30))):
        edges |= cv2.Canny(ch, lo, hi)
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8))
    n, labels, stats, _ = cv2.connectedComponentsWithStats(255 - edges, connectivity=4)
    area_lo = (img.shape[1] * 0.025) ** 2
    area_hi = (img.shape[1] * 0.16) ** 2
    cells: list[Cell] = []
    for k in range(1, n):
        x, y, w, h, area = stats[k]
        if not area_lo <= area <= area_hi or max(w, h) > 2.6 * min(w, h):
            continue
        mask = (labels[y : y + h, x : x + w] == k).astype(np.uint8)
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        c = max(contours, key=cv2.contourArea)
        hull = cv2.convexHull(c)
        if cv2.contourArea(c) / max(1.0, cv2.contourArea(hull)) < 0.82:
            continue
        poly = cv2.approxPolyDP(hull, 0.08 * cv2.arcLength(hull, True), True)
        if not 4 <= len(poly) <= 6:
            continue
        inner = cv2.erode(mask, np.ones((3, 3), np.uint8))
        if inner.sum() < 10:
            continue
        sel = inner.astype(bool)
        cell_lab = lab[y : y + h, x : x + w][sel]
        cell_hsv = hsv[y : y + h, x : x + w][sel]
        if np.median(np.abs(cell_lab[:, 1:].astype(int) - np.median(cell_lab[:, 1:], 0))) > 6:
            continue  # not an even colour
        med_lab = np.median(cell_lab, 0)
        med_hsv = np.median(cell_hsv, 0)
        colour = classify(med_lab, med_hsv)
        if colour is None:
            continue
        m = cv2.moments(c)
        centre = np.array([x + m["m10"] / m["m00"], y + m["m01"] / m["m00"]])
        cells.append(Cell(centre, float(np.sqrt(area)), colour, med_lab, c + np.array([x, y])))
    return cells


def group_faces(cells: list[Cell], max_faces: int = 3) -> list[Face]:
    """Find up to max_faces 3×3 lattices among the cells (greedy, best first)."""
    remaining = list(cells)
    faces: list[Face] = []
    while len(remaining) >= 4 and len(faces) < max_faces:
        best = _best_lattice(remaining)
        if best is None:
            break
        faces.append(best)
        used = {id(c) for c in best.cells}
        remaining = [c for c in remaining if id(c) not in used]
    return faces


def _best_lattice(cells: list[Cell]) -> Face | None:
    pts = np.array([c.centre for c in cells])
    sizes = np.array([c.size for c in cells])
    best: tuple[float, Face] | None = None
    for a, ca in enumerate(cells):
        d = np.linalg.norm(pts - pts[a], axis=1)
        near = [b for b in np.argsort(d)[1:9] if 0.7 * ca.size < d[b] < 1.9 * ca.size and 0.5 < sizes[b] / ca.size < 2]
        for i, b in enumerate(near):
            for c in near[i + 1 :]:
                u, v = pts[b] - pts[a], pts[c] - pts[a]
                cos = abs(np.dot(u, v)) / (np.linalg.norm(u) * np.linalg.norm(v))
                if cos > 0.6:
                    continue  # not two lattice directions
                face = _fit(cells, pts, pts[a], u, v)
                if face and (best is None or face.matched + _regularity(face) > best[0]):
                    best = (face.matched + _regularity(face), face)
    return best[1] if best and best[1].matched >= 5 else None


def _fit(cells: list[Cell], pts: np.ndarray, o: np.ndarray, u: np.ndarray, v: np.ndarray) -> Face | None:
    """Best 3×3 window of the lattice o + i·u + j·v (i, j in −2..2) containing o."""
    tol = 0.32 * min(np.linalg.norm(u), np.linalg.norm(v))
    best: Face | None = None
    for i0 in (-2, -1, 0):
        for j0 in (-2, -1, 0):
            grid: list[list[str | None]] = [[None] * 3 for _ in range(3)]
            centres = np.zeros((3, 3, 2))
            found: list[Cell] = []
            src, dst = [], []
            for r in range(3):
                for q in range(3):
                    p = o + (i0 + q) * u + (j0 + r) * v
                    centres[r, q] = p
                    d = np.linalg.norm(pts - p, axis=1)
                    k = int(np.argmin(d))
                    if d[k] < tol:
                        grid[r][q] = cells[k].colour
                        found.append(cells[k])
                        src.append((q, r))
                        dst.append(pts[k])
            if len(found) >= 4:
                # Refine with a homography so perspective is followed across the face.
                H, _ = cv2.findHomography(np.float32(src), np.float32(dst))
                if H is not None:
                    g = cv2.perspectiveTransform(np.float32([[(q, r) for q in range(3)] for r in range(3)]).reshape(-1, 1, 2), H)
                    centres = g.reshape(3, 3, 2)
            if best is None or len(found) > best.matched:
                best = Face(grid, centres, len(found), found)
    return best


def _regularity(face: Face) -> float:
    """0–1 bonus for cells of even size (a real face) over a ragged set."""
    s = np.array([c.size for c in face.cells])
    return float(max(0.0, 1 - s.std() / max(1e-6, s.mean())))


def fill_unseen(img: np.ndarray, face: Face) -> None:
    """Colour lattice positions with no cell from the pixels at the predicted centre (if they're a cube colour)."""
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    r_px = max(2, int(min(c.size for c in face.cells) * 0.2))
    for r in range(3):
        for q in range(3):
            if face.grid[r][q] is not None:
                continue
            x, y = face.centres[r, q].round().astype(int)
            if not (r_px <= x < img.shape[1] - r_px and r_px <= y < img.shape[0] - r_px):
                continue
            patch_h = hsv[y - r_px : y + r_px, x - r_px : x + r_px].reshape(-1, 3)
            patch_l = lab[y - r_px : y + r_px, x - r_px : x + r_px].reshape(-1, 3)
            face.grid[r][q] = classify(np.median(patch_l, 0), np.median(patch_h, 0))


def read_faces(img_bgr: np.ndarray) -> tuple[np.ndarray, list[Cell], list[Face]]:
    """Resize to the working width and find cells and faces. Returns (work image, cells, faces)."""
    scale = WORK_WIDTH / img_bgr.shape[1]
    img = cv2.resize(img_bgr, (WORK_WIDTH, round(img_bgr.shape[0] * scale)), interpolation=cv2.INTER_AREA)
    cells = find_cells(img)
    faces = group_faces(cells)
    for f in faces:
        fill_unseen(img, f)
    return img, cells, faces


BGR = {"white": (255, 255, 255), "yellow": (0, 230, 255), "green": (60, 200, 60), "blue": (200, 90, 20), "red": (40, 40, 220), "orange": (0, 140, 255)}


def draw(img: np.ndarray, cells: list[Cell], faces: list[Face]) -> np.ndarray:
    out = (img * 0.55).astype(np.uint8)
    for c in cells:
        cv2.drawContours(out, [c.contour], -1, BGR[c.colour or "white"], 1)
    for n, f in enumerate(faces):
        col = ((0, 255, 255), (255, 0, 255), (255, 255, 0))[n % 3]
        for r in range(3):
            for q in range(3):
                p = tuple(f.centres[r, q].round().astype(int))
                g = f.grid[r][q]
                cv2.circle(out, p, 7, BGR[g] if g else (90, 90, 90), -1)
                cv2.circle(out, p, 7, col, 1)
        cv2.polylines(out, [f.centres[[0, 0, 2, 2], [0, 2, 2, 0]].round().astype(np.int32)], True, col, 1)
    return out
