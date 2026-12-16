// Storage benchmark: a large plugin storage (about 2 MB of JSON) behind the
// deep proxy: nested reads, a burst of sets, sets spread over time, and sets
// that change nothing. Timers are fake, so saves run when the test says.
import { fileBackend, loadStorage } from "under-test:storage";

const quiet = { info: function () {}, warn: function () {}, error: function () {}, debug: function () {} };

function now() {
  const p = globalThis.performance;
  return p && typeof p.now === "function" ? p.now() : Date.now();
}

function fakeTimers() {
  let t = 0;
  let seq = 0;
  let list = [];
  return {
    setTimeout: function (fn, ms) { seq++; list.push({ id: seq, at: t + (ms || 0), fn: fn }); return seq; },
    clearTimeout: function (id) { list = list.filter(function (x) { return x.id !== id; }); },
    advance: function (ms) {
      const until = t + ms;
      for (;;) {
        let next = null;
        for (let i = 0; i < list.length; i++) if (list[i].at <= until && (!next || list[i].at < next.at)) next = list[i];
        if (!next) break;
        list = list.filter(function (x) { return x !== next; });
        t = next.at;
        next.fn();
      }
      t = until;
    },
  };
}

function bigData(items) {
  const rules = [];
  for (let i = 0; i < items; i++) rules.push({ id: i, pattern: "word" + i + "\\b(?:x|y)", replace: "W" + i, flags: "gi", on: i % 3 !== 0, meta: { added: 1700000000000 + i, by: "user" + (i % 50) } });
  const cache = {};
  for (let i = 0; i < items / 2; i++) cache["k" + i] = "value " + i + " ".repeat(20);
  return { settings: { theme: "dark", counter: 0, nested: { deep: { flag: true } } }, rules: rules, cache: cache };
}

export async function benchStorage(opts) {
  const items = opts.items || 12000;
  const timers = fakeTimers();
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  globalThis.setTimeout = timers.setTimeout;
  globalThis.clearTimeout = timers.clearTimeout;
  const files = {};
  let writes = 0;
  let writeMs = 0;
  const io = {
    read: function (p) { return Promise.resolve(files[p] == null ? null : files[p]); },
    write: function (p, text) { writes++; files[p] = text; return Promise.resolve(true); },
  };
  const result = {};
  try {
    files["s.json"] = JSON.stringify(bigData(items));
    result.bytes = files["s.json"].length;
    const backend = fileBackend(io, "s.json", quiet);
    const realBackendSet = backend.set;
    backend.set = function (d) {
      const t0 = now();
      const r = realBackendSet(d);
      writeMs += now() - t0;
      return r;
    };
    let t0 = now();
    const stored = await loadStorage(backend, quiet);
    result.loadMs = now() - t0;
    const s = stored.proxy;

    // reads
    const reads = opts.reads || 100000;
    let sum = 0;
    t0 = now();
    for (let i = 0; i < reads; i++) {
      const r = s.rules[i % items];
      if (r.on) sum += r.meta.added & 1;
      if (s.settings.nested.deep.flag) sum++;
    }
    result.reads = { count: reads * 6, ms: now() - t0, sum: sum };

    // a burst of sets, then the debounced save
    const burst = opts.burst || 1000;
    writes = 0;
    writeMs = 0;
    t0 = now();
    for (let i = 0; i < burst; i++) s.settings.counter = i;
    const burstSetMs = now() - t0;
    t0 = now();
    timers.advance(5000);
    await Promise.resolve();
    result.burst = { sets: burst, setMs: burstSetMs, writes: writes, saveMs: writeMs };

    // sets spread over time (one every 100 ms for 10 s, like a slider or a counter)
    writes = 0;
    writeMs = 0;
    for (let i = 0; i < 100; i++) {
      s.settings.counter = 10000 + i;
      timers.advance(100);
      await Promise.resolve();
    }
    timers.advance(10000);
    await Promise.resolve();
    result.spread = { sets: 100, overMs: 10000, writes: writes, saveMs: writeMs };

    // sets that change nothing
    writes = 0;
    writeMs = 0;
    for (let i = 0; i < 20; i++) {
      s.settings.theme = "dark";
      timers.advance(2000);
      await Promise.resolve();
    }
    result.unchanged = { sets: 20, writes: writes, saveMs: writeMs };

    // an object stored again with the same content (serialised, not written)
    writes = 0;
    writeMs = 0;
    for (let i = 0; i < 5; i++) {
      s.settings.nested = { deep: { flag: true } };
      timers.advance(5000);
      await Promise.resolve();
    }
    result.sameContent = { sets: 5, writes: writes, saveMs: writeMs };
    await stored.flush();
    result.fileOk = JSON.parse(files["s.json"]).settings.counter === 10099;
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
  return result;
}
