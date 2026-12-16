// A synthetic Metro module table shaped like Discord's (for the finder
// benchmark and tests): plain objects, ES modules with a default export,
// named functions, Flux-style stores with getName on the prototype,
// null-prototype proxies (catch-all and ordinary), an intl message proxy,
// modules that throw on init and modules with no exports. Factories require
// a few lower ids, as Metro modules require their dependencies.

export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function named(name, fn) {
  try {
    Object.defineProperty(fn, "name", { value: name, configurable: true });
  } catch (_) {
    /* ignore */
  }
  return fn;
}

const SHARED_PROPS = ["default", "Z", "ZP", "getState", "initialize", "displayName", "type", "render"];

/**
 * Builds the table. `kinds[id]` says what each module is; `props[id]` lists
 * the own props of its (default-first) export, `names[id]` a name a byName /
 * byStoreName filter would match.
 */
export function makeTable(n, seed) {
  const r = rng(seed || 1);
  const kinds = [];
  const props = [];
  const names = [];
  const deps = [];
  for (let id = 0; id < n; id++) {
    const x = r();
    let kind;
    if (x < 0.4) kind = "plain";
    else if (x < 0.6) kind = "esObject";
    else if (x < 0.7) kind = "esFunction";
    else if (x < 0.8) kind = "function";
    else if (x < 0.86) kind = "store";
    else if (x < 0.87) kind = "proxy";
    else if (x < 0.875) kind = "catchAll";
    else if (x < 0.88) kind = "throws";
    else if (x < 0.89) kind = "empty";
    else kind = "plain";
    if (id === 7) kind = "intl";
    kinds.push(kind);
    const count = 3 + Math.floor(r() * 12);
    const own = [];
    for (let k = 0; k < count; k++) own.push("p" + id + "_" + k);
    if (r() < 0.3) own.push(SHARED_PROPS[Math.floor(r() * SHARED_PROPS.length)]);
    props.push(own);
    names.push(kind === "store" ? "Store" + id : "Comp" + id);
    const d = [];
    const nd = id > 10 ? Math.floor(r() * 3) : 0;
    for (let k = 0; k < nd; k++) d.push(Math.floor(r() * id));
    deps.push(d);
  }

  function build(id, req) {
    for (let k = 0; k < deps[id].length; k++) {
      try {
        req(deps[id][k]);
      } catch (_) {
        /* a broken dependency: Metro would throw here too; keep going */
      }
    }
    const kind = kinds[id];
    const own = props[id];
    const obj = {};
    for (let k = 0; k < own.length; k++) obj[own[k]] = k % 2 ? k : function () { return k; };
    switch (kind) {
      case "plain":
        return obj;
      case "esObject": {
        const m = { __esModule: true, default: obj };
        m.extra = id;
        return m;
      }
      case "esFunction": {
        const fn = named(names[id], function () { return null; });
        for (let k = 0; k < own.length; k++) fn[own[k]] = obj[own[k]];
        return { __esModule: true, default: fn };
      }
      case "function": {
        const fn = named(names[id], function () { return null; });
        fn.displayName = names[id];
        for (let k = 0; k < own.length; k++) fn[own[k]] = obj[own[k]];
        return fn;
      }
      case "store": {
        const name = names[id];
        const proto = { getName: function () { return name; }, getState: function () { return null; }, emitChange: function () {} };
        const s = Object.create(proto);
        for (let k = 0; k < own.length; k++) s[own[k]] = obj[own[k]];
        s._dispatchToken = "ID_" + id; // every Flux store registered with the dispatcher has one
        return s;
      }
      case "proxy": {
        const t = Object.create(null);
        for (let k = 0; k < own.length; k++) t[own[k]] = obj[own[k]];
        return new Proxy(t, { get: function (target, p) { return target[p]; } });
      }
      case "catchAll":
        return new Proxy(Object.create(null), { get: function (_t, p) { return typeof p === "string" ? function () {} : undefined; } });
      case "intl": {
        const t = {};
        if (typeof Symbol === "function" && Symbol.toStringTag) t[Symbol.toStringTag] = "IntlMessagesProxy";
        return new Proxy(t, { get: function (target, p) { return p in target ? target[p] : "message"; } });
      }
      case "throws":
        throw new Error("module " + id + " is broken");
      case "empty":
      default:
        return undefined;
    }
  }

  return { n: n, kinds: kinds, props: props, names: names, build: build };
}

