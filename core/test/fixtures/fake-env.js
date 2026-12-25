/*
 * Fake React Native host for tests. Runs INSIDE the test context (node:vm or
 * the Hermes shell), before the core. Written for these tests; ES2015 at most
 * and no classes, so old Hermes can run it too.
 *
 * Provides globalThis.__test with:
 *  - logs captured from nativeLoggingHook
 *  - fake timers (installed by the fake InitializeCore module, like React Native)
 *  - an in-memory implementation of the Fushicho bridge v1 (contract section 4)
 *  - records of toasts, alerts, navigations, network requests
 */
(function () {
  "use strict";
  var g = globalThis;
  var T = (g.__test = {
    options: g.__testOptions || {},
    logs: [],
    timers: [],
    now: 0,
    toasts: [],
    alerts: [],
    navigations: [],
    requests: [],
    bridgeCalls: [],
    loaderLog: [],
    restarts: 0,
    restartArgs: [],
    // What the fake loader's app.restart does: "reopening", "closing", "refuse"
    // (Discord can't reopen and the core said fail) or "old" (a loader from
    // before app.reload: no arguments allowed).
    restartBehavior: "reopening",
    reloads: 0,
    reloadBehavior: "ok", // "ok", "missing" (old loader) or "fails"
    bootOk: 0,
    fs: {},
  });

  g.nativeLoggingHook = function (text, level) {
    T.logs.push({ text: String(text), level: level });
  };

  // Hermes' promise rejection tracker (options.hermesTracker), unless the engine has a real one.
  // Turning it on records the options and sets two hooks on Promise, as Hermes' does.
  T.rejectionTracker = null;
  T.trackerCalls = 0;
  if (T.options.hermesTracker && typeof g.HermesInternal === "undefined") {
    g.HermesInternal = {
      hasPromise: function () { return T.options.hermesTracker !== "polyfill"; },
      enablePromiseRejectionTracker: function (opts) {
        T.trackerCalls++;
        T.rejectionTracker = opts;
        g.Promise.__fakeOnHandle = function () {};
        g.Promise.__fakeOnReject = function () {};
      },
    };
  }

  // ------------------------------------------------------------- timers
  var nextTimerId = 1;
  function fakeSetTimeout(fn, ms) {
    var id = nextTimerId++;
    var delay = typeof ms === "number" && ms > 0 ? ms : 0;
    T.timers.push({ id: id, at: T.now + delay, fn: fn, args: Array.prototype.slice.call(arguments, 2) });
    return id;
  }
  function fakeClearTimeout(id) {
    T.timers = T.timers.filter(function (t) { return t.id !== id; });
  }
  // React Native's polyfillGlobal (old architecture, Libraries/Utilities/PolyfillFunctions):
  // Object.defineProperty with a lazy getter, so an accessor already on the
  // global is replaced without its setter being called.
  function polyfillGlobal(name, getValue) {
    var desc = Object.getOwnPropertyDescriptor(g, name);
    if (desc && desc.configurable === false) return;
    var value;
    var valueSet = false;
    Object.defineProperty(g, name, {
      configurable: true,
      enumerable: true,
      get: function () {
        if (!valueSet) {
          valueSet = true;
          value = getValue();
        }
        return value;
      },
      set: function (v) {
        valueSet = true;
        value = v;
      },
    });
  }
  // How timers appear: a plain assignment (default) or, with the option
  // timersVia: "polyfillGlobal", the way old-architecture React Native does it.
  T.installTimers = function () {
    if (T.options.timersVia === "polyfillGlobal") {
      polyfillGlobal("setTimeout", function () { return fakeSetTimeout; });
      polyfillGlobal("clearTimeout", function () { return fakeClearTimeout; });
      return;
    }
    g.setTimeout = fakeSetTimeout;
    g.clearTimeout = fakeClearTimeout;
    g.setInterval = fakeSetInterval;
    g.clearInterval = fakeClearTimeout;
  };
  // An interval re-arms itself under the same id, so clearInterval works like clearTimeout.
  function fakeSetInterval(fn, ms) {
    var id = nextTimerId++;
    var delay = typeof ms === "number" && ms > 0 ? ms : 1;
    function arm(at) {
      T.timers.push({ id: id, at: at, fn: function () { arm(T.now + delay); fn(); }, args: [] });
    }
    arm(T.now + delay);
    return id;
  }
  T.setInterval = fakeSetInterval;
  // Advances fake time, running due timers in order (also ones they schedule).
  T.tick = function (ms) {
    var end = T.now + (ms || 0);
    for (;;) {
      var due = null;
      for (var i = 0; i < T.timers.length; i++) {
        var t = T.timers[i];
        if (t.at <= end && (!due || t.at < due.at || (t.at === due.at && t.id < due.id))) due = t;
      }
      if (!due) break;
      T.timers.splice(T.timers.indexOf(due), 1);
      // Time never goes back: a callback that took time (a test moved T.now on)
      // delays the timers that were due meanwhile, as on a phone.
      if (due.at > T.now) T.now = due.at;
      due.fn.apply(null, due.args);
    }
    if (end > T.now) T.now = end;
  };

  // ------------------------------------------------------------- bridge v1
  function safePath(p) {
    if (typeof p !== "string" || !p || p.charAt(0) === "/" || p.split("/").indexOf("..") !== -1) {
      throw new Error("invalid path: " + p);
    }
    return p;
  }
  var info = { versionName: "300.0", versionCode: 300000 };
  var methods = {
    "bridge.info": function () { return { version: 1, loaderVersion: "0.1.0" }; },
    "fs.read": function (p) { p = safePath(p); return Object.prototype.hasOwnProperty.call(T.fs, p) ? T.fs[p] : null; },
    "fs.write": function (p, text) { T.fs[safePath(p)] = String(text); return true; },
    "fs.delete": function (p) {
      p = safePath(p);
      var had = Object.keys(T.fs).filter(function (k) { return k === p || k.indexOf(p + "/") === 0; });
      had.forEach(function (k) { delete T.fs[k]; });
      return had.length > 0;
    },
    "fs.exists": function (p) { return Object.prototype.hasOwnProperty.call(T.fs, safePath(p)); },
    "fs.list": function (dir) {
      var prefix = safePath(dir).replace(/\/$/, "") + "/";
      return Object.keys(T.fs).filter(function (k) { return k.indexOf(prefix) === 0; }).map(function (k) { return k.slice(prefix.length).split("/")[0]; });
    },
    "config.get": function () { return JSON.parse(T.fs["config.json"] || "{}"); },
    "config.set": function (c) { T.fs["config.json"] = JSON.stringify(c); return true; },
    "boot.ok": function () { T.bootOk++; return true; },
    "app.restart": function (opts) {
      if (T.restartBehavior === "old") {
        if (arguments.length) throw new Error("app.restart expects no arguments, got " + arguments.length);
        T.restarts++;
        return true;
      }
      T.restartArgs.push(opts === undefined ? null : opts);
      var close = !opts || opts.ifCannotReopen !== "fail";
      if (T.restartBehavior === "refuse" || (T.restartBehavior === "closing" && !close)) throw new Error("Discord can't reopen by itself: Discord is not in the foreground (importance 400)");
      T.restarts++;
      return T.restartBehavior === "closing" ? "closing" : "reopening";
    },
    "app.reload": function () {
      if (T.reloadBehavior === "missing") throw new Error("unknown method: app.reload");
      if (T.reloadBehavior === "fails") throw new Error("React Native's reload was not found in this Discord version");
      T.reloads++;
      return "ReactHost.reload via Application.getReactHost";
    },
    "app.info": function () { return { versionName: info.versionName, versionCode: info.versionCode, safeMode: false, safeModeReason: null }; },
    // What the loader says about newer cores (T.update; null: an app from before updates).
    "update.state": function () { if (!T.update) throw new Error("unknown method: update.state"); return JSON.parse(JSON.stringify(T.update)); },
    "update.check": function () { if (T.onUpdateCheck) T.onUpdateCheck(); return JSON.parse(JSON.stringify(T.update)); },
    "update.useBuiltIn": function () { T.update.running = T.update.builtIn; T.update.ready = null; return JSON.parse(JSON.stringify(T.update)); },
    // Fonts: T.fontError refuses, T.fontWeights is what the file says it has.
    "fonts.download": function (url, path, sha) {
      if (T.fontError) throw new Error(T.fontError);
      (T.fonts = T.fonts || []).push([url, path, sha]);
      T.fs[safePath(path)] = "font";
      var w = T.fontWeights || [400, 400];
      return { size: 4, sha256: sha || "", min: w[0], max: w[1] };
    },
    "log.write": function (text) {
      if (T.options.noLogWrite) throw new Error("unknown method log.write");
      String(text).split("\n").forEach(function (l) { T.loaderLog.push(l); });
      return true;
    },
  };
  // What the loader's hook on FileReaderModule.readAsDataURL does.
  T.fileReaderModule = {
    readAsDataURL: function (map) {
      var mode = T.options.bridgeMode || "ok";
      if (mode === "throws") throw new Error("native module exploded");
      if (mode === "hang") return new Promise(function () {});
      if (!map || !map.fushicho || mode === "unhooked") {
        // The original method: would read a blob. Here: a data URL string.
        return Promise.resolve("data:application/octet-stream;base64,");
      }
      var call = JSON.parse(JSON.stringify(map.fushicho)); // values cross as JSON
      T.bridgeCalls.push(call);
      if (mode === "fail-config" && call.method === "config.set") return Promise.resolve({ error: "disk full" });
      var fn = methods[call.method];
      if (!fn) return Promise.resolve({ error: "unknown method " + call.method });
      try {
        var result = fn.apply(null, call.args || []);
        return Promise.resolve({ result: result === undefined ? null : result });
      } catch (e) {
        return Promise.resolve({ error: String(e && e.message ? e.message : e) });
      }
    },
  };
  if (T.options.nativeModuleLocation === "proxy") {
    g.nativeModuleProxy = { FileReaderModule: T.fileReaderModule };
  } else if (T.options.nativeModuleLocation === "legacy") {
    // Old architecture: nativeModuleProxy exists before the bundle, but a
    // module can only be built once React Native's NativeModules has set
    // global.__fbGenNativeModule (it throws before that, like JSINativeModules).
    g.nativeModuleProxy = {};
    Object.defineProperty(g.nativeModuleProxy, "FileReaderModule", {
      enumerable: true,
      get: function () {
        if (typeof g.__fbGenNativeModule !== "function") {
          throw new Error("getPropertyAsFunction: property '__fbGenNativeModule' is undefined, expected a Function");
        }
        return T.fileReaderModule;
      },
    });
  } else if (T.options.nativeModuleLocation === "turbo") {
    g.__turboModuleProxy = function (name) { return name === "FileReaderModule" ? T.fileReaderModule : null; };
  }

  // ------------------------------------------------------------- fake XMLHttpRequest
  // Shaped like React Native's Libraries/Network/XMLHttpRequest (old variant):
  // events go through setReadyState, completion through __didCompleteResponse.
  var requestCounter = 1;
  function XMLHttpRequest() {
    this.readyState = 0;
    this.status = 0;
    this._requestId = null;
    this._aborted = false;
    this._sent = false;
    this._response = "";
    this._listeners = {};
    this.responseURL = "";
    this.onreadystatechange = null;
    this.onload = null;
    this.onloadend = null;
    this.onerror = null;
  }
  XMLHttpRequest.UNSENT = 0;
  XMLHttpRequest.DONE = 4;
  XMLHttpRequest.prototype.UNSENT = 0;
  XMLHttpRequest.prototype.OPENED = 1;
  XMLHttpRequest.prototype.HEADERS_RECEIVED = 2;
  XMLHttpRequest.prototype.LOADING = 3;
  XMLHttpRequest.prototype.DONE = 4;
  XMLHttpRequest.prototype.addEventListener = function (type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  };
  XMLHttpRequest.prototype.dispatchEvent = function (ev) {
    var handler = this["on" + ev.type];
    if (typeof handler === "function") handler.call(this, ev);
    var list = this._listeners[ev.type] || [];
    for (var i = 0; i < list.length; i++) list[i].call(this, ev);
  };
  XMLHttpRequest.prototype.setReadyState = function (s) {
    this.readyState = s;
    this.dispatchEvent({ type: "readystatechange" });
    if (s === 4) {
      // Like React Native: a request completed with an error fires "error", not "load".
      this.dispatchEvent({ type: this._aborted ? "abort" : this._hasError ? "error" : "load" });
      this.dispatchEvent({ type: "loadend" });
    }
  };
  XMLHttpRequest.prototype.open = function (method, url) {
    if (this.readyState !== 0) throw new Error("Cannot open, already sending");
    if (!url) throw new Error("Cannot load an empty url");
    this._method = String(method).toUpperCase();
    this._url = url;
    this.setReadyState(1);
  };
  XMLHttpRequest.prototype.setRequestHeader = function () {};
  XMLHttpRequest.prototype.getAllResponseHeaders = function () { return ""; };
  XMLHttpRequest.prototype.abort = function () { this._aborted = true; };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.readyState !== 1) throw new Error("Request has not been opened");
    if (this._sent) throw new Error("Request has already been sent");
    this._sent = true;
    var id = requestCounter++;
    this._requestId = id;
    T.requests.push({ method: this._method, url: this._url, body: body === undefined ? null : body });
    var self = this;
    g.setTimeout(function () {
      self.__didReceiveResponse(id, 200, {}, self._url);
      self._response = "{}";
      self.__didCompleteResponse(id, "", false);
    }, 5);
  };
  XMLHttpRequest.prototype.__didReceiveResponse = function (id, status, headers, url) {
    if (id !== this._requestId) return;
    this.status = status;
    this.responseURL = url;
    this.setReadyState(2);
  };
  XMLHttpRequest.prototype.__didCompleteResponse = function (id, error) {
    if (id !== this._requestId) return;
    this._requestId = null;
    if (error) {
      this._response = error;
      this._hasError = true;
    }
    this.setReadyState(4);
  };
  Object.defineProperty(XMLHttpRequest.prototype, "responseText", {
    get: function () { return this._response; },
  });
  T.XMLHttpRequest = XMLHttpRequest;

  // A tiny fetch over XMLHttpRequest, like whatwg-fetch does it.
  T.makeFetch = function () {
    return function fetch(url, init) {
      return new Promise(function (resolve, reject) {
        var xhr = new g.XMLHttpRequest();
        xhr.onload = function () { resolve({ status: xhr.status, url: url, text: function () { return Promise.resolve(xhr.responseText); } }); };
        xhr.onerror = function () { reject(new TypeError("Network request failed")); };
        xhr.open((init && init.method) || "GET", url, true);
        xhr.send((init && init.body) || null);
      });
    };
  };

  // ------------------------------------------------------------- fake React (enough for createElement + hooks)
  function Component(props) { this.props = props; }
  Component.prototype.isReactComponent = {};
  Component.prototype.setState = function () {};
  T.React = {
    Component: Component,
    createElement: function (type, props) {
      var p = {};
      if (props) for (var k in props) p[k] = props[k];
      var children = Array.prototype.slice.call(arguments, 2);
      if (children.length) p.children = children.length === 1 ? children[0] : children;
      return { $$typeof: "react.element", type: type, props: p };
    },
    cloneElement: function (el, props) {
      var p = {};
      for (var k in el.props) p[k] = el.props[k];
      if (props) for (var j in props) p[j] = props[j];
      var children = Array.prototype.slice.call(arguments, 2);
      if (children.length) p.children = children.length === 1 ? children[0] : children;
      return { $$typeof: "react.element", type: el.type, props: p };
    },
    // With a hook context (set by the test renderer, helpers/harness.mjs)
    // state and effects persist between renders of the same component;
    // without one, useState returns the initial value and effects never run.
    useState: function (initial) {
      var ctx = T.hookCtx;
      if (!ctx) return [initial, function () { T.stateUpdates = (T.stateUpdates || 0) + 1; }];
      var store = ctx.store;
      var idx = ctx.i++;
      if (!(idx in store)) store[idx] = { value: typeof initial === "function" ? initial() : initial };
      var slot = store[idx];
      return [slot.value, function (v) {
        slot.value = typeof v === "function" ? v(slot.value) : v;
        T.stateUpdates = (T.stateUpdates || 0) + 1;
      }];
    },
    useEffect: function (fn, deps) {
      var ctx = T.hookCtx;
      if (!ctx) return;
      var idx = ctx.i++;
      var prev = ctx.store[idx];
      var changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length ||
        deps.some(function (d, i) { return d !== prev.deps[i]; });
      if (!changed) return;
      var slot = ctx.store[idx] = { deps: deps, cleanup: prev ? prev.cleanup : undefined };
      ctx.effects.push(function () {
        if (typeof slot.cleanup === "function") slot.cleanup();
        var c = fn();
        slot.cleanup = typeof c === "function" ? c : undefined;
      });
    },
    memo: function (c) { return { $$typeof: "react.memo", type: c }; },
    // The test renderer gives a Provider's value to everything rendered inside it.
    createContext: function (initial) {
      var c = { _value: initial };
      c.Provider = function Provider(p) { return p.children; };
      c.Provider._context = c;
      return c;
    },
    useContext: function (c) { return c._value; },
  };
})();
