import type { Face } from "../cube/cube";
import type { ColorMap } from "../cube/colors";
import type { State } from "../cube/facelets";
import { netCells, SCRAMBLE_COLORS } from "../review/scramble";

const S = 14; // sticker
const G = 2; // gap between stickers
const FG = 5; // extra gap between faces
const PAD = 2;
const FACE_W = 3 * (S + G) - G;

const FACE_WORD: Record<Face, string> = { U: "Top", F: "Front", R: "Right", B: "Back", L: "Left", D: "Bottom" };
const SPOKEN_ORDER: readonly Face[] = ["U", "F", "R", "B", "L", "D"];

/** Unfolded cube: top above front; left, front, right, back across; bottom below. */
export function CubeNet({ state, colors = SCRAMBLE_COLORS, label }: { state: State; colors?: ColorMap; label: string }) {
  const cells = netCells(state, colors);
  const pos = (i: number) => PAD + i * (S + G) + Math.floor(i / 3) * FG;
  const width = PAD * 2 + 4 * FACE_W + 3 * (G + FG);
  const height = PAD * 2 + 3 * FACE_W + 2 * (G + FG);
  const desc = SPOKEN_ORDER.map((f) => `${FACE_WORD[f]}: ${cells.filter((c) => c.face === f).map((c) => c.color).join(", ")}`).join(". ");
  return (
    <svg className="cube-net" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} data-testid="scramble-net">
      <desc>{`Stickers row by row, left to right. ${desc}.`}</desc>
      {cells.map((c) => (
        <rect key={`${c.face}${c.row}-${c.col}`} x={pos(c.col)} y={pos(c.row)} width={S} height={S} rx={2.5} fill={c.hex} stroke="rgba(0,0,0,0.45)" strokeWidth={0.75} data-face={c.face} data-color={c.color} />
      ))}
    </svg>
  );
}
