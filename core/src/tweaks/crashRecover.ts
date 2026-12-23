import type { Metro } from "../metro";
import { describeError } from "./crashLog";
import { boundaryError, errorBoundaries } from "./errorBoundary";
import type { TweakDef } from "./index";

/**
 * crashRecover: a "Try again" button on Discord's crash screen.
 *
 * Same target as crashLog (Discord's ErrorBoundary). While it holds an error,
 * Fushicho's small screen is shown instead, with Try again (close open sheets
 * and modals if those modules are found, then clear the error so the app
 * remounts), Restart Discord, and Show Discord's screen. A second crash within
 * 1 s of the last one shows Discord's own screen (no loop; idea: Vencord's
 * crashHandler). If Fushicho's screen can't be built, Discord's is shown.
 */

const CRASH_LOOP_MS = 1000;

function find(metro: Metro, props: string[]): any {
  try {
    return metro.find(metro.filters.byProps.apply(null, props));
  } catch (_) {
    return undefined;
  }
}

export function createCrashRecover(deps: { metro: Metro; restart(): void }): TweakDef {
  let shown = 0;
  return {
    id: "crashRecover",
    name: "Try again on Discord's crash screen",
    description: "Adds Try again to Discord's \"Something went wrong\" screen, so you may not have to restart. Try again can hit the same error again.",
    default: false,
    group: "stability",
    targets: [{ name: "ErrorBoundary", required: true }, { name: "components" }],
    status: function () {
      return shown ? "Showed the recovery screen " + shown + " time" + (shown === 1 ? "" : "s") + " this session" : "";
    },
    apply: function (ctx) {
      const metro = deps.metro;
      const original = new WeakMap<object, unknown>(); // instance -> error to show Discord's screen for
      let lastError: unknown;
      let lastCrashAt = 0;

      function ui(): { React: any; View: any; Text: any; Press: any } | null {
        const React = find(metro, ["createElement", "useState"]);
        const RN = find(metro, ["View", "Text", "ScrollView"]);
        if (!React || !RN) return null;
        const Press = RN.Pressable || RN.TouchableOpacity;
        if (!RN.View || !RN.Text || !Press) return null;
        return { React: React, View: RN.View, Text: RN.Text, Press: Press };
      }

      function closeOverlays(): void {
        const sheets = find(metro, ["hideActionSheet"]);
        const modals = find(metro, ["popAll"]);
        [[sheets, "hideActionSheet"], [modals, "popAll"]].forEach(function (pair) {
          const m = pair[0];
          const k = pair[1] as string;
          if (!m || typeof m[k] !== "function") return;
          try {
            m[k]();
          } catch (e) {
            ctx.log.warn("crashRecover: " + k + " failed:", e);
          }
        });
      }

      function screen(self: any, error: unknown): any {
        const u = ui();
        if (!u) return null;
        const h = u.React.createElement;
        const color = { color: "#dbdee1" };
        const button = function (key: string, label: string, onPress: () => void) {
          return h(u.Press, {
            key: key, accessibilityRole: "button", onPress: ctx.guard(onPress),
            style: { marginTop: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, backgroundColor: key === "retry" ? "#5865f2" : "#4e5058" },
          }, h(u.Text, { style: { color: "#ffffff", textAlign: "center", fontWeight: "600" } }, label));
        };
        return h(u.View, { style: { flex: 1, justifyContent: "center", padding: 24, backgroundColor: "#313338" } },
          h(u.Text, { key: "t", style: { color: "#f2f3f5", fontSize: 20, fontWeight: "700", marginBottom: 8 } }, "Discord ran into a problem"),
          h(u.Text, { key: "m", style: color }, describeError(error)),
          h(u.Text, { key: "f", style: { color: "#949ba4", marginTop: 8, marginBottom: 8 } }, "Fushicho: Try again reopens the app where it broke. If it breaks again, restart Discord."),
          button("retry", "Try again", function () {
            ctx.log.info("crashRecover: user chose Try again");
            closeOverlays();
            self.setState({ error: null, info: null, errorInfo: null });
          }),
          button("restart", "Restart Discord", function () {
            ctx.log.info("crashRecover: user chose Restart Discord");
            deps.restart();
          }),
          button("original", "Show Discord's screen", function () {
            original.set(self, error);
            if (typeof self.forceUpdate === "function") self.forceUpdate();
            else self.setState({});
          }));
      }

      const patched: object[] = [];
      ctx.onEach(errorBoundaries, function (cls: any) {
        const proto = cls.prototype;
        if (patched.indexOf(proto) !== -1) return;
        patched.push(proto);
        ctx.patcher.instead(proto, "render", function (this: any, args: any[], render: (a: any[]) => any) {
          const error = boundaryError(this);
          if (error === undefined || original.get(this) === error) return render(args);
          if (error !== lastError) {
            const now = Date.now();
            const loop = lastCrashAt !== 0 && now - lastCrashAt < CRASH_LOOP_MS;
            lastError = error;
            lastCrashAt = now;
            if (loop) {
              ctx.log.warn("crashRecover: Discord crashed twice within 1 s; showing Discord's own screen");
              original.set(this, error);
              return render(args);
            }
            shown++;
            ctx.log.info("crashRecover: showed recovery screen");
          }
          let el: any = null;
          try {
            el = screen(this, error);
          } catch (e) {
            ctx.log.warn("crashRecover: could not build the recovery screen:", e);
            el = null;
          }
          return el || render(args);
        });
        ctx.found("ErrorBoundary", "class named ErrorBoundary");
      });
      ctx.onReady(function () {
        if (ui()) ctx.found("components", "React and React Native's View, Text, Pressable");
        else ctx.missing("components", "React or React Native's views not found; Discord's screen is shown");
      });
    },
  };
}
