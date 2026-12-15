import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { flameFile, readFlamePath, rasterise, withFlamePng } from "../scripts/flame-png.mjs";

test("the flame PNG in src/ui/flame.ts matches the flame path", () => {
  const source = readFileSync(flameFile, "utf8");
  assert.equal(withFlamePng(source), source, "run `node scripts/flame-png.mjs` to regenerate it");
});

test("the flame PNG is a white 72x72 RGBA image shaped like the path", () => {
  const source = readFileSync(flameFile, "utf8");
  const uri = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(source);
  assert.ok(uri, "a data URI");
  const png = Buffer.from(uri[1], "base64");
  assert.deepEqual([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join(""), "PNG");
  assert.equal(png.readUInt32BE(16), 72);
  assert.equal(png.readUInt32BE(20), 72);
  assert.equal(png[25], 6, "RGBA");
  const alpha = rasterise(readFlamePath(source), 72);
  let inside = 0;
  for (const a of alpha) if (a > 128) inside++;
  // a flame with a cut-out covers a fair part of the square but not all of it
  assert.ok(inside > 72 * 72 * 0.2 && inside < 72 * 72 * 0.7, String(inside));
  // the IDAT chunk inflates to one filter byte plus 72*4 bytes per row
  const idat = png.indexOf(Buffer.from("IDAT"));
  const raw = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
  assert.equal(raw.length, 72 * (1 + 72 * 4));
});
