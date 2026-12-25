#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Tests for scripts/build-core-update.sh with a throwaway key. Needs a JDK, node and the
# repository's history. With KEEP=<folder> the made files and the key's certificate
# SHA-256 (pin) stay there, for the loader's own check of them (CoreUpdateTest).

set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
passed=0 failed=0
check() { local what="$1"; shift; if "$@"; then passed=$((passed + 1)); else failed=$((failed + 1)); echo "FAILED: $what" >&2; fi; }
eq() { [[ "$1" == "$2" ]] || { echo "  got '$1', expected '$2'" >&2; false; }; }
make() { bash "$root/scripts/build-core-update.sh" "$tmp/out" >"$tmp/log" 2>&1; }
refuses() { rm -rf "$tmp/out"; ! make && [[ ! -e "$tmp/out/fushicho-core.zip" ]]; }

export FUSHICHO_KEYSTORE_PASSWORD="throwaway" FUSHICHO_BUILD=1766650000 FUSHICHO_KEYSTORE="$tmp/key.p12" FUSHICHO_CORE_DIST="$tmp/dist"
keytool -genkeypair -keystore "$tmp/key.p12" -storetype PKCS12 -alias fushicho -keyalg RSA -keysize 2048 -validity 30 \
    -dname CN=Test -storepass:env FUSHICHO_KEYSTORE_PASSWORD -keypass:env FUSHICHO_KEYSTORE_PASSWORD 2>/dev/null
mkdir "$tmp/dist"
printf '/* Fushicho core 0.1.0+e14ee25 */\n(function(){})();\n' > "$tmp/dist/fushicho.js"
printf 'bytecode' > "$tmp/dist/fushicho.98.hbc"

check "it is made" make
json="$(cat "$tmp/out/fushicho-core.json" 2>/dev/null)"
check "core.json" eq "$(node -e 'const j=JSON.parse(process.argv[1]);console.log(j.format,j.build,j.version,j.needsLoader,j.appBuild>1.7e9&&j.appBuild<2e9)' "$json")" "1 1766650000 0.1.0+e14ee25 1 true"
check "the zip has the same core.json" eq "$(unzip -p "$tmp/out/fushicho-core.zip" core.json)" "$json"
check "the zip has the core like the app has it" eq "$(unzip -Z1 "$tmp/out/fushicho-core.zip" | grep -c '^assets/fushicho\.\(js\|98\.hbc\)$')" 2
check "it is signed" grep -q "jar verified" <(jarsigner -verify "$tmp/out/fushicho-core.zip" 2>&1)

if [[ -n "${KEEP:-}" ]]; then
    mkdir -p "$KEEP"
    cp "$tmp/out/"* "$KEEP/"
    keytool -list -v -keystore "$tmp/key.p12" -storepass:env FUSHICHO_KEYSTORE_PASSWORD -alias fushicho 2>/dev/null \
        | sed -nE 's/^.*SHA256: *([0-9A-F:]+)$/\1/p' | head -n 1 | tr -d ':\n' | tr '[:upper:]' '[:lower:]' > "$KEEP/pin"
fi

FUSHICHO_BUILD="" check "no build number" refuses
FUSHICHO_BUILD="12x" check "not a build number" refuses
FUSHICHO_KEYSTORE="$tmp/none.p12" check "no key" refuses
FUSHICHO_KEYSTORE_PASSWORD="wrong" check "wrong password" refuses
printf '(function(){})();\n' > "$tmp/dist/fushicho.js"
check "a core without its version" refuses

echo "$passed passed, $failed failed"
[[ "$failed" == 0 ]]
