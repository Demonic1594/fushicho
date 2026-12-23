// Bundles src/index.ts into dist/fushicho.js: one IIFE, no runtime dependencies,
// syntax limited to what Hermes in Discord's React Native can run. Minified
// without renaming anything (see build-options.mjs), so names stay readable.
// Then compiles that file to Hermes bytecode next to it (see bytecode.mjs).
import { build } from "esbuild";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { coreBuildOptions, coreRoot } from "./build-options.mjs";
import { buildBytecode } from "./bytecode.mjs";
import { checkHermesSyntax } from "./check-syntax.mjs";
import { flameFile, withFlamePng } from "./flame-png.mjs";

const outfile = join(coreRoot, "dist", "fushicho.js");

// The flame icon PNG is generated from its path; refresh it when the path changed.
const flameSource = readFileSync(flameFile, "utf8");
const flameNext = withFlamePng(flameSource);
if (flameNext !== flameSource) {
  writeFileSync(flameFile, flameNext);
  console.log("updated FLAME_PNG in src/ui/flame.ts");
}

await build(coreBuildOptions(outfile));

const problems = checkHermesSyntax(readFileSync(outfile, "utf8"));
if (problems.length) {
  console.error("dist/fushicho.js uses syntax Hermes may not run:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("built dist/fushicho.js (" + statSync(outfile).size + " bytes), syntax check passed");
for (const line of buildBytecode(join(coreRoot, "dist"))) console.log(line);
