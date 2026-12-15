# Installing Fushicho

Fushicho runs inside the official Discord app for Android (Android 9 or newer).
There are two ways to get it there:

| | Root | No root |
|---|---|---|
| You need | Magisk or KernelSU with LSPosed (or its fork Vector) | The **Fushicho Manager** app, or a computer with Java 21 |
| What you install | `fushicho-loader.apk`, enabled for Discord as an Xposed module | A copy of Discord rebuilt by [LSPatch](https://github.com/JingMatrix/LSPatch) with the loader inside |
| Your Discord app | Stays the one from the Play Store | Replaced by the patched copy, which is signed with a different key |
| Your Discord data | Kept | **Deleted once** when the official app is uninstalled, so you sign in again |

> [!WARNING]
> Fushicho is early software and has not yet been tested on a phone. Keep a way back:
> [uninstalling](#uninstall-and-restore) always gets you to the official app again.
>
> Client mods break [Discord's Terms of Service](https://discord.com/terms). Discord can suspend
> accounts that use them. Use an account you can afford to lose, and avoid plugins that automate
> actions, read other people's data, or change what Discord's servers receive.

Downloads come from the project's GitHub release page. Until the first release, take the APKs
from the latest successful **Build** run in GitHub Actions: the `fushicho-loader-debug` and
`fushicho-manager-debug` artifacts.

## Root (LSPosed / Vector)

1. Install `fushicho-loader.apk` like any other app.
2. Open the LSPosed (or Vector) manager → **Modules** → **Fushicho** → turn it on.
3. In the module's scope, tick **Discord** (`com.discord`). The module suggests it already.
   The beta and alpha apps (`com.discord.beta`, `com.discord.alpha`) can be ticked too.
4. Force-stop Discord (long-press its icon → **App info** → **Force stop**), then open it.

Nothing about Discord itself changes, so you stay signed in and the Play Store keeps
updating Discord normally. If an update breaks something, see [Safe mode](#safe-mode).

## No root: Fushicho Manager

The manager rebuilds the Discord that is installed on your phone. It adds the loader with
LSPatch, signs the result with a key that it creates on your phone, and installs it.

### First install

1. Install the official Discord from the Play Store if it isn't installed, and update it.
2. Install `fushicho-manager.apk`. Android asks you to allow installing apps from your browser or
   file manager. Allow it once.
3. Open **Fushicho Manager**. It shows the Discord it found and the loader version it carries.
4. Leave **Signature spoofing** on. Leave **Show Discord's files in the Files app** off unless
   you need it (see [Files access](#files-access-optional)).
5. Tap **Install Fushicho** and confirm. Patching takes a minute or two and needs free storage:
   about five times the size of Discord, plus 200 MB. The manager checks this first and tells
   you how much to free up.
6. Android asks to let the manager install apps. Allow it, then come back.
7. The manager asks you to **uninstall the official Discord**. This is required: Android only
   lets an app be replaced by one signed with the same key, and only Discord has Discord's key.
   Uninstalling deletes Discord's data on this phone (you're signed out; messages and servers
   are kept by Discord).
8. Confirm Android's install dialog. Open Discord and sign in.
9. Turn off auto-update for Discord in the Play Store: open Discord's page in the Play Store
   → **⋮** → untick **Enable auto update**. The Play Store can't install its update over the
   patched app, so leaving this on only causes failed updates.

### Discord already installed from APK files

Tap **Use APK files…** and pick either all of Discord's APK files (`base.apk` plus every
`split_*.apk`) or one `.apks`, `.xapk` or `.apkm` bundle. The manager checks that the files
are Discord, that no split is missing, and that you're not going back to an older version.
Already patched files are fine: the manager takes the original APKs out of them first.

### Files access (optional)

On a phone without root, Discord's private folder (where plugins and `config.json` live)
can't be opened by other apps. With **Show Discord's files in the Files app** on, the patched
Discord should show up as a location in Android's file picker (*Files* app → ☰). You can then copy
plugins into `files/fushicho/plugins/` and edit `files/fushicho/config.json`.

This exposes the whole folder, including Discord's login token. Any app you let through the
file picker could read it. Turn the option on only when you need it, and patch again without it
afterwards. The change takes effect the next time Discord is patched (**Install Fushicho** or **Update loader**).

## No root: from a computer

The scripts in [`scripts/`](../scripts) run the same pinned LSPatch release (1.2, SHA-256
checked) on Linux, macOS or Windows. You need **Java 21 or newer** (`java` and `keytool`), and
for the phone steps, [adb](https://developer.android.com/tools/adb) with USB debugging on.

Linux and macOS (bash 4 or newer; on macOS install a newer bash with Homebrew):

```sh
# Copy Discord from the phone, patch it and install it in one go:
scripts/patch-discord.sh --loader fushicho-loader.apk --from-device --install

# Or patch APK files you already have (all splits, or one bundle):
scripts/patch-discord.sh --loader fushicho-loader.apk base.apk split_*.apk
scripts/patch-discord.sh --loader fushicho-loader.apk discord.apkm
```

Windows (PowerShell 5.1 or 7):

```powershell
.\scripts\patch-discord.ps1 -Loader .\fushicho-loader.apk -FromDevice -Install
.\scripts\patch-discord.ps1 -Loader .\fushicho-loader.apk -Apk .\base.apk, .\split_config.arm64_v8a.apk
```

Patched APKs are written to `fushicho-patched/`. The first run creates a signing key at
`~/.config/fushicho/patch.keystore` (Windows: `%USERPROFILE%\.fushicho\patch.keystore`), with
its password next to it. **Keep both**: later updates signed with the same key install over
the patched app without deleting its data.

`--install` fails with `INSTALL_FAILED_UPDATE_INCOMPATIBLE` while the official Discord is
installed. Uninstall it first (`adb uninstall com.discord`, which deletes its data), then run
the command again.

Other options: `--no-sigbypass` (`-NoSigBypass`) turns signature spoofing off.
`--files-access` (`-FilesAccess`) has the same effect and risk as the manager's
[files access](#files-access-optional). `--help` lists everything.

## Updating

**Root.** Install the new `fushicho-loader.apk` over the old one and force-stop Discord.
Discord updates through the Play Store as usual.

**Manager, new Fushicho version.** Install the new manager over the old one. It shows
*(update available)* next to the loader. Tap **Update loader**. Discord is patched again with the
same key and updated in place, so you stay signed in.

**Manager, new Discord version.** The Play Store can't update the patched app. Either:

- get the new Discord's APK files and use **Use APK files…**. They're patched with the same
  key, so Discord updates in place and you stay signed in; or
- uninstall the patched Discord, install the official one from the Play Store, and run
  **Install Fushicho** again. You'll have to sign in again.

**Scripts.** Run the script again with the same keystore and install with `--install`
(or `adb install-multiple -r fushicho-patched/*.apk`).

The manager's signing key lives only inside the manager. If you uninstall the manager or clear
its data, it creates a new key, and the next install needs the patched Discord uninstalled
first (losing its data again). Update the manager by installing over it instead.

## Uninstall and restore

**Root.** Turn the module off in LSPosed (or Vector), or uninstall `fushicho-loader.apk`, then
force-stop Discord. Fushicho's own files stay in Discord's data folder until you clear
Discord's storage. They do nothing without the loader.

**No root.** In the manager tap **Uninstall Discord**, or uninstall it from Android's settings.
Then tap **Get official Discord** (or open the Play Store) and install it again. Turn Play Store
auto-update back on.

## Safe mode

Safe mode starts Discord with no plugins and no JS tweaks. The Fushicho core still loads (only the packaged copy, never a dev core), so you can turn safe mode off from Discord. Native tweaks still apply.

- **Automatic.** If Discord crashes on start three times in a row, before Fushicho
  records a good start (about 10 seconds after Discord finishes loading), the next start is in
  safe mode. Discord shows a short message when this happens. Fix or remove the plugin that
  caused it, then turn safe mode off.
- **In Discord.** Fushicho adds a **Fushicho** page to Discord's settings, with a safe-mode
  switch. This depends on Discord's internals and may not appear in every Discord version.
- **By hand.** Set `"safeMode": true` in `files/fushicho/config.json` inside Discord's data
  folder, then force-stop and reopen Discord. With root, from a computer:

  ```sh
  adb shell                  # then, on the phone:
  su
  sed -i 's/"safeMode": *false/"safeMode": true/' /data/data/com.discord/files/fushicho/config.json
  am force-stop com.discord
  exit
  exit
  ```

  Without root, edit the file through [files access](#files-access-optional).

If nothing else works, remove Fushicho as described in [Uninstall and restore](#uninstall-and-restore).
On a rooted phone, turning the module off is enough.

## Logs

When something goes wrong, collect a log before reporting it:

```sh
adb logcat -c                                   # clear old lines
# reproduce the problem, then:
adb logcat -d -s Fushicho ReactNativeJS FushichoManager > fushicho.log
```

- `Fushicho`: the loader (hooks, files, safe mode).
- `ReactNativeJS`: the Fushicho core and plugins, plus Discord's own JavaScript messages.
- `FushichoManager`: the manager. It also has a **Copy log** button.

Logs can contain your user ID, server names and file paths. Read them before posting
them publicly. On a rooted phone with LSPosed, the module log in the LSPosed manager also
shows whether the module was loaded into Discord.

## Troubleshooting

| Message | What to do |
|---|---|
| *Not enough free storage* | Free the amount shown and try again. |
| *missing split* / `INSTALL_FAILED_MISSING_SPLIT` | Pick **all** `split_*.apk` files, or a complete bundle. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The installed Discord has another key. Uninstall it first. |
| `INSTALL_FAILED_VERSION_DOWNGRADE` | The files are older than the installed Discord. Use newer files or uninstall first. |
| `INSTALL_FAILED_NO_MATCHING_ABIS` | The files are for another processor type. Get the ones for your phone. |
| Discord opens but Fushicho isn't there | Check the log for `Fushicho`. On root, check the module is on and Discord is in its scope. |
| Push notifications stop (no root) | A known risk of re-signed apps. Report it with a log. Root installs aren't affected. |

The no-root method can't be fully verified without real devices. Reports of what works and
what doesn't, with the phone model, Android version and Discord version, are very welcome.
