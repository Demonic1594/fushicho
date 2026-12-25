#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Packs the built core as the update that phones download (docs/architecture.md section 9):
#
#   scripts/build-core-update.sh OUT_DIR
#
# makes OUT_DIR/fushicho-core.zip, signed like a JAR with the key "fushicho", and
# OUT_DIR/fushicho-core.json, the same core.json as in the zip, which phones read first. Needs
#   FUSHICHO_KEYSTORE, FUSHICHO_KEYSTORE_PASSWORD   the PKCS12 keystore
#   FUSHICHO_BUILD                                  this build's number (see android/build.gradle.kts)
# and core/dist, node, and a JDK (jar, jarsigner).

set -euo pipefail

fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

(( $# == 1 )) || fail "usage: build-core-update.sh OUT_DIR"
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
core="${FUSHICHO_CORE_DIST:-$root/core/dist}"
mkdir -p "$1"
out="$(cd -- "$1" && pwd)"

[[ -s "${FUSHICHO_KEYSTORE:-}" && -n "${FUSHICHO_KEYSTORE_PASSWORD:-}" ]] || fail "FUSHICHO_KEYSTORE and FUSHICHO_KEYSTORE_PASSWORD must name the signing key"
[[ "${FUSHICHO_BUILD:-}" =~ ^[1-9][0-9]*$ ]] || fail "FUSHICHO_BUILD is not a build number"
[[ -s "$core/fushicho.js" ]] || fail "$core/fushicho.js is missing: run npm run build in core/"

# The first line of the bundle: /* Fushicho core 0.1.0+e14ee25 */
version="$(sed -nE '1s#^/\* Fushicho core ([0-9A-Za-z.+-]+) \*/.*#\1#p' "$core/fushicho.js")"
[[ -n "$version" ]] || fail "$core/fushicho.js doesn't say its version"

# The last commit that changed what is inside the apps besides the core: a phone whose app is older
# is told that there is a new one. Without the history every commit would look like one.
[[ "$(git -C "$root" rev-parse --is-shallow-repository)" == false ]] || fail "the repository's history is missing (check out with fetch-depth: 0)"
app_build="$(git -C "$root" log -1 --format=%ct -- android/loader/src/main android/loader/build.gradle.kts \
    android/manager/src/main android/manager/build.gradle.kts android/manager/lspatch.properties)"
[[ "$app_build" =~ ^[1-9][0-9]*$ ]] || fail "can't tell when the apps changed last"

tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/assets"
cp "$core/fushicho.js" "$core"/fushicho.*.hbc "$tmp/assets/"
VERSION="$version" APP_BUILD="$app_build" node -e '
  const pkg = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const needs = pkg.fushicho && pkg.fushicho.needsLoader;
  if (!Number.isInteger(needs)) throw new Error("core/package.json has no fushicho.needsLoader");
  process.stdout.write(JSON.stringify({ format: 1, build: Number(process.env.FUSHICHO_BUILD), version: process.env.VERSION, needsLoader: needs, appBuild: Number(process.env.APP_BUILD) }) + "\n");
' "$root/core/package.json" > "$tmp/core.json"

# Nothing unsigned ever gets into OUT_DIR.
rm -f "$out/fushicho-core.zip" "$out/fushicho-core.json"
jar --create --no-manifest --file "$tmp/core.zip" -C "$tmp" core.json -C "$tmp" assets
# SHA-256 throughout: what every Android version that Fushicho runs on can check.
jarsigner -keystore "$FUSHICHO_KEYSTORE" -storetype PKCS12 -storepass:env FUSHICHO_KEYSTORE_PASSWORD \
    -sigalg SHA256withRSA -digestalg SHA-256 "$tmp/core.zip" fushicho >"$tmp/log" 2>&1 || { cat "$tmp/log" >&2; fail "jarsigner failed"; }
cp "$tmp/core.zip" "$out/fushicho-core.zip"
cp "$tmp/core.json" "$out/fushicho-core.json"
cat "$out/fushicho-core.json"
