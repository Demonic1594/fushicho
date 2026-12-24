#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Checks that every APK verifies and that all are signed with the same key, and prints that key's
# certificate SHA-256. CI runs it before publishing.
#
#   scripts/check-signatures.sh "$ANDROID_HOME/build-tools/35.0.0/apksigner" loader.apk manager.apk

set -euo pipefail

fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

(( $# >= 2 )) || fail "usage: check-signatures.sh APKSIGNER APK..."
apksigner="$1"
shift

first=""
for apk in "$@"; do
    # Not in a pipeline: apksigner's own exit status says whether the APK verifies.
    certs="$("$apksigner" verify --print-certs "$apk")" || fail "$apk doesn't verify: $certs"
    sha="$(sed -n 's/^.*certificate SHA-256 digest: *\([0-9a-f]\{64\}\)$/\1/p' <<<"$certs" | head -n 1)"
    [[ -n "$sha" ]] || fail "apksigner printed no certificate for $apk"
    printf '%s  %s\n' "$sha" "$apk" >&2
    [[ -z "$first" || "$sha" == "$first" ]] || fail "$apk is signed with a different key"
    first="$sha"
done
printf '%s\n' "$first"
