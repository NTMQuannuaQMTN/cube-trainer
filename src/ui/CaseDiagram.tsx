import { useId, useMemo } from "react";
import type { Face } from "../cube/cube";
import { bestPostAuf, colorAt, cyclesOf, GEOMETRY, llPermutation, TOP_VIEW, type Slot, type State } from "../cube/facelets";
import type { TrainingCase } from "../training/cases";

/** Real sticker colours (yellow on top, green in front). Not brand colours. */
export const STICKER_COLORS: Record<Face, string> = {
  U: "#ffd500", // yellow
  D: "#ffffff", // white
  F: "#00a651", // green
  B: "#0b5fd6", // blue
  R: "#ff7a00", // orange
  L: "#d7192a", // red
};
/** Stickers that don't matter for an OLL case. */
const IGNORED = "#4a4d55";
export const COLOR_NAMES: Record<Face, string> = { U: "yellow", D: "white", F: "green", B: "blue", R: "orange", L: "red" };

const SLOT_WORDS: Record<Slot, string> = {
  UBL: "back-left corner",
  UB: "back edge",
  UBR: "back-right corner",
  UR: "right edge",
  UFR: "front-right corner",
  UF: "front edge",
  UFL: "front-left corner",
  UL: "left edge",
};
const SLOT_XZ: Record<Slot, [number, number]> = {
  UBL: [-1, -1], UB: [0, -1], UBR: [1, -1], UR: [1, 0], UFR: [1, 1], UF: [0, 1], UFL: [-1, 1], UL: [-1, 0],
};

const S = 28; // sticker size
const G = 3; // gap
const T = 9; // side sticker thickness
const PAD = 4;
const STEP = S + G;
const ORIGIN = PAD + T + G;
const SIZE = ORIGIN * 2 + 3 * STEP - G;

function slotCenter(slot: Slot): [number, number] {
  const [x, z] = SLOT_XZ[slot];
  return [ORIGIN + (x + 1) * STEP + S / 2, ORIGIN + (z + 1) * STEP + S / 2];
}

/** Describe piece movement in words, for screen readers. */
export function describeCycles(cycles: Slot[][]): string {
  if (!cycles.length) return "no pieces move";
  return cycles
    .map((c) =>
      c.length === 2
        ? `swaps the ${SLOT_WORDS[c[0]!]} and ${SLOT_WORDS[c[1]!]}`
        : `cycles ${c.map((s) => SLOT_WORDS[s]).join(" → ")} → back to the ${SLOT_WORDS[c[0]!]}`,
    )
    .join("; ");
}

interface Props {
  c: TrainingCase;
  /** Draw this state instead of the case's own (e.g. a different angle). */
  state?: State;
  size?: number;
  showArrows?: boolean;
  decorative?: boolean;
}

