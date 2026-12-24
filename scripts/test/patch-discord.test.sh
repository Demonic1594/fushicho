#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Tests for scripts/patch-discord.sh helpers (no network, no Java, no phone needed).
#   bash scripts/test/patch-discord.test.sh
#
# With FUSHICHO_SMOKE_LOADER=<loader.apk> and FUSHICHO_SMOKE_TARGET=<any.apk> it also runs the real
# LSPatch jar once (downloads it) and checks that the loader was embedded. CI uses that with the
# manager's own release APK as the target, since no Discord APK can be stored in CI.

set -uo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd -- "$here/../.." && pwd)"
# shellcheck source=SCRIPTDIR/../patch-discord.sh
source "$root/scripts/patch-discord.sh"
set +e

pass=0 fail=0
ok() { pass=$((pass + 1)); }
bad() { fail=$((fail + 1)); printf 'FAIL: %s\n' "$*" >&2; }
check() { local name="$1"; shift; if "$@"; then ok; else bad "$name"; fi; }
check_not() { local name="$1"; shift; if "$@"; then bad "$name"; else ok; fi; }
eq() { if [[ "$2" == "$3" ]]; then ok; else bad "$1: expected '$3', got '$2'"; fi; }

tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

# A minimal zip writer (python3 or zip), so tests don't depend on real APKs.
mkzip() { # mkzip OUT ENTRY=TEXT...
    local out="$1"; shift
    python3 -I - "$out" "$@" <<'PY'
import sys, zipfile
out = sys.argv[1]
with zipfile.ZipFile(out, "w") as z:
    for spec in sys.argv[2:]:
        name, _, text = spec.partition("=")
        if text.startswith("@"):
            z.write(text[1:], name)
        else:
            z.writestr(name, text)
PY
}

# ---- versions pinned in one place
props="$root/android/manager/lspatch.properties"
eq "url matches lspatch.properties" "$LSPATCH_URL" "$(sed -n 's/^url=//p' "$props")"
eq "sha256 matches lspatch.properties" "$LSPATCH_SHA256" "$(sed -n 's/^sha256=//p' "$props")"
eq "version matches lspatch.properties" "$LSPATCH_VERSION" "$(sed -n 's/^version=//p' "$props")"

# ---- checksums
printf 'abc' > "$tmp/abc"
good="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
eq "sha256_of" "$(sha256_of "$tmp/abc")" "$good"
check "verify good" verify_sha256 "$tmp/abc" "$good"
check "verify uppercase + spaces" verify_sha256 "$tmp/abc" "  ${good^^} "
check_not "verify wrong digest" verify_sha256 "$tmp/abc" "${good/b/c}"
check_not "verify truncated" verify_sha256 "$tmp/abc" "${good:0:63}"
check_not "verify not hex" verify_sha256 "$tmp/abc" "$(printf 'z%.0s' {1..64})"
check_not "verify empty expectation" verify_sha256 "$tmp/abc" ""
check_not "verify missing file" verify_sha256 "$tmp/nope" "$good"

# ---- download_verified (file:// URLs, no network)
printf 'jar-bytes' > "$tmp/fake.jar"
fake_sha="$(sha256_of "$tmp/fake.jar")"
if command -v curl >/dev/null 2>&1; then
    check "download ok" download_verified "file://$tmp/fake.jar" "$fake_sha" "$tmp/cache/l.jar"
    check "downloaded file verified" verify_sha256 "$tmp/cache/l.jar" "$fake_sha"
    check "cached file reused (bad URL ignored)" download_verified "file://$tmp/missing.jar" "$fake_sha" "$tmp/cache/l.jar"
    check_not "download wrong checksum" download_verified "file://$tmp/fake.jar" "$good" "$tmp/cache/w.jar"
    check_not "no file left after mismatch" test -e "$tmp/cache/w.jar"
    check_not "no partial left after mismatch" test -e "$tmp/cache/w.jar.part"
    check_not "download missing source" download_verified "file://$tmp/missing.jar" "$fake_sha" "$tmp/cache/m.jar"
    printf 'tampered' > "$tmp/cache/l.jar"
    check "tampered cache is replaced" download_verified "file://$tmp/fake.jar" "$fake_sha" "$tmp/cache/l.jar"
else
    echo "skip: curl not installed, download tests skipped" >&2
fi

