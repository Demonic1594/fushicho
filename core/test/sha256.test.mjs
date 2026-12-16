// Our SHA-256 (src/compat/sha256.ts) against node:crypto: every length
// around the block and padding boundaries, ASCII and multi-byte text, lone
// surrogates (hashed as U+FFFD, like TextEncoder), and a 1 MB bundle.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { loadSrc } from "./helpers/unit.mjs";

const { sha256Hex, utf8Length, utf8Bytes } = await loadSrc("src/compat/sha256.ts");
const reference = (s) => createHash("sha256").update(Buffer.from(new TextEncoder().encode(s))).digest("hex");

test("every length from 0 to 300 bytes, ASCII and multi-byte", () => {
  for (let n = 0; n <= 300; n++) {
    for (const s of ["a".repeat(n), "é".repeat(n), "€".repeat(n), "🙂".repeat(n % 40), "x".repeat(n % 3) + "ü" + "y".repeat(n)]) {
      assert.equal(sha256Hex(s), reference(s), JSON.stringify(s.slice(0, 20)) + " length " + s.length);
    }
  }
});

test("lone and swapped surrogates hash as U+FFFD; lengths agree with the bytes", () => {
  const cases = ["\ud800", "\udc00", "a\ud83d", "\ud83db", "\ude00\ud83d", "x😀y\ud800", "￿ࠀ߿\u0080\u007f"];
  for (const s of cases) {
    assert.equal(sha256Hex(s), reference(s), JSON.stringify(s));
    assert.equal(utf8Length(s), Buffer.byteLength(s, "utf8"), JSON.stringify(s));
    assert.deepEqual(utf8Bytes(s), [...new TextEncoder().encode(s)]);
  }
});

test("a 1 MB bundle with some non-ASCII text, and random text", () => {
  let text = "";
  const line = "  var x = vendetta.metro.findByProps(\"sendMessage\"); // ünïcödé ✓ 🙂\n";
  while (text.length < 1 << 20) text += line;
  assert.equal(sha256Hex(text), reference(text));
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  for (let k = 0; k < 20; k++) {
    let s = "";
    const n = next() % 2000;
    for (let i = 0; i < n; i++) {
      const r = next() % 10;
      s += r < 6 ? String.fromCharCode(32 + (next() % 95)) : r < 8 ? String.fromCharCode(0x80 + (next() % 0x7000)) : r < 9 ? "🙂" : String.fromCharCode(0xd800 + (next() % 0x800));
    }
    assert.equal(sha256Hex(s), reference(s), "random string " + k);
  }
  // calls don't leak state into each other
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
