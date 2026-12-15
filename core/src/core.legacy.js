/*
 * Fushicho core (v0.1.0)
 *
 * Runs inside Discord's JavaScript engine (Hermes) just BEFORE Discord's own
 * bundle. The Android loader injects it, then injects every plugin file, then
 * lets Discord's bundle load.
 *
 * What it does:
 *   1. Watches Metro (the module system inside Discord's bundle) so we can find
 *      Discord's internal modules after they initialise.
 *   2. Offers a small patcher (before / after / instead hooks).
 *   3. Runs a plugin registry: plugins register now, start once Discord has
 *      finished booting, and everything a plugin patched is undone on stop.
 *
 * Written for this project. Ideas (not code) came from Revenge and Kettu:
 * intercepting Metro's global `__d` define, waiting for modules lazily, and
 * scoping each plugin's patches so they can be undone.
 *
 * Keep this file plain ES2017 so Hermes can run it without a build step.
 */
(function () {
  "use strict";

  if (globalThis.fushicho) return;

  var VERSION = "0.1.0";
  var native = globalThis.__fushicho_native || { version: VERSION, config: {} };
  var config = native.config || {};

  // ---------------------------------------------------------------- logging
  // `console` may not exist yet (React Native installs it during boot), but
  // `nativeLoggingHook` is set up by the host before any script runs, and it
  // writes to logcat under the ReactNativeJS tag.
  var LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

  function stringify(value) {
    if (value instanceof Error) return value.stack || String(value);
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value);
    } catch (_) {
      return String(value);
    }
  }

  function makeLogger(prefix) {
    function write(level, args) {
      var text = "[Fushicho" + (prefix ? ":" + prefix : "") + "] " +
        Array.prototype.map.call(args, stringify).join(" ");
      if (typeof globalThis.nativeLoggingHook === "function") {
        globalThis.nativeLoggingHook(text, LEVELS[level]);
      } else if (globalThis.console && globalThis.console[level]) {
        globalThis.console[level](text);
      } else if (typeof globalThis.print === "function") {
        globalThis.print(text);
      }
    }
    return {
      debug: function () { write("debug", arguments); },
      info: function () { write("info", arguments); },
      warn: function () { write("warn", arguments); },
      error: function () { write("error", arguments); },
    };
  }

  var log = makeLogger("");

  // ---------------------------------------------------------------- metro
  var initialised = new Map(); // module id -> Metro module object
  var waiters = []; // { filter, callback }
  var metroRequire = null;

  function safeTest(filter, exports) {
    try {
      return !!filter(exports);
    } catch (_) {
      return false;
    }
  }

  // Returns the export that matched (the module itself or its default export).
  function matchExports(filter, exports) {
    if (exports == null) return undefined;
    if (safeTest(filter, exports)) return exports;
    var def;
    try {
      def = exports.__esModule ? exports.default : undefined;
    } catch (_) {
      def = undefined;
    }
    if (def != null && safeTest(filter, def)) return def;
    return undefined;
  }

  function onModuleInitialised(id, moduleObject) {
    initialised.set(id, moduleObject);
    if (!waiters.length) return;
    var exports = moduleObject.exports;
    for (var i = waiters.length - 1; i >= 0; i--) {
      var waiter = waiters[i];
      var hit = matchExports(waiter.filter, exports);
      if (hit !== undefined) {
        waiters.splice(i, 1);
        try {
          waiter.callback(hit);
        } catch (e) {
          log.error("waitFor callback failed:", e);
        }
      }
    }
  }

  function wrapFactory(factory, id) {
    return function fushichoFactory(global, req, importDefault, importAll, moduleObject) {
      var result = factory.apply(this, arguments);
      try {
        onModuleInitialised(id, moduleObject);
      } catch (e) {
        log.error("module tracking failed for", id, e);
      }
      return result;
    };
  }

  function wrapDefine(define) {
    if (typeof define !== "function" || define.__fushicho) return define;
    var wrapped = function define_(factory, id) {
      if (typeof factory === "function") arguments[0] = wrapFactory(factory, id);
      return define.apply(this, arguments);
    };
    wrapped.__fushicho = true;
    return wrapped;
  }

  var readyScheduled = false;
  function wrapRequire(require) {
    if (typeof require !== "function") return require;
    metroRequire = require;
    // Global `__r` is only called from the end of the bundle (boot modules,
    // then the main module); modules require each other through a local
    // reference. So the first global call means boot is under way, and a
    // zero-delay timer fires after the whole bundle has finished executing.
    return new Proxy(require, {
      apply: function (target, thisArg, args) {
        var result = Reflect.apply(target, thisArg, args);
        if (!readyScheduled) {
          readyScheduled = true;
          if (typeof globalThis.setTimeout === "function") globalThis.setTimeout(markReady, 0);
          else Promise.resolve().then(markReady);
        }
        return result;
      },
    });
  }

  // Replace a global with an accessor so we see whatever Metro assigns to it.
  function trapGlobal(key, transform) {
    var existing = Object.getOwnPropertyDescriptor(globalThis, key);
    if (existing && !existing.configurable) {
      log.warn("cannot trap global", key);
      return;
    }
    var value = existing ? transform(existing.value) : undefined;
    Object.defineProperty(globalThis, key, {
      configurable: true,
      enumerable: false,
      get: function () { return value; },
      set: function (next) { value = transform(next); },
    });
  }

  if (typeof globalThis.__r === "function") {
    log.warn("Discord's bundle already ran before the core; modules loaded earlier can't be seen");
  }

  trapGlobal("__d", wrapDefine);
  trapGlobal("__r", wrapRequire);
  // Metro can prefix its globals (`<prefix>__d`). Follow the prefix if set.
  trapGlobal("__METRO_GLOBAL_PREFIX__", function (prefix) {
    if (typeof prefix === "string" && prefix) trapGlobal(prefix + "__d", wrapDefine);
    return prefix;
  });

  var filters = {
    byProps: function () {
      var props = Array.prototype.slice.call(arguments);
      return function (e) {
        if (e == null || (typeof e !== "object" && typeof e !== "function")) return false;
        for (var i = 0; i < props.length; i++) if (!(props[i] in e)) return false;
        return true;
      };
    },
    byName: function (name) {
      return function (e) {
        return typeof e === "function" && (e.displayName === name || e.name === name);
      };
    },
  };

  function find(filter, all) {
    var found = [];
    for (var entry of initialised) {
      var hit = matchExports(filter, entry[1].exports);
      if (hit !== undefined) {
        if (!all) return hit;
        found.push(hit);
      }
    }
    return all ? found : undefined;
  }

  // Calls `callback` with the first matching export: now if it is already
  // loaded, otherwise as soon as Discord initialises it. Returns a cancel function.
  function waitFor(filter, callback) {
    var hit = find(filter, false);
    if (hit !== undefined) {
      callback(hit);
      return function () {};
    }
    var waiter = { filter: filter, callback: callback };
    waiters.push(waiter);
    return function cancel() {
      var i = waiters.indexOf(waiter);
      if (i >= 0) waiters.splice(i, 1);
    };
  }

  var metro = {
    filters: filters,
    find: function (filter) { return find(filter, false); },
    findAll: function (filter) { return find(filter, true); },
    findByProps: function () { return find(filters.byProps.apply(null, arguments), false); },
    findByName: function (name) { return find(filters.byName(name), false); },
    waitFor: waitFor,
    get moduleCount() { return initialised.size; },
    get require() { return metroRequire; },
  };

  // ---------------------------------------------------------------- patcher
  var patched = new WeakMap(); // object -> Map(methodName -> hook record)

  function runHooks(record, self, args, newTarget) {
    var i, out;
    for (i = 0; i < record.before.length; i++) {
      try {
        out = record.before[i].call(self, args);
        if (Array.isArray(out)) args = out;
      } catch (e) {
        log.error("before-hook failed on", record.name, e);
      }
    }

    var callOriginal = function (a) {
      return newTarget ? Reflect.construct(record.original, a, newTarget) : record.original.apply(self, a);
    };
    var next = callOriginal;
    record.instead.forEach(function (fn) {
      var inner = next;
      next = function (a) {
        try {
          return fn.call(self, a, inner);
        } catch (e) {
          log.error("instead-hook failed on", record.name, "- running the original", e);
          return inner(a);
        }
      };
    });

    var result = next(args);

    for (i = 0; i < record.after.length; i++) {
      try {
        out = record.after[i].call(self, args, result);
        if (out !== undefined) result = out;
      } catch (e) {
        log.error("after-hook failed on", record.name, e);
      }
    }
    return result;
  }

  function addHook(kind, object, name, fn) {
    if (object == null) throw new TypeError("patcher: target object is missing for " + name);
    var byName = patched.get(object);
    if (!byName) {
      byName = new Map();
      patched.set(object, byName);
    }
    var record = byName.get(name);
    if (!record) {
      var original = object[name];
      if (typeof original !== "function") throw new TypeError("patcher: " + name + " is not a function");
      record = { name: name, original: original, before: [], after: [], instead: [], hook: null };
      record.hook = function () {
        return runHooks(record, this, Array.prototype.slice.call(arguments), new.target);
      };
      Object.assign(record.hook, original);
      object[name] = record.hook;
      byName.set(name, record);
    }
    record[kind].push(fn);

    var undone = false;
    return function unpatch() {
      if (undone) return false;
      undone = true;
      var list = record[kind];
      var i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
      if (!record.before.length && !record.after.length && !record.instead.length) {
        if (object[name] === record.hook) object[name] = record.original;
        byName.delete(name);
      }
      return true;
    };
  }

  var patcher = {
    // fn(args) -> return a new args array to replace them
    before: function (object, name, fn) { return addHook("before", object, name, fn); },
    // fn(args, result) -> return a value to replace the result
    after: function (object, name, fn) { return addHook("after", object, name, fn); },
    // fn(args, original) -> call original(args) yourself, or don't
    instead: function (object, name, fn) { return addHook("instead", object, name, fn); },
  };

  // ---------------------------------------------------------------- plugins
  var plugins = new Map(); // id -> { def, running, error, cleanups }
  var disabled = (config.plugins && config.plugins.disabled) || [];

  function isEnabled(id) {
    return disabled.indexOf(id) === -1;
  }

  function scopedApi(entry) {
    var track = function (undo) {
      entry.cleanups.push(undo);
      return undo;
    };
    return {
      id: entry.def.id,
      log: makeLogger(entry.def.id),
      metro: {
        filters: filters,
        find: metro.find,
        findAll: metro.findAll,
        findByProps: metro.findByProps,
        findByName: metro.findByName,
        waitFor: function (filter, callback) { return track(waitFor(filter, callback)); },
        get moduleCount() { return initialised.size; },
      },
      patcher: {
        before: function (o, n, f) { return track(patcher.before(o, n, f)); },
        after: function (o, n, f) { return track(patcher.after(o, n, f)); },
        instead: function (o, n, f) { return track(patcher.instead(o, n, f)); },
      },
      onStop: function (fn) { track(fn); },
      plugins: { get count() { return plugins.size; } },
    };
  }

  function runCleanups(entry) {
    while (entry.cleanups.length) {
      var undo = entry.cleanups.pop();
      try {
        undo();
      } catch (e) {
        log.error("cleanup failed for", entry.def.id, e);
      }
    }
  }

  function startPlugin(id) {
    var entry = plugins.get(id);
    if (!entry || entry.running) return false;
    entry.error = null;
    try {
      entry.def.start(scopedApi(entry));
      entry.running = true;
      log.info("started plugin", id);
    } catch (e) {
      entry.error = String(e && e.message ? e.message : e);
      log.error("plugin", id, "failed to start:", e);
      runCleanups(entry);
    }
    return entry.running;
  }

  function stopPlugin(id) {
    var entry = plugins.get(id);
    if (!entry || !entry.running) return false;
    try {
      if (typeof entry.def.stop === "function") entry.def.stop();
    } catch (e) {
      log.error("plugin", id, "failed to stop cleanly:", e);
    }
    runCleanups(entry);
    entry.running = false;
    log.info("stopped plugin", id);
    return true;
  }

  function register(def) {
    if (!def || typeof def.id !== "string" || !def.id) throw new TypeError("plugin needs a string id");
    if (typeof def.start !== "function") throw new TypeError("plugin " + def.id + " needs a start() function");
    if (plugins.has(def.id)) {
      log.warn("plugin", def.id, "is already registered; ignoring the second copy");
      return false;
    }
    plugins.set(def.id, { def: def, running: false, error: null, cleanups: [] });
    if (ready && isEnabled(def.id)) startPlugin(def.id);
    return true;
  }

  // ---------------------------------------------------------------- ready
  var ready = false;
  var readyCallbacks = [];

  function markReady() {
    if (ready) return;
    ready = true;
    log.info("Discord finished booting;", initialised.size, "modules seen,", plugins.size, "plugins registered");
    plugins.forEach(function (_, id) {
      if (isEnabled(id)) startPlugin(id);
    });
    readyCallbacks.splice(0).forEach(function (fn) {
      try {
        fn();
      } catch (e) {
        log.error("onReady callback failed:", e);
      }
    });
  }

  globalThis.fushicho = Object.freeze({
    version: VERSION,
    log: log,
    metro: metro,
    patcher: patcher,
    plugins: Object.freeze({
      register: register,
      start: startPlugin,
      stop: stopPlugin,
      list: function () {
        var out = [];
        plugins.forEach(function (entry, id) {
          out.push({
            id: id,
            name: entry.def.name || id,
            description: entry.def.description || "",
            enabled: isEnabled(id),
            running: entry.running,
            error: entry.error,
          });
        });
        return out;
      },
    }),
    onReady: function (fn) {
      if (ready) fn();
      else readyCallbacks.push(fn);
    },
    get ready() { return ready; },
  });

  log.info("core", VERSION, "loaded (loader", native.version + ")");
})();
