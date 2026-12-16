import type { Logger } from "../logger";
import { errorMessage } from "../util";
import type { Eager } from "./eager";

/**
 * `vendetta.ui.alerts`: showConfirmationAlert, showCustomAlert and
 * showInputAlert, written for Fushicho.
 *
 * Discord has had two alert systems. Each call uses the first one this build
 * has, in this order:
 *
 *  1. The legacy alert module (`show`, `openLazy`, `close`), which the
 *     Vendetta family was written against.
 *  2. The current one: `openAlert(key, element)` / `dismissAlert(key)` with
 *     the design system's `AlertModal` (title, content, extraContent,
 *     actions) and `AlertActionButton` (text, variant, onPress; it closes the
 *     alert when pressed).
 *  3. For a confirmation only: React Native's `Alert.alert` (plain text).
 *
 * A confirmation's `children` (an element some plugins pass besides
 * `content`, which the legacy module drew under the body) goes to the legacy
 * module as is, and to AlertModal as `extraContent`. React Native's plain
 * Alert can't show it; that is logged once.
 *
 * showInputAlert draws its own text field and buttons inside whichever host
 * is there, and keeps the alert open with an error line when `onConfirm`
 * throws or rejects.
 *
 * UNVERIFIED ON A DEVICE: the current alert system's names and props follow
 * how the maintained Vendetta-family mods call it on Discord 351 (ideas only).
 */

export interface AlertDeps {
  eager: Eager;
  log: Logger;
  React(): any;
  ReactNative(): any;
  /** One of Discord's design components by name (components.ts), or undefined. */
  design(name: string): any;
  /** Theme colour for Fushicho's own parts. */
  color(name: string, fallback: string): string;
}

function plainText(content: any): string {
  if (content == null) return "";
  if (typeof content === "string" || typeof content === "number") return String(content);
  if (Array.isArray(content)) return content.filter(function (c) { return typeof c === "string" || typeof c === "number"; }).join("");
  return "";
}

/** True when `content` holds something other than text (an element). */
function hasElements(content: any): boolean {
  if (content == null || typeof content !== "object") return false;
  if (Array.isArray(content)) return content.some(function (c) { return c != null && typeof c === "object"; });
  return true;
}

function fn(m: any, name: string): boolean {
  try {
    return m != null && typeof m[name] === "function";
  } catch (_) {
    return false;
  }
}

