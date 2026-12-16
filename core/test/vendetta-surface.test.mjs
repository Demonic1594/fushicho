// Regression guard for the Vendetta-format plugin API: every API path in
// fixtures/vendetta/api-paths.json (the members real plugins read, from a
// static scan of their sources) must resolve on the `vendetta` object a
// plugin gets. The plugin here is our own probe fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { vdWorld } from "./helpers/vendetta.mjs";

const { paths: PATHS } = JSON.parse(readFileSync(new URL("./fixtures/vendetta/api-paths.json", import.meta.url), "utf8"));

// Paths that need a Discord or React Native member the fake environment does
// not have. On a real Discord they come from Discord's own modules; here they
// may read as undefined. Keep this list short, and say why for each.
const FAKE_ENV_GAPS = new Map([
  // General is React Native itself; the fake React Native has no Animated.
  ["vendetta.ui.components.General.Animated", "fake React Native has no Animated"],
  // Likewise no TouchableOpacity in the fake React Native.
  ["vendetta.ui.components.General.TouchableOpacity", "fake React Native has no TouchableOpacity"],
  // Discord's action sheet component; the fake Discord has no such module.
  ["vendetta.ui.components.ActionSheet", "fake Discord has no ActionSheet module"],
]);

// Our own stand-ins for the Discord modules metro.common looks up, shaped only
// by the members its finders look for, so the real finders run.
const fn = "function () {}";
const DISCORD_MODULES = [
  `module.exports = { dispatch: ${fn}, subscribe: ${fn}, unsubscribe: ${fn}, register: ${fn}, _interceptors: [] };`,
  `module.exports = { connectStores: ${fn} };`,
  `module.exports = { Fonts: {}, Permissions: {} };`,
  `module.exports = { setString: ${fn}, getString: ${fn} };`,
  `module.exports = { acceptInviteAndTransitionToInviteChannel: ${fn} };`,
  `module.exports = { pushLazy: ${fn} };`,
  `module.exports = { createStackNavigator: ${fn} };`,
  `module.exports = { isMoment: ${fn} };`,
  `module.exports = { brewer: {} };`,
  `module.exports = { debounce: ${fn}, throttle: ${fn}, cloneDeep: ${fn} };`,
  `module.exports = { open: ${fn}, close: ${fn} };`,
].map((code, i) => ({ id: 500 + i, code }));

function walk(root, path) {
  const parts = path.split(".").slice(1);
  let o = root;
  for (let i = 0; i < parts.length; i++) {
    if (o == null || (typeof o !== "object" && typeof o !== "function")) return "stops at " + parts.slice(0, i).join(".");
    let v;
    try {
      v = o[parts[i]];
    } catch (e) {
      return "throws at " + parts.slice(0, i + 1).join(".") + ": " + e.message;
    }
    if (v === undefined) return "undefined at " + parts.slice(0, i + 1).join(".");
    o = v;
  }
  return null;
}

test("every API path real plugins read resolves on the vendetta object", async () => {
  const { vd } = await vdWorld({ extraModules: DISCORD_MODULES });
  assert.ok(PATHS.length > 100, "the path list is loaded");
  const broken = [];
  for (const p of PATHS) {
    if (FAKE_ENV_GAPS.has(p)) continue;
    const why = walk(vd, p);
    if (why) broken.push(p + " (" + why + ")");
  }
  assert.deepEqual(broken, []);
});

test("the fake-environment allowlist names only listed paths", () => {
  for (const p of FAKE_ENV_GAPS.keys()) assert.ok(PATHS.includes(p), p + " is not in api-paths.json");
});

test("reading the paths never throws, even without the Discord modules", async () => {
  const { vd } = await vdWorld();
  for (const p of PATHS) {
    const why = walk(vd, p);
    assert.ok(why === null || !why.startsWith("throws"), p + ": " + why);
  }
});
