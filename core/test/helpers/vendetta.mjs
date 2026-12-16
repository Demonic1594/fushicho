// Helpers for tests of the Vendetta-format plugin API (src/compat/): install a
// fixture plugin of our own through the real installer, then start Discord
// again with its file so it runs with its `vendetta` object. No third-party
// plugin is ever run.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createWorld, DEFAULT_NATIVE } from "./harness.mjs";

export const sha = (s) => createHash("sha256").update(s).digest("hex");
export const plain = (v) => JSON.parse(JSON.stringify(v));

const BASE = "https://plugins.example.org/vd/api-probe/";

/** A fixture plugin that hands its `vendetta` object to the test as `globalThis.__vd`. */
export const PROBE = `(function () { globalThis.__vd = vendetta; return { onLoad: function () {} }; })()`;

export async function pump(w, rounds = 8, ms = 50) {
  for (let i = 0; i < rounds; i++) {
    w.tick(ms);
    await w.settle();
  }
}

const installs = new Map();

/** Installs `code` as a Vendetta plugin (once per code) and returns its plugin file. */
export async function installed(code = PROBE, noHash = false) {
  const key = (noHash ? "nohash:" : "") + code;
  if (installs.has(key)) return installs.get(key);
  const manifest = { name: "ApiProbe", description: "test", authors: [{ name: "Tess", id: "1" }], main: "index.js" };
  if (!noHash) manifest.hash = sha(code);
  const w = createWorld().loadCore();
  w.boot({});
  await w.settle();
  w.context.fetch = (url) => Promise.resolve({ status: 200, url, text: () => Promise.resolve(url.endsWith("manifest.json") ? JSON.stringify(manifest) : code) });
  let error;
  w.fushicho.plugins.installVendetta(BASE).catch((e) => { error = e; });
  await pump(w);
  if (error) throw error;
  const file = Object.keys(w.T.fs).find((k) => k.startsWith("plugins/vd-"));
  const out = { file, text: w.T.fs[file], source: BASE };
  installs.set(key, out);
  return out;
}

/**
 * A Discord start with the probe (or `code`) running.
 * @param {object} [o]
 * @param {Array<{id:number, code:string}>} [o.extraModules] Discord modules of our own for this test
 * @param {object} [o.native] native payload (defaults to the harness's)
 * @param {object} [o.options] fake-environment options (__test.options)
 * @param {string} [o.before] code run before Discord's bundle (e.g. globals a loader set)
 * @param {boolean} [o.noHash] install it from a manifest without `hash`
 * @param {Record<string,string>} [o.fs] files already there (e.g. an earlier start's module cache)
 */
export async function vdWorld(o = {}) {
  const plugin = await installed(o.code || PROBE, !!o.noHash);
  const w = createWorld({ native: o.native || DEFAULT_NATIVE, options: o.options });
  Object.assign(w.T.fs, o.fs || {});
  w.loadCore();
  if (o.before) w.run(o.before, "before.js");
  w.run(plugin.text, plugin.file);
  w.boot({ extraModules: o.extraModules || [] });
  await pump(w);
  const info = w.fushicho.plugins.list().find((p) => p.kind === "vendetta");
  assert.equal(info && info.running, true, info && info.error);
  return { w, vd: w.context.__vd, plugin, info };
}
