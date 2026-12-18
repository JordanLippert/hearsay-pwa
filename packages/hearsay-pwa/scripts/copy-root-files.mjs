// npm only packs files that sit in the package folder, but README and LICENSE live
// at the repo root. Copied here right before packing; the copies are git-ignored.
import { copyFileSync } from "node:fs";

for (const file of ["README.md", "LICENSE"]) {
  copyFileSync(new URL(`../../../${file}`, import.meta.url), new URL(`../${file}`, import.meta.url));
}
