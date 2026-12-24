#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Patch Discord on a computer: embeds the Fushicho loader into Discord's APK files with LSPatch
# (JingMatrix/LSPatch, pinned release, SHA-256 checked), signs them with your own key and,
# optionally, installs them on a phone with adb. For phones without root.
#
#   scripts/patch-discord.sh -l fushicho-loader.apk --from-device --install
#   scripts/patch-discord.sh -l fushicho-loader.apk base.apk split_config.arm64_v8a.apk ...
#   scripts/patch-discord.sh -l fushicho-loader.apk discord.apkm
#
# Needs: Java 21+ (LSPatch 1.2 is built for Java 21), curl or wget, sha256sum or shasum,
# keytool (comes with Java). unzip for bundles (.apks/.xapk/.apkm); adb for --from-device/--install.

set -euo pipefail

if (( BASH_VERSINFO[0] < 4 )); then
    echo "error: bash 4 or newer is required (macOS: brew install bash, then run it with that bash)" >&2
    exit 1
fi

# Keep in sync with android/manager/lspatch.properties (scripts/test checks this).
LSPATCH_VERSION="1.2"
LSPATCH_URL="https://github.com/JingMatrix/LSPatch/releases/download/v1.2/lspatch-v1.2-487-release.jar"
LSPATCH_SHA256="d238fdc414d121b7fa454d8b4ccf420df3a8c97d563761861ff92bd9c5da2165"

DISCORD_PACKAGES=(com.discord com.discord.beta com.discord.alpha)
JAVA_MIN=21

say() { printf '%s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

usage() {
    cat <<'EOF'
Usage: patch-discord.sh -l LOADER.apk [options] [APK or bundle ...]

Embeds the Fushicho loader into Discord's APK files with LSPatch.

Input (pick one):
  APK files          Discord's base.apk and all split_*.apk files, or one .apks/.xapk/.apkm bundle
  -d, --from-device  copy the Discord installed on the connected phone (adb)

Options:
  -l, --loader FILE  Fushicho loader APK (fushicho-loader.apk from the release page) [required]
  -o, --out DIR      where to write the patched APKs (default: ./fushicho-patched)
  -p, --package PKG  package for --from-device (default: first installed of com.discord, .beta, .alpha)
  -i, --install      install the patched APKs on the connected phone (adb install-multiple)
  -k, --keystore F   signing keystore (default: ~/.config/fushicho/patch.keystore, created if missing)
      --no-sigbypass do not spoof Discord's original signature (LSPatch level 0 instead of 2)
      --files-access let the phone's Files app open Discord's private folder, so plugins and
                     config.json can be edited without root. The folder (including your login
                     token) becomes readable AND writable by any app you grant it to, and anything
                     written to files/fushicho/plugins runs inside Discord with full access to your
                     account. Leave it off unless you need it.
  -h, --help         show this help

The APK files are not checked to be genuine Discord: get them from a source you trust (or use
--from-device with the Discord from the Play Store).
The official Discord must be uninstalled before the patched one can be installed (different
signing key); that deletes Discord's data on the phone and logs you out. Keep the keystore:
updates signed with the same key install over the patched app without uninstalling.
Client mods break Discord's Terms of Service; accounts can be banned.
EOF
}

# ---------------------------------------------------------------- helpers (unit-tested)

# lspatch_options SIGBYPASS FILES_ACCESS: prints the LSPatch option words, one per line.
lspatch_options() {
    local level="$1" files="$2"
    [[ "$level" =~ ^[0-4]$ ]] || { echo "bad signature bypass level: $level" >&2; return 1; }
    printf '%s\n' -l "$level"
    if [[ "$files" == 1 ]]; then printf '%s\n' --documents-provider; fi
}

# sha256_of FILE -> prints the lower-case hex digest.
sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum -- "$1" | awk '{print tolower($1)}'
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 -- "$1" | awk '{print tolower($1)}'
    else
        die "need sha256sum or shasum to verify downloads"
    fi
}

# verify_sha256 FILE EXPECTED -> 0 only if EXPECTED is 64 hex digits and matches.
verify_sha256() {
    local file="$1" want
    want="$(printf '%s' "$2" | tr -d '[:space:]' | tr 'A-F' 'a-f')"
    [[ "$want" =~ ^[0-9a-f]{64}$ ]] || return 1
    [[ -f "$file" ]] || return 1
    [[ "$(sha256_of "$file")" == "$want" ]]
}

