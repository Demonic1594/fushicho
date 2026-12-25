// The esbuild options for dist/fushicho.js, shared by scripts/build.mjs and
// bench/startup.mjs (which builds the other variants to compare them).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { builtinsPlugin } from "./library.mjs";

export const coreRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(coreRoot, "package.json"), "utf8"));
export const version = pkg.version;

/**
 * "+e14ee25": the commit GitHub builds, as SemVer's build metadata; "" on a computer. Every
 * development build is version 0.1.0, so without it nobody can tell which one a phone has.
 * The loader's and the manager's versions end in the same (android/build.gradle.kts).
 */
export function buildSuffix(env) {
  const sha = env.GITHUB_SHA || "";
  return /^[0-9a-f]{40}$/.test(sha) ? "+" + sha.slice(0, 7) : "";
}

/**
 * How the core is shrunk:
 * - "names" (the default): only whitespace and comments go. Nothing is
 *   renamed or rewritten, so every function keeps its own name: Hermes stack
 *   traces in the log stay readable and anything that reads a function's
 *   name keeps working, with no extra code at run time. (esbuild's syntax
 *   minifier is left out on purpose: it drops the names of function
 *   expressions it thinks are unused, `var f = function info() {}` would
 *   then be named "f".)
 * - "none": as written (for comparing).
 * - "full": identifiers too, with esbuild's keepNames (each function gets its
 *   name back through a helper call at run time, but Hermes stack traces show
 *   the short names). Only for comparing.
 */
export function coreBuildOptions(outfile, minify = "names", build = buildSuffix(process.env)) {
  const shrink = minify === "none"
    ? { minify: false }
    : minify === "full"
      ? { minify: true, keepNames: true }
      : { minifyWhitespace: true, minifySyntax: false, minifyIdentifiers: false };
  return Object.assign({
    entryPoints: [join(coreRoot, "src", "index.ts")],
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
    sourcemap: false,
    plugins: [builtinsPlugin()],
    define: { __FUSHICHO_VERSION__: JSON.stringify(version), __FUSHICHO_BUILD__: JSON.stringify(build) },
    // The banner stays on its own first line: the version is readable at the top of the file.
    banner: { js: "/* Fushicho core " + version + build + " */" },
    logLevel: "warning",
  }, shrink);
}
