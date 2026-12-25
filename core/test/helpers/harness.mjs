// Test harness: a fresh node:vm context per test, holding the fake React
// Native host (fixtures/fake-env.js), the BUILT core (dist/fushicho.js),
// optional plugin files, and a fake Metro bundle (helpers/bundle.mjs).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeBundle } from "./bundle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const coreRoot = join(here, "..", "..");
export const repoRoot = join(coreRoot, "..");
export const distPath = join(coreRoot, "dist", "fushicho.js");
const envSource = readFileSync(join(here, "..", "fixtures", "fake-env.js"), "utf8");

let distSource = null;
export function coreSource() {
  if (distSource === null) distSource = readFileSync(distPath, "utf8");
  return distSource;
}

export const DEFAULT_NATIVE = {
  loaderVersion: "0.1.0",
  // startNotice is off here so toast tests see only their own toasts; it has its own test.
  config: { safeMode: false, devCore: false, tweaks: { startNotice: false }, plugins: { disabled: [], settings: {} } },
  discord: { versionName: "300.0", versionCode: 300000 },
  paths: { home: "/data/user/0/com.discord/files/fushicho", plugins: "/data/user/0/com.discord/files/fushicho/plugins" },
  safeModeReason: null,
  bridge: { version: 1 },
};

/**
 * @param {object} [o]
 * @param {object|null} [o.native] native payload; null = no payload at all
 * @param {object} [o.options] __test.options (bridgeMode, nativeModuleLocation)
 */
export function createWorld(o = {}) {
  const context = vm.createContext({});
  const run = (code, filename) => vm.runInContext(code, context, { filename });
  run(`globalThis.__testOptions = ${JSON.stringify(o.options || {})};`, "options.js");
  run(envSource, "fake-env.js");
  const native = o.native === undefined ? DEFAULT_NATIVE : o.native;
  if (native !== null) run(`globalThis.__fushicho_native = ${JSON.stringify(native)};`, "native.js");
  const T = context.__test;

  const world = {
    context,
    T,
    run,
    /** `source`: another build of the core than dist/fushicho.js. */
    loadCore(source) {
      run(source || coreSource(), "fushicho.js");
      return world;
    },
    loadPlugin(path) {
      run(readFileSync(path, "utf8"), path);
      return world;
    },
    loadBundle(bundleOptions) {
      run(makeBundle(bundleOptions), "discord.bundle.js");
      return world;
    },
    get fushicho() {
      return context.fushicho;
    },
    tick(ms) {
      T.tick(ms);
    },
    /** Boot: Discord's bundle ran and the zero-delay "ready" timer fired. */
    boot(bundleOptions) {
      world.loadBundle(bundleOptions);
      T.tick(0);
      return world;
    },
    logs(level) {
      return T.logs.filter((l) => level === undefined || l.level === level).map((l) => l.text);
    },
    hasLog(re, level) {
      return world.logs(level).some((t) => re.test(t));
    },
    /** Lets pending promise callbacks run (they share node's microtask queue). */
    async settle(rounds = 5) {
      for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
    },
    savedConfig() {
      const text = T.fs["config.json"];
      return text === undefined ? undefined : JSON.parse(text);
    },
  };
  return world;
}

/** Collapses a fake React element tree into a list of elements (depth first). */
export function collectElements(root, out = []) {
  if (root == null || typeof root !== "object") return out;
  if (Array.isArray(root)) {
    for (const c of root) collectElements(c, out);
    return out;
  }
  if (root.$$typeof === "react.element") {
    out.push(root);
    const p = root.props || {};
    for (const k of ["icon", "trailing", "label", "subLabel", "leadingIcon"]) if (p[k] && typeof p[k] === "object") collectElements(p[k], out);
    collectElements(p.children, out);
  }
  return out;
}

const ELEMENT_PROPS = ["icon", "trailing", "label", "subLabel", "leadingIcon"];

function isElement(v) {
  return v != null && typeof v === "object" && v.$$typeof === "react.element";
}

