# Reading a Rubik's cube solve from a phone video: progress report

I'd like a technical review of this approach, and advice on the next steps. The
specific questions are at the end.

## 1. Goal and constraints

**Product.** Cube Coach is a local web app (React + TypeScript, no backend) for practising the
CFOP speedsolving method. One feature reviews a recorded solve. The user marks when each
step ended (cross, four F2L pairs, F2L, OLL, PLL) and the app reports split times.

**Goal.** Get these from the video automatically:

1. **Step times**: when the cross, each F2L pair, OLL and PLL finished.
2. **Moves**: the turns made. The scramble is known, because the user types it in the app.

**Constraints.**

- Everything runs locally: no cloud services, no paid APIs, no model-provider calls.
- Downloading open-source packages is fine.
- The eventual target is in-browser (e.g. ONNX/WebGPU or OpenCV.js). For now, experiments run in Python.
- Hardware: Apple M5 laptop, PyTorch 2.15 with the Metal (MPS) backend, Python 3.14, OpenCV 5.1.

**What's already shipped.** The app suggests marks from motion alone:

- It computes the mean absolute frame difference on a 64-px greyscale copy.
- The solve is the largest burst of motion.
- Step ends are taken as lulls in that motion, assigned to steps by a dynamic-programming
  match against typical split fractions.

On the one real clip this found the cross, but motion alone can't tell a step end from a
regrip. That's why we're working on vision.

## 2. Data

There is only **one real clip**:

- iPhone, portrait 1080×1920, HEVC, 29.7 fps, 17.8 s.
- Handheld solve, about 12.5 s long, phone in a fixed position.
- Stickerless cube in bright plastic colours: white, yellow, green, blue, red, orange.

What makes it hard:

- **Fingers** cover part of every face most of the time.
- **Motion blur** in most frames during turns.
- **Background in cube colours**: a red shirt with a black yoke, a pale wall with green leaf
  wallpaper, a blue chair, and a wooden table.
- **No seams between same-coloured pieces.** Same-coloured neighbours have no visible seam,
  so a solved face looks like one blob.

**Ground truth is weak.**

- I hand-labelled 52 points on 3 sharp frames (7.00 s, 11.50 s, 15.77 s), each by eye.
- 28 points are on squares whose colour was clear. 24 are "not cube": wall, leaves, shirt,
  fingers, table, chair.
- There are no full face labels and no true step times yet.

## 3. Attempt 1: classical (failed)

**Method.**

1. Canny edges on bilateral-filtered Lab channels.
2. Connected regions between the edges become candidate cells, filtered by size, convexity,
   roughly four sides and even colour.
3. Colour by HSV rules.
4. Cells are grouped into 3×3 lattices: two neighbour vectors define an affine lattice, then a
   homography refines it.

**Result.** A face was found in 1 of 12 sample frames, and that one was wrong: the lattice
mixed two faces.

**Why it failed.**

- Solved or partly solved faces have no internal edges (stickerless cube).
- Motion blur.
- Fingers.
- Colour alone can't separate the cube from the background. A shaded white square (HSV V≈184)
  matches the wall (V≈179), and the shirt and skin overlap red and orange.

## 4. Attempt 2: a CNN trained on synthetic renders (current)

### 4.1 Synthetic data, rendered on the fly (about 6 ms per 256×256 sample)

**Cube.**

- 54 facelets, scrambled by random outer-layer turns, 0–30 moves.
- About a third of samples are near-solved (0–3 moves), to show big single-colour areas.

**Pose.**

- Random rotation (uniform quaternion) and perspective camera with focal length 1–3× the image size.
- Cube width 22–65% of the image, random position.
- Only faces pointing towards the camera are drawn (the cube is convex, so no depth sorting is needed).

**Appearance.**

- Dark body under each face.
- Each facelet drawn as an inset octagon (rounded square): gap 3–9%, corner 5–20%.
- Base colours jittered per image.
- Lambert shading (ambient 0.55–0.95, diffuse 0–0.45).
- White-balance and exposure gain.
- Glossy highlight blob on 40% of faces.

