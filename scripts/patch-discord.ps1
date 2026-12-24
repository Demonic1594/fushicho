# SPDX-License-Identifier: GPL-3.0-or-later
<#
.SYNOPSIS
    Patch Discord on a Windows computer: embeds the Fushicho loader into Discord's APK files with
    LSPatch (pinned release, SHA-256 checked) and optionally installs them with adb.

.EXAMPLE
    .\patch-discord.ps1 -Loader .\fushicho-loader.apk -FromDevice -Install
.EXAMPLE
    .\patch-discord.ps1 -Loader .\fushicho-loader.apk -Apk .\base.apk, .\split_config.arm64_v8a.apk

.NOTES
    Needs Java 21+ (java and keytool on PATH) and, for -FromDevice/-Install, adb.
    Windows PowerShell 5.1 and PowerShell 7 are supported. Run "-SelfTest" to check the helpers.
    -NoSigBypass turns signature spoofing off. -FilesAccess lets the phone's file picker open
    Discord's private folder (plugins, config.json). The folder (including your login token)
    becomes readable AND writable by any app you grant it to, and anything written to
    files/fushicho/plugins runs inside Discord with full access to your account, so leave it off
    unless you need it.
    The APK files are not checked to be genuine Discord: get them from a source you trust (or use
    -FromDevice with the Discord from the Play Store).
    The official Discord must be uninstalled before the patched one can be installed (different
    signing key); that deletes its data on the phone. Client mods break Discord's Terms of Service.
#>
[CmdletBinding()]
param(
    [string]$Loader,
    [string[]]$Apk = @(),
    [string]$Out = ".\fushicho-patched",
    [switch]$FromDevice,
    [string]$Package = "",
    [switch]$Install,
    [string]$Keystore = (Join-Path $HOME ".fushicho\patch.keystore"),
    [switch]$NoSigBypass,
    [switch]$FilesAccess,
    [switch]$SelfTest
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version 3

# Keep in sync with android/manager/lspatch.properties (checked by -SelfTest).
$LspatchVersion = "1.2"
$LspatchUrl = "https://github.com/JingMatrix/LSPatch/releases/download/v1.2/lspatch-v1.2-487-release.jar"
$LspatchSha256 = "d238fdc414d121b7fa454d8b4ccf420df3a8c97d563761861ff92bd9c5da2165"
$DiscordPackages = @("com.discord", "com.discord.beta", "com.discord.alpha")

# Runs a native command and returns its output (stdout and stderr) as strings. Windows PowerShell
# 5.1 turns redirected stderr lines into errors, which "Stop" would make fatal (java -version
# prints to stderr), so the preference is relaxed for the call. $LASTEXITCODE stays valid.
function Invoke-Native([scriptblock]$Command) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { return @(& $Command 2>&1 | ForEach-Object { "$_" }) } finally { $ErrorActionPreference = $old }
}

function Test-Sha256([string]$Path, [string]$Expected) {
    $want = ($Expected -replace '\s', '').ToLowerInvariant()
    if ($want -notmatch '^[0-9a-f]{64}$') { return $false }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() -eq $want
}

function Get-JavaMajor([string]$VersionText) {
    if ($VersionText -notmatch 'version "([^"]+)"') { return 0 }
    $v = $Matches[1]
    if ($v.StartsWith("1.")) { $v = $v.Substring(2) }
    $major = ($v -split '[.+_-]')[0]
    if ($major -match '^\d+$') { return [int]$major } else { return 0 }
}

function Test-Zip([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    $fs = [System.IO.File]::OpenRead((Resolve-Path -LiteralPath $Path).ProviderPath)
    try {
        $b = New-Object byte[] 4
        if ($fs.Read($b, 0, 4) -ne 4) { return $false }
        return ($b[0] -eq 0x50 -and $b[1] -eq 0x4B -and $b[2] -eq 3 -and $b[3] -eq 4)
    } finally { $fs.Dispose() }
}

function Get-ZipEntryNames([string]$Path) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = Open-Zip $Path
    try { return @($zip.Entries | ForEach-Object { $_.FullName }) } finally { $zip.Dispose() }
}

