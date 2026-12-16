// Start-up cost of the built core: builds it unminified ("none"), minified
// without renaming ("names", what scripts/build.mjs ships) and fully minified
// with keepNames ("full"), then times loading each one, with a fake Discord
// environment and no Discord bundle, in node and, with HERMES=/path/to/hermes,
// in the Hermes shell (eager compile, and -lazy, which is closer to how
// Hermes compiles a large source file on the phone).
//
//   HERMES=/path/to/hermes node bench/startup.mjs [--runs 21] [--json]
//
// Each time is the median wall time of a whole process run minus the median
// of the same run without the core (engine start, the fake environment), so
// it is parse + compile + run of the core's top level. PC numbers, not the
// phone's: compare the variants, don't read them as Discord's start-up time.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { coreBuildOptions, coreRoot } from "../scripts/build-options.mjs";
import { DEFAULT_NATIVE } from "../test/helpers/harness.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i === -1 ? fallback : process.argv[i + 1];
}
const runs = Number(arg("runs", 21));
const asJson = process.argv.includes("--json");
const dir = mkdtempSync(join(tmpdir(), "fushicho-startup-"));
const fakeEnv = readFileSync(join(coreRoot, "test", "fixtures", "fake-env.js"), "utf8");
const prelude = "globalThis.__testOptions = {};\n" + fakeEnv + "\n;globalThis.__fushicho_native = " + JSON.stringify(DEFAULT_NATIVE) + ";\n";
// Node would wait for the core's timers; the Hermes shell doesn't.
const done = "\n;(typeof print === \"function\" ? print : console.log)(typeof fushicho === \"object\" ? \"core\" : \"none\");\n" +
  "if (typeof process === \"object\" && process && typeof process.exit === \"function\") process.exit(0);\n";

function script(name, core) {
  const file = join(dir, name + ".js");
  writeFileSync(file, prelude + (core || "") + done);
  return file;
}

const engines = [{ name: "node", cmd: process.execPath, args: [] }];
if (process.env.HERMES) {
  engines.push({ name: "hermes", cmd: process.env.HERMES, args: ["-w"] });
  engines.push({ name: "hermes -lazy", cmd: process.env.HERMES, args: ["-w", "-lazy"] });
}

function median(xs) {
  const s = xs.slice().sort(function (a, b) { return a - b; });
  return s[s.length >> 1];
}

function timeRun(engine, file, expect) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = process.hrtime.bigint();
    const out = execFileSync(engine.cmd, engine.args.concat([file]), { encoding: "utf8" }).trim().split("\n").pop();
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    if (out !== expect) throw new Error(engine.name + " " + file + ": printed " + out);
  }
  return median(times);
}

const variants = {};
for (const minify of ["none", "names", "full"]) {
  const out = join(dir, "core-" + minify + ".js");
  await build(coreBuildOptions(out, minify));
  const code = readFileSync(out, "utf8");
  variants[minify] = { bytes: statSync(out).size, gzip: gzipSync(code).length, file: script("with-" + minify, code) };
}
const baseline = script("baseline", "");

const result = {};
for (const engine of engines) {
  const base = timeRun(engine, baseline, "none");
  result[engine.name] = { baselineMs: base };
  for (const minify of Object.keys(variants)) {
    result[engine.name][minify] = Math.max(0, timeRun(engine, variants[minify].file, "core") - base);
  }
}

const sizes = {};
for (const k of Object.keys(variants)) sizes[k] = { bytes: variants[k].bytes, gzip: variants[k].gzip };
if (asJson) {
  console.log(JSON.stringify({ runs, sizes, ms: result }, null, 2));
} else {
  const r2 = function (v) { return String(Math.round(v * 10) / 10); };
  console.log("variant".padEnd(10) + "bytes".padStart(10) + "gzip".padStart(10) + engines.map(function (e) { return (e.name + " ms").padStart(16); }).join(""));
  for (const k of Object.keys(variants)) {
    console.log(k.padEnd(10) + String(sizes[k].bytes).padStart(10) + String(sizes[k].gzip).padStart(10) + engines.map(function (e) { return r2(result[e.name][k]).padStart(16); }).join(""));
  }
  console.log("(median of " + runs + " runs, minus the run without the core; baseline " + engines.map(function (e) { return e.name + " " + r2(result[e.name].baselineMs) + " ms"; }).join(", ") + ")");
}
