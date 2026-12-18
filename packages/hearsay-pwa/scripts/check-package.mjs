// Packaging check, run in CI: the tarball holds only what consumers need, and every
// `exports` entry resolves to a file that is actually in it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const ALLOWED = [/^package\.json$/, /^README\.md$/, /^LICENSE$/, /^dist\/.+\.(js|d\.ts)$/];

// `npm pack --dry-run` runs prepack (build + root files copy) and lists the tarball.
const [pack] = JSON.parse(
  execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts=false"], {
    encoding: "utf8",
    shell: process.platform === "win32",
  }),
);
const packed = new Set(pack.files.map((f) => f.path.replaceAll("\\", "/")));

const problems = [];
for (const path of packed) {
  if (!ALLOWED.some((re) => re.test(path))) problems.push(`unexpected file in tarball: ${path}`);
}
for (const required of ["package.json", "README.md", "LICENSE"]) {
  if (!packed.has(required)) problems.push(`missing from tarball: ${required}`);
}

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
for (const [subpath, target] of Object.entries(manifest.exports)) {
  const targets = typeof target === "string" ? [target] : Object.values(target);
  for (const file of targets) {
    if (!packed.has(file.replace(/^\.\//, ""))) problems.push(`exports["${subpath}"] -> ${file} is not in the tarball`);
  }
  // Resolve through the package's own name, the way a consumer's import would.
  const specifier = subpath === "." ? manifest.name : `${manifest.name}/${subpath.slice(2)}`;
  try {
    import.meta.resolve(specifier);
  } catch (err) {
    problems.push(`cannot resolve "${specifier}": ${err.message}`);
  }
}

// @huggingface/transformers (and its ONNX runtime) must stay out of an app's initial
// bundle: the compiled output may only import it dynamically, so bundlers split it into
// its own chunk.
const TRANSFORMERS = "@huggingface/transformers";
// `import x from`, `import "…"` and `export … from`, but not a dynamic `import("…")`.
const staticImport = new RegExp(`(^|\\n)\\s*(import(?!\\s*\\()|export)\\b[^;]*?["']${TRANSFORMERS}["']`);
let dynamicImports = 0;
for (const path of packed) {
  if (!path.endsWith(".js")) continue;
  const code = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  if (staticImport.test(code)) problems.push(`${path} imports ${TRANSFORMERS} statically`);
  if (code.includes(`import("${TRANSFORMERS}")`)) dynamicImports++;
}
if (dynamicImports === 0) problems.push(`no dynamic import("${TRANSFORMERS}") found in the compiled output`);

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`package ok: ${packed.size} files, ${Object.keys(manifest.exports).length} exports entries`);