# A download that was cut off has no file list at its end, which .NET reports in words that don't help.
function Open-Zip([string]$Path) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    try { return [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Path).ProviderPath) }
    catch { throw "$([System.IO.Path]::GetFileName($Path)) is damaged or its download was cut off; download it again." }
}

function Get-SplitName([string]$Name) {
    # Split on both separators so Windows paths also work in PowerShell on Linux and macOS.
    $n = ($Name -split '[\\/]')[-1] -replace '[^A-Za-z0-9._-]', '_'
    if (-not $n.EndsWith(".apk")) { $n += ".apk" }
    if (-not $n.StartsWith("split_")) { $n = "split_" + $n }
    return $n
}

# One file is the base; else the file named base.apk; else the only file with classes.dex.
function Select-BaseApk([string[]]$Files) {
    if ($Files.Count -eq 0) { throw "No APK files given." }
    if ($Files.Count -eq 1) { return $Files[0] }
    $named = @($Files | Where-Object { [System.IO.Path]::GetFileName($_).ToLowerInvariant() -eq "base.apk" })
    if ($named.Count -eq 1) { return $named[0] }
    if ($named.Count -gt 1) { throw "More than one file is named base.apk." }
    $withDex = @($Files | Where-Object { (Get-ZipEntryNames $_) -contains "classes.dex" })
    if ($withDex.Count -eq 1) { return $withDex[0] }
    throw "Can't tell which file is the base APK; rename it to base.apk."
}

# Copies into $Dest as base.apk + split_*.apk (base first). Patched files are unwrapped.
function Copy-StagedInputs([string]$Dest, [string[]]$Files) {
    $base = Select-BaseApk $Files
    New-Item -ItemType Directory -Force -Path $Dest | Out-Null
    $used = @{}
    $result = New-Object System.Collections.Generic.List[string]
    $ordered = @($base) + @($Files | Where-Object { $_ -ne $base })
    foreach ($f in $ordered) {
        if (-not (Test-Zip $f)) { throw "$([System.IO.Path]::GetFileName($f)) is not an APK file." }
        if ($f -eq $base) { $name = "base.apk" } else {
            $name = Get-SplitName $f
            $stem = $name.Substring(0, $name.Length - 4); $i = 2
            while ($used.ContainsKey($name)) { $name = "${stem}_$i.apk"; $i++ }
        }
        $used[$name] = $true
        $target = Join-Path $Dest $name
        if ((Get-ZipEntryNames $f) -contains "assets/lspatch/origin.apk") {
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $f).ProviderPath)
            try {
                $entry = $zip.GetEntry("assets/lspatch/origin.apk")
                $in = $entry.Open(); $outStream = [System.IO.File]::Create($target)
                try { $in.CopyTo($outStream) } finally { $in.Dispose(); $outStream.Dispose() }
            } finally { $zip.Dispose() }
        } else {
            Copy-Item -LiteralPath $f -Destination $target -Force
        }
        $result.Add($target)
    }
    return ,$result.ToArray()
}

function Get-VerifiedFile([string]$Url, [string]$Sha256, [string]$Dest) {
    if (Test-Sha256 $Dest $Sha256) { return }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Dest) | Out-Null
    $part = "$Dest.part"
    Remove-Item -LiteralPath $part -ErrorAction SilentlyContinue
    Write-Host "Downloading $Url"
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $Url -OutFile $part -UseBasicParsing
    if (-not (Test-Sha256 $part $Sha256)) {
        Remove-Item -LiteralPath $part -ErrorAction SilentlyContinue
        throw "Checksum mismatch for $Url (expected $Sha256); refusing to use it."
    }
    Move-Item -LiteralPath $part -Destination $Dest -Force
}

# $IsWindows doesn't exist in Windows PowerShell 5.1 (and StrictMode forbids unknown variables).
function Test-NonWindows { return [System.Environment]::OSVersion.Platform -ne [System.PlatformID]::Win32NT }

