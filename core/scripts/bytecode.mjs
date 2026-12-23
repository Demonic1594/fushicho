// Compiles dist/fushicho.js to Hermes bytecode, dist/fushicho.<version>.hbc, one
// file per bytecode version Discord may run. The loader takes the one that
// matches Discord's own bundle and runs the plain file when none does
// (docs/architecture.md section 1), so a build without them still works.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/**
 * The compiler package for each bytecode version. Every hermes-compiler
 * release makes one version only (the "098" in 250829098.0.19). To support
 * another one, add its release under an alias ("hermes-compiler-99":
 * "npm:hermes-compiler@...") and list it here.
 */
const COMPILERS = { 98: "hermes-compiler" };

export const bytecodeVersions = Object.keys(COMPILERS).map(Number);

const MAGIC = Buffer.from([0xc6, 0x1f, 0xbc, 0x03, 0xc1, 0x03, 0x19, 0x1f]);

/** The version in a Hermes bytecode file's header, or null when it isn't one. */
export function bytecodeVersion(bytes) {
  return bytes.length >= 12 && bytes.subarray(0, 8).equals(MAGIC) ? bytes.readUInt32LE(8) : null;
}

/** This computer's hermesc in a compiler package, or null (not installed, or no build for this computer). */
function hermesc(name) {
  const file = {
    "linux x64": "linux64-bin/hermesc",
    "darwin x64": "osx-bin/hermesc",
    "darwin arm64": "osx-bin/hermesc",
    "win32 x64": "win64-bin/hermesc.exe",
  }[process.platform + " " + process.arch];
  if (!file) return null;
  try {
    const path = join(dirname(createRequire(import.meta.url).resolve(name + "/package.json")), "hermesc", file);
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

/** Writes dist/fushicho.<version>.hbc for each version, after removing older ones. Returns a line to print for each. */
export function buildBytecode(dist) {
  for (const f of readdirSync(dist)) if (/^fushicho\.\d+\.hbc$/.test(f)) rmSync(join(dist, f));
  return bytecodeVersions.map(function (version) {
    const compiler = hermesc(COMPILERS[version]);
    if (!compiler) return "no dist/fushicho." + version + ".hbc: " + COMPILERS[version] + " isn't installed or has no build for this computer (the loader runs the plain core then)";
    const out = "fushicho." + version + ".hbc";
    // -fno-inline: Hermes would fold functions used once into their caller, and stack traces would lose their names.
    // Run inside dist/, so stack traces say "fushicho.js:line:column" as with the plain core and no local path gets in.
    execFileSync(compiler, ["-O", "-fno-inline", "-emit-binary", "-out", out, "fushicho.js"], { cwd: dist, stdio: ["ignore", "ignore", "pipe"] });
    const bytes = readFileSync(join(dist, out));
    if (bytecodeVersion(bytes) !== version) {
      rmSync(join(dist, out));
      throw new Error(COMPILERS[version] + " made bytecode " + bytecodeVersion(bytes) + ", not " + version);
    }
    return "built dist/" + out + " (" + bytes.length + " bytes)";
  });
}