/**
 * A tiny renderer for the fake React: function and class components are
 * called until only host elements (strings as types) are left, so tests can
 * look for texts, rows and switches. Hook state and effects persist per
 * component position between `rerender()` calls of one mount; class
 * components with getDerivedStateFromError act as error boundaries.
 */
export function mount(element, T) {
  const stores = new Map();
  let effects = [];
  const m = {
    tree: null,
    rerender() {
      effects = [];
      m.tree = renderAt(element, "r");
      const run = effects;
      effects = [];
      run.forEach((fn) => fn());
      return m.tree;
    },
  };
  function storeFor(path) {
    if (!stores.has(path)) stores.set(path, {});
    return stores.get(path);
  }
  function callComponent(type, props, path) {
    if (!T) return type(props);
    const prev = T.hookCtx;
    const store = storeFor(path);
    // Like React: another component type at the same place is a new component, with fresh state.
    if (store.__type !== undefined && store.__type !== type) for (const k of Object.keys(store)) delete store[k];
    store.__type = type;
    T.hookCtx = { store, i: 0, effects };
    try {
      return type(props);
    } finally {
      T.hookCtx = prev;
    }
  }
  function renderAt(el, path) {
    if (el == null || typeof el !== "object") return el;
    if (Array.isArray(el)) return el.map((c, i) => renderAt(c, path + "." + (isElement(c) && c.props && c.props.key != null ? "k" + c.props.key : i)));
    if (!isElement(el)) return el;
    const { type, props } = el;
    const here = path + "/" + (typeof type === "string" ? type : type.displayName || type.name || "C");
    if (typeof type === "function" && type._context) {
      // A context Provider (fake React's createContext): its value holds while its children render.
      const c = type._context;
      const prev = c._value;
      c._value = props.value;
      try {
        return renderAt(props.children, here);
      } finally {
        c._value = prev;
      }
    }
    if (typeof type === "function") {
      if (type.prototype && type.prototype.isReactComponent) {
        const inst = new type(props);
        const store = storeFor(here);
        if (store.state) inst.state = store.state;
        inst.setState = (next) => { store.state = { ...inst.state, ...next }; };
        if (type.getDerivedStateFromError && props && props.__forceError) {
          inst.state = type.getDerivedStateFromError(new Error("forced"));
        }
        if (!type.getDerivedStateFromError) return renderAt(inst.render(), here);
        try {
          return renderAt(inst.render(), here);
        } catch (e) {
          inst.state = { ...inst.state, ...type.getDerivedStateFromError(e) };
          store.state = inst.state;
          if (typeof inst.componentDidCatch === "function") inst.componentDidCatch(e);
          return renderAt(inst.render(), here + "!");
        }
      }
      return renderAt(callComponent(type, props, here), here);
    }
    const out = { ...props };
    if (props && props.children !== undefined) out.children = renderAt(props.children, here + "c");
    for (const k of ELEMENT_PROPS) {
      const v = props && props[k];
      if (isElement(v) || Array.isArray(v)) out[k] = renderAt(v, here + "@" + k);
    }
    return { ...el, props: out };
  }
  m.rerender();
  return m;
}

/** One-shot render (fresh hook state). Pass the test world's T to enable hooks. */
export function render(element, T) {
  return mount(element, T).tree;
}

export function textsOf(tree) {
  const texts = [];
  for (const el of collectElements(tree)) {
    if (el.type === "Text") {
      const c = el.props.children;
      (Array.isArray(c) ? c : [c]).forEach((x) => typeof x === "string" && texts.push(x));
    }
  }
  return texts;
}

/** Every visible string: Text children and the label/subLabel/title/description props of rows and groups. */
export function labelsOf(tree) {
  const out = [];
  const push = (v) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(push);
  };
  for (const el of collectElements(tree)) {
    const p = el.props || {};
    if (el.type === "Text" || el.type === "DText") push(p.children);
    for (const k of ["label", "subLabel", "title", "description", "placeholder"]) push(p[k]);
  }
  return out;
}

/** The first element with this key (and type, if given). */
export function byKey(tree, key, type) {
  return collectElements(tree).find((e) => e.props && e.props.key === key && (!type || e.type === type));
}