# On Linux/macOS: owner-only permissions (600 for files, 700 for folders). On Windows the files
# sit in the user profile, which only that user (and administrators) can read.
function Set-OwnerOnly([string]$Path) {
    if (-not (Test-NonWindows)) { return }
    $full = (Resolve-Path -LiteralPath $Path).ProviderPath
    $dir = Test-Path -LiteralPath $full -PathType Container
    $mode = if ($dir) { "700" } else { "600" }
    $setUnixFileMode = [System.IO.File].GetMethod("SetUnixFileMode", [type[]]@([string], [System.IO.UnixFileMode]))
    if ($setUnixFileMode) {
        $bits = [System.IO.UnixFileMode]::UserRead -bor [System.IO.UnixFileMode]::UserWrite
        if ($dir) { $bits = $bits -bor [System.IO.UnixFileMode]::UserExecute }
        [System.IO.File]::SetUnixFileMode($full, $bits)
    } else {
        & chmod $mode $full
        if ($LASTEXITCODE -ne 0) { throw "chmod $mode $full failed." }
    }
}

# The absolute path of a file that may not exist yet ("patch.keystore" alone has no parent folder to create).
function Get-FullPath([string]$Path) { return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path) }

# Where the LSPatch download is kept. LOCALAPPDATA only exists on Windows.
function Get-CacheDir {
    if ($env:LOCALAPPDATA) { return (Join-Path $env:LOCALAPPDATA "fushicho") }
    return (Join-Path $HOME ".cache/fushicho")
}

# Stops with adb's own reason when it can't reach one phone (none, several, or not allowed yet).
function Assert-Phone {
    $state = (Invoke-Native { adb get-state }) -join "`n"
    if ($LASTEXITCODE -eq 0 -and $state.Trim().EndsWith("device")) { return }
    throw "adb can't reach the phone: $state`nConnect one phone with USB debugging on, unlock it and allow this computer (see: adb devices)."
}

