# Cube vision lab

Experiments toward reading a solve from an ordinary phone video:

1. **Step times**: when the cross, each F2L pair, F2L, OLL and PLL finished.
2. **Moves**: the turns made, given the scramble.

This folder is separate from the app: the app doesn't import anything from here, and
nothing here is shipped. Everything runs locally; no services, no uploads.
Your own clips stay out of git: put them in `clips/` (ignored) or pass a path.
Anything made from them goes in `out/` (ignored).

## Setup and tools

```sh
cd vision
uv sync                      # Python 3.14, numpy, OpenCV, PyTorch, in vision/.venv
uv run python tools/render_preview.py out/render-preview.jpg 6      # look at training images
uv run python tools/train.py --steps 3500 --batch 16 --out out/models/face-reader.pt
uv run python tools/eval_synth.py out/models/face-reader.pt 300     # whole faces, synthetic
uv run python tools/eval_real.py out/models/face-reader.pt out/labelled/spots.json out/eval.jpg
```

| File | What it does |
|---|---|
| `cubevision/render.py` | Synthetic training images: a stickerless cube in a random state and pose, fingers and a palm over it, busy backgrounds (pale patterned walls, cloth in cube colours, wood), blur, noise, JPEG. Per-pixel answers: colour class, face direction, square centres. |
| `cubevision/model.py` | Small U-Net (4.9 M parameters) predicting those three per pixel. |
| `cubevision/reader.py` | Model output → faces: peaks of the centre map, grouped and fitted with 3×3 lattices; a window is chosen on peaks matched and on all nine positions pointing one way and being cube. |
| `cubevision/faces.py` | The first, classical attempt (kept for comparison). |
| `tools/eval_real.py` | Scores hand-labelled points of real frames (colour, or "not cube" on wall, shirt, fingers, table). Labels live in `out/` with the clip, not in git. |

## Plan

Both goals rest on one thing: **reading the visible faces of the cube in a frame**
(which face, which colours where). With that:

- Step times come from the cube's *state*, not its movement: the cross is done
  when each side face's bottom-centre matches its centre; a pair is in when a
  side's lower two rows of a column match; OLL is done when the top is one colour;
  PLL when every face is. That needs only the faces the camera can see.
- Moves come from following the state: the typed scramble gives the start, and
  between two readings the turns must explain the change.

## Results so far (one clip: IMG_3776.mov, handheld, portrait, stickerless cube)

| Approach | Result |
|---|---|
| Classical: cells between seams, grouped into 3×3 lattices (`cubevision/faces.py`) | 1 face found in 12 sample frames, and that one wrong |
| Learned, first 500 steps, simple backgrounds | Real labelled points 47/52 (90%), but read the wallpaper as white cube and the shirt as red cube, so most faces it built were background. Synthetic: 36% of faces found, 21% with every visible square right (after the lattice fixes). |
| **v2**: 3,500 steps, backgrounds with large pale patterned walls, cloth in cube colours, wood | Real: 49/52 points (94%); shirt and wall no longer read as cube; the 7.00 s face read exactly as labelled by eye; no face found in the two most covered frames. Synthetic: see below. |
| **v3-room**: v2 fine-tuned 1,500 steps with 40% backgrounds cropped from the first 3.3 s of the same clip (cube not in view) | Real: 47/52 points (90%); finds faces in more frames (top faces at 11.5 s and 15.8 s look right by eye) but also a false face on fingers read as white (9.63 s). Synthetic: 64% found, 54% fully right. Not clearly better than v2, and its real scores are optimistic (same clip). |

Synthetic, whole faces (300 images, 641 faces with ≥5 visible squares):

| Model | Centres detected | Faces found | Visible squares right (found faces) | Faces fully right |
|---|---|---|---|---|
| step 500 (simple backgrounds) | 73% | 36% | 82% | 21% |
| v2 | 90% | 63% | 92.5% | 53% |
| v3-room | 91% | 64% | 93.6% | 54% |

Why the classical baseline fails on this footage:

- **Stickerless cube**: same-coloured neighbours have no seam, so a solved face
  is one blob, not nine cells; exactly the states step detection needs.
- **Motion blur** in most frames during turns.
- **Fingers** cover part of every face most of the time.
- Background in cube colours (red shirt, green plants, white wall).

## Notes

- Training speed: about 0.7 s a step at batch 16 on the Apple GPU (M5). The network's
  first layer works at half resolution; at full resolution it was several times slower.
- The real-frame labels are few (3 frames, 52 points) and only checked by eye.

Ground truth needed from real solves: the actual step times, and the scramble.
