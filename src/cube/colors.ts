/**
 * Colour neutrality. A case is defined with yellow on top and green in front
 * (the "home" orientation). Holding the cube another way — say white on top,
 * red in front — is a whole-cube rotation, so every sticker's colour changes
 * by the same mapping. The mapping is taken from the 24 real rotations, so
 * side colours always keep the standard (Western) colour scheme.
 */
import type { Face } from "./cube";
import { colorAt, FACE_ORDER, fromAlg, ROTATIONS } from "./facelets";

export type StickerColor = "yellow" | "white" | "green" | "blue" | "orange" | "red";
export const STICKER_COLORS: readonly StickerColor[] = ["yellow", "white", "green", "blue", "orange", "red"];

/** Colour of each face in the home orientation (yellow top, green front). */
export const HOME: Readonly<Record<Face, StickerColor>> = { U: "yellow", D: "white", F: "green", B: "blue", R: "orange", L: "red" };

/** Real sticker colours for drawing. Not brand colours. */
export const COLOR_HEX: Readonly<Record<StickerColor, string>> = {
  yellow: "#ffd500",
  white: "#ffffff",
  green: "#00a651",
  blue: "#0b5fd6",
  orange: "#ff7a00",
  red: "#d7192a",
};

export interface Orientation {
  top: StickerColor;
  front: StickerColor;
}

/** For drawing: the colour shown for a sticker whose home colour belongs to each face. */
export type ColorMap = Readonly<Record<Face, StickerColor>>;

export const HOME_ORIENTATION: Orientation = { top: "yellow", front: "green" };

const centre = (f: Face) => FACE_ORDER.indexOf(f) * 9 + 4;

/** All 24 ways to hold the cube, each with the colour at every face position. */
export const ORIENTATIONS: readonly (Orientation & { map: ColorMap })[] = ROTATIONS.map((rot) => {
  const s = fromAlg(rot);
  const map = Object.fromEntries(FACE_ORDER.map((f) => [f, HOME[colorAt(s, centre(f))]])) as Record<Face, StickerColor>;
  return { top: map.U, front: map.F, map };
});

const key = (o: Orientation) => `${o.top}/${o.front}`;
const BY_KEY = new Map(ORIENTATIONS.map((o) => [key(o), o]));

/** Colour mapping for a cube held with `o.top` on top and `o.front` in front. Throws for an impossible pair (e.g. opposite colours). */
export function colorMapFor(o: Orientation): ColorMap {
  const found = BY_KEY.get(key(o));
  if (!found) throw new Error(`No cube orientation has ${o.top} on top and ${o.front} in front`);
  return found.map;
}

export const HOME_MAP: ColorMap = colorMapFor(HOME_ORIENTATION);

/** The four colours that can be in front when `top` is on top. */
export function frontsFor(top: StickerColor): StickerColor[] {
  return ORIENTATIONS.filter((o) => o.top === top).map((o) => o.front);
}

export function isValidOrientation(o: Orientation): boolean {
  return BY_KEY.has(key(o));
}

/** A random way to hold the cube with one of `tops` on top and any matching colour in front. */
export function randomOrientation(tops: readonly StickerColor[], rng: () => number = Math.random): Orientation {
  const pool = tops.length ? tops : [HOME_ORIENTATION.top];
  const top = pool[Math.floor(rng() * pool.length)]!;
  const fronts = frontsFor(top);
  return { top, front: fronts[Math.floor(rng() * fronts.length)]! };
}

export const isStickerColor = (v: unknown): v is StickerColor => typeof v === "string" && (STICKER_COLORS as readonly string[]).includes(v);

/** Parse a comma-separated list of top colours (URL form); falls back to yellow only. */
export function parseTops(v: string | null): StickerColor[] {
  const set = new Set((v ?? "").split(",").filter(isStickerColor));
  const list = STICKER_COLORS.filter((c) => set.has(c));
  return list.length ? list : [HOME_ORIENTATION.top];
}

export const capitalise = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);
