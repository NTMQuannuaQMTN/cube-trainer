import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { makeFixtureVideo } from "./make-fixture-video";

export const ARTIFACTS = join(process.cwd(), "tests/e2e/.artifacts");

export default async function globalSetup() {
  const video = await makeFixtureVideo(ARTIFACTS);
  // Same bytes, different name: exercises the "looks similar" reattach path.
  const renamed = join(ARTIFACTS, "renamed-copy.webm");
  if (!existsSync(renamed)) copyFileSync(video, renamed);
  // A phone-style portrait clip, for the "not cropped" check.
  await makeFixtureVideo(ARTIFACTS, 3, { width: 360, height: 640 }, "portrait-solve.webm");
}
