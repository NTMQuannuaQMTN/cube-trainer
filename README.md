# Cube Coach (working name) — local CFOP practice prototype

A local-only web prototype for 3×3 solvers learning or improving CFOP:

1. **Review a solve** — open a local video, mark phase boundaries by hand, pick the PLL case.
2. **Next step** — transparent, rule-based coaching from your saved records.
3. **PLL trainer** — T, Jb, Ua, Ub, H, Z with generated diagrams, verified setups/algorithms, a real timer and self-reported results.
4. **History** — sessions, per-case statistics, solve reviews, local data reset.

Everything runs in the browser. Videos are played from an object URL and never uploaded or stored; only annotations and file metadata are saved in `localStorage`. There is no backend, account, analytics or AI model.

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
npm test               # Vitest unit tests (cube verification, timer, markers, coaching rules, storage)
npm run build          # production build (adds a strict same-origin Content-Security-Policy)
npm run test:e2e       # Playwright browser tests against `vite preview`, using the installed Google Chrome
```

`npm run check` runs the first three. The browser tests generate a synthetic test video (a canvas animation recorded by Playwright) in `tests/e2e/.artifacts/`; set `SCREENSHOT_DIR` to choose where screenshots go.

## Layout

| Path | What |
| --- | --- |
| `src/cube/cube.ts` | Small facelet cube model (moves, inversion, last-layer analysis) used for diagrams |
| `src/training/` | Case model (`types.ts`, set-agnostic so OLL could be added) and the PLL library (`pll.ts`) |
| `src/review/markers.ts` | Boundary ordering/validation, skips, phase breakdown, video-metadata matching |
| `src/timer/` | Pure timer state machine, keyboard/focus binding, React hook |
| `src/coach/` | Rule-based recommendations and statistics |
| `src/storage/` | Data model, versioned storage with validation, demo data |
| `src/views/` | The four screens |
| `tests/unit/` | Vitest tests |
| `tests/e2e/` | Playwright journey tests |

## Correctness of the PLL cases

Each case's setup is the inverse of its displayed algorithm (a practice setup, not a competition scramble). `tests/unit/pll-cases.test.ts` checks, for every case, with both this project's cube model and [cubing.js](https://github.com/cubing/cubing.js):

- the setup leaves F2L and centres solved and the last layer oriented;
- the setup produces exactly the expected last-layer permutation (no AUF offset);
- the displayed algorithm, including any final U', returns the cube to solved;
- an independent alternative algorithm solves the same state (allowing AUF).

It also checks that the facelet model agrees with cubing.js on 200 random move sequences covering every supported move type.

See `THIRD_PARTY_NOTICES.md` for dependencies and sources.
