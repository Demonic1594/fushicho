#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Tests for scripts/check-signatures.sh with a stand-in for apksigner (no Android SDK needed).

set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

# Prints what apksigner prints for "verify --print-certs FILE"; the file says how it is signed.
cat > "$tmp/apksigner" <<'SH'
#!/bin/sh
for apk in "$@"; do :; done
case "$(cat "$apk")" in
    broken) echo "DOES NOT VERIFY"; echo "ERROR: Missing META-INF/MANIFEST.MF"; exit 1 ;;
    silent) exit 0 ;;
    *) echo "Signer #1 certificate DN: CN=Test"
       echo "Signer #1 certificate SHA-256 digest: $(cat "$apk")"
       echo "Signer #1 certificate SHA-1 digest: 00" ;;
esac
SH
chmod +x "$tmp/apksigner"
a="$(printf 'a%.0s' {1..64})"
b="$(printf 'b%.0s' {1..64})"
printf %s "$a" > "$tmp/loader.apk"
printf %s "$a" > "$tmp/manager.apk"
printf %s "$b" > "$tmp/other.apk"
printf broken > "$tmp/broken.apk"
printf silent > "$tmp/silent.apk"

failed=0
passed=0
# expect WHAT STATUS OUTPUT APK...: exit status (0 or 1) and standard output of the script.
expect() {
    local what="$1" status="$2" output="$3" got rc=0
    shift 3
    got="$(bash "$root/scripts/check-signatures.sh" "$tmp/apksigner" "$@" 2>"$tmp/err")" || rc=1
    if [[ "$rc" == "$status" && "$got" == "$output" ]]; then
        passed=$((passed + 1))
    else
        failed=$((failed + 1))
        echo "FAILED: $what (status $rc, output '$got')" >&2
        cat "$tmp/err" >&2
    fi
}

expect "same key" 0 "$a" "$tmp/loader.apk" "$tmp/manager.apk"
expect "different keys" 1 "" "$tmp/loader.apk" "$tmp/other.apk"
expect "first one doesn't verify" 1 "" "$tmp/broken.apk" "$tmp/manager.apk"
expect "last one doesn't verify" 1 "" "$tmp/loader.apk" "$tmp/broken.apk"
expect "no certificate printed" 1 "" "$tmp/loader.apk" "$tmp/silent.apk"
expect "no files" 1 ""

echo "$passed passed, $failed failed"
[[ "$failed" == 0 ]]
