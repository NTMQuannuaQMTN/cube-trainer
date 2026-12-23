# Cube Coach (working name) — local CFOP practice prototype

A local-only web prototype for 3×3 solvers learning or improving CFOP. The pages are independent — open any of them directly from the top bar:

- **Trainer** — all 57 OLL and 21 PLL cases. First choose what to master: cases are grouped by type, and every case and group shows your past results (drill times, TPS, clean rate, recognition accuracy, how often it came up in reviewed solves). Presets pick the slowest, least reliable, misrecognised, or learning cases. Then train in one of two modes:
  - *Timed execution* — a solver-generated setup (never the algorithm reversed), a real timer, self-reported results, TPS per attempt;
  - *Recognition* — the cube is shown in 3D (PLL) or from the top (OLL); name the case as fast as you can.
  - *Colour neutral* (both modes) — pick which colours may be on top (yellow only, yellow & white, any colour, or any mix). Recognition cases are recoloured as a cube held that way would look; timed drills tell you how to hold your cube before each setup. Results are kept per top colour, so the chooser and Stats show which colours slow you down.
- **Algorithms** — the full OLL/PLL library by group with learning status. Each case page lets you choose which algorithm to master (main, alternatives, or your own) and compares them with your measured times. Your own algorithm is checked locally: a cube simulation confirms it solves the case (from any angle and with any AUF), and a transparent move-cost heuristic compares it with the main algorithm.
- **Stats** — results by group and by case: mean, Ao5/Ao12, TPS, clean rate, trend, recognition, with a chart and table view.
- **Review a solve** — open a local video (landscape or portrait; the whole frame is always shown), mark phase boundaries, pick the OLL and PLL cases, and optionally type in the scramble. *Suggest marks* scans the video on your device for where movement starts, stops and briefly pauses, and suggests a time for each boundary; filled-in suggestions stay labelled “Suggested” until you keep or change them. It measures movement only — it doesn't see the cube — so a regrip can look like a step ending. The scramble is checked (official face-turn notation), tidied up, and drawn as a net of the scrambled cube so you can compare it with yours. *Solution* takes the solve's moves (a reconstruction or a smart cube's move list, any notation, `// comments` allowed): the cube is replayed from the scramble one turn at a time and each step's end is read from the stickers — when the cross, each F2L pair, F2L, OLL and PLL were actually finished, on which colour, and which OLL and PLL came up. Turns given a video time (`R@3.21`) make the marks exact; untimed moves still name the cases and steer the motion suggestions with this solve's own turn counts. Without a scramble the start is worked out from the moves; if the moves don't solve the scramble, single-move fixes (a typo or a missed turn) are suggested. What you type is kept as typed, even if it can't be followed yet.
- **Next step** — transparent, rule-based coaching from your saved records.
- **History** — sessions, solve reviews, local data reset.

Everything runs in the browser. Videos are played from an object URL and never uploaded or stored; only annotations and file metadata are saved in `localStorage`. There is no backend, account, analytics, network access at runtime, or AI model. The “algorithm check” is a deterministic local simulation plus a published heuristic (see the *How the check works* section on any case page), not a language model.

The working name lives in `src/config/brand.ts` (plus the `<title>` in `index.html`).

## Run it

Requires Node ≥ 22.3.

```sh
npm ci
npm run build
npm run preview        # http://127.0.0.1:4917
# or, for development with hot reload:
npm run dev            # http://127.0.0.1:4917
```

Port 4917 is fixed with `strictPort`: if it is busy the server stops instead of picking another port.

## Checks

```sh
npm run typecheck      # TypeScript (tsc -b)
npm test               # Vitest unit tests (all 78 cases, setups, algorithm checker, step detection from moves, timer, markers, coaching rules, storage)
npm run build          # production build (adds a strict same-origin Content-Security-Policy)
npm run test:e2e       # Playwright browser tests against `vite preview`, using the installed Google Chrome
```

`npm run check` runs the first three. The browser tests generate a synthetic test video (a canvas animation recorded by Playwright) in `tests/e2e/.artifacts/`; set `SCREENSHOT_DIR` to choose where screenshots go.

## Layout

| Path | What |
| --- | --- |
| `src/cube/cube.ts` | Sticker cube model (moves, inversion, notation) |
| `src/cube/colors.ts` | Colour neutrality: the 24 ways to hold the cube and their colour mappings |
| `src/cube/facelets.ts` | Fast facelet-permutation engine: case keys, orbit sizes, permutation cycles, rotation normalisation |
| `src/training/caseData.ts` | The 57 OLL + 21 PLL cases: groups, names, algorithms |
| `src/training/cases.ts` | Case model built from the data (states, probabilities), last-layer classification |
| `src/training/setup.ts`, `setupWorker.ts`, `setupClient.ts` | Setup generation with the min2phase solver in a web worker |
| `src/training/algorithms.ts` | Algorithm metrics (STM/HTM/QTM/ETM), solve check and comparison |
| `src/review/motion.ts` | Motion analysis: finds the solve and its pauses, matches pauses to steps, fills empty marks |
| `src/review/motionScan.ts` | Reads frame-to-frame motion from a local video in the browser |
| `src/review/scramble.ts` | Scramble checking and normalising, and the cube-net layout |
| `src/review/solveState.ts` | State tracking: replays scramble + moves, finds each step's end from the cube's state, reads OLL/PLL, suggests typo fixes, turns it into marks |
| `src/review/markers.ts` | Boundary ordering/validation, skips, phase breakdown, video-metadata matching |
| `src/timer/` | Pure timer state machine, keyboard/focus binding, React hook |
| `src/coach/` | Rule-based recommendations and statistics |
| `src/storage/` | Data model, versioned storage with validation, demo data |
| `src/views/` | The screens (`trainer/` holds the case chooser and the two drills) |
| `tests/unit/` | Vitest tests |
| `tests/e2e/` | Playwright journey tests |

## Correctness of the cases and setups

- **Cases.** `tests/unit/cases.test.ts` classifies every possible last-layer state and checks that the 57 OLL and 21 PLL classes together cover all of them (orbit sizes sum to the full count), that each case is distinct, and that each case's probability matches its orbit size. Every algorithm (main and alternatives) is checked to solve its case in both this project's engine and [cubing.js](https://github.com/cubing/cubing.js). Numbering, names, groups and probabilities are compared against an independently transcribed reference list (CubeSkills OLL/PLL PDFs, test fixture only), and structural checks confirm each group's description (e.g. "corners only" cases leave edges in place).
- **Setups.** For a timed attempt, the app builds a random state of the chosen case (random pre-AUF, and a random permutation/AUF around it) and asks the min2phase two-phase solver for a solution; the setup is that solution inverted, so it looks like a short scramble rather than the algorithm reversed. Each setup is verified to produce the case, and if it would reveal the algorithm it is regenerated. `tests/unit/setup.test.ts` checks three setups for every case in both engines.
- **Suggested marks.** `tests/unit/motion.test.ts` runs the analysis on synthetic motion traces with known step times (inspection movement, missing pauses, hands that only slow down between steps, pauses too close to the end, PLL skip, low sample rate). The browser test scans a generated clip that turns and pauses on a known schedule and checks every suggested gap is within 0.35 s of the schedule. One real phone clip (handheld solve, portrait) has been checked by eye: the suggested cross mark matches the regrip after the cross; the later marks there were not checked against the cube, and movement after the solve (reaching for the phone) made the suggested end about 1.4 s late.
- **Steps from moves.** `tests/unit/solveState.test.ts` follows six hand-written CFOP reconstructions (one step per line, `// label`) whose labels are true by construction — the start state is the inverse of the solution, held white on top and green in front — covering white, yellow, green and orange crosses, rotations, wide turns and slices, an XCross, an OLL skip and a PLL skip with a final adjustment. Every step must land on the exact turn its line ends, with and without the scramble, and timed turns must give marks the review accepts unchanged. `tests/unit/solveState.generated.test.ts` does the same for 400 generated solves (any of the 24 holds, inserts into four different slots, every OLL/PLL algorithm in the library): 2800/2800 boundaries on the exact turn, 800/800 cases, 400/400 cross colours. These are constructed solves, not human reconstructions; moves are typed or pasted, not yet read from the video.
- **Scrambles.** `tests/unit/scramble.test.ts` checks what is accepted and rejected, and that the net is drawn the right way round (after U, R and F turns every bordering sticker lands where a real cube puts it).
- **Colours.** `tests/unit/colors.test.ts` checks that the 24 colour mappings are real rotations (opposites stay opposite, up × front = right), and that for every case and every orientation the recoloured diagram equals what a real cube shows when held that way and given the setup.
- **Engine.** The facelet model agrees with cubing.js on 200 random move sequences covering every supported move type.

See `THIRD_PARTY_NOTICES.md` for dependencies and sources.
