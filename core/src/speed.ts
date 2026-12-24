/**
 * How much a plugin slows Discord down, in words (Settings > Fushicho >
 * Plugins, and Share diagnostics).
 *
 * The numbers come from the patcher, which times a sample of the calls of
 * functions plugins patched (patcher.ts, "Timing"). They cover what a plugin
 * does inside Discord's functions, on the one thread that also draws the
 * screen. A plugin's timers, event listeners and start aren't in them, so a
 * plugin with good numbers here can still be slow in those.
 */

/** What a plugin's hooks on one function took, since the plugin last started. */
export interface HookTime {
  /** The patched function's name. */
  what: string;
  /** About how many calls; the first few are counted, later ones estimated from the sample. */
  calls: number;
  /** About how long all of them took together, in milliseconds. */
  ms: number;
  /** The slowest call that was timed. */
  worst: number;
}

/** A call this slow shows: with a few of them, a frame (16 ms, or 8 on a fast screen) comes late. */
const SLOW_CALL_MS = 1;
/** Quick calls add up too: this much of all the time that passed... */
const SLOW_SHARE = 0.01;
/** ...once it is more than a blink in all. */
const SLOW_TOTAL_MS = 200;
const MOST = 3;

const DOES: Record<string, string> = {
  generate: "drawing messages",
  createMessageContent: "drawing messages",
  updateRows: "updates of the message list",
  FastImage: "drawing pictures",
  dispatch: "Discord's events",
  sendMessage: "sending messages",
  editMessage: "editing messages",
  openLazy: "opening menus",
};

function known(what: string): string | null {
  return Object.prototype.hasOwnProperty.call(DOES, what) ? DOES[what] : null;
}

/** 0.04 is "less than 0.1 ms", 1.26 "about 1.3 ms", 24.6 "about 25 ms". */
function about(ms: number): string {
  if (ms < 0.1) return "less than 0.1 ms";
  return "about " + (ms < 3 ? Math.round(ms * 10) / 10 : Math.round(ms)) + " ms";
}

function byTotal(a: HookTime, b: HookTime): number {
  return b.ms - a.ms;
}

/** `elapsed`: how long the plugin has been running, in milliseconds. Null when none of its hooks ran. */
export function describeSpeed(times: HookTime[], elapsed: number): { slow: boolean; text: string } | null {
  if (!times.length) return null;
  const sorted = times.slice().sort(byTotal);
  const slow: string[] = [];
  sorted.forEach(function (t) {
    if (slow.length >= MOST) return;
    const each = t.ms / t.calls;
    const does = known(t.what);
    const calls = Math.round(t.calls);
    if (each >= SLOW_CALL_MS) {
      const worst = t.worst >= each * 2 ? ", at worst " + Math.round(t.worst) + " ms" : "";
      slow.push("Slows " + (does || "Discord's " + t.what) + " by " + about(each) + (does ? " each" : " each time") + " (" + calls + " so far" + worst + ")");
    } else if (t.ms >= SLOW_TOTAL_MS && t.ms >= elapsed * SLOW_SHARE) {
      slow.push("Takes about " + Math.min(100, Math.round(t.ms / elapsed * 100)) + "% of Discord's time in " + (does || "Discord's " + t.what) + " (" + calls + " calls)");
    }
  });
  if (slow.length) return { slow: true, text: slow.join(". ") };
  return {
    slow: false,
    text: "No noticeable slowdown: " + sorted.slice(0, MOST).map(function (t) {
      return (known(t.what) || "Discord's " + t.what) + ", " + about(t.ms / t.calls) + " each";
    }).join("; "),
  };
}

/** The same as numbers, for the diagnostics; "" when nothing was measured. */
export function speedNumbers(times: HookTime[]): string {
  const n = function (ms: number): string { return String(Math.round(ms * 100) / 100); };
  return times.slice().sort(byTotal).slice(0, MOST).map(function (t) {
    return t.what + " " + Math.round(t.calls) + "x " + n(t.ms / t.calls) + " ms (worst " + n(t.worst) + ")";
  }).join(", ");
}
