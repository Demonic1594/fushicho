"use strict";
/*
 * A minimal stand-in for the Fushicho core, written from the plugin API
 * contract (docs/architecture.md §6). It is NOT the real core: it exists so
 * sample plugins can be tested in Node without Discord.
 *
 * What it models:
 *   - metro: a list of loaded module exports, filters, find, and waitFor
 *     (calls back once: straight away if loaded, else when the module loads).
 *   - patcher: before / after / instead with unpatch() that puts the
 *     original function back once no hook is left.
 *   - scoping: patches and waits made through a plugin's `api` are undone,
 *     newest first, after the plugin's stop().
 *   - log / ui.toast / storage: recorded so tests can inspect them.
 *   - settings: get (stored value, else the default from the plugin's
 *     settings page), set, define (undone on stop) and open (recorded).
 *     The real core also checks the page; core/test/settings-ui.test.mjs
 *     renders the sample plugins' pages with it.
 *   - bridge / app: plugins are not sandboxed, so their `api` has the core's
 *     bridge and app objects too; here calls are only recorded (bridge.call
 *     resolves to null, app.restart and app.setSafeMode do nothing else).
 *
 * Plugin files run in a fresh vm context whose global `fushicho` only has
 * plugins.register, so a plugin that reaches for anything but its `api`
 * fails the tests.
 */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createFakeCore() {
  const modules = [];
  const waiters = [];
  const logs = [];
  const toasts = [];
  const settings = new Map();
  const registered = new Map();
  const running = new Map(); // id -> cleanups[]
  const counters = { waitFor: 0, cancel: 0, patch: 0, unpatch: 0 };
  const bridgeCalls = [];
  const appCalls = [];
  const bridge = Object.freeze({
    available: true,
    call: (method, ...args) => {
      bridgeCalls.push({ method, args });
      return Promise.resolve(null);
    },
  });
  const app = Object.freeze({
    safeMode: false,
    safeModeReason: null,
    info: () => ({ version: "0.0.0-test", loaderVersion: null, discordVersionName: null, discordVersionCode: null, home: null, plugins: null, safeMode: false, safeModeReason: null }),
    setSafeMode: (on) => { appCalls.push({ method: "setSafeMode", args: [on] }); },
    restart: () => { appCalls.push({ method: "restart", args: [] }); },
  });

  const filters = {
    byProps(...props) {
      return (e) => e != null && (typeof e === "object" || typeof e === "function") &&
        props.every((p) => p in e);
    },
    byName(name) {
      return (e) => typeof e === "function" && (e.displayName === name || e.name === name);
    },
    byStoreName(name) {
      return (e) => e != null && typeof e.getName === "function" && e.getName() === name;
    },
  };

  function test(filter, exports) {
    try {
      return !!filter(exports);
    } catch (_) {
      return false;
    }
  }

  function find(filter) {
    return modules.find((m) => test(filter, m));
  }

  function waitFor(filter, cb) {
    counters.waitFor++;
    const hit = find(filter);
    if (hit !== undefined) {
      cb(hit);
      return () => {};
    }
    const waiter = { filter, cb };
    waiters.push(waiter);
    return () => {
      const i = waiters.indexOf(waiter);
      if (i >= 0) {
        waiters.splice(i, 1);
        counters.cancel++;
      }
    };
  }

  // Simulates Discord initialising a module (possibly long after boot).
  function loadModule(exports) {
    modules.push(exports);
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (test(w.filter, exports)) {
        waiters.splice(i, 1);
        w.cb(exports);
      }
    }
    return exports;
  }

  const records = new Map(); // obj -> Map(name -> record)

  function addHook(kind, obj, name, fn) {
    if (obj == null) throw new TypeError("patcher: target object is missing for " + name);
    let byName = records.get(obj);
    if (!byName) records.set(obj, (byName = new Map()));
    let rec = byName.get(name);
    if (!rec) {
      const original = obj[name];
      if (typeof original !== "function") throw new TypeError("patcher: " + name + " is not a function");
      rec = { original, before: [], after: [], instead: [] };
      rec.hook = function (...args) {
        const self = this;
        for (const b of rec.before) {
          const out = b.call(self, args);
          if (Array.isArray(out)) args = out;
        }
        let next = (a) => rec.original.apply(self, a);
        for (const ins of rec.instead) {
          const inner = next;
          next = (a) => ins.call(self, a, inner);
        }
        let result = next(args);
        for (const af of rec.after) {
          const out = af.call(self, args, result);
          if (out !== undefined) result = out;
        }
        return result;
      };
      obj[name] = rec.hook;
      byName.set(name, rec);
    }
    rec[kind].push(fn);
    counters.patch++;
    let done = false;
    return function unpatch() {
      if (done) return false;
      done = true;
      counters.unpatch++;
      rec[kind].splice(rec[kind].indexOf(fn), 1);
      if (!rec.before.length && !rec.after.length && !rec.instead.length) {
        if (obj[name] === rec.hook) obj[name] = rec.original;
        byName.delete(name);
      }
      return true;
    };
  }

  function activeHooks() {
    let n = 0;
    for (const byName of records.values()) {
      for (const rec of byName.values()) n += rec.before.length + rec.after.length + rec.instead.length;
    }
    return n;
  }

  function makeLogger(id) {
    const out = {};
    for (const level of ["debug", "info", "warn", "error"]) {
      out[level] = (...args) => logs.push({ id, level, text: args.map(String).join(" ") });
    }
    return out;
  }

  // Default values from a settings page definition, through every sub page.
  function defaultsOf(page, out = {}) {
    if (!page || !Array.isArray(page.items)) return out;
    for (const item of page.items) {
      if (!item) continue;
      if (typeof item.key === "string" && !(item.key in out)) {
        if (item.default !== undefined) out[item.key] = item.default;
        else if (item.type === "switch") out[item.key] = false;
        else if (item.type === "text") out[item.key] = "";
        else if (item.type === "select" && Array.isArray(item.options) && item.options.length) {
          const o = item.options[0];
          out[item.key] = typeof o === "string" ? o : o.value;
        }
      }
      if (item.type === "page") defaultsOf(item.page || item, out);
    }
    return out;
  }
  const defined = new Map(); // id -> page from api.settings.define
  const opened = [];

  function scopedApi(id, cleanups) {
    const track = (undo) => {
      cleanups.push(undo);
      return undo;
    };
    return {
      id,
      version: "0.0.0-test",
      ready: true,
      onStop: (fn) => { track(fn); },
      log: makeLogger(id),
      metro: {
        filters,
        find,
        findAll: (f) => modules.filter((m) => test(f, m)),
        findByProps: (...p) => find(filters.byProps(...p)),
        findByName: (n) => find(filters.byName(n)),
        findByStoreName: (n) => find(filters.byStoreName(n)),
        waitFor: (f, cb) => track(waitFor(f, cb)),
        get moduleCount() { return modules.length; },
      },
      patcher: {
        before: (o, n, f) => track(addHook("before", o, n, f)),
        after: (o, n, f) => track(addHook("after", o, n, f)),
        instead: (o, n, f) => track(addHook("instead", o, n, f)),
      },
      storage: {
        get: (k) => (settings.get(id) || {})[k],
        set: (k, v) => {
          const s = settings.get(id) || {};
          s[k] = v;
          settings.set(id, s);
        },
      },
      settings: {
        define: (page) => {
          defined.set(id, page);
          track(() => { if (defined.get(id) === page) defined.delete(id); });
          return [];
        },
        get: (key) => {
          const stored = (settings.get(id) || {})[key];
          if (stored !== undefined) return stored;
          return defaultsOf(defined.get(id) || (registered.get(id) || {}).settings)[key];
        },
        set: (key, value) => {
          const s = settings.get(id) || {};
          s[key] = value;
          settings.set(id, s);
        },
        open: (sub) => { opened.push({ id, sub }); return true; },
      },
      ui: { toast: (text) => toasts.push(String(text)) },
      plugins: { list: () => [...registered.keys()].map((pid) => ({ id: pid, running: running.has(pid) })) },
      bridge,
      app,
    };
  }

  function start(id) {
    const def = registered.get(id);
    if (!def || running.has(id)) return false;
    const cleanups = [];
    running.set(id, cleanups);
    try {
      def.start(scopedApi(id, cleanups));
    } catch (e) {
      stop(id);
      throw e;
    }
    return true;
  }

  function stop(id) {
    const def = registered.get(id);
    const cleanups = running.get(id);
    if (!def || !cleanups) return false;
    try {
      if (typeof def.stop === "function") def.stop();
    } finally {
      while (cleanups.length) cleanups.pop()();
      running.delete(id);
    }
    return true;
  }

  // The only thing plugin files may touch on the global.
  const globalFushicho = Object.freeze({
    plugins: Object.freeze({
      register(def) {
        if (!def || typeof def.id !== "string" || typeof def.start !== "function") {
          throw new TypeError("bad plugin definition");
        }
        if (registered.has(def.id)) return false;
        registered.set(def.id, def);
        return true;
      },
    }),
  });

  function loadPluginFile(file) {
    const code = fs.readFileSync(file, "utf8");
    vm.runInNewContext(code, { fushicho: globalFushicho }, { filename: path.basename(file) });
  }

  return {
    filters, loadModule, loadPluginFile, start, stop, activeHooks,
    registered, logs, toasts, settings, waiters, counters, bridgeCalls, appCalls, opened, defaultsOf,
    isRunning: (id) => running.has(id),
  };
}

const PLUGIN_DIR = path.join(__dirname, "..");

function pluginPath(name) {
  return path.join(PLUGIN_DIR, name);
}

module.exports = { createFakeCore, pluginPath, PLUGIN_DIR };