/** Top view of the last layer (front at the bottom), drawn from the cube engine. */
export function CaseDiagram({ c, state: given, size = 168, showArrows = true, decorative = false }: Props) {
  const markerId = useId();
  const { stickers, arrows, label } = useMemo(() => {
    const state = given ?? c.state;
    const oll = c.set === "OLL";
    const fill = (i: number) => {
      const f = colorAt(state, i);
      return oll ? (f === "U" ? STICKER_COLORS.U : IGNORED) : STICKER_COLORS[f];
    };
    const out: { x: number; y: number; w: number; h: number; fill: string }[] = [];
    TOP_VIEW.u.forEach((idx, k) => {
      out.push({ x: ORIGIN + (k % 3) * STEP, y: ORIGIN + Math.floor(k / 3) * STEP, w: S, h: S, fill: fill(idx) });
    });
    for (let k = 0; k < 3; k++) {
      out.push({ x: ORIGIN + k * STEP, y: PAD, w: S, h: T, fill: fill(TOP_VIEW.back[k]!) });
      out.push({ x: ORIGIN + k * STEP, y: ORIGIN + 3 * STEP, w: S, h: T, fill: fill(TOP_VIEW.front[k]!) });
      out.push({ x: PAD, y: ORIGIN + k * STEP, w: T, h: S, fill: fill(TOP_VIEW.left[k]!) });
      out.push({ x: ORIGIN + 3 * STEP, y: ORIGIN + k * STEP, w: T, h: S, fill: fill(TOP_VIEW.right[k]!) });
    }
    let arrowList: { from: [number, number]; to: [number, number]; both: boolean }[] = [];
    let text: string;
    if (oll) {
      const up = TOP_VIEW.u.filter((i) => colorAt(state, i) === "U").length;
      text = `${c.name}${c.nickname ? ` (${c.nickname})` : ""} diagram, viewed from above with the front at the bottom. Yellow marks stickers of the top colour; ${up} of 9 top stickers are yellow. Grey stickers don't matter for this case.`;
    } else {
      const cycles = cyclesOf(llPermutation(bestPostAuf(state).state));
      for (const cycle of cycles) {
        if (cycle.length === 2) arrowList.push({ from: slotCenter(cycle[0]!), to: slotCenter(cycle[1]!), both: true });
        else cycle.forEach((slot, i) => arrowList.push({ from: slotCenter(slot), to: slotCenter(cycle[(i + 1) % cycle.length]!), both: false }));
      }
      if (!showArrows) arrowList = [];
      const side = (idx: readonly number[]) => idx.map((i) => COLOR_NAMES[colorAt(state, i)]).join(", ");
      text = `${c.name} diagram, viewed from above with the front at the bottom. The top face is all yellow. Arrows show where pieces go: ${describeCycles(cycles)}. Side colours — back: ${side(TOP_VIEW.back)}; front: ${side(TOP_VIEW.front)}.`;
    }
    return { stickers: out, arrows: arrowList, label: text };
  }, [c, given, showArrows]);

  const shorten = (from: [number, number], to: [number, number], by: number): [number, number, number, number] => {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const len = Math.hypot(dx, dy);
    return [from[0] + (dx / len) * by, from[1] + (dy / len) * by, to[0] - (dx / len) * by, to[1] - (dy / len) * by];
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
        <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx="3" fill={s.fill} stroke="#0d0e10" strokeWidth="0.5" />
      ))}
      {arrows.map((a, i) => {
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

/* ---------------- 3D view (top, front and right faces) for recognition ---------------- */

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;
function project([x, y, z]: readonly [number, number, number], scale: number): [number, number] {
  return [(x - z) * COS30 * scale, -y * scale + (x + z) * SIN30 * scale];
}

/**
 * Isometric view of the cube from the front-right-top corner, as you would
 * hold it to recognise a case. Shows the U, F and R faces.
 */
export function CubeIso({ state, size = 200, label, ollOnly = false }: { state: State; size?: number; label: string; ollOnly?: boolean }) {
  const polys = useMemo(() => {
    const scale = 30;
    const out: { points: string; fill: string }[] = [];
    GEOMETRY.forEach((g, i) => {
      if (!(g.face === "U" || g.face === "F" || g.face === "R")) return;
      const n = g.normal;
      // Two unit vectors spanning the sticker's plane.
      const axes = [0, 1, 2].filter((a) => n[a] === 0);
      const corners: [number, number][] = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      const pts = corners.map(([a, b]) => {
        const p: [number, number, number] = [g.pos[0] + n[0] * 0.5, g.pos[1] + n[1] * 0.5, g.pos[2] + n[2] * 0.5];
        p[axes[0]!] = p[axes[0]!]! + a * 0.44;
        p[axes[1]!] = p[axes[1]!]! + b * 0.44;
        return project(p, scale);
      });
      const f = colorAt(state, i);
      const inLL = g.pos[1] === 1;
      const fill = ollOnly ? (f === "U" ? STICKER_COLORS.U : inLL ? IGNORED : "#2c2f35") : STICKER_COLORS[f];
      out.push({ points: pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "), fill });
    });
    return out;
  }, [state, ollOnly]);
  const r = 1.5 * 30;
  const w = 2 * r * COS30 * 2 + 10;
  return (
    <svg className="cube-iso" viewBox={`${-w / 2} ${-r * 2 - 5} ${w} ${r * 4 + 10}`} width={size} height={size} role="img" aria-label={label}>
      <title>{label}</title>
      {polys.map((p, i) => (
        <polygon key={i} points={p.points} fill={p.fill} stroke="#0d0e10" strokeWidth="1.2" strokeLinejoin="round" />
      ))}
    </svg>
  );
}
