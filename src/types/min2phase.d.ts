/** Types for the min2phase solver module aliased in vite.config.ts. */
declare module "min2phase" {
  /** Builds the solver's lookup tables (~100 ms). */
  export function initialize(): void;
  /** Solves a 54-character URFDLB facelet string; returns moves separated by spaces. */
  export function solvePattern(facelets: string): string;
}