**Things covering the cube.**

- 0–5 finger capsules entering from outside the cube, 0.2–0.38 × cube width thick, shaded skin tones.
- A palm ellipse on 50% of samples.

**Backgrounds.**

- Gradient plus 4–30 random shapes. 35% are in cube colours and 15% in skin tones.
- Small grids of coloured squares as decoys.
- 0–2 large "surfaces" covering 30–70% of the image:
  - a pale wall with a leaf pattern;
  - cloth in a cube colour with low-frequency shading and optionally a dark panel;
  - wood grain.
- Optional blur.

**Camera effects.**

- Linear motion blur on 55% of samples, 3–21 px.
- Gaussian blur on 40%.
- Noise on all samples.
- JPEG compression (quality 40–95) on 70%.

**Per-pixel targets.**

- `seg`: 8 classes. 0 = not cube (background or finger), 1–6 = colour, 7 = gap/body.
- `normal`: the visible face's normal in camera coordinates, on cube pixels.
- `heat`: a Gaussian at every facelet centre of every visible face, including ones under
  fingers. Sigma is 0.16 × the projected facelet spacing.

### 4.2 Model and training

**Model.**

- U-Net, 4.9 M parameters, 5 levels, base width 32.
- The first block has stride 2, so the network runs at half resolution. The 12 output
  channels (8 seg logits, 3 normal, 1 heat logit) are bilinearly upsampled ×2.
- Full resolution was 3–4× slower on MPS.

**Loss.**

- Cross-entropy on seg, with the background class weighted 0.5.
- L1 on the normalised normal, on cube pixels.
- On heat: 10 × mean((σ(h) − t)² · (1 + 20t)).

**Training.**

- AdamW, OneCycle schedule, peak learning rate 2e-3, batch 16, 3,500 steps.
- About 0.7–0.9 s per step on MPS; a full run takes about 47 min.
- Data comes from 4 DataLoader workers.

### 4.3 From pixels to faces (post-processing)

1. **Peaks.** Square centres are peaks of the heat map: 5×5 non-maximum suppression,
   threshold 0.35.
