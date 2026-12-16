/**
 * SHA-256 (FIPS 180-4) of a string's UTF-8 bytes, as lower-case hex.
 *
 * Hermes has no crypto API, and Vendetta-format manifests carry the SHA-256
 * of their bundle, so the compatibility layer hashes downloaded code itself.
 * Written from the standard; plain 32-bit integer arithmetic.
 */

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** The UTF-8 bytes of a string (lone surrogates become U+FFFD, like TextEncoder). */
export function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      } else {
        c = 0xfffd;
      }
    } else if (c >= 0xd800 && c <= 0xdfff) {
      c = 0xfffd;
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** How many bytes the string takes in UTF-8. */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

// The 64 message-schedule words and the state, reused by every call (the
// JS thread is single: no call can interleave with another).
const W = typeof Int32Array === "function" ? new Int32Array(64) : new Array<number>(64);
const KW = typeof Int32Array === "function" ? new Int32Array(K) : K.slice();
const H = typeof Int32Array === "function" ? new Int32Array(8) : new Array<number>(8);

/**
 * One 64-byte block, already in W[0..15]. Written out without helper calls
 * (rotations inline): Hermes interprets this, and calls cost more than the
 * arithmetic.
 */
function compress(): void {
  for (let t = 16; t < 64; t++) {
    const x = W[t - 15];
    const y = W[t - 2];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
  }
  let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
  for (let t = 0; t < 64; t++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (h + S1 + ((e & f) ^ (~e & g)) + KW[t] + W[t]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  H[0] = (H[0] + a) | 0;
  H[1] = (H[1] + b) | 0;
  H[2] = (H[2] + c) | 0;
  H[3] = (H[3] + d) | 0;
  H[4] = (H[4] + e) | 0;
  H[5] = (H[5] + f) | 0;
  H[6] = (H[6] + g) | 0;
  H[7] = (H[7] + h) | 0;
}

/**
 * SHA-256 of the string's UTF-8 bytes. The bytes are never collected: they
 * are packed into the block's words as the string is read, four ASCII
 * characters at a time where possible.
 */
export function sha256Hex(text: string): string {
  H[0] = 0x6a09e667; H[1] = 0xbb67ae85 | 0; H[2] = 0x3c6ef372; H[3] = 0xa54ff53a | 0;
  H[4] = 0x510e527f; H[5] = 0x9b05688c | 0; H[6] = 0x1f83d9ab; H[7] = 0x5be0cd19;
  const len = text.length;
  let word = 0; // the word being filled
  let fill = 0; // bytes in `word` (0..3)
  let wi = 0; // words in the block (0..15)
  let bytes = 0; // message length so far
  let i = 0;
  while (i < len) {
    // Fast path: at a word boundary with four ASCII characters ahead.
    if (fill === 0 && i + 3 < len) {
      const c0 = text.charCodeAt(i);
      const c1 = text.charCodeAt(i + 1);
      const c2 = text.charCodeAt(i + 2);
      const c3 = text.charCodeAt(i + 3);
      if ((c0 | c1 | c2 | c3) < 0x80) {
        W[wi++] = (c0 << 24) | (c1 << 16) | (c2 << 8) | c3;
        bytes += 4;
        i += 4;
        if (wi === 16) {
          compress();
          wi = 0;
        }
        continue;
      }
    }
    let c = text.charCodeAt(i++);
    let n: number; // bytes for this code point
    let cp = c;
    if (c < 0x80) n = 1;
    else if (c < 0x800) n = 2;
    else if (c >= 0xd800 && c <= 0xdfff) {
      const d = i < len ? text.charCodeAt(i) : 0;
      if (c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff) {
        cp = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
        n = 4;
      } else {
        cp = 0xfffd; // a lone surrogate, as TextEncoder writes it
        n = 3;
      }
    } else n = 3;
    // Emit the code point's bytes, high first.
    for (let k = n - 1; k >= 0; k--) {
      c = k === n - 1
        ? (n === 1 ? cp : n === 2 ? 0xc0 | (cp >> 6) : n === 3 ? 0xe0 | (cp >> 12) : 0xf0 | (cp >> 18))
        : 0x80 | ((cp >> (6 * k)) & 63);
      word = (word << 8) | c;
      if (++fill === 4) {
        W[wi++] = word;
        word = 0;
        fill = 0;
        if (wi === 16) {
          compress();
          wi = 0;
        }
      }
    }
    bytes += n;
  }
  // Padding: 0x80, zeros, then the bit length as 64 bits.
  word = (word << 8) | 0x80;
  fill++;
  while (fill !== 4) {
    word <<= 8;
    fill++;
  }
  W[wi++] = word;
  if (wi > 14) {
    while (wi < 16) W[wi++] = 0;
    compress();
    wi = 0;
  }
  while (wi < 14) W[wi++] = 0;
  // high word is 0 below 512 MiB
  W[14] = Math.floor(bytes / 0x20000000) | 0;
  W[15] = (bytes * 8) | 0;
  compress();
  let hex = "";
  for (let k = 0; k < 8; k++) hex += ("00000000" + (H[k] >>> 0).toString(16)).slice(-8);
  return hex;
}