export function createAlerts(deps: AlertDeps) {
  const eager = deps.eager;
  const log = deps.log;
  let count = 0;
  let routeLogged = "";
  let extraLogged = false;

  function route(r: string): void {
    if (routeLogged === r) return;
    routeLogged = r;
    log.info("vendetta: alerts use " + r);
  }

  function legacy(): any {
    const m = eager.find(eager.filters.byProps("openLazy", "close"));
    return m && (fn(m, "show") || fn(m, "openLazy")) ? m : undefined;
  }
  function modern(): any {
    const m = eager.find(eager.filters.byProps("openAlert", "dismissAlert"));
    return fn(m, "openAlert") ? m : undefined;
  }
  function modalParts(): { AlertModal: any; AlertActionButton: any } | null {
    const AlertModal = deps.design("AlertModal");
    const AlertActionButton = deps.design("AlertActionButton");
    return AlertModal && AlertActionButton ? { AlertModal: AlertModal, AlertActionButton: AlertActionButton } : null;
  }
  function nextKey(): string {
    count++;
    return "fushicho-vd-alert-" + count;
  }

  function actionsBox(children: any[]): any {
    const React = deps.React();
    const Stack = deps.design("Stack");
    if (Stack) return React.createElement.apply(null, [Stack, null].concat(children));
    const RN = deps.ReactNative();
    return React.createElement.apply(null, [RN.View, { style: { gap: 8 } }].concat(children));
  }

  function showConfirmationAlert(options: any): any {
    const o = options || {};
    const L = legacy();
    if (L && fn(L, "show")) {
      route("Discord's legacy alert module");
      const shown: any = {};
      Object.keys(o).forEach(function (k) { if (k !== "content") shown[k] = o[k]; });
      shown.body = o.content;
      if (shown.isDismissable === undefined) shown.isDismissable = true;
      return L.show(shown);
    }
    const M = modern();
    const parts = modalParts();
    const React = deps.React();
    if (M && parts && React) {
      route("Discord's openAlert with AlertModal");
      const h = React.createElement;
      const key = nextKey();
      const content = o.content;
      const textOnly = typeof content === "string" || typeof content === "number";
      const danger = typeof o.confirmColor === "string" && /red|danger|destructive/i.test(o.confirmColor);
      const buttons = [
        h(parts.AlertActionButton, { key: "confirm", text: o.confirmText || "Confirm", variant: danger ? "destructive" : "primary", onPress: o.onConfirm }),
      ];
      if (o.secondaryConfirmText) buttons.push(h(parts.AlertActionButton, { key: "secondary", text: o.secondaryConfirmText, variant: "secondary", onPress: o.onConfirmSecondary }));
      buttons.push(h(parts.AlertActionButton, { key: "cancel", text: o.cancelText || "Cancel", variant: "secondary", onPress: o.onCancel }));
      const props: any = { title: o.title, actions: actionsBox(buttons) };
      // Content that isn't plain text, and any `children` (the legacy module
      // drew those under the body), go in AlertModal's extraContent.
      const extra: any[] = [];
      if (textOnly) props.content = String(content);
      else if (content != null) extra.push(content);
      if (o.children != null) extra.push(o.children);
      if (extra.length === 1) props.extraContent = extra[0];
      else if (extra.length > 1) {
        const RN = deps.ReactNative();
        props.extraContent = React.createElement.apply(null, [RN.View, null].concat(extra));
      }
      M.openAlert(key, h(parts.AlertModal, props));
      return key;
    }
    const RN = deps.ReactNative();
    const Alert = RN && RN.Alert;
    if (!Alert || typeof Alert.alert !== "function") throw new Error("showConfirmationAlert: no way to show an alert in this Discord version");
    route("React Native's Alert (plain text)");
    if (!extraLogged && (o.children != null || hasElements(o.content))) {
      extraLogged = true;
      log.warn("vendetta: a confirmation alert's extra content (children or a non-text body) can't be shown with React Native's plain Alert; only its text is shown");
    }
    const out: any[] = [{ text: o.cancelText || "Cancel", style: "cancel", onPress: typeof o.onCancel === "function" ? o.onCancel : undefined }];
    if (o.secondaryConfirmText) out.push({ text: o.secondaryConfirmText, onPress: o.onConfirmSecondary });
    out.push({ text: o.confirmText || "Confirm", onPress: o.onConfirm });
    return Alert.alert(o.title || "", plainText(o.content), out, { cancelable: o.isDismissable !== false });
  }

  /** Shows `element` in Discord's alert host; returns a function that closes it. */
  function host(make: (close: () => void) => any, what: string): () => void {
    const React = deps.React();
    const L = legacy();
    if (L && fn(L, "openLazy") && React) {
      route("Discord's legacy alert module");
      const close = function () {
        try {
          if (fn(L, "close")) L.close();
        } catch (e) {
          log.warn("vendetta: closing an alert failed:", e);
        }
      };
      L.openLazy({
        importer: function () {
          return Promise.resolve(function FushichoAlertContent() { return make(close); });
        },
      });
      return close;
    }
    const M = modern();
    if (M && React) {
      route("Discord's openAlert");
      const key = nextKey();
      const close = function () {
        try {
          if (fn(M, "dismissAlert")) M.dismissAlert(key);
        } catch (e) {
          log.warn("vendetta: closing an alert failed:", e);
        }
      };
      M.openAlert(key, make(close));
      return close;
    }
    throw new Error(what + ": Discord's alert host was not found in this version");
  }

  function showCustomAlert(Component: any, props: any): any {
    const React = deps.React();
    host(function () { return React.createElement(Component, props); }, "showCustomAlert");
    return undefined;
  }

  // ---------------------------------------------------------------- input alert
  let InputAlert: any = null;
  function inputAlert(): any {
    if (InputAlert) return InputAlert;
    InputAlert = function FushichoInputAlert(props: any) {
      const React = deps.React();
      const RN = deps.ReactNative();
      const h = React.createElement;
      const o = props.options || {};
      const valueState = React.useState(o.initialValue == null ? "" : String(o.initialValue));
      const errorState = React.useState("");
      const busyState = React.useState(false);
      const value = valueState[0];
      const confirm = function () {
        if (busyState[0]) return;
        let r: any;
        try {
          r = typeof o.onConfirm === "function" ? o.onConfirm(value) : undefined;
        } catch (e) {
          errorState[1](errorMessage(e));
          return;
        }
        if (r && typeof r.then === "function") {
          busyState[1](true);
          r.then(function () {
            busyState[1](false);
            props.close();
          }, function (e: unknown) {
            busyState[1](false);
            errorState[1](errorMessage(e));
          });
        } else {
          props.close();
        }
      };
      const cancel = function () {
        if (typeof o.onCancel === "function") {
          try {
            o.onCancel();
          } catch (e) {
            log.error("vendetta: an input alert's onCancel failed:", e);
          }
        }
        props.close();
      };
      const DTextInput = deps.design("TextInput");
      const onText = function (v: string) {
        valueState[1](v);
        if (errorState[0]) errorState[1]("");
      };
      const field = DTextInput
        ? h(DTextInput, { value: value, onChange: onText, placeholder: o.placeholder, secureTextEntry: !!o.secureTextEntry, autoFocus: true, state: errorState[0] ? "error" : undefined, errorMessage: errorState[0] || undefined, returnKeyType: "done", onSubmitEditing: confirm })
        : h(RN.TextInput, {
          value: value, onChangeText: onText, placeholder: o.placeholder, secureTextEntry: !!o.secureTextEntry, autoFocus: true, onSubmitEditing: confirm,
          placeholderTextColor: deps.color("muted", "#b5bac1"),
          style: { color: deps.color("text", "#f2f3f5"), borderBottomWidth: 1, borderColor: deps.color("border", "#3f4147"), paddingVertical: 6 },
        });
      const errorLine = errorState[0] && !DTextInput ? h(RN.Text, { style: { color: deps.color("danger", "#f23f43"), marginTop: 4 } }, errorState[0]) : null;
      const parts = modalParts();
      const DButton = deps.design("Button");
      if (parts && props.modern) {
        const confirmButton = DButton
          ? h(DButton, { key: "confirm", text: o.confirmText || "Confirm", variant: o.confirmColor && /red|danger|destructive/i.test(o.confirmColor) ? "destructive" : "primary", loading: busyState[0], onPress: confirm })
          : ownButton("confirm", o.confirmText || "Confirm", confirm, true);
        return h(parts.AlertModal, {
          title: o.title,
          content: o.content,
          extraContent: h(RN.View, null, field, errorLine),
          actions: actionsBox([confirmButton, h(parts.AlertActionButton, { key: "cancel", text: o.cancelText || "Cancel", variant: "secondary", onPress: cancel })]),
        });
      }
      return h(RN.View, { style: { padding: 16, gap: 12 } },
        o.title ? h(RN.Text, { style: { color: deps.color("text", "#f2f3f5"), fontSize: 18, fontWeight: "bold" } }, o.title) : null,
        o.content ? h(RN.Text, { style: { color: deps.color("muted", "#b5bac1") } }, o.content) : null,
        field, errorLine,
        h(RN.View, { style: { flexDirection: "row", justifyContent: "flex-end", gap: 8 } },
          ownButton("cancel", o.cancelText || "Cancel", cancel, false),
          ownButton("confirm", busyState[0] ? "…" : o.confirmText || "Confirm", confirm, true)));
    };
    return InputAlert;
  }
  function ownButton(key: string, text: string, onPress: () => void, primary: boolean): any {
    const React = deps.React();
    const RN = deps.ReactNative();
    const Touch = RN.Pressable || RN.TouchableOpacity || RN.View;
    return React.createElement(Touch, {
      key: key, accessibilityRole: "button", onPress: onPress,
      style: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8, backgroundColor: primary ? deps.color("accent", "#5865f2") : "transparent" },
    }, React.createElement(RN.Text, { style: { color: primary ? "#ffffff" : deps.color("text", "#f2f3f5"), fontWeight: "bold" } }, text));
  }

  function showInputAlert(options: any): any {
    const React = deps.React();
    const C = inputAlert();
    const isModern = !legacy() && !!modern();
    host(function (close) { return React.createElement(C, { options: options || {}, close: close, modern: isModern }); }, "showInputAlert");
    return undefined;
  }

  return {
    showConfirmationAlert: showConfirmationAlert,
    showCustomAlert: showCustomAlert,
    showInputAlert: showInputAlert,
  };
}