2. **Grouping.** Peaks are grouped by predicted normal (within 60°), with up to 3 lattices per group.
3. **Lattice fit.** For each point and pair of near neighbours (an affine basis), try all
   nine 3×3 windows containing the point. Score each window as:
   peaks matched + 3 × (fraction of the 9 positions whose dense normal is within 35° of the
   window's mean) + 2 × (fraction of positions that are cube pixels).
   - The normal term exists because the neighbouring face's squares continue roughly in line
     across the cube's edge. Without it the best window often straddled two faces.
4. **Refinement.** Fit a homography from the matched points. Reject the grid if
   neighbouring spacings differ by more than 2.5×, which catches degenerate fits.
5. **Ordering.** Order the grid "upright" in the image: rows go down, columns go right, no mirror.
6. **Choosing faces.** Score each candidate face as matched + 4 × cube fraction. Require a
   cube fraction of at least 0.5.
   - Take the best face first.
   - Further faces must touch a face already chosen: nearest centres within 1.8 spacings,
     and face centres at least 1.5 spacings apart.
   - At most 3 faces.
7. **Colours.** Each position's colour is the argmax of the mean probability over 3×3 pixels,
   or "unknown" where the model sees no cube.

**At inference.** The frame (1080×1920) is resized to 288×512, so the cube is about 100–120 px
wide. Inputs were 256×256 crops during training; the network is fully convolutional.

## 5. Results

### Synthetic, whole faces

300 fresh renders at 288×288. 641 faces have at least 5 visible squares and are not edge-on.

| Model | Square centres detected | Faces found | Visible squares right (on found faces) | Faces with every visible square right |
|---|---|---|---|---|
| Early checkpoint (500 steps, simple backgrounds) | 73% | 36% | 82% | 21% |
| **v2** (3,500 steps, with the large-surface backgrounds) | 90% | 63% | 92.5% | 53% |
| **v3-room** (v2 fine-tuned 1,500 steps, lr 1e-3, 40% backgrounds cropped from the real clip) | 91% | 64% | 93.6% | 54% |

Per-pixel validation for v2: colour accuracy on cube pixels 93.8%, cube vs not cube 98.8%,
median normal error 6.0°.

### Real clip: 52 hand-labelled points

| Model | Correct | Errors |
|---|---|---|
| Early checkpoint, simple backgrounds | 47/52 | 2 shirt points read as red, 1 background point read as blue, 2 white squares read as not cube |
| v2 | 49/52 | 2 white squares and 1 green square read as not cube; no background point read as a cube colour |
| v3-room | 47/52 | 3 white, 1 red and 1 green read as not cube |

### Real clip: faces, judged by eye on overlays

- **Early checkpoint.** Read the wallpaper as white cube and the shirt as red cube, so most
  faces it built were on the background. The large-surface backgrounds in v2 fixed this.
- **v2.**
  - 7.00 s: the white face read as `orange white red / white white white / white white green`,
    exactly matching the by-eye reading. This is the cross-done state.
  - 13.20 s: the yellow top read as mostly yellow, which is plausible.
  - 11.5 s and 15.8 s: the grids straddle two faces.
  - 5.5 s and 9.63 s: heavily covered by fingers; no face found.
- **v3-room.**
  - 11.5 s and 15.8 s: top faces now read and look right by eye.
  - 9.63 s: a false face built from fingertips read as white.
  - 13.2 s: an extra tiny face over the fingers.
  - Net: not clearly better than v2. Its real-clip scores are also optimistic, because its
    background crops came from the same clip (the first 3.3 s, before the cube is picked up,
    with the cube not in view).

## 6. Caveats

- **One clip, one room, one cube, one person.** Nothing has been tested on a second clip.
- **Weak labels.** They're few, done by eye, and only for point colours. Face-level accuracy on
  real frames is judged by looking at overlays.
- **No true step times or move list yet,** so step detection isn't measured.
- **Mid-turn frames aren't rendered.** In synthetic data a layer is never part-way through a
  turn; motion blur is the only stand-in.
- **Finger colour.** Skin highlights are sometimes read as white.

## 7. Planned next steps

1. **Combine readings over time.** Use the known cube state rather than trusting single frames:
   - centres identify faces;
   - the state only changes by legal turns;
   - a completed step stays completed until the next step's moves.
   Step completion can then be read from the visible faces, for example:
   - cross: the side centres match the bottom-centre edge squares;
   - OLL: the top face is one colour;
   - PLL: solved.
2. **Get true step times** for the clip from the solver, and record a second clip with a better
   setup: phone on a stand, front and top faces visible, bright light, no cube-coloured clothing.
3. **Render layers mid-turn** and harder fingers (e.g. real hand masks, if a licence-free source exists).
4. **Moves later:** a search or HMM over turns between confident readings, starting from the typed scramble.

## 8. Questions for review

1. **Model design.** Is a dense U-Net with colour, normal and centre heat plus geometric
   post-processing a reasonable design? Would you instead predict the cube's 7–8 corner
   keypoints, or its full 6-DoF pose plus a 54-facelet classifier, so faces never need assembling?
2. **Synthetic-to-real gap.** Which changes to the synthetic data matter most here: mid-turn
   layers, realistic hands, lighting? Is a small fine-tune on a few real labelled frames worth it?
3. **Combining over time.** For step times, what's a robust way to combine noisy per-frame face
   readings with the cube-state constraints (an HMM over step completion, or something else)?
   And how should frames be weighted by blur or occlusion?
4. **Moves.** Is recovering the move sequence from a single handheld phone camera realistic,
   given fast fingertricks (8–10 turns per second) and frequent occlusion? Or should moves stay
   a smart-cube (Bluetooth) feature?
5. **Evaluation.** What minimal labelled real data would you collect first to measure progress
   honestly?