# java_major "VERSION TEXT" -> prints the major version (8 for 1.8.0_x, 21 for 21.0.1).
java_major() {
    local v
    v="$(printf '%s\n' "$1" | sed -n 's/.*version "\([^"]*\)".*/\1/p' | head -n1)"
    [[ -n "$v" ]] || { echo 0; return; }
    if [[ "$v" == 1.* ]]; then v="${v#1.}"; fi
    v="${v%%[.+_-]*}"
    [[ "$v" =~ ^[0-9]+$ ]] && echo "$v" || echo 0
}

# is_zip FILE -> 0 if the file starts with a zip local header ("PK\3\4").
is_zip() {
    [[ -f "$1" ]] && [[ "$(head -c 4 -- "$1" | od -An -tx1 | tr -d ' \n')" == "504b0304" ]]
}

# zip_has FILE ENTRY -> 0 if the zip contains ENTRY (needs unzip). grep reads the whole list (no
# -q): stopping at the first match would kill unzip with SIGPIPE on a long list such as Discord's,
# and with "pipefail" that reads as "not there".
zip_has() {
    unzip -Z1 -- "$1" 2>/dev/null | grep -xF -- "$2" >/dev/null
}

# split_name NAME -> the name LSPatch needs for a split (it recognises splits by "split_").
split_name() {
    local n
    n="$(basename -- "$1" | tr -c 'A-Za-z0-9._\n-' '_')"
    [[ "$n" == *.apk ]] || n="$n.apk"
    [[ "$n" == split_* ]] || n="split_$n"
    printf '%s\n' "$n"
}

# pick_base FILE... -> prints the base APK. One file is the base; else the file named base.apk;
# else the only file with classes.dex (config splits have no code).
pick_base() {
    (( $# > 0 )) || { say "no APK files given"; return 1; }
    if (( $# == 1 )); then printf '%s\n' "$1"; return 0; fi
    local f named=() withdex=()
    for f in "$@"; do
        local base; base="$(basename -- "$f")"
        [[ "${base,,}" == "base.apk" ]] && named+=("$f")
    done
    if (( ${#named[@]} == 1 )); then printf '%s\n' "${named[0]}"; return 0; fi
    (( ${#named[@]} == 0 )) || { say "more than one file is named base.apk"; return 1; }
    command -v unzip >/dev/null 2>&1 || { say "can't tell which file is the base APK; rename it to base.apk"; return 1; }
    for f in "$@"; do zip_has "$f" classes.dex && withdex+=("$f"); done
    if (( ${#withdex[@]} == 1 )); then printf '%s\n' "${withdex[0]}"; return 0; fi
    say "can't tell which file is the base APK; rename it to base.apk"
    return 1
}

# stage_inputs DEST FILE... -> copies into DEST as base.apk + split_*.apk; prints the staged paths,
# base first. Already-patched files are replaced by the original stored inside them.
stage_inputs() {
    local dest="$1"; shift
    local base f name
    base="$(pick_base "$@")" || return 1
    mkdir -p -- "$dest" || return 1
    local -A used=()
    for f in "$base" "$@"; do
        if [[ "$f" == "$base" ]]; then
            [[ -n "${used[base.apk]:-}" ]] && continue
            name="base.apk"
        else
            name="$(split_name "$f")"
            local stem="${name%.apk}" n=2
            while [[ -n "${used[$name]:-}" ]]; do name="${stem}_$n.apk"; n=$((n + 1)); done
        fi
        used[$name]=1
        is_zip "$f" || { say "$(basename -- "$f") is not an APK file"; return 1; }
        if command -v unzip >/dev/null 2>&1 && ! unzip -Z1 -- "$f" >/dev/null 2>&1; then
            say "$(basename -- "$f") is damaged or its download was cut off; download it again"
            return 1
        fi
        if command -v unzip >/dev/null 2>&1 && zip_has "$f" assets/lspatch/origin.apk; then
            unzip -p -- "$f" assets/lspatch/origin.apk > "$dest/$name" \
                || { say "could not unpack the original APK inside $(basename -- "$f") (damaged file or full disk)"; return 1; }
        else
            cp -- "$f" "$dest/$name" || { say "could not copy $(basename -- "$f")"; return 1; }
        fi
        printf '%s\n' "$dest/$name"
    done
}

# download_verified URL SHA256 DEST -> downloads to DEST.part, checks, then moves into place.
download_verified() {
    local url="$1" sha="$2" dest="$3"
    if verify_sha256 "$dest" "$sha"; then return 0; fi
    mkdir -p -- "$(dirname -- "$dest")"
    rm -f -- "$dest.part"
    say "Downloading $url"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL --retry 3 -o "$dest.part" -- "$url" || { rm -f -- "$dest.part"; return 1; }
    elif command -v wget >/dev/null 2>&1; then
        wget -q -O "$dest.part" -- "$url" || { rm -f -- "$dest.part"; return 1; }
    else
        die "need curl or wget to download LSPatch"
    fi
    if ! verify_sha256 "$dest.part" "$sha"; then
        rm -f -- "$dest.part"
        say "checksum mismatch for $url (expected $sha); refusing to use it"
        return 1
    fi
    mv -f -- "$dest.part" "$dest"
}

# ensure_keystore FILE -> creates a PKCS12 keystore with keytool if missing (password in FILE.password).
# Everything is created under umask 077 (key folder 700, files 600): only you can read the key.
# The subshell keeps the umask change local; it exits non-zero on any failure.
ensure_keystore() {
    local ks="$1"
    if [[ -f "$ks" && -f "$ks.password" ]]; then return 0; fi
    [[ ! -e "$ks" ]] || die "$ks exists but $ks.password is missing; move it away or pass -k"
    # A new key would overwrite the password of the missing one, which then couldn't be opened if it turns up.
    [[ ! -s "$ks.password" ]] || die "$ks.password exists but the keystore $ks is missing. Put the keystore back; if" \
        "you have no copy of it, delete $ks.password to start over with a new key"
    command -v keytool >/dev/null 2>&1 || die "keytool not found (it comes with the Java JDK)"
    (
        umask 077
        mkdir -p -- "$(dirname -- "$ks")" || exit 1
        # Interrupted (Ctrl-C) half-way: leave neither file, so that the next run can start again.
        trap 'rm -f -- "$ks" "$ks.password"; exit 1' INT TERM HUP
        pw="$(head -c 18 /dev/urandom | base64 | tr -d '/+=\n')"
        printf '%s' "$pw" > "$ks.password" || exit 1
        # keytool also takes the password as an argument (briefly visible in `ps`), see below.
        keytool -genkeypair -keystore "$ks" -storetype PKCS12 -alias fushicho -keyalg RSA -keysize 2048 \
            -validity 10950 -dname "CN=Fushicho Patch Key, O=Fushicho" -storepass "$pw" -keypass "$pw" >/dev/null 2>&1 \
            || { rm -f -- "$ks" "$ks.password"; exit 1; }
        chmod 600 -- "$ks" "$ks.password"
    ) || die "keytool could not create $ks"
    say "Created signing key $ks (keep it: updates must be signed with the same key)"
}

# check_phone -> 0 if adb reaches one phone; otherwise prints adb's reason (none, several, not allowed yet).
check_phone() {
    local state
    if state="$(adb get-state 2>&1)" && [[ "${state%$'\r'}" == *device ]]; then return 0; fi
    say "adb can't reach the phone: ${state:-no answer}"
    say "Connect one phone with USB debugging on, unlock it and allow this computer (see: adb devices)."
    return 1
}

# ---------------------------------------------------------------- main

main() {
    local loader="" out="./fushicho-patched" from_device=0 pkg="" install=0 sigbypass=2 files_access=0
    local keystore="${XDG_CONFIG_HOME:-$HOME/.config}/fushicho/patch.keystore"
    local cache="${FUSHICHO_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/fushicho}"
    local inputs=()
    while (( $# )); do
        case "$1" in
            -l|--loader|-o|--out|-p|--package|-k|--keystore)
                [[ -n "${2:-}" ]] || { usage >&2; die "$1 needs a value"; } ;;
        esac
        case "$1" in
            -l|--loader) loader="$2"; shift 2 ;;
            -o|--out) out="$2"; shift 2 ;;
            -d|--from-device) from_device=1; shift ;;
            -p|--package) pkg="$2"; shift 2 ;;
            -i|--install) install=1; shift ;;
            -k|--keystore) keystore="$2"; shift 2 ;;
            --no-sigbypass) sigbypass=0; shift ;;
            --files-access) files_access=1; shift ;;
            -h|--help) usage; exit 0 ;;
            --) shift; inputs+=("$@"); break ;;
            -*) usage >&2; die "unknown option $1" ;;
            *) inputs+=("$1"); shift ;;
        esac
    done
    [[ -n "$loader" ]] || { usage >&2; die "the loader APK is required (-l)"; }
    is_zip "$loader" || die "$loader is not an APK file"
    if (( from_device )) && (( ${#inputs[@]} )); then die "use either --from-device or APK files, not both"; fi
    (( from_device )) || (( ${#inputs[@]} )) || die "no input: give Discord's APK files or --from-device"

    command -v java >/dev/null 2>&1 || die "Java $JAVA_MIN or newer is required (java not found)"
    local major
    major="$(java_major "$(java -version 2>&1)")"
    (( major >= JAVA_MIN )) || die "Java $JAVA_MIN or newer is required (found $major)"

    # Global, so the EXIT trap can still see it after this function returns (set -u).
    FUSHICHO_WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/fushicho.XXXXXX")"
    trap 'rm -rf -- "${FUSHICHO_WORK_DIR:-}"' EXIT
    local work="$FUSHICHO_WORK_DIR"

    if (( from_device )); then
        command -v adb >/dev/null 2>&1 || die "adb not found (Android platform-tools)"
        check_phone || die "no phone to copy Discord from"
        if [[ -z "$pkg" ]]; then
            local p
            for p in "${DISCORD_PACKAGES[@]}"; do
                if adb shell pm path "$p" 2>/dev/null | grep '^package:' >/dev/null; then pkg="$p"; break; fi
            done
            [[ -n "$pkg" ]] || die "Discord is not installed on the connected phone"
        fi
        say "Copying $pkg from the phone"
        mkdir -p -- "$work/pulled"
        local line path
        while IFS= read -r line; do
            line="${line%$'\r'}"
            path="${line#package:}"
            [[ -n "$path" && "$path" != "$line" ]] || continue
            adb pull "$path" "$work/pulled/$(basename -- "$path")" >/dev/null || die "adb pull $path failed"
            inputs+=("$work/pulled/$(basename -- "$path")")
        done < <(adb shell pm path "$pkg")
        (( ${#inputs[@]} )) || die "could not find $pkg's APK files on the phone"
    elif (( ${#inputs[@]} == 1 )) && [[ "${inputs[0],,}" =~ \.(apks|xapk|apkm|zip)$ ]]; then
        command -v unzip >/dev/null 2>&1 || die "unzip is needed to open ${inputs[0]}"
        mkdir -p -- "$work/bundle"
        unzip -Z1 -- "${inputs[0]}" >/dev/null 2>&1 || die "${inputs[0]} is damaged or its download was cut off; download it again"
        unzip -q -j -o -- "${inputs[0]}" '*.apk' -d "$work/bundle" || die "${inputs[0]} has no APK files inside"
        inputs=("$work/bundle"/*.apk)
    fi
    local f
    for f in "${inputs[@]}"; do [[ -f "$f" ]] || die "file not found: $f"; done

    local staged=()
    stage_inputs "$work/staged" "${inputs[@]}" > "$work/staged.list" || die "could not prepare the APK files"
    mapfile -t staged < "$work/staged.list"
    (( ${#staged[@]} )) || die "could not prepare the APK files"
    say "Inputs: $(for f in "${staged[@]}"; do printf '%s ' "$(basename -- "$f")"; done)"

    local jar="$cache/lspatch-$LSPATCH_VERSION.jar"
    download_verified "$LSPATCH_URL" "$LSPATCH_SHA256" "$jar" || die "could not get a verified LSPatch jar"
    ensure_keystore "$keystore"
    local pw
    pw="$(cat -- "$keystore.password")"

    mkdir -p -- "$out"
    rm -f -- "$out"/*-lspatched.apk
    local opts=()
    mapfile -t opts < <(lspatch_options "$sigbypass" "$files_access")
    say "Patching with LSPatch $LSPATCH_VERSION (signature bypass level $sigbypass, files access $files_access)"
    if (( files_access )); then
        say "warning: files access makes Discord's folder (including your login token) readable and writable by"
        say "any app you grant it to; anything written to files/fushicho/plugins runs inside Discord with full"
        say "access to your account."
    fi
    # LSPatch's CLI only takes the keystore password as an argument, so while it runs the password is
    # visible in `ps` to other users of this computer. It only protects the keystore file format (the
    # file itself is mode 600); don't run this on a shared machine you don't trust.
    java -jar "$jar" "${staged[@]}" -m "$loader" "${opts[@]}" -k "$keystore" "$pw" fushicho "$pw" -o "$out" -f \
        || die "LSPatch failed"
    local outputs=("$out"/*-lspatched.apk)
    [[ -f "${outputs[0]}" ]] || die "LSPatch produced no APK"
    say "Patched APKs in $out:"
    printf '  %s\n' "${outputs[@]}" >&2

    if (( install )); then
        command -v adb >/dev/null 2>&1 || die "adb not found (Android platform-tools)"
        say "Installing on the phone"
        local log
        if ! log="$(adb install-multiple -r "${outputs[@]}" 2>&1)"; then
            say "$log"
            if [[ "$log" == *INSTALL_FAILED_UPDATE_INCOMPATIBLE* ]]; then
                say "The installed Discord is signed with another key. Uninstall it first (this deletes its data"
                say "on the phone and logs you out):  adb uninstall ${pkg:-com.discord}   then run with --install again,"
                say "or:  adb install-multiple ${outputs[*]}"
            fi
            die "install failed"
        fi
        say "Installed. Turn off Play Store auto-update for Discord."
    else
        say "Install with:  adb install-multiple ${outputs[*]}"
    fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