# ---- java version parsing
eq "java 21" "$(java_major 'openjdk version "21.0.13" 2026-11-17')" 21
eq "java 17" "$(java_major 'openjdk version "17.0.2" 2022-01-18 LTS')" 17
eq "java 8" "$(java_major 'java version "1.8.0_412"')" 8
eq "java ea" "$(java_major 'openjdk version "25-ea" 2025-09-16')" 25
eq "java 22+36" "$(java_major 'openjdk version "22+36"')" 22
eq "garbage" "$(java_major 'command not found')" 0

# ---- split names
eq "split kept" "$(split_name split_config.arm64_v8a.apk)" split_config.arm64_v8a.apk
eq "split prefixed" "$(split_name /x/config.en.apk)" split_config.en.apk
eq "split ext added" "$(split_name 'odd name')" split_odd_name.apk

# ---- zip detection and base choice
mkzip "$tmp/base.apk" AndroidManifest.xml=m classes.dex=d
mkzip "$tmp/code.apk" AndroidManifest.xml=m classes.dex=d
mkzip "$tmp/split_config.en.apk" AndroidManifest.xml=m
mkzip "$tmp/config.xxhdpi.apk" AndroidManifest.xml=m
printf 'text' > "$tmp/notzip.apk"
check "is_zip apk" is_zip "$tmp/base.apk"
check_not "is_zip text" is_zip "$tmp/notzip.apk"
check_not "is_zip missing" is_zip "$tmp/missing.apk"
eq "single file is base" "$(pick_base "$tmp/split_config.en.apk")" "$tmp/split_config.en.apk"
eq "base by name" "$(pick_base "$tmp/split_config.en.apk" "$tmp/base.apk")" "$tmp/base.apk"
if command -v unzip >/dev/null 2>&1; then
    eq "base by dex" "$(pick_base "$tmp/config.xxhdpi.apk" "$tmp/code.apk")" "$tmp/code.apk"
    cp "$tmp/code.apk" "$tmp/other.apk"
    check_not "two code files is ambiguous" pick_base "$tmp/code.apk" "$tmp/other.apk" "$tmp/config.xxhdpi.apk" 2>/dev/null
else
    echo "skip: unzip not installed, dex-based tests skipped" >&2
fi
mkdir -p "$tmp/d1" "$tmp/d2"
cp "$tmp/base.apk" "$tmp/d1/base.apk"; cp "$tmp/base.apk" "$tmp/d2/base.apk"
check_not "two base.apk is an error" pick_base "$tmp/d1/base.apk" "$tmp/d2/base.apk" 2>/dev/null
check_not "no files is an error" pick_base 2>/dev/null

# ---- staging
mapfile -t staged < <(stage_inputs "$tmp/st1" "$tmp/config.xxhdpi.apk" "$tmp/base.apk" "$tmp/split_config.en.apk")
eq "staged count" "${#staged[@]}" 3
eq "base staged first" "$(basename -- "${staged[0]}")" base.apk
eq "splits renamed" "$(basename -a -- "${staged[@]:1}" | sort | tr '\n' ' ')" "split_config.en.apk split_config.xxhdpi.apk "
check_not "non-zip input rejected" stage_inputs "$tmp/st2" "$tmp/base.apk" "$tmp/notzip.apk" >/dev/null 2>&1

if command -v unzip >/dev/null 2>&1; then
    # An already patched set: the originals inside are used instead.
    mkdir -p "$tmp/p"
    mkzip "$tmp/p/base-487-lspatched.apk" AndroidManifest.xml=p classes.dex=x "assets/lspatch/origin.apk=@$tmp/base.apk"
    mapfile -t staged < <(stage_inputs "$tmp/st3" "$tmp/p/base-487-lspatched.apk")
    check "patched input unwrapped" cmp -s "${staged[0]}" "$tmp/base.apk"
    # A file list longer than a pipe holds, as in the real Discord: the entry is still found.
    python3 -I - "$tmp/big.apk" "$tmp/base.apk" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as z:
    z.writestr("AndroidManifest.xml", "m")
    z.writestr("classes.dex", "d")
    z.write(sys.argv[2], "assets/lspatch/origin.apk")
    for i in range(12000):
        z.writestr("res/drawable-xxhdpi-v4/some_long_resource_name_%05d.png" % i, "")
