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
> Fushicho is early software and has hardly been tested on real phones. Keep a way back:
> [uninstalling](#uninstall-and-restore) always gets you to the official app again.
>
> Client mods break [Discord's Terms of Service](https://discord.com/terms). Discord can suspend
> accounts that use them. Use an account you can afford to lose, and avoid plugins that automate
> actions, read other people's data, or change what Discord's servers receive.

> [!IMPORTANT]
> **Discord Phoenix.** Discord is rolling out *Phoenix*, a rewrite of its app that does not use
> React Native. Since 10 December 2026 Nitro members (not Nitro Basic) and a small share of other
> users can switch to it per device in Discord's settings (search for *Phoenix*), and switch back
> from there
> ([Discord's support article](https://support.discord.com/hc/en-us/articles/45653406599575-How-to-Try-Discord-Phoenix-with-Nitro-Early-Access)).
> Discord says that once Phoenix is ready, it will simply become Discord. Fushicho hooks React
> Native, so it does nothing while Phoenix runs. Discord's current app ships both, and picks one
> at launch from a setting in `shared_prefs/discord_fat_client.xml`. Fushicho's **Keep Discord on
> React Native** tweak (Settings › Fushicho › Tweaks, on by default) sets that choice back to
> React Native each time Discord starts, before Discord reads it. Turn the tweak off if you want
> Phoenix. In the code of Discord 357.17 that setting alone decides, also when Discord's servers
> move an account to Phoenix. It is untested so far on a phone with Phoenix: `loader.log` has one
> `phoenix:` line saying what the setting held and what was changed. Fushicho stops working once
> Discord stops shipping the React Native app.

## Downloads

There is no stable release yet. CI publishes a **Development build** prerelease (tag `dev`) on
the repository's Releases page, rebuilt on every push to `main`. So far it was patched and installed on one phone
(Android 17, Discord 357.17); not every build is tried on a phone.
It has:

| File | What it is |
|---|---|
| `fushicho-loader.apk` | The loader, for rooted phones (and for the [scripts](#no-root-from-a-computer)) |
| `fushicho-manager.apk` | The manager, for phones without root |
| `SHA256SUMS` | SHA-256 checksums of both APKs (`sha256sum -c SHA256SUMS`) |
| `fushicho-core.zip`, `fushicho-core.json` | The newest core. Installed Fushichos fetch it by themselves; you don't need it |

These builds are signed with Fushicho's fixed key, so a newer build installs over an older one.
The release notes show the key's certificate SHA-256. Builds from before the fixed key can't be
updated in place: see [Updating](#updating).

## Root (LSPosed / Vector)

1. Install `fushicho-loader.apk` like any other app.
2. Open the manager app of your Xposed framework (LSPosed, or its fork Vector), find
   **Fushicho** in its module list and enable it.
3. In the module's scope (its list of target apps), tick **Discord** (`com.discord`). The
   module suggests it already.
   The beta and alpha apps (`com.discord.beta`, `com.discord.alpha`) can be ticked too.
4. Force-stop Discord (long-press its icon → **App info** → **Force stop**), then open it.

Nothing about Discord itself changes, so you stay signed in and the Play Store keeps
updating Discord normally. If an update breaks something, see [Safe mode](#safe-mode).

## No root: Fushicho Manager

The manager rebuilds the Discord that is installed on your phone. It adds the loader with
LSPatch, signs the result with a key that it creates on your phone, and installs it.

A re-signed app is not the app Discord shipped. Signature spoofing is meant to make the patched
app report Discord's original signature to itself, but Discord may still be able to detect that
it was re-signed or patched. The root method does not change the APK.

### First install

1. Install the official Discord from the Play Store if it isn't installed, and update it.
2. Install `fushicho-manager.apk`. Android asks you to allow installing apps from your browser or
   file manager. Allow it once.
3. Open **Fushicho Manager**. The first time, it shows a **Permissions** checklist (see
   [The manager's screens](#the-managers-screens)); allow installing apps, the rest is optional.
   The **Home** tab then shows the next step at the top, and a card for each Discord it found
   (Discord, Discord Beta, Discord Alpha) with its version, whether Fushicho is in it, and the
   loader version the manager carries.
4. Tap **Install Fushicho** (at the top of Home, or on Discord's card). The **Patch options**
   screen opens: leave **Replace the official Discord** chosen and **Signature spoofing** on, and
   leave **Show Discord's files in the Files app** off unless you need it (see
   [Files access](#files-access-optional)). Tap **Continue** and confirm.
5. On Android 13 and newer the manager asks whether it may show notifications (it works without
   them; after two refusals it offers Android's settings instead). Patching takes a minute or two and needs free
   storage: about three times the size of Discord, plus 200 MB (up to six times to update a Discord
   that is already patched and has its own app name or is a separate app). The manager checks this first and
   tells you how much to free up. Home lists the steps as they run, grouped as **Prepare**,
   **Patch** and **Install**, each with its time; a step that fails shows why in red. **Live log**
   shows the full log as it's written.

   You can switch to another app while it works: a notification shows the progress, and when the
   manager is in the background it tells you when Discord is patched (tap it to install). Back
   doesn't stop the work either; it moves the manager to the background.
6. Android asks to let the manager install apps. Allow it, then come back; the install continues
   by itself. Before installing, the manager reminds you about Play Protect (until you tap
   **Don't show again**): if Play Protect warns about the patched Discord (it hasn't seen an app
   signed on your phone before), tap **More details**, then **Install anyway**. In some countries
   Android also blocks apps whose maker Google hasn't verified: see
   [Android can't confirm who made the app](#android-cant-confirm-who-made-the-app) and sort that
   out **before** step 7, because it takes a day. If the switch for installing apps is greyed out, see
   [Troubleshooting](#troubleshooting).
7. The manager asks you to **uninstall the official Discord**. This is required: Android only
   lets an app be replaced by one signed with the same key, and only Discord has Discord's key.
   Uninstalling deletes Discord's data on this phone (you're signed out; messages and servers
   are kept by Discord). A Discord that came with the phone can't be removed: the manager then says
   so and stops, and only [beside the official Discord](#beside-the-official-discord-experimental) works.
8. Confirm Android's install dialog. Tap **Open Discord** on the result card (or the card's
   **Open** button) and sign in.
9. Turn off auto-update for Discord in the Play Store: open Discord's page in the Play Store
   → **⋮** → untick **Enable auto update**. The Play Store can't install its update over the
   patched app, so leaving this on only causes failed updates.

### Discord already installed from APK files

Tap **Use APK files** (under *Other ways to install* on Home) and pick either all of Discord's APK files (`base.apk` plus every
`split_*.apk`) or one `.apks`, `.xapk` or `.apkm` bundle. The manager checks the package name
(that the files say they are `com.discord`), that every file is complete, that no split is missing, and that you're not going
back to an older version. Already patched files are fine: the manager takes the original APKs
out of them first.

It also checks **who signed the files**. The manager learns Discord's signing certificate on
your phone: from the official Discord when the Play Store installed it, or from the original APK
inside a Discord it patched from such a source. A Discord installed any other way (sideloaded, or
re-signed by another mod's manager) teaches it nothing. If it knows the certificate and the files
are signed by someone else, it stops. If it hasn't seen Discord from the Play Store yet, it
carries on but writes a warning with the files' certificate fingerprint into the log, so get
Discord's APKs from a source you trust. The split APKs must be signed like the base APK; when the
base APK is confirmed, a split whose signature is missing or broken stops the manager too.

### The manager's screens

The bar at the bottom switches between **Home**, **Plugins**, **Logs** and **Settings**.

- **Home.** At the top, the next step for this phone (for example **Install Fushicho**, **Update
  loader**, or **Install** when a patched Discord is ready). Below it, one card per installed
  Discord (and the [separate app](#beside-the-official-discord-experimental) when it's installed):
  its icon, version, labels (**Fushicho**, **Update available**, **Separate app**, **Files access**)
  and **Install Fushicho** / **Update loader** / **Patch again**, **Open** and **Uninstall**.
  **Use APK files** is under *Other ways to install*. A banner appears when a required
  permission is missing. While a run is going, **Steps** shows its progress and **Live log** the
  full log; when it ends, a result card offers **Open Discord** and **Share log**.
- **Patch options** opens before every run: where to install (**Replace the official Discord**,
  or **Beside the official Discord**, experimental), the app name on your home screen (empty
  keeps Discord's own), signature spoofing, files access and keeping the patched APKs. They're
  remembered for the next run.
- **Plugins**: see [Plugins in the manager](#plugins-in-the-manager).
- **Logs**: the [install logs](#install-logs-manager).
- **Settings**: **Theme** (system, light or dark), **Colours** (Android 12 and newer: Fushicho's
  own orange, or colours from your wallpaper), **Keep patched APKs**, **Export patched APKs**
  (copies them into a folder you pick), **Delete kept APKs**, **Clear work files and cache** (with
  their size), the installer, **Show the Play Protect hint again**, **Permissions**, **Back up
  signing key** and **Restore signing key** (see [The manager's signing key](#the-managers-signing-key)),
  **Export manager settings** and **Import manager settings**, **Install logs**, **Share a
  Fushicho log from Discord**, **Help and troubleshooting** and **About and license**.
- **Permissions** (from Settings): installing apps (required, unless you use the root installer),
  notifications (Android 13+, recommended: they show progress while the manager is in the
  background) and battery optimisation (optional: it opens Android's list, where you can set the
  manager to *Not optimised* so long runs aren't stopped). Each row shows its state and one button.
- **Help** (from Settings, or the **?** at the top of Home): the common problems from
  [Troubleshooting](#troubleshooting) in short.

**Root installer.** If your phone is rooted (`su` is present), Settings › **Installer** can use
root instead of Android's installer: the manager installs with `pm` through `su`, without
Android's install dialog and without needing to be allowed to install apps. Your root manager
asks once whether to grant the manager root. Uninstalling the official Discord still asks first.
It doesn't turn off Android's package verification, so Play Protect can still scan the app.

### Beside the official Discord (experimental)

With **Beside the official Discord** chosen on the Patch options screen, the manager installs the
patched Discord as a separate app under another package name (`dev.fushicho.discord` unless you
type another one), so the official Discord stays installed with its data. The separate app has
its own sign-in, plugins and settings, and its own card on the home screen. **Push notifications
and Google sign-in may not work there**: both are tied to Discord's own package name.

### Files access (optional)

On a phone without root, Discord's private folder (where plugins and `config.json` live)
can't be opened by other apps. With **Show Discord's files in the Files app** on, the patched
Discord should show up as a location in Android's file picker (*Files* app → ☰). You can then copy
plugins into `files/fushicho/plugins/` and edit `files/fushicho/config.json`.

This makes the whole folder **readable and writable** by any app you grant access to through the
file picker. That includes Discord's login token, and anything written to
`files/fushicho/plugins/` runs inside Discord with full access to your account. Turn the option
on only when you need it, grant it only to a file manager you trust, and patch again without it
afterwards. The change takes effect the next time Discord is patched (**Install Fushicho** or **Update loader**).

### App name (optional)

The manager can give the patched Discord another name on the home screen and in Android's app
list (up to 30 characters; empty keeps Discord's own name). It changes the app's label and the
label of the activity the launcher opens, nothing else. The change takes effect the next time
Discord is patched.

### Keeping the patched APKs (optional)

Normally the manager deletes the patched APKs once they are installed. With the option to keep
them on, the APKs of the last successful install are moved into the manager's own storage
(`no_backup/kept-apks/` in the manager's data folder, not backed up, not visible to other apps),
replacing the ones kept before. **Clear work files** leaves them alone; uninstalling the manager
or clearing its data deletes them. A later install of the same app with the option off deletes
them, since they no longer match what is installed. Kept APKs take about as much space as
Discord itself.

They are for exporting or reinstalling the exact build you have installed. They are signed with
your manager's own key, so they install over that patched Discord and nothing else.

### Plugins in the manager

The **Plugins** screen manages a patched Discord's plugins through files access, so it works
without root. If files access is off for that Discord, the screen says how to turn it on (patch
again with **Show Discord's files in the Files app** on).

1. Pick the Discord (when more than one is patched), then tap **Choose folder**. Android's file
   picker opens at that Discord: tap **Use this folder**, then **Allow**. The manager keeps this
   access until you tap **Remove folder access** or uninstall that Discord.
2. The screen lists the `.js` files in `files/fushicho/plugins` with their name and version.
   **Add plugin** copies a `.js` file you pick into that folder (after a warning: a plugin runs
   inside Discord with full access to your account; only add plugins you trust). The bin button
   next to a plugin deletes it after you confirm.
3. The **Safe mode** switch sets `safeMode` in `config.json` (shown when the file has that
   field). The manager changes only that value and keeps the rest of the file as it was.

Force-stop and reopen Discord (or use **Open Discord**) for changes to take effect.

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

**By itself.** Most changes are in Fushicho's core, and that part updates itself: Discord fetches
the newest one from this repository's `dev` release while it is open, checks that it is signed with
Fushicho's key, and uses it from the next start on. If Discord doesn't start with it twice, the core
in your app is used again. **Settings › Fushicho › Updates** shows which one runs, checks at once,
turns this off, or goes back. It works from the first app that has that page; install that one as
described below.

Some changes need a new app: Fushicho says "There is a new Fushicho app" then.

**Root.** Install the new `fushicho-loader.apk` over the old one and force-stop Discord.
Discord updates through the Play Store as usual. Builds signed with Fushicho's fixed key install
over each other. If Android refuses (the old loader came from an earlier build with a throwaway
key), uninstall it first, install the new one and enable it again in LSPosed (or Vector).

**Manager, new Fushicho version.** Install the new manager over the old one; don't uninstall the
old one first, because that deletes the key that lets your patched Discord be updated. The new
manager shows *(update available)* next to the loader. Tap **Update loader**. Discord is patched
again with the same key and updated in place, so you stay signed in.

The manager compares the loader's file, not only its version number, so this also works for
development builds, which all carry the same version. (Managers built before December 23, 2026 said
"Nothing to update" there; tapping **Patch again** on Discord's card did the same thing.)

> [!NOTE]
> Published builds are signed with Fushicho's fixed key; the release notes show its certificate
> SHA-256. Earlier dev builds used a throwaway key that changed on every build, so moving from one
> of those to a fixed-key build needs one last uninstall of the old manager. That also deletes the
> manager's patch key (see below), so the next **Install Fushicho** needs the patched Discord
> uninstalled first, and you sign in again. After that, updates install in place.

**Manager, new Discord version.** The Play Store can't update the patched app. Either:

- get the new Discord's APK files and use **Use APK files**. They're patched with the same
  key, so Discord updates in place and you stay signed in; or
- uninstall the patched Discord, install the official one from the Play Store, and run
  **Install Fushicho** again. You'll have to sign in again.

**Scripts.** Run the script again with the same keystore and install with `--install`
(or `adb install-multiple -r fushicho-patched/*.apk`).

### The manager's signing key

The manager signs the patched Discord with its own key. It makes the key the first time it
patches and keeps it in its private storage (`keys/signing.keystore`, with the keystore's own
random password next to it). Android's backup doesn't copy it. Android only installs an update
over an app signed with the same key, so this key is what lets the manager update your patched
Discord in place.

If you uninstall the manager or clear its data, the key is gone. The manager makes a new one,
and the next install needs the patched Discord uninstalled first (losing its data again). Update
the manager by installing over it instead, and keep a backup of the key:

- **Settings › Back up signing key** saves the key to a file you choose (it ends in
  `.fushichokey`). You type a password of at least 8 characters, and the key is encrypted with
  it (AES-256-GCM with a key derived from the password by PBKDF2-HMAC-SHA256, 600,000 rounds,
  random salt). The key is never written to the file unencrypted. Nobody can open the file
  without the password, and the password can't be recovered.
- **Settings › Restore signing key** opens such a file after you reinstall the manager or on a
  new phone. It asks for the password, shows the key's SHA-256 fingerprint and, for each patched
  Discord on the phone, whether it is signed with that key. Nothing changes until you tap
  **Replace key**.

Keep the backup private. Anyone with the file and its password can sign "updates" that Android
installs over your patched Discord.

Replacing the key is the same as getting a new key for a Discord signed with the old one: a
patched Discord signed with the key the manager had before has to be uninstalled before the
next install (you sign in again). A patched Discord signed with the restored key can be updated
in place again. If you might need the current key later, back it up before you restore another.

**Settings › Export manager settings** and **Import manager settings** save and load the
manager's own choices as a JSON file: theme, colours, installer, the Play Protect hint and the
patch options. The file never holds the signing key, and the folder access you gave for
plugins stays on each phone.

## Uninstall and restore

**Root.** Turn the module off in LSPosed (or Vector), or uninstall `fushicho-loader.apk`, then
force-stop Discord. Fushicho's own files stay in Discord's data folder until you clear
Discord's storage. They do nothing without the loader.

**No root.** In the manager tap **Uninstall** on Discord's card, or uninstall it from Android's
settings. Then tap **Get Discord** (or open the Play Store) and install it again. Turn Play Store
auto-update back on.

## Experimental: install beside the official Discord

> [!CAUTION]
> Experimental and untested on a phone. **Push notifications do not work** in the separate copy,
> and some other things break (listed below). Keep the official Discord for anything you rely on.

With this option the manager installs the patched Discord **as a second app** next to the official
one instead of replacing it. The official Discord is never uninstalled and keeps its data and
Play Store updates (leave its auto-update on). The copy has its own data: you sign in to it
separately, and its plugins and `config.json` are its own.

Android identifies an app by its package name, so the copy needs one of its own. The default is
`dev.fushicho.discord`; you can pick another name, but see the limits below.

### How it works

After LSPatch has built the patched APKs, the manager rewrites each of them (the base APK and
every split):

- the package name in every manifest becomes the new name, and Discord's class names that were
  written relative to the package are written out in full, so the code is still found;
- content provider authorities, Discord's own permissions (and the app's use of them), process
  names and task affinities in Discord's namespace (`com.discord.…`) are renamed to the new
  package (`dev.fushicho.discord.…`). Two apps can't declare the same authority or permission,
  which would make Android refuse the install;
- the base manifest records the original package name (`dev.fushicho.originalPackage`) so the
  manager and loader recognise the copy;
- APK signatures are dropped and every APK is signed again with your manager's key
  (APK Signature Scheme v2 and v3), keeping the alignment Android needs (uncompressed files on
  4 bytes, native libraries on 16 KiB pages, LSPatch's embedded original APK on 4 KiB).

This needs extra free storage on top of a normal patch (about twice the size of Discord). The loader starts in the copy because LSPatch embedded it there; it also fixes two
things at run time (see below).

### Installing, updating and removing the copy

- **Install:** the copy is made from the official Discord installed on your phone, or from APK
  files you pick (**Use APK files**). Nothing is uninstalled, unless a separate copy signed with
  a different key (for example made by a manager that was reinstalled since) is already installed
  under that package name; then the manager asks to uninstall *that* copy first. An app under that
  name that isn't a Fushicho copy is never uninstalled: Android refuses the install instead.
- **Update loader / new Discord version:** the copy is patched again with the same key and
  updated in place, like a normal patched Discord, so it stays signed in. The manager patches from
  whichever is newer: the official Discord, or the original APK inside the copy.
- **Uninstall:** uninstall the copy (from the manager or Android's settings). The official
  Discord is not touched.

The Play Store does not update the copy.

### What breaks, and what was fixed

| | In the copy |
|---|---|
| Push notifications (Firebase Cloud Messaging) | **Do not work.** Discord's Firebase project only accepts its own package name and signing key, and Google Play services checks both. Messages arrive only while the copy is open. |
| Passkeys, Google password manager autofill for Discord | Do not work: they are tied to `com.discord` and Discord's key through Discord's Digital Asset Links. Sign in with email and password, or scan a QR code from the official app. |
| Links to discord.com (App Links) | Not verified for the copy, so they open in the official Discord or the browser. On Android 12 and newer you can add the links by hand: App info → **Open by default** → **Add link**. `discord://` links show a chooser. |
| Home screen shortcuts declared in Discord's resources | Still point at `com.discord`, so they may open the official app or be hidden. Not fixed. |
| Resources looked up by name with the app's package | **Fixed by the loader.** The resource table keeps the name `com.discord`, so `Resources.getIdentifier(…, "dev.fushicho.discord")` would find nothing; the loader looks those up under `com.discord` instead (only names under the copy's own package, only in the copy). |
| Sharing files from Discord (`FileProvider`) | **Fixed by the loader if Discord builds the authority from a fixed `com.discord.…` string**: `androidx.core.content.FileProvider.getUriForFile` gets the renamed authority. If the method isn't found, nothing is hooked and sharing files may fail. |
| Other code that has `com.discord` written into it | Can't be fixed by renaming the manifest. Anything that asks Android for `com.discord` by name (for example a `content://com.discord…` address) reaches the official app or nothing. |
| Files access (optional) | Should work; the documents provider is renamed with the rest. Untested. |
| A custom package name | On Android 11 and newer the manager can only see an app it names in advance, and it can only name `dev.fushicho.discord`. With another name it can install and update the copy (installing over it with the same key), but can't show its status, patch from it, or uninstall it: use Android's settings for that. |

The patching scripts for computers don't offer this.

## Safe mode

Safe mode starts Discord with no plugins and no JS tweaks. The Fushicho core still loads (only the packaged copy, never a dev core), so you can turn safe mode off from Discord. Native tweaks still apply, except on the automatic safe-mode start after failed starts.

- **Automatic.** If Discord fails to finish starting twice in a row (it crashes or is closed
  before Fushicho records a good start, about 10 seconds after Discord finishes loading), the
  third start is in safe mode. This lasts for that one start only and doesn't change
  `config.json`. Discord shows a short message when it happens. If you had added or updated a
  plugin since Discord last started well, Fushicho turns that one off at the next start and says
  so. Otherwise see [Which plugin is it](#which-plugin-is-it). Starts are not counted when the Fushicho core or its bridge to the loader is
  missing, since no good start could be recorded then. On Android 11 and newer, a start you
  closed yourself (or that Android stopped) doesn't count: Fushicho asks Android how the last
  start ended, and only a crash or a freeze counts (`boot guard:` line in `loader.log`).
- **Config file unreadable.** If `files/fushicho/config.json` exists but can't be read (for
  example a storage error), that start is in safe mode, Discord shows a message saying the
  config file couldn't be read, and Fushicho doesn't save settings until a restart, so the file
  is never replaced by defaults. Restart Discord; if it keeps happening, check the file's owner
  and permissions (see the commands below).
- **In Discord.** Fushicho adds a **Fushicho** page to Discord's settings (**Settings >
  Fushicho**), with a safe-mode switch. This is how you turn safe mode off again. The page
  depends on Discord's internals and may not appear in every Discord version.
- **From Discord's icon.** Long-press Discord's icon on the home screen and pick **Fushicho
  safe mode**. Discord opens (or reloads) in safe mode, even when Fushicho's settings page
  doesn't show. The shortcut appears after Discord has been opened once with Fushicho. It
  takes the place of the least important of Discord's own shortcuts (recent chats) when they
  fill all of them. On Android 9 and 10 it can't do that; `loader.log` then has a `Recovery:`
  line saying so.
- **Two-finger hold.** Right after opening Discord (within about 5 seconds), hold two fingers
  on the screen for 3 seconds. A dialog offers **Reload**, **Start in safe mode**, **Turn off
  all plugins** (every plugin is switched off at the next normal start; turn them back on one
  by one on the Plugins page) and **Cancel**. This works even when Discord's screen stays
  blank. Shaking the phone does nothing: that menu isn't in Discord's builds.
- **By hand.** Set `"safeMode": true` in `files/fushicho/config.json` inside Discord's data
  folder, then force-stop and reopen Discord. With root, from a computer:

  ```sh
  adb shell                  # then, on the phone:
  su
  sed -i 's/"safeMode": *false/"safeMode": true/' /data/data/com.discord/files/fushicho/config.json
  # sed -i writes a new file owned by root: give it back to Discord and restore its SELinux label
  chown -R $(stat -c %u:%g /data/data/com.discord) /data/data/com.discord/files/fushicho
  restorecon -R /data/data/com.discord/files/fushicho
  am force-stop com.discord
  exit
  exit
  ```

  Without root, use the **Safe mode** switch on the manager's [Plugins](#plugins-in-the-manager)
  screen, or edit the file through [files access](#files-access-optional).

Whenever a start is in safe mode, Discord shows a short dialog saying why, with **Leave safe
mode** (or **Try again** when the config file couldn't be read). Choosing it reloads Discord
without safe mode; **Stay** keeps it on.

If nothing else works, remove Fushicho as described in [Uninstall and restore](#uninstall-and-restore).
On a rooted phone, turning the module off is enough.

## Which plugin is it

When something is wrong and you don't know which plugin does it, open **Settings › Fushicho ›
Plugins › Find the plugin that causes a problem**. Discord starts a few times: first without
plugins, then with half of them, and so on. Each time, look whether the problem is still there and
say so in **Settings › Fushicho**. A start that crashes counts as "still there" by itself. With 10
plugins it takes about 5 starts. The one it finds is turned off, the others run again. Your own
switches stay as they are, and you can stop at any time.

## Logs

Fushicho writes its own log files into its folder inside Discord's files, so you can
read them on the phone. The quickest way to send one:

- In Discord: **Settings › Fushicho › Logs › Share loader log** (or **Share core log**).
  This opens Android's share sheet with the newest part of the file, as it is.
- If a plugin does nothing: its page under **Settings › Fushicho › Plugins** says what it needs
  from Discord and what is missing. **Settings › Fushicho › Logs › Discord check** lists all
  such parts for your Discord version. Many only load when a screen first opens, so "not seen
  yet" on its own is no fault: open the screen it names, then check again.
- To ask someone for help: **Settings › Fushicho › Logs › Share diagnostics** (or **Copy
  diagnostics** for the clipboard). It sends one text with the Fushicho, Discord, React Native,
  Hermes and Android versions, safe mode, the tweak report, the plugin list with each plugin's
  state, the Discord check, and the last 150 lines of both logs. Before it leaves the phone, Discord tokens,
  passwords and other secret values, email addresses, user names and passwords in links, link
  queries, and long numbers such as user and channel IDs are replaced by `<token>`, `<email>`,
  `<id>` and the like. This works on shapes, so read the text before posting it in public.
- In the manager: **Settings › Share a Fushicho log from Discord** opens the system file picker
  (this needs [files access](#files-access-optional)); choose **Discord** in its side menu,
  then `files › fushicho › logs`.

Some phones' own Files apps (Samsung's My Files, for example) don't list other apps'
folders. The system picker the manager opens does. The files in `files/fushicho/logs`:

- `loader.log`: the last starts of Discord, the newest at the end, each with its date, the
  phone, Android and Discord versions, and the core's own lines (marked `core |`), so one
  file shows the whole start. Android also starts Discord in the background, for a push
  message for example; those are in it too. When it gets long (128 KB), the next start
  moves it to `loader.previous.log` and begins a new one.
- `core.log`: the Fushicho core and plugins.
- `crash-*.txt`: a Java crash in Discord, with its stack trace (the newest five are kept).

Discord's "Something went wrong" screens are also listed in Discord under **Settings ›
Fushicho › Logs › Crashes** (the newest 20, kept in `files/fushicho/crashes.json`). Each entry
names the plugin file when the error's stack runs through one, and shows the number of a
"Minified React error" with the address of its full text.

If `fushicho` has no `logs` folder after you open Discord, Fushicho didn't start.

With a computer, you can also collect a log with adb:

```sh
adb logcat -c                                   # clear old lines
# reproduce the problem, then:
adb logcat -d -s Fushicho ReactNativeJS FushichoManager > fushicho.log
```

- `Fushicho`: the loader (hooks, files, safe mode).
- `ReactNativeJS`: the Fushicho core and plugins, plus Discord's own JavaScript messages.
- `FushichoManager`: the manager. It also has a **Copy log** button.

### Install logs (manager)

The manager saves a log of every patch and install attempt (the newest 20). The **Logs**
tab (also **All logs** under the run's steps, and Settings › **Install logs**) lists them with
their date, outcome and duration; open one to read, **Share** or **Copy** it, or
delete them all (bin button at the top). Each starts with the manager and bundled loader versions, Discord's package,
version and state, the phone model, Android version, processor (Android 12+), free storage and
the patch options, then the steps with their times, the error and the full log. If the manager
was restarted while Android's install dialog was open, the install result is added to the same
log. Please attach the newest one when you report a problem with the manager.

**Settings › Clear work files and cache** deletes the copies of Discord's APKs the manager
keeps between patching and installing. It keeps the signing key, the kept patched APKs
(**Settings › Delete kept APKs** removes those) and the install logs.

Logs can contain your user ID, server names and file paths. Read them before posting
them publicly. On a rooted phone with LSPosed, the module log in the LSPosed manager also
shows whether the module was loaded into Discord.

## Troubleshooting

### Android can't confirm who made the app

Google is introducing *developer verification*: in some countries, phones with Google's services
only install apps from developers Google has verified. The patched Discord is signed with a key made
on your phone, so it doesn't count as one of them. Android then blocks the install, and the manager
says that Android can't confirm who made the app. Google's
[announcement](https://android-developers.googleblog.com/2026/03/android-developer-verification.html)
describes how to allow such apps: turn on the developer options, look there for apps from unverified
developers, confirm, restart the phone and come back after a day. The patched Discord stays ready in
the manager meanwhile. The manager itself is installed the same way, so it can be blocked too. Installs
from a computer with adb are exempt. Fushicho hasn't been tested on a phone where this is active.

### Messages

| Message | What to do |
|---|---|
| *Not enough free storage* | Free the amount shown and try again. **Settings › Clear work files and cache** in the manager frees space left over from earlier attempts. |
| *not signed by Discord* | The picked APK files are signed by someone else than the Discord this phone has seen. Get the files from a trustworthy source, or install Discord from the Play Store and use **Install Fushicho**. |
| *storage ran full* | The phone filled up while patching. Free some space and try again. |
| *download was cut off* | The picked file is incomplete. Download it again. |
| Play Protect blocks the install | Tap **More details**, then **Install anyway**. |
| *can't confirm who made it* | See [above](#android-cant-confirm-who-made-the-app). |
| The switch for installing apps is greyed out | Android's Advanced Protection, Samsung's Auto Blocker, a work profile or parental controls lock it, and so does a phone call that is going on. Advanced Protection also stops later updates of the patched Discord. |
| *The last run was cut off* | Android closed the manager while it worked. Start again; keep it open, or turn off battery optimisation for it (**Settings › Permissions**). |
| *This Discord came with the phone* | It can't be uninstalled, so it can't be replaced. Install [beside it](#beside-the-official-discord-experimental). |
| No progress notification | Allow the manager's notifications in Android's app settings. The work runs either way. |
| *missing split* / `INSTALL_FAILED_MISSING_SPLIT` | Pick **all** `split_*.apk` files, or a complete bundle. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The installed Discord has another key. Uninstall it first. If you don't see one, look in Secure Folder, a cloned app, a work profile or another user of the phone. |
| `INSTALL_FAILED_VERSION_DOWNGRADE` | The files are older than the installed Discord. Use newer files or uninstall first. |
| `INSTALL_FAILED_NO_MATCHING_ABIS` | The files are for another processor type. Get the ones for your phone. |
| Discord opens but Fushicho isn't there | Check that Phoenix is off (next row). Check `files/fushicho/logs/loader.log` and `core.log` (see [Logs](#logs)). On root, check the module is on and Discord is in its scope. |
| Discord runs Phoenix | Fushicho does nothing while Phoenix is on. Check that the **Keep Discord on React Native** tweak is on, restart Discord, and look at the `phoenix:` line in `loader.log`. If Discord still starts Phoenix, search for *Phoenix* in Discord's settings and choose **Switch Back**, and report the `phoenix:` line. If Phoenix replaces the current app for everyone, Fushicho stops working. |
| Discord's screen stays blank or crashes right away | Long-press Discord's icon and pick **Fushicho safe mode**, or hold two fingers on the screen for 3 seconds right after opening Discord (see [Safe mode](#safe-mode)). |
| Push notifications stop (no root) | A known risk of re-signed apps. Report it with a log. Root installs aren't affected. |

The no-root method can't be fully verified without real devices. Reports of what works and
what doesn't, with the phone model, Android version and Discord version, are very welcome.
