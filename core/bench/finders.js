// Finder benchmark: a cold start (no cache file), a warm start (cache file
// from the cold start, fresh module table), the same finds again in one
// session, full walks over an initialised table, and the read-only
// `modules` table. createEager comes from the implementation under test.
import { createEager } from "under-test:eager";
import { makeMetro, makeTable, makeWorkload, runWorkload } from "./table.js";

const quiet = { info: function () {}, warn: function () {}, error: function () {}, debug: function () {} };

function now() {
  const p = globalThis.performance;
  return p && typeof p.now === "function" ? p.now() : Date.now();
}

function memStore(text) {
  const s = {
    text: text,
    saves: 0,
    saveMs: 0,
    load: function () { return Promise.resolve(s.text ? JSON.parse(s.text) : null); },
    save: function (data) {
      const t0 = now();
      // the old interface handed over the object, the new one the text
      const next = typeof data === "string" ? data : JSON.stringify(data);
      s.saveMs += now() - t0;
      s.saves++;
      s.text = next;
    },
  };
  return s;
}

function pick(st) {
  const out = {};
  ["finds", "walks", "cacheHits", "cacheMisses", "initialised", "failed", "tested", "ms", "initMs"].forEach(function (k) { if (typeof st[k] === "number") out[k] = st[k]; });
  return out;
}

export async function benchFinders(opts) {
  const n = opts.modules || 5000;
  const bootFraction = opts.boot == null ? 0.6 : opts.boot;
  const table = makeTable(n, 11);
  const calls = makeWorkload(table, 5);
  const realSetTimeout = globalThis.setTimeout;
  const timers = [];
  // Timers the finders start (cache save, ready() timeout) are collected, not run.
  globalThis.setTimeout = function (fn) { timers.push(fn); return timers.length; };
  const result = { modules: n, calls: calls.length };
  try {
    // ---- cold start
    const m1 = makeMetro(table);
    m1.boot(bootFraction, 9);
    const bootInits = m1.initialisedCount();
    const store1 = memStore(null);
    const e1 = createEager(m1.defined, quiet, "357.17 (357017)", store1, function () { return true; });
    await e1.ready();
    let t0 = now();
    const found1 = runWorkload(e1, calls);
    const coldMs = now() - t0;
    t0 = now();
    e1.flushCache();
    const flushMs = now() - t0;
    result.cold = { ms: coldMs, found: found1, factoryRuns: m1.factoryRuns() - bootInits, stats: pick(e1.stats()) };
    result.cacheFile = { bytes: store1.text ? store1.text.length : 0, saves: store1.saves, flushMs: flushMs };

    // ---- same finds again, same session (cache in memory, modules initialised)
    const reps = opts.reps || 5;
    t0 = now();
    for (let i = 0; i < reps; i++) runWorkload(e1, calls);
    result.again = { msPerRun: (now() - t0) / reps };

    // ---- full walks over an initialised table (unkeyed filters that match nothing)
    const walks = opts.walks || 20;
    t0 = now();
    for (let i = 0; i < walks; i++) e1.find(function (m) { return m.nothingHasThis === 1; });
    result.fullWalk = { msPerWalk: (now() - t0) / walks };
    t0 = now();
    for (let i = 0; i < walks; i++) e1.findAll(function (m) { return m.nothingHasThis === 1; });
    result.findAllWalk = { msPerWalk: (now() - t0) / walks };

    // ---- the modules table
    const mods = e1.modules;
    t0 = now();
    const keys = Object.keys(mods);
    let seen = 0;
    const sample = Math.min(keys.length, opts.moduleReads || 500);
    for (let i = 0; i < sample; i++) if (mods[keys[keys.length - 1 - i]]) seen++;
    result.modulesTable = { ms: now() - t0, reads: sample, keys: keys.length, seen: seen };

    // ---- warm start: new session, cache file from the cold start
    const m2 = makeMetro(table);
    m2.boot(bootFraction, 9);
    const boot2 = m2.initialisedCount();
    const store2 = memStore(store1.text);
    const savesBefore = store2.saves;
    const e2 = createEager(m2.defined, quiet, "357.17 (357017)", store2, function () { return true; });
    await e2.ready();
    const keyedCalls = calls.filter(function (c) { return c.kind !== "fn"; });
    const unkeyedCalls = calls.filter(function (c) { return c.kind === "fn"; });
    t0 = now();
    const found2 = runWorkload(e2, keyedCalls);
    const warmMs = now() - t0;
    const keyedStats = pick(e2.stats());
    const keyedRuns = m2.factoryRuns() - boot2;
    t0 = now();
    runWorkload(e2, unkeyedCalls);
    const unkeyedMs = now() - t0;
    e2.flushCache();
    result.warm = {
      ms: warmMs, found: found2, factoryRuns: keyedRuns, stats: keyedStats, rewroteCache: store2.saves - savesBefore,
      unkeyed: { calls: unkeyedCalls.length, ms: unkeyedMs, factoryRuns: m2.factoryRuns() - boot2 - keyedRuns },
    };
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  return result;
}