PY
    check "entry found in a long list" zip_has "$tmp/big.apk" classes.dex
    check_not "entry not in a long list" zip_has "$tmp/big.apk" classes2.dex
    eq "base by dex among big files" "$(pick_base "$tmp/config.xxhdpi.apk" "$tmp/big.apk" 2>/dev/null)" "$tmp/big.apk"
    mapfile -t staged < <(stage_inputs "$tmp/st4" "$tmp/big.apk")
    check "big patched input unwrapped" cmp -s "${staged[0]}" "$tmp/base.apk"

    # An original that can't be read back whole must stop the script, not be patched as it is.
    python3 -I - "$tmp/p/base-487-lspatched.apk" "$tmp/broken.apk" <<'PY'
import sys, zipfile
data = bytearray(open(sys.argv[1], "rb").read())
info = zipfile.ZipFile(sys.argv[1]).getinfo("assets/lspatch/origin.apk")
data[info.header_offset + 30 + len(info.filename) + 40] ^= 0xFF
open(sys.argv[2], "wb").write(data)
PY
    # A download that was cut off starts like a zip but has no file list at its end.
    head -c 200000 "$tmp/big.apk" > "$tmp/cut.apk"
    check "cut-off file still starts like a zip" is_zip "$tmp/cut.apk"
    out="$(stage_inputs "$tmp/st7" "$tmp/cut.apk" 2>&1)"; check "cut-off file refused" test $? -ne 0
    check "cut-off file named as that" grep -q 'download was cut off' <<<"$out"
    # Called like the main script does: "||" turns "set -e" off inside the function.
    stage_inputs "$tmp/st5" "$tmp/broken.apk" >/dev/null 2>&1 || staged_status=$?
    check "damaged original refused" test "${staged_status:-0}" -ne 0
fi
mkdir -p "$tmp/st6/base.apk/base.apk"
stage_inputs "$tmp/st6" "$tmp/base.apk" >/dev/null 2>&1; check "failed copy is an error" test $? -ne 0

# ---- LSPatch options
eq "options default" "$(lspatch_options 2 0 | tr '\n' ' ')" "-l 2 "
eq "options no sigbypass" "$(lspatch_options 0 0 | tr '\n' ' ')" "-l 0 "
eq "options files access" "$(lspatch_options 2 1 | tr '\n' ' ')" "-l 2 --documents-provider "
check_not "options bad level" lspatch_options 9 0 2>/dev/null
check_not "options empty level" lspatch_options "" 0 2>/dev/null

# ---- signing key (needs keytool)
# file_mode FILE -> octal permission bits (GNU or BSD stat).
file_mode() { stat -c '%a' -- "$1" 2>/dev/null || stat -f '%Lp' -- "$1"; }
if command -v keytool >/dev/null 2>&1; then
    ks="$tmp/keys/new/patch.keystore"
    (umask 022; ensure_keystore "$ks") 2>/dev/null
    check "keystore created" test -f "$ks"
    check "password created" test -s "$ks.password"
    eq "keystore mode" "$(file_mode "$ks")" 600
    eq "password mode" "$(file_mode "$ks.password")" 600
    eq "key folder mode" "$(file_mode "$tmp/keys/new")" 700
    old_umask="$(umask)"; umask 022
    ensure_keystore "$tmp/keys/other/patch.keystore" 2>/dev/null
    eq "umask left as it was" "$(umask)" 0022
    umask "$old_umask"
    before="$(sha256_of "$ks")"
    check "existing key kept" ensure_keystore "$ks"
    eq "existing key unchanged" "$(sha256_of "$ks")" "$before"
    rm -f -- "$ks.password"
    (ensure_keystore "$ks") >/dev/null 2>&1; check "keystore without password refused" test $? -ne 0
    eq "refused key untouched" "$(sha256_of "$ks")" "$before"
    check_not "no new password written" test -e "$ks.password"
    # The keystore is missing but its password is there: a new key must not overwrite the password.
    lost="$tmp/keys/other/patch.keystore"
    mv -- "$lost" "$lost.elsewhere"
    lost_pw="$(cat -- "$lost.password")"
    (ensure_keystore "$lost") >/dev/null 2>&1; check "password without keystore refused" test $? -ne 0
    eq "password of the missing keystore kept" "$(cat -- "$lost.password")" "$lost_pw"
    check_not "no new keystore in its place" test -e "$lost"
else
    echo "skip: keytool not installed, signing key tests skipped" >&2
fi

