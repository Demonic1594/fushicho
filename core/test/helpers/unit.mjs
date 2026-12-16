// Loads one source module (src/...) on its own for unit tests: bundled with
// esbuild to a temporary ES module, with the same target as the real build.
import { build } from "esbuild";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const coreRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "fushicho-unit-"));
const loaded = new Map();

export function loadSrc(rel) {
  if (!loaded.has(rel)) {
    const out = join(dir, rel.replace(/[^A-Za-z0-9]/g, "_") + ".mjs");
    loaded.set(rel, build({
      entryPoints: [join(coreRoot, rel)],
      outfile: out,
      bundle: true,
      format: "esm",
      platform: "neutral",
      target: "es2016",
      define: { __FUSHICHO_VERSION__: '"test"' },
      logLevel: "silent",
    }).then(() => import(pathToFileURL(out).href)));
  }
  return loaded.get(rel);
}

/** setTimeout/clearTimeout on globalThis that run only when `advance` says so. */
export function fakeTimers() {
  let t = 0;
  let seq = 0;
  let list = [];
  const real = { set: globalThis.setTimeout, clear: globalThis.clearTimeout };
  globalThis.setTimeout = (fn, ms) => {
    seq++;
    list.push({ id: seq, at: t + (ms || 0), fn });
    return seq;
  };
  globalThis.clearTimeout = (id) => {
    list = list.filter((x) => x.id !== id);
  };
  return {
    advance(ms) {
      const until = t + ms;
      for (;;) {
        let next = null;
        for (const x of list) if (x.at <= until && (!next || x.at < next.at)) next = x;
        if (!next) break;
        list = list.filter((x) => x !== next);
        t = next.at;
        next.fn();
      }
      t = until;
    },
    get pending() { return list.length; },
    restore() {
      globalThis.setTimeout = real.set;
      globalThis.clearTimeout = real.clear;
    },
  };
}

export function memLog() {
  const lines = [];
  const add = (level) => (...a) => lines.push(level + " " + a.map((x) => (x instanceof Error ? x.message : String(x))).join(" "));
  return { lines, info: add("info"), warn: add("warn"), error: add("error"), debug: add("debug"), has: (re) => lines.some((l) => re.test(l)) };
}