function New-SigningKeystore([string]$Path) {
    $pwFile = "$Path.password"
    if ((Test-Path -LiteralPath $Path) -and (Test-Path -LiteralPath $pwFile)) { return }
    if (Test-Path -LiteralPath $Path) { throw "$Path exists but $pwFile is missing; move it away or pass -Keystore." }
    # A new key would overwrite the password of the missing one, which then couldn't be opened if it turns up.
    if ((Test-Path -LiteralPath $pwFile) -and (Get-Item -LiteralPath $pwFile).Length -gt 0) {
        throw ("$pwFile exists but the keystore $Path is missing. Put the keystore back; if you have no copy of it, " +
            "delete $pwFile to start over with a new key.")
    }
    if (-not (Get-Command keytool -ErrorAction SilentlyContinue)) { throw "keytool not found (it comes with the Java JDK)." }
    $dir = Split-Path -Parent (Get-FullPath $Path)
    if (-not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        Set-OwnerOnly $dir
    }
    $bytes = New-Object byte[] 18
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $pw = [Convert]::ToBase64String($bytes) -replace '[/+=]', ''
    # Create the file empty and restrict it before the password goes in.
    New-Item -ItemType File -Force -Path $pwFile | Out-Null
    Set-OwnerOnly $pwFile
    Set-Content -LiteralPath $pwFile -Value $pw -NoNewline
    # keytool, like LSPatch below, takes the password as an argument: briefly visible to other local users.
    & keytool -genkeypair -keystore $Path -storetype PKCS12 -alias fushicho -keyalg RSA -keysize 2048 `
        -validity 10950 -dname "CN=Fushicho Patch Key, O=Fushicho" -storepass $pw -keypass $pw | Out-Null
    if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $Path, $pwFile -ErrorAction SilentlyContinue; throw "keytool failed." }
    Set-OwnerOnly $Path
    Write-Host "Created signing key $Path (keep it: updates must be signed with the same key)"
}

function Invoke-SelfTest {
    function Check([string]$Name, [bool]$Ok) { if (-not $Ok) { Write-Host "FAIL: $Name"; $script:fail++ } }
    $root = Split-Path -Parent $PSScriptRoot
    $props = Get-Content -LiteralPath (Join-Path $root "android/manager/lspatch.properties")
    Check "url pinned" (($props | Where-Object { $_ -like "url=*" }) -eq "url=$LspatchUrl")
    Check "sha pinned" (($props | Where-Object { $_ -like "sha256=*" }) -eq "sha256=$LspatchSha256")
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("fushicho-test-" + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
        $abc = Join-Path $tmp "abc"; [System.IO.File]::WriteAllText($abc, "abc")
        $good = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        Check "sha good" (Test-Sha256 $abc $good)
        Check "sha upper" (Test-Sha256 $abc (" " + $good.ToUpperInvariant()))
        Check "sha wrong" (-not (Test-Sha256 $abc ($good -replace 'b', 'c')))
        Check "sha short" (-not (Test-Sha256 $abc $good.Substring(1)))
        Check "sha missing file" (-not (Test-Sha256 (Join-Path $tmp "nope") $good))
        Check "java 21" ((Get-JavaMajor 'openjdk version "21.0.13" 2026-11-17') -eq 21)
        Check "java 8" ((Get-JavaMajor 'java version "1.8.0_412"') -eq 8)
        Check "java ea" ((Get-JavaMajor 'openjdk version "25-ea"') -eq 25)
        Check "java junk" ((Get-JavaMajor 'nope') -eq 0)
        Check "split keep" ((Get-SplitName "split_config.en.apk") -eq "split_config.en.apk")
        Check "split prefix" ((Get-SplitName "C:\x\config.en.apk") -eq "split_config.en.apk")
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        function New-TestZip([string]$Path, [string[]]$Entries) {
            $z = [System.IO.Compression.ZipFile]::Open($Path, "Create")
            try { foreach ($e in $Entries) { $w = New-Object System.IO.StreamWriter(($z.CreateEntry($e)).Open()); $w.Write("x"); $w.Dispose() } }
            finally { $z.Dispose() }
        }
        $base = Join-Path $tmp "code.apk"; New-TestZip $base @("AndroidManifest.xml", "classes.dex")
        $split = Join-Path $tmp "config.en.apk"; New-TestZip $split @("AndroidManifest.xml")
        Check "zip yes" (Test-Zip $base)
        $cut = Join-Path $tmp "cut.apk"; [System.IO.File]::WriteAllBytes($cut, [System.IO.File]::ReadAllBytes($base)[0..60])
        $reason = ""; try { Get-ZipEntryNames $cut | Out-Null } catch { $reason = "$_" }
        Check "cut-off download named as that" ((Test-Zip $cut) -and $reason -match "download was cut off")
        Check "zip no" (-not (Test-Zip $abc))
        Check "base by dex" ((Select-BaseApk @($split, $base)) -eq $base)
        $staged = Copy-StagedInputs (Join-Path $tmp "st") @($split, $base)
        Check "staged base first" ([System.IO.Path]::GetFileName($staged[0]) -eq "base.apk")
        Check "staged split" ([System.IO.Path]::GetFileName($staged[1]) -eq "split_config.en.apk")
        $ambiguous = $false; try { Select-BaseApk @($base, $base + ".x") | Out-Null } catch { $ambiguous = $true }
        Check "missing/ambiguous base errors" $ambiguous
        if (Test-NonWindows) {
            $secret = Join-Path $tmp "secret"; [System.IO.File]::WriteAllText($secret, "x")
            Set-OwnerOnly $secret
            Check "owner-only file" ((& stat -c '%a' $secret 2>$null) -eq "600" -or (& stat -f '%Lp' $secret 2>$null) -eq "600")
        }
        if (Get-Command keytool -ErrorAction SilentlyContinue) {
            $ks = Join-Path $tmp "keys/patch.keystore"
            New-SigningKeystore $ks | Out-Null
            Check "keystore created" ((Test-Path -LiteralPath $ks) -and (Test-Path -LiteralPath "$ks.password"))
            if (Test-NonWindows) {
                foreach ($f in @($ks, "$ks.password")) {
                    Check "owner-only $([System.IO.Path]::GetFileName($f))" ((& stat -c '%a' $f 2>$null) -eq "600" -or (& stat -f '%Lp' $f 2>$null) -eq "600")
                }
            }
            Remove-Item -LiteralPath "$ks.password"
            $refused = $false; try { New-SigningKeystore $ks } catch { $refused = $true }
            Check "keystore without password refused" ($refused -and -not (Test-Path -LiteralPath "$ks.password"))
            $lost = Join-Path $tmp "lost.keystore"; [System.IO.File]::WriteAllText("$lost.password", "old")
            $refused = $false; try { New-SigningKeystore $lost | Out-Null } catch { $refused = $true }
            Check "password without keystore refused" ($refused -and -not (Test-Path -LiteralPath $lost))
            Check "password of the missing keystore kept" ((Get-Content -LiteralPath "$lost.password" -Raw) -eq "old")
            Push-Location $tmp
            try { New-SigningKeystore "plain.keystore" | Out-Null } catch { Write-Host $_ } finally { Pop-Location }
            Check "keystore without a folder in its name" (Test-Path -LiteralPath (Join-Path $tmp "plain.keystore"))
        }
        $savedAppData = $env:LOCALAPPDATA
        try {
            $env:LOCALAPPDATA = $null
            $cacheDir = try { Get-CacheDir } catch { "" }
            Check "cache folder without LOCALAPPDATA" ($cacheDir -eq (Join-Path $HOME ".cache/fushicho"))
            $env:LOCALAPPDATA = $tmp
            Check "cache folder on Windows" ((Get-CacheDir) -eq (Join-Path $tmp "fushicho"))
        } finally { $env:LOCALAPPDATA = $savedAppData }
        function adb { $global:LASTEXITCODE = 1; "error: device unauthorized." }
        $reason = ""; try { Assert-Phone } catch { $reason = "$_" }
        Check "adb's reason is shown" ($reason -match "device unauthorized")
        function adb { $global:LASTEXITCODE = 0; "device" }
        $reached = $true; try { Assert-Phone } catch { $reached = $false }
        Check "reachable phone accepted" $reached
    } finally {
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($script:fail -gt 0) { Write-Host "$script:fail failed"; exit 1 } else { Write-Host "self-test passed" }
}

if ($SelfTest) { $script:fail = 0; Invoke-SelfTest; exit 0 }

# ---------------------------------------------------------------- main
if (-not $Loader) { throw "The loader APK is required: -Loader fushicho-loader.apk" }
if (-not (Test-Zip $Loader)) { throw "$Loader is not an APK file." }
if ($FromDevice -and $Apk.Count -gt 0) { throw "Use either -FromDevice or -Apk, not both." }
if (-not $FromDevice -and $Apk.Count -eq 0) { throw "No input: pass Discord's APK files with -Apk, or -FromDevice." }
if (-not (Get-Command java -ErrorAction SilentlyContinue)) { throw "Java 21 or newer is required (java not found)." }
$javaText = (Invoke-Native { java -version }) -join "`n"
$major = Get-JavaMajor $javaText
if ($major -lt 21) { throw "Java 21 or newer is required (found $major)." }

$work = Join-Path ([System.IO.Path]::GetTempPath()) ("fushicho-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $inputs = @($Apk)
    if ($FromDevice) {
        if (-not (Get-Command adb -ErrorAction SilentlyContinue)) { throw "adb not found (Android platform-tools)." }
        Assert-Phone
        if (-not $Package) {
            foreach ($p in $DiscordPackages) {
                if ((Invoke-Native { adb shell pm path $p }) -match '^package:') { $Package = $p; break }
            }
            if (-not $Package) { throw "Discord is not installed on the connected phone." }
        }
        Write-Host "Copying $Package from the phone"
        $pulled = Join-Path $work "pulled"; New-Item -ItemType Directory -Path $pulled | Out-Null
        $inputs = @()
        foreach ($line in (Invoke-Native { adb shell pm path $Package })) {
            if ($line -notmatch '^package:(.+)$') { continue }
            $remote = $Matches[1].Trim()
            $local = Join-Path $pulled ([System.IO.Path]::GetFileName($remote))
            & adb pull $remote $local | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "adb pull $remote failed." }
            $inputs += $local
        }
        if ($inputs.Count -eq 0) { throw "Could not find $Package's APK files on the phone." }
    } elseif ($inputs.Count -eq 1 -and $inputs[0] -match '\.(apks|xapk|apkm|zip)$') {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $bundleDir = Join-Path $work "bundle"; New-Item -ItemType Directory -Path $bundleDir | Out-Null
        $zip = Open-Zip $inputs[0]
        try {
            $inputs = @()
            foreach ($e in $zip.Entries) {
                if (-not $e.FullName.EndsWith(".apk")) { continue }
                $target = Join-Path $bundleDir (([System.IO.Path]::GetFileName($e.FullName)) -replace '[^A-Za-z0-9._-]', '_')
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $target, $true)
                $inputs += $target
            }
        } finally { $zip.Dispose() }
        if ($inputs.Count -eq 0) { throw "The bundle has no APK files inside." }
    }
    foreach ($f in $inputs) { if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "File not found: $f" } }

    $staged = Copy-StagedInputs (Join-Path $work "staged") $inputs
    $jar = Join-Path (Get-CacheDir) "lspatch-$LspatchVersion.jar"
    Get-VerifiedFile $LspatchUrl $LspatchSha256 $jar
    New-SigningKeystore $Keystore
    $pw = (Get-Content -LiteralPath "$Keystore.password" -Raw).Trim()
    $level = if ($NoSigBypass) { 0 } else { 2 }

    New-Item -ItemType Directory -Force -Path $Out | Out-Null
    Get-ChildItem -LiteralPath $Out -Filter "*-lspatched.apk" | Remove-Item -Force
    Write-Host "Patching with LSPatch $LspatchVersion (signature bypass level $level)"
    $extra = @()
    if ($FilesAccess) {
        $extra += "--documents-provider"
        Write-Warning ("Files access: Discord's folder (including your login token) becomes readable and writable by " +
            "any app you grant it to; anything written to files/fushicho/plugins runs inside Discord with full access to your account.")
    }
    # LSPatch's CLI only takes the keystore password as an argument, so while it runs the password is
    # visible to other users of this computer (ps / Task Manager command lines). It only protects the
    # keystore file format (the file itself is owner-only); don't run this on a shared machine you don't trust.
    & java -jar $jar @staged -m $Loader -l $level @extra -k $Keystore $pw fushicho $pw -o $Out -f
    if ($LASTEXITCODE -ne 0) { throw "LSPatch failed." }
    $outputs = @(Get-ChildItem -LiteralPath $Out -Filter "*-lspatched.apk" | ForEach-Object { $_.FullName })
    if ($outputs.Count -eq 0) { throw "LSPatch produced no APK." }
    Write-Host "Patched APKs:"; $outputs | ForEach-Object { Write-Host "  $_" }

    if ($Install) {
        if (-not (Get-Command adb -ErrorAction SilentlyContinue)) { throw "adb not found (Android platform-tools)." }
        $log = (Invoke-Native { adb install-multiple -r @outputs }) -join "`n"
        if ($LASTEXITCODE -ne 0) {
            Write-Host $log
            if ($log -match 'INSTALL_FAILED_UPDATE_INCOMPATIBLE') {
                $pkgName = if ($Package) { $Package } else { "com.discord" }
                Write-Host "The installed Discord is signed with another key. Uninstall it first (deletes its data on the phone):"
                Write-Host "  adb uninstall $pkgName"
            }
            throw "Install failed."
        }
        Write-Host "Installed. Turn off Play Store auto-update for Discord."
    } else {
        Write-Host "Install with:  adb install-multiple $($outputs -join ' ')"
    }
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