# ---- command line
out="$(bash "$root/scripts/patch-discord.sh" --help 2>&1)"; check "help works" test $? -eq 0
check "help mentions loader" grep -q -- '--loader' <<<"$out"
check "help mentions files access" grep -q -- '--files-access' <<<"$out"
check "help says files access is writable" grep -q 'readable AND writable' <<<"$out"
check "help warns about plugins" grep -q 'files/fushicho/plugins runs inside Discord' <<<"$out"
bash "$root/scripts/patch-discord.sh" >/dev/null 2>&1; check "no loader -> error" test $? -ne 0
bash "$root/scripts/patch-discord.sh" -l "$tmp/notzip.apk" "$tmp/base.apk" >/dev/null 2>&1; check "bad loader -> error" test $? -ne 0
bash "$root/scripts/patch-discord.sh" -l "$tmp/base.apk" >/dev/null 2>&1; check "no input -> error" test $? -ne 0
bash "$root/scripts/patch-discord.sh" -l "$tmp/base.apk" --bogus >/dev/null 2>&1; check "unknown option -> error" test $? -ne 0
bash "$root/scripts/patch-discord.sh" -l "$tmp/base.apk" -d "$tmp/base.apk" >/dev/null 2>&1; check "device + files -> error" test $? -ne 0

out="$(bash "$root/scripts/patch-discord.sh" "$tmp/base.apk" -l 2>&1)"; check "option without value -> error" test $? -ne 0
check "option without value says which" grep -q -- 'error: -l needs a value' <<<"$out"

# ---- the phone (a stand-in for adb and java, no phone needed)
mkdir -p "$tmp/bin"
cat > "$tmp/bin/java" <<'SH'
#!/bin/sh
echo 'openjdk version "21.0.13" 2026-11-17' >&2
SH
cat > "$tmp/bin/adb" <<'SH'
#!/bin/sh
echo "error: device unauthorized." >&2
exit 1
SH
chmod +x "$tmp/bin/java" "$tmp/bin/adb"
out="$(PATH="$tmp/bin:$PATH" bash "$root/scripts/patch-discord.sh" -l "$tmp/base.apk" -d 2>&1)"
check "unreachable phone -> error" test $? -ne 0
check "adb's reason is shown" grep -q 'device unauthorized' <<<"$out"
check_not "not reported as Discord missing" grep -q 'Discord is not installed' <<<"$out"
cat > "$tmp/bin/adb" <<'SH'
#!/bin/sh
[ "$1" = get-state ] && echo device
exit 0
SH
out="$(PATH="$tmp/bin:$PATH" bash "$root/scripts/patch-discord.sh" -l "$tmp/base.apk" -d 2>&1)"
check "phone without Discord is reported as that" grep -q 'Discord is not installed' <<<"$out"
if command -v unzip >/dev/null 2>&1; then
    cp "$tmp/cut.apk" "$tmp/cut.apkm"
    out="$(PATH="$tmp/bin:$PATH" bash "$root/scripts/patch-discord.sh" -l "$tmp/base.apk" "$tmp/cut.apkm" 2>&1)"
    check "cut-off bundle -> error" test $? -ne 0
    check "cut-off bundle named as that" grep -q 'download was cut off' <<<"$out"
fi

# ---- optional real LSPatch smoke test (CI)
if [[ -n "${FUSHICHO_SMOKE_LOADER:-}" && -n "${FUSHICHO_SMOKE_TARGET:-}" ]]; then
    smoke_out="$tmp/smoke-out"
    HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/home/.config" XDG_CACHE_HOME="$tmp/home/.cache" FUSHICHO_CACHE="$tmp/cache-smoke" \
        bash "$root/scripts/patch-discord.sh" -l "$FUSHICHO_SMOKE_LOADER" -o "$smoke_out" "$FUSHICHO_SMOKE_TARGET"
    check "smoke: patch succeeded" test $? -eq 0
    patched=("$smoke_out"/*-lspatched.apk)
    check "smoke: output exists" test -f "${patched[0]}"
    check "smoke: loader embedded" zip_has "${patched[0]}" assets/lspatch/modules/dev.fushicho.loader.apk
    check "smoke: original kept" zip_has "${patched[0]}" assets/lspatch/origin.apk
    check "smoke: key created" test -f "$tmp/home/.config/fushicho/patch.keystore"
    eq "smoke: key mode" "$(file_mode "$tmp/home/.config/fushicho/patch.keystore")" 600
fi

printf '%d passed, %d failed\n' "$pass" "$fail"
(( fail == 0 ))
