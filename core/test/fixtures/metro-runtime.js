/*
 * A small Metro runtime for tests, written to behave like
 * metro-runtime/src/polyfills/require.js in production mode:
 *  - publishes define/require/clear/registerSegment as globals
 *    (`__r` unprefixed like metro <= 0.87, or prefixed like metro >= 0.88)
 *  - a module whose factory throws keeps the error and rethrows it
 *  - segments register a definer that defines modules on demand
 * Expects `__METRO_GLOBAL_PREFIX__` and `__METRO_TEST_MODERN__` to be set.
 */
(function (global) {
  "use strict";
  var PREFIX = global.__METRO_GLOBAL_PREFIX__;
  var MODERN = !!global.__METRO_TEST_MODERN__;
  // Like production Metro's guardedLoadModule: with __METRO_TEST_GUARD__ and a
  // global ErrorUtils, an outermost require that throws reports the error as
  // fatal through ErrorUtils' handler and returns undefined instead of throwing.
  var GUARD = !!global.__METRO_TEST_GUARD__;
  var inGuard = false;
  var RPREFIX = MODERN ? PREFIX : "";
  var modules = new Map();
  var segmentDefiners = [];
  var segmentOf = new Map();

  function define(factory, moduleId, dependencyMap) {
    if (modules.has(moduleId)) return;
    modules.set(moduleId, {
      factory: factory,
      dependencyMap: dependencyMap,
      hasError: false,
      error: undefined,
      isInitialized: false,
      publicModule: { exports: {} },
    });
  }

  function metroRequire(moduleId) {
    var mod = modules.get(moduleId);
    if (mod && mod.isInitialized) return mod.publicModule.exports;
    if (GUARD && !inGuard && global.ErrorUtils) {
      inGuard = true;
      var value;
      try {
        value = load(moduleId, mod);
      } catch (e) {
        global.ErrorUtils.getGlobalHandler()(e, true);
      }
      inGuard = false;
      return value;
    }
    return load(moduleId, mod);
  }

  function load(moduleId, mod) {
    if (!mod && segmentDefiners.length) {
      var seg = segmentOf.has(moduleId) ? segmentOf.get(moduleId) : 0;
      var definer = segmentDefiners[seg];
      if (definer) {
        definer(moduleId);
        mod = modules.get(moduleId);
        segmentOf.delete(moduleId);
      }
    }
    if (!mod) throw new Error('Requiring unknown module "' + moduleId + '".');
    if (mod.hasError) throw mod.error;
    mod.isInitialized = true;
    var moduleObject = mod.publicModule;
    moduleObject.id = moduleId;
    try {
      mod.factory(global, metroRequire, importDefault, importAll, moduleObject, moduleObject.exports, mod.dependencyMap);
      mod.factory = undefined;
      return moduleObject.exports;
    } catch (e) {
      mod.hasError = true;
      mod.error = e;
      mod.isInitialized = false;
      mod.publicModule.exports = undefined;
      throw e;
    }
  }

  function importDefault(id) {
    var e = metroRequire(id);
    return e && e.__esModule ? e.default : e;
  }

  function importAll(id) {
    var e = metroRequire(id);
    if (e && e.__esModule) return e;
    var all = {};
    if (e != null) for (var k in e) all[k] = e[k];
    all.default = e;
    return all;
  }

  function clear() {
    modules = new Map();
    return modules;
  }

  function registerSegment(segmentId, moduleDefiner, moduleIds) {
    segmentDefiners[segmentId] = moduleDefiner;
    if (moduleIds) {
      moduleIds.forEach(function (id) {
        if (!modules.has(id) && !segmentOf.has(id)) segmentOf.set(id, segmentId);
      });
    }
  }

  // Same order as Metro: globals first, then properties on metroRequire.
  global[RPREFIX + "__r"] = metroRequire;
  global[PREFIX + "__d"] = define;
  global[RPREFIX + "__c"] = clear;
  global[RPREFIX + "__registerSegment"] = registerSegment;
  metroRequire.importDefault = importDefault;
  metroRequire.importAll = importAll;
})(globalThis);
