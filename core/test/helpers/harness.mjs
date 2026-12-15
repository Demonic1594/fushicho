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
    loadCore() {
      run(coreSource(), "fushicho.js");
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
    collectElements(root.props && root.props.children, out);
  }
  return out;
}

/**
 * Renders function/class components of the fake React into plain host
 * elements (strings as types), so tests can look for texts and switches.
 */
export function render(element) {
  if (element == null || typeof element !== "object") return element;
  if (Array.isArray(element)) return element.map(render);
  if (element.$$typeof !== "react.element") return element;
  const { type, props } = element;
  if (typeof type === "function") {
    if (type.prototype && type.prototype.isReactComponent) {
      const inst = new type(props);
      if (type.getDerivedStateFromError && props && props.__forceError) {
        inst.state = type.getDerivedStateFromError(new Error("forced"));
      }
      return render(inst.render());
    }
    return render(type(props));
  }
  const children = props && props.children !== undefined ? render(props.children) : undefined;
  return { ...element, props: { ...props, children } };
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
