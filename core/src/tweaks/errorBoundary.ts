import { hinted, type Filter } from "../metro";

/**
 * Discord's crash screen: a React class component named ErrorBoundary that
 * keeps the error in `this.state.error` (ideas: Revenge's patchErrorBoundary,
 * BSD-3-Clause, and Valenced's recovery, GPL-3.0; no code copied).
 */
export function isErrorBoundary(e: any): boolean {
  if (typeof e !== "function") return false;
  let name: unknown;
  try {
    name = e.displayName || e.name;
  } catch (_) {
    return false;
  }
  if (name !== "ErrorBoundary") return false;
  const p = e.prototype;
  return !!p && typeof p.render === "function";
}

/** [isErrorBoundary] as a search over the modules Discord loads. */
export const errorBoundaries: Filter = hinted({ only: "function" }, isErrorBoundary);

export function boundaryError(self: any): unknown {
  try {
    const st = self && self.state;
    return st && st.error != null ? st.error : undefined;
  } catch (_) {
    return undefined;
  }
}
