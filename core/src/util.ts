import { G } from "./env";

export type Cancel = () => void;
export const noop: Cancel = function () {};

export function errorMessage(e: unknown): string {
  try {
    if (e && typeof e === "object" && typeof (e as Error).message === "string") return (e as Error).message;
    return String(e);
  } catch (_) {
    return "unknown error";
  }
}

/** True when `obj` has `key` as its own property (inherited ones like "constructor" don't count). */
export function hasOwn(obj: unknown, key: string): boolean {
  return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Sets an own, enumerable data property. Unlike `obj[key] = value` this is
 * safe for keys like "__proto__" (it never changes the prototype).
 */
export function setOwn(obj: Record<string, any>, key: string, value: unknown): void {
  Object.defineProperty(obj, key, { value: value, writable: true, enumerable: true, configurable: true });
}

export function isObjectLike(v: unknown): v is Record<PropertyKey, any> {
  return v !== null && (typeof v === "object" || typeof v === "function");
}

export function isPlainObject(v: unknown): v is Record<string, any> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Deep copy of JSON-compatible data. Throws a TypeError for values that do
 * not survive JSON (functions, symbols, undefined at the top, cycles, BigInt).
 */
export function jsonClone<T>(value: T, what: string): T {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch (e) {
    throw new TypeError(what + " is not JSON-compatible: " + errorMessage(e));
  }
  if (text === undefined) throw new TypeError(what + " is not JSON-compatible");
  return JSON.parse(text);
}

// ------------------------------------------------------------------ timers
// React Native installs setTimeout while its first boot module runs, which is
// after the core loads. `later` works in both phases: before timers exist the
// call is parked and scheduled once `flushParkedTimers` runs (at "ready").

interface Parked {
  fn: () => void;
  ms: number;
  cancelled: boolean;
  cancelReal: Cancel | null;
}

let parked: Parked[] = [];

function scheduleReal(fn: () => void, ms: number): Cancel | null {
  const setT = G.setTimeout;
  if (typeof setT !== "function") return null;
  const id = setT(fn, ms);
  return function () {
    try {
      if (typeof G.clearTimeout === "function") G.clearTimeout(id);
    } catch (_) {
      /* ignore */
    }
  };
}

export function later(fn: () => void, ms: number): Cancel {
  const real = scheduleReal(fn, ms);
  if (real) return real;
  const p: Parked = { fn: fn, ms: ms, cancelled: false, cancelReal: null };
  parked.push(p);
  return function () {
    p.cancelled = true;
    if (p.cancelReal) p.cancelReal();
  };
}

export function hasTimers(): boolean {
  return typeof G.setTimeout === "function";
}

/** Schedules calls parked before timers existed. Safe to call repeatedly. */
export function flushParkedTimers(): void {
  if (!hasTimers() || !parked.length) return;
  const list = parked;
  parked = [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!p.cancelled) p.cancelReal = scheduleReal(p.fn, p.ms);
  }
}
