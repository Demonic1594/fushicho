import type { Logger } from "../logger";

/**
 * Discord's toast module, as Vendetta-format plugins call it.
 *
 * Discord changed `open` from one options object (`open({ key, content,
 * source, icon })`) to a key and options (`open(key, { text, icon })`, with
 * `icon` a component). Plugins written for either still call it both ways,
 * through `vendetta.metro.common.toasts.open` and `vendetta.ui.toasts
 * .showToast`. Plugins get a view of Discord's module whose `open` takes both
 * forms and calls Discord's the way this build expects; everything else is
 * Discord's own. Discord's module itself is not changed.
 *
 * Which form this build takes is read from `open.length`: one declared
 * parameter is the old form; anything else (two, or a wrapper with none) is
 * the current one.
 *
 * UNVERIFIED ON A DEVICE: the current form follows what the maintained
 * Vendetta-family mods call on Discord 351 (ideas only).
 */

export interface ToastDeps {
  log: Logger;
  React(): any;
  ReactNative(): any;
}

export function createToastAdapter(deps: ToastDeps) {
  let count = 0;
  const icons: Record<number, any> = {};
  const views = new WeakMap<object, any>();
  let formLogged = "";

  /** A component drawing an asset id (the current form wants a component); anything else is passed on. */
  function iconComponent(asset: any): any {
    if (typeof asset !== "number") return asset;
    if (icons[asset]) return icons[asset];
    const C = function FushichoToastIcon(props: any) {
      const React = deps.React();
      const RN = deps.ReactNative();
      if (!React || !RN || !RN.Image) return null;
      return React.createElement(RN.Image, { source: asset, style: [{ width: 18, height: 18, tintColor: props && props.color }, props && props.style] });
    };
    icons[asset] = C;
    return C;
  }

  function newKey(): string {
    count++;
    return "fushicho-vd-toast-" + count + "-" + Date.now().toString(36);
  }

  function takesKey(open: any): boolean {
    return typeof open === "function" && open.length !== 1;
  }

  function note(form: string): void {
    if (formLogged === form) return;
    formLogged = form;
    deps.log.info("vendetta: Discord's toasts take " + form);
  }

  /**
   * Calls Discord's open with what a plugin passed, in the form this build
   * takes: `(options)` or `(key, options)`.
   */
  function callOpen(mod: any, open: any, args: any[]): any {
    const first = args[0];
    if (takesKey(open)) {
      note("(key, options)");
      if (args.length === 1 && first !== null && typeof first === "object") {
        const rest: any = {};
        Object.keys(first).forEach(function (k) {
          if (k !== "key" && k !== "content" && k !== "source") rest[k] = first[k];
        });
        if (rest.text === undefined) rest.text = first.content;
        rest.icon = iconComponent(first.icon !== undefined ? first.icon : first.source);
        return open.call(mod, typeof first.key === "string" && first.key ? first.key : newKey(), rest);
      }
      if (typeof first === "string" && args.length >= 2 && args[1] !== null && typeof args[1] === "object") {
        const o: any = {};
        Object.keys(args[1]).forEach(function (k) { o[k] = args[1][k]; });
        if (o.text === undefined && o.content !== undefined) o.text = o.content;
        o.icon = iconComponent(o.icon !== undefined ? o.icon : o.source);
        return open.call(mod, first, o);
      }
      return open.apply(mod, args);
    }
    note("(options)");
    if (typeof first === "string" && args.length >= 2 && args[1] !== null && typeof args[1] === "object") {
      // A plugin written for the current form, on a build with the old one.
      const o = args[1];
      return open.call(mod, { key: first, content: o.text !== undefined ? o.text : o.content, source: typeof o.icon === "number" ? o.icon : o.source, icon: o.icon });
    }
    return open.apply(mod, args);
  }

  /**
   * A view of Discord's toast module whose open() takes both forms.
   *
   * Reading `open` gives a function that converts the plugin's arguments and
   * calls whatever function `module.open` holds now (Discord's, or a patch on
   * it). Writing `open` through the view (a plugin patching
   * `common.toasts.open`) writes Discord's module, so Discord's own toasts
   * see the patch too; reading it back then gives that patch itself, whose
   * chain already ends in the converting function, and writing a converting
   * function back (unpatch) puts Discord's function back. The view's target
   * is an empty object, so a frozen module breaks no Proxy rule.
   */
  function adapt(mod: any): any {
    if (mod == null || (typeof mod !== "object" && typeof mod !== "function")) return mod;
    const known = views.get(mod);
    if (known) return known;
    const converters = new WeakMap<object, any>(); // function at mod.open -> its converting function
    const behind = new WeakMap<object, any>(); // converting function -> the function it calls
    const written = new WeakMap<object, true>(); // functions a plugin wrote through the view
    function converterFor(real: any): any {
      let c = converters.get(real);
      if (!c) {
        c = function (this: any) { return callOpen(mod, real, Array.prototype.slice.call(arguments)); };
        converters.set(real, c);
        behind.set(c, real);
      }
      return c;
    }
    function openNow(): any {
      const real = mod.open;
      if (typeof real !== "function") {
        return function () { throw new Error("Discord's toast module has no open()"); };
      }
      return written.has(real) ? real : converterFor(real);
    }
    function incoming(v: any): any {
      if (typeof v !== "function") return v;
      const real = behind.get(v);
      if (real) return real;
      written.set(v, true);
      return v;
    }
    const view = new Proxy({}, {
      get: function (_t, p) {
        if (p === "open") return openNow();
        return Reflect.get(mod, p);
      },
      set: function (_t, p, v) {
        return Reflect.set(mod, p, p === "open" ? incoming(v) : v);
      },
      has: function (_t, p) { return Reflect.has(mod, p); },
      ownKeys: function () { return Reflect.ownKeys(mod); },
      getOwnPropertyDescriptor: function (_t, p) {
        const d = Reflect.getOwnPropertyDescriptor(mod, p);
        if (!d) return undefined;
        const isData = "value" in d;
        return {
          value: p === "open" ? openNow() : isData ? d.value : Reflect.get(mod, p),
          writable: isData ? !!d.writable : typeof d.set === "function",
          enumerable: !!d.enumerable,
          configurable: true,
        };
      },
      defineProperty: function (_t, p, d) {
        const copy: any = {};
        Object.keys(d).forEach(function (k) { copy[k] = (d as any)[k]; });
        if (p === "open" && "value" in copy) copy.value = incoming(copy.value);
        return Reflect.defineProperty(mod, p, copy);
      },
      deleteProperty: function (_t, p) { return Reflect.deleteProperty(mod, p); },
      getPrototypeOf: function () { return Reflect.getPrototypeOf(mod); },
    });
    views.set(mod, view);
    return view;
  }

  /** Shows a toast through Discord's module; false when it isn't usable. */
  function show(mod: any, text: string, asset?: number): boolean {
    const open = mod && mod.open;
    if (typeof open !== "function") return false;
    if (takesKey(open)) {
      note("(key, options)");
      open.call(mod, newKey(), { text: text, icon: iconComponent(asset) });
    } else {
      note("(options)");
      open.call(mod, { key: newKey(), content: text, source: asset, icon: asset });
    }
    return true;
  }

  return { adapt: adapt, show: show, iconComponent: iconComponent };
}