/**
 * A fresh Metro over the table (MetroDefined from src/metro.ts): nothing is
 * initialised until `boot` or a finder requires it; a factory runs once.
 */
export function makeMetro(table, idsOrder) {
  const modules = new Map();
  const failed = new Set();
  const ids = idsOrder || Array.from({ length: table.n }, function (_v, i) { return i; });
  let factoryRuns = 0;
  function req(id) {
    const known = modules.get(id);
    if (known) return known.exports;
    if (failed.has(id)) throw new Error("module " + id + " failed before");
    factoryRuns++;
    let exports;
    try {
      exports = table.build(id, req);
    } catch (e) {
      failed.add(id);
      throw e;
    }
    modules.set(id, { exports: exports });
    return exports;
  }
  return {
    defined: {
      ids: function () { return ids; },
      initialised: function (id) { return modules.has(id); },
      exportsOf: function (id) {
        const m = modules.get(id);
        return m ? m.exports : undefined;
      },
      load: function (id) {
        if (typeof id !== "number" || id < 0 || id >= table.n) return { ok: false, exports: undefined };
        try {
          return { ok: true, exports: req(id) };
        } catch (_) {
          return { ok: false, exports: undefined };
        }
      },
    },
    /** Initialises a fraction of the modules, as Discord's own startup would. */
    boot: function (fraction, seed) {
      const r = rng(seed || 7);
      for (let id = 0; id < table.n; id++) {
        if (r() < fraction) {
          try {
            req(id);
          } catch (_) {
            /* ignore */
          }
        }
      }
    },
    factoryRuns: function () { return factoryRuns; },
    initialisedCount: function () { return modules.size; },
  };
}

/**
 * What a set of ~15 Vendetta plugins asks for at start: findByProps with one
 * or two props, findByName, findByStoreName, some that match nothing (props a
 * newer Discord dropped), a few findAll-style calls and unkeyed filters.
 */
export function makeWorkload(table, seed) {
  const r = rng(seed || 3);
  const calls = [];
  function pickId(pred) {
    for (let tries = 0; tries < 10000; tries++) {
      const id = Math.floor(r() * table.n);
      if (pred(table.kinds[id])) return id;
    }
    return 0;
  }
  const usable = function (k) { return k === "plain" || k === "esObject" || k === "esFunction" || k === "function" || k === "store" || k === "proxy"; };
  for (let i = 0; i < 70; i++) {
    const id = pickId(usable);
    const p = table.props[id];
    calls.push(r() < 0.5 ? { kind: "props", args: [p[0]] } : { kind: "props", args: [p[0], p[1]] });
  }
  for (let i = 0; i < 12; i++) calls.push({ kind: "props", args: ["gone" + i, "alsoGone" + i] });
  for (let i = 0; i < 17; i++) calls.push({ kind: "store", args: [table.names[pickId(function (k) { return k === "store"; })]] });
  for (let i = 0; i < 3; i++) calls.push({ kind: "store", args: ["GoneStore" + i] });
  for (let i = 0; i < 12; i++) calls.push({ kind: "name", args: [table.names[pickId(function (k) { return k === "esFunction" || k === "function"; })]] });
  for (let i = 0; i < 3; i++) calls.push({ kind: "name", args: ["GoneComponent" + i] });
  for (let i = 0; i < 3; i++) calls.push({ kind: "propsAll", args: [["getState", "initialize", "render"][i]] });
  for (let i = 0; i < 2; i++) {
    const prop = table.props[pickId(usable)][2];
    calls.push({ kind: "fn", args: [prop] });
  }
  // shuffle, as plugins start in some order
  for (let i = calls.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = calls[i];
    calls[i] = calls[j];
    calls[j] = t;
  }
  return calls;
}

/** Runs the workload against an Eager; returns how many calls found something. */
export function runWorkload(eager, calls) {
  const f = eager.filters;
  let found = 0;
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    let v;
    switch (c.kind) {
      case "props": v = eager.find(f.byProps.apply(null, c.args)); break;
      case "store": v = eager.find(f.byStoreName(c.args[0])); break;
      case "name": v = eager.find(f.byName(c.args[0])); break;
      case "propsAll": v = eager.findAll(f.byProps(c.args[0])); if (!v.length) v = undefined; break;
      case "fn": {
        const p = c.args[0];
        v = eager.find(function (m) { return m[p] !== undefined; });
        break;
      }
    }
    if (v !== undefined) found++;
  }
  return found;
}
