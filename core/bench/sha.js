// SHA-256 benchmark: a 1 MB plugin bundle (mostly ASCII, some non-ASCII text).
import { sha256Hex } from "under-test:sha256";

function now() {
  const p = globalThis.performance;
  return p && typeof p.now === "function" ? p.now() : Date.now();
}

export function benchSha(opts) {
  const size = opts.bytes || 1024 * 1024;
  let text = "";
  const line = "  var x = vendetta.metro.findByProps(\"sendMessage\"); // ünïcödé ✓ 🙂\n";
  while (text.length < size) text += line;
  text = text.slice(0, size);
  const reps = opts.shaReps || 3;
  let hex = "";
  const t0 = now();
  for (let i = 0; i < reps; i++) hex = sha256Hex(text);
  return { chars: text.length, msPerHash: (now() - t0) / reps, hex: hex };
}
