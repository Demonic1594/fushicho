// Bundles src/index.ts into dist/fushicho.js: one IIFE, no runtime dependencies,
// syntax limited to what Hermes in Discord's React Native can run.
import { build } from "esbuild";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkHermesSyntax } from "./check-syntax.mjs";
import { flameFile, withFlamePng } from "./flame-png.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const outfile = join(root, "dist", "fushicho.js");

// The flame icon PNG is generated from its path; refresh it when the path changed.
const flameSource = readFileSync(flameFile, "utf8");
const flameNext = withFlamePng(flameSource);
if (flameNext !== flameSource) {
  writeFileSync(flameFile, flameNext);
  console.log("updated FLAME_PNG in src/ui/flame.ts");
}

await build({
  entryPoints: [join(root, "src", "index.ts")],
  outfile,
  bundle: true,
  format: "iife",
  platform: "neutral",
  // Hermes (pre "Hermes V1") has no class syntax and runs async functions
  // only through generators; ES2016 makes esbuild lower async/await, object
  // spread, optional chaining, ?? and optional catch bindings. We write no
  // classes, and check-syntax rejects any that slip in.
  target: "es2016",
  charset: "utf8",
  legalComments: "none",
  minify: false,
  sourcemap: false,
  define: { __FUSHICHO_VERSION__: JSON.stringify(pkg.version) },
  banner: { js: "/* Fushicho core " + pkg.version + " */" },
  logLevel: "warning",
});

const problems = checkHermesSyntax(readFileSync(outfile, "utf8"));
if (problems.length) {
  console.error("dist/fushicho.js uses syntax Hermes may not run:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("built dist/fushicho.js (" + statSync(outfile).size + " bytes), syntax check passed");
