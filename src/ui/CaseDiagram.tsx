import { useId, useMemo } from "react";
import {
  applyAlg,
  lastLayerPermutation,
  LL_SLOT_POS,
  permutationCycles,
  solvedCube,
  stickerAt,
  type Face,
  type LLSlot,
} from "../cube/cube";
import type { TrainingCase } from "../training/types";

/** Real sticker colours (yellow on top, green in front). Not brand colours. */
export const STICKER_COLORS: Record<Face, string> = {
  U: "#ffd500", // yellow
  D: "#ffffff", // white
  F: "#00a651", // green
  B: "#0b5fd6", // blue
  R: "#ff7a00", // orange
  L: "#d7192a", // red
};
const COLOR_NAMES: Record<Face, string> = { U: "yellow", D: "white", F: "green", B: "blue", R: "orange", L: "red" };

const SLOT_WORDS: Record<LLSlot, string> = {
  UBL: "back-left corner",
  UB: "back edge",
  UBR: "back-right corner",
  UR: "right edge",
  UFR: "front-right corner",
  UF: "front edge",
  UFL: "front-left corner",
  UL: "left edge",
};

const S = 28; // sticker size
const G = 3; // gap
const T = 9; // side sticker thickness
const PAD = 4;
const STEP = S + G;
const ORIGIN = PAD + T + G; // top-left of the U grid
const SIZE = ORIGIN * 2 + 3 * STEP - G;

function slotCenter(slot: LLSlot): [number, number] {
  const [x, , z] = LL_SLOT_POS[slot];
  return [ORIGIN + (x + 1) * STEP + S / 2, ORIGIN + (z + 1) * STEP + S / 2];
}

/** Describe the case's piece movement in words, for screen readers. */
export function describeCycles(cycles: LLSlot[][]): string {
  return cycles
    .map((c) =>
      c.length === 2
        ? `swaps the ${SLOT_WORDS[c[0]!]} and ${SLOT_WORDS[c[1]!]}`
        : `cycles ${c.map((s) => SLOT_WORDS[s]).join(" → ")} → back to the ${SLOT_WORDS[c[0]!]}`,
    )
    .join("; ");
}

export function CaseDiagram({ c, size = 168, showArrows = true, decorative = false }: { c: TrainingCase; size?: number; showArrows?: boolean; decorative?: boolean }) {
  const markerId = useId();
  const { stickers, arrows, label } = useMemo(() => {
    const state = applyAlg(solvedCube(), c.setup.moves);
    const out: { x: number; y: number; w: number; h: number; face: Face }[] = [];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const x = col - 1;
        const z = row - 1;
        out.push({ x: ORIGIN + col * STEP, y: ORIGIN + row * STEP, w: S, h: S, face: stickerAt(state, [x, 1, z], [0, 1, 0]) });
      }
    }
    for (let i = 0; i < 3; i++) {
      const v = i - 1;
      // Back (top strip), front (bottom strip), left and right strips, as seen from above.
      out.push({ x: ORIGIN + i * STEP, y: PAD, w: S, h: T, face: stickerAt(state, [v, 1, -1], [0, 0, -1]) });
      out.push({ x: ORIGIN + i * STEP, y: ORIGIN + 3 * STEP, w: S, h: T, face: stickerAt(state, [v, 1, 1], [0, 0, 1]) });
      out.push({ x: PAD, y: ORIGIN + i * STEP, w: T, h: S, face: stickerAt(state, [-1, 1, v], [-1, 0, 0]) });
      out.push({ x: ORIGIN + 3 * STEP, y: ORIGIN + i * STEP, w: T, h: S, face: stickerAt(state, [1, 1, v], [1, 0, 0]) });
    }
    const cycles = permutationCycles(lastLayerPermutation(state));
    const arrowList: { from: [number, number]; to: [number, number]; both: boolean }[] = [];
    for (const cycle of cycles) {
      if (cycle.length === 2) arrowList.push({ from: slotCenter(cycle[0]!), to: slotCenter(cycle[1]!), both: true });
      else
        cycle.forEach((slot, i) => {
          arrowList.push({ from: slotCenter(slot), to: slotCenter(cycle[(i + 1) % cycle.length]!), both: false });
        });
    }
    const sideColors = `Side colours of the top layer — back: ${[0, 1, 2]
      .map((i) => COLOR_NAMES[stickerAt(state, [i - 1, 1, -1], [0, 0, -1])])
      .join(", ")}; front: ${[0, 1, 2].map((i) => COLOR_NAMES[stickerAt(state, [i - 1, 1, 1], [0, 0, 1])]).join(", ")}.`;
    return {
      stickers: out,
      arrows: arrowList,
      label: `${c.name} diagram, viewed from above with the front at the bottom. The top face is all yellow. Arrows show where pieces go when solved: ${describeCycles(cycles)}. ${sideColors}`,
    };
  }, [c]);

  const shorten = (from: [number, number], to: [number, number], by: number): [number, number, number, number] => {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    return [from[0] + ux * by, from[1] + uy * by, to[0] - ux * by, to[1] - uy * by];
  };

  return (
    <svg className="case-diagram" viewBox={`0 0 ${SIZE} ${SIZE}`} width={size} height={size} {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": label })}>
      {!decorative && <title>{label}</title>}
      <defs>
        <marker id={`${markerId}-head`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#15161a" stroke="#fff" strokeWidth="1" />
        </marker>
      </defs>
      <rect x="0" y="0" width={SIZE} height={SIZE} rx="8" fill="#0d0e10" />
      {stickers.map((s, i) => (
        <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx="3" fill={STICKER_COLORS[s.face]} stroke="#0d0e10" strokeWidth="0.5" />
      ))}
      {showArrows &&
        arrows.map((a, i) => {
          const [x1, y1, x2, y2] = shorten(a.from, a.to, 9);
          return (
            <g key={i}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#fff" strokeWidth="5" strokeLinecap="round" opacity="0.9" />
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="#15161a"
                strokeWidth="2.6"
                strokeLinecap="round"
                markerEnd={`url(#${markerId}-head)`}
                markerStart={a.both ? `url(#${markerId}-head)` : undefined}
              />
            </g>
          );
        })}
    </svg>
  );
}
