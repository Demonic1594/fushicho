// Runs the compat benchmarks (bench/*.js) on node and, when a Hermes CLI is
// given (HERMES=/path/to/hermes), on Hermes too. Synthetic data, not the
// phone: numbers compare implementations, they don't predict Discord's times.
//
//   node bench/run.mjs [--impl current|<git rev>] [--compare <git rev>] [--suite finders,storage,sha] [--json]
//
// --impl <rev> benchmarks src/compat/{eager,storage,sha256}.ts as they were
// at that git revision, so before/after runs use the same benchmark code.
// --compare <rev> runs that revision and the working tree and prints both.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const core = join(here, "..");
const compat = join(core, "src", "compat");

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i === -1 ? fallback : process.argv[i + 1];
}

const compare = arg("compare", null);
const suites = arg("suite", "finders,storage,sha").split(",");
const asJson = process.argv.includes("--json");
const opts = {
  suites,
  modules: Number(arg("modules", 5000)),
  reps: Number(arg("reps", 5)),
  walks: Number(arg("walks", 20)),
  items: Number(arg("items", 12000)),
  reads: Number(arg("reads", 100000)),
  burst: Number(arg("burst", 1000)),
};

function sourceOf(impl, name) {
  if (impl === "current") return null;
  return execFileSync("git", ["show", impl + ":core/src/compat/" + name + ".ts"], { cwd: core, encoding: "utf8" });
}

function underTest(impl) {
  return {
    name: "under-test",
    setup(b) {
      b.onResolve({ filter: /^under-test:/ }, (a) => ({ path: a.path.slice("under-test:".length), namespace: "under-test" }));
      b.onLoad({ filter: /.*/, namespace: "under-test" }, (a) => {
        const old = sourceOf(impl, a.path);
        return old == null
          ? { contents: readFileSync(join(compat, a.path + ".ts"), "utf8"), loader: "ts", resolveDir: compat }
          : { contents: old, loader: "ts", resolveDir: compat };
      });
    },
  };
}

const dir = mkdtempSync(join(tmpdir(), "fushicho-bench-"));

async function bundle(impl) {
  const file = join(dir, "bench-" + impl.replace(/[^A-Za-z0-9]/g, "_") + ".js");
  await build({
    entryPoints: [join(here, "main.js")],
    outfile: file,
    bundle: true,
    format: "iife",
    platform: "neutral",
    target: "es2016",
    define: { __BENCH_OPTS__: JSON.stringify(opts), __FUSHICHO_VERSION__: '"bench"' },
    plugins: [underTest(impl)],
    logLevel: "silent",
  });
  return file;
}

function runOn(engine, file) {
  const cmd = engine === "node" ? process.execPath : process.env.HERMES;
  const args = engine === "node" ? [file] : ["-O", "-w", file];
  const text = execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim().split("\n").pop();
  const out = JSON.parse(text);
  if (out.error) throw new Error(engine + ": " + out.error);
  return out;
}

async function runImpl(impl) {
  const file = await bundle(impl);
  const r = { impl, node: runOn("node", file) };
  if (process.env.HERMES) r.hermes = runOn("hermes", file);
  return r;
}

function leaves(obj, prefix, out) {
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    const p = prefix ? prefix + "." + k : k;
    if (v && typeof v === "object") leaves(v, p, out);
    else if (typeof v === "number" || typeof v === "boolean") out[p] = v;
  }
  return out;
}

const fmt = (v) => (typeof v === "number" ? String(Number.isInteger(v) ? v : Math.round(v * 100) / 100) : String(v));

if (compare) {
  const before = await runImpl(compare);
  const after = await runImpl("current");
  if (asJson) {
    console.log(JSON.stringify({ before, after }, null, 2));
  } else {
    for (const engine of ["node", "hermes"]) {
      if (!before[engine]) continue;
      const a = leaves(before[engine], "", {});
      const b = leaves(after[engine], "", {});
      console.log("== " + engine + ": " + compare + " -> working tree");
      for (const k of Object.keys(b)) console.log(k.padEnd(44) + fmt(a[k]).padStart(12) + fmt(b[k]).padStart(12));
    }
  }
} else {
  const r = await runImpl(arg("impl", "current"));
  if (asJson) console.log(JSON.stringify(r, null, 2));
  else {
    for (const engine of ["node", "hermes"]) {
      if (!r[engine]) continue;
      console.log("== " + engine + " (" + r.impl + ")");
      const a = leaves(r[engine], "", {});
      for (const k of Object.keys(a)) console.log(k.padEnd(44) + fmt(a[k]).padStart(12));
    }
  }
}
