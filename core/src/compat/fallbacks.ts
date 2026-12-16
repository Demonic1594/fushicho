import type { Logger } from "../logger";

/**
 * Stand-ins for Discord modules that real Vendetta plugins still ask for by
 * name after Discord removed or renamed them. Used by `vendetta.metro
 * .findByProps` only when the plain lookup finds nothing (or, for one
 * ambiguous name, to prefer the right module), so a Discord build that still
 * has the module always wins. Written for Fushicho from the behaviour plugins
 * need; each stand-in is logged once with what it was built from.
 *
 *  - `findByProps("ActionSheetTitleHeader", "ActionSheetCloseButton",
 *    "ActionSheetContentContainer")` (many action sheet plugins): Discord's
 *    action sheet module now calls the header `BottomSheetTitleHeader` and has
 *    no content container. The stand-in is that module with the old names
 *    added: the header and close button are Discord's under their new names,
 *    the content container is a plain View.
 *  - `findByProps("KeyboardAwareScrollView")`: two modules export that name;
 *    the one with `listenToKeyboardEvents` is the component library plugins
 *    mean, so it is tried first.
 */

export interface FallbackDeps {
  log: Logger;
  React(): any;
  ReactNative(): any;
}

const SHEET_OLD = ["ActionSheetTitleHeader", "ActionSheetCloseButton", "ActionSheetContentContainer"];

function read(m: any, k: string): any {
  try {
    return m == null ? undefined : m[k];
  } catch (_) {
    return undefined;
  }
}

export function createFallbacks(deps: FallbackDeps) {
  const log = deps.log;
  const logged: Record<string, true> = Object.create(null);
  const built: Record<string, any> = Object.create(null);

  function once(key: string, text: string): void {
    if (logged[key]) return;
    logged[key] = true;
    log.info(text);
  }

  let ContentContainer: any = null;
  function contentContainer(): any {
    if (ContentContainer) return ContentContainer;
    ContentContainer = function FushichoActionSheetContentContainer(props: any) {
      const React = deps.React();
      const RN = deps.ReactNative();
      if (!React || !RN) return null;
      return React.createElement(RN.View, { style: [{ paddingHorizontal: 16, paddingBottom: 16 }, props && props.style] }, props && props.children);
    };
    return ContentContainer;
  }

  let CloseButton: any = null;
  function closeButton(): any {
    if (CloseButton) return CloseButton;
    CloseButton = function FushichoActionSheetCloseButton(props: any) {
      const React = deps.React();
      const RN = deps.ReactNative();
      if (!React || !RN) return null;
      const Touch = RN.Pressable || RN.TouchableOpacity || RN.View;
      return React.createElement(Touch, { accessibilityRole: "button", accessibilityLabel: "Close", onPress: props && props.onPress, style: { padding: 8 } },
        React.createElement(RN.Text, { style: { fontSize: 18, color: "#b5bac1" } }, "✕"));
    };
    return CloseButton;
  }

  /** Discord's action sheet module with the names plugins used before Discord renamed them. */
  function actionSheetModule(props: string[], find: (props: string[]) => any): any {
    const key = props.slice().sort().join(",");
    if (built[key] !== undefined) return built[key] || undefined;
    const m = find(["ActionSheetRow"]) || find(["BottomSheetTitleHeader"]);
    if (m == null) {
      built[key] = null;
      return undefined;
    }
    const out: any = {};
    let names: string[] = [];
    try {
      names = Object.keys(m);
    } catch (_) {
      names = [];
    }
    names.forEach(function (k) {
      Object.defineProperty(out, k, { enumerable: true, configurable: true, get: function () { return read(m, k); } });
    });
    const header = read(m, "ActionSheetTitleHeader") || read(m, "BottomSheetTitleHeader");
    const close = read(m, "ActionSheetCloseButton") || read(m, "BottomSheetCloseButton");
    const container = read(m, "ActionSheetContentContainer");
    const parts: string[] = [];
    if (header) {
      out.ActionSheetTitleHeader = header;
      parts.push("header " + (read(m, "ActionSheetTitleHeader") ? "ActionSheetTitleHeader" : "BottomSheetTitleHeader"));
    }
    out.ActionSheetCloseButton = close || closeButton();
    parts.push("close button " + (close ? "Discord's" : "Fushicho's"));
    out.ActionSheetContentContainer = container || contentContainer();
    parts.push("content container " + (container ? "Discord's" : "Fushicho's View"));
    for (let i = 0; i < props.length; i++) {
      if (out[props[i]] == null) {
        built[key] = null;
        return undefined;
      }
    }
    built[key] = out;
    once("sheet", "vendetta: findByProps(" + props.join(", ") + ") found nothing in this Discord; plugins get the action sheet module with the old names (" + parts.join(", ") + ")");
    return out;
  }

  /**
   * findByProps with the adaptations above. `find(props)` is the plain finder
   * (returns undefined when nothing matches).
   */
  function findByProps(props: any[], find: (props: string[]) => any): any {
    const names = props.map(function (p) { return String(p); });
    if (names.length === 1 && names[0] === "KeyboardAwareScrollView") {
      const preferred = find(["KeyboardAwareScrollView", "listenToKeyboardEvents"]);
      if (preferred != null) return preferred;
    }
    const plain = find(names);
    if (plain != null) return plain;
    let sheet = false;
    for (let i = 0; i < names.length; i++) if (SHEET_OLD.indexOf(names[i]) !== -1) sheet = true;
    if (sheet) {
      for (let i = 0; i < names.length; i++) {
        // Only names the stand-in can provide; anything else means a different module.
        if (SHEET_OLD.indexOf(names[i]) === -1 && names[i] !== "ActionSheetRow" && names[i] !== "BottomSheetTitleHeader") return plain;
      }
      return actionSheetModule(names, find);
    }
    return plain;
  }

  return { findByProps: findByProps };
}
