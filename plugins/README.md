# Sample plugins

Plain JavaScript files that the Fushicho loader runs inside Discord, after the
core and before Discord's own code. Each file calls
`fushicho.plugins.register({...})` once. The full guide is in
[`docs/plugins.md`](../docs/plugins.md).

Looking for plugins to use? The [plugin library](library/README.md) has over 100,
which the app can browse and get. The files here are examples to learn from.

| File | What it does | Patches |
|---|---|---|
| [`hello.js`](hello.js) | Shows a toast when Fushicho starts. Use it to check that plugins load. | nothing |
| [`template.js`](template.js) | Commented starter to copy for a new plugin. | an example module |
| [`silent-typing.js`](silent-typing.js) | Others no longer see "… is typing" while you write. | `startTyping` on the typing module |
| [`silent-call.js`](silent-call.js) | Starts DM and group DM calls without ringing the other people. | `ring` on the call module |
| [`clean-links.js`](clean-links.js) | Removes tracking parameters (`utm_*`, `fbclid`, `gclid`, …) from links you send or edit. Has a settings page with a sub page and a sub sub page (an example of nested settings). | `sendMessage`, `editMessage` |
| [`send-timestamps.js`](send-timestamps.js) | A time in backticks, like `` `18:30` ``, is sent as a Discord timestamp: everyone sees it in their own time zone. | `sendMessage` |

> [!WARNING]
> The four feature samples target Discord modules by property name, based on
> what other public mods patch (each file cites its sources). They are
> **not verified on the current Discord build**. If Discord renamed something,
> the plugin logs a warning and does nothing; it does not crash Discord.

## Installing a plugin

> [!CAUTION]
> Plugins are not sandboxed. A plugin runs inside Discord with full access to
> your account, including your login token. Only install plugins you have read.

The loader runs every `*.js` file in Discord's data folder at
`files/fushicho/plugins/`, in file-name order, the next time Discord starts.
That folder belongs to Discord's app user, so copying into it needs one of
the ways below. Without root, the manager's optional
[files access](../docs/install.md#files-access-optional) is another way.

**Root**

```sh
adb push silent-typing.js /data/local/tmp/
adb shell            # then, on the phone:
su
mkdir -p /data/data/com.discord/files/fushicho/plugins
cp /data/local/tmp/silent-typing.js /data/data/com.discord/files/fushicho/plugins/
chown -R $(stat -c %u:%g /data/data/com.discord) /data/data/com.discord/files/fushicho
restorecon -R /data/data/com.discord/files/fushicho
am force-stop com.discord
exit
exit
```

**No root, debuggable Discord build only.** `run-as` works only when the
installed Discord APK is marked debuggable (for example a build you patched
yourself with a debuggable option). The stock Play Store app is not.

```sh
adb push silent-typing.js /data/local/tmp/
adb shell "cat /data/local/tmp/silent-typing.js | run-as com.discord sh -c \
  'mkdir -p files/fushicho/plugins && cat > files/fushicho/plugins/silent-typing.js'"
adb shell am force-stop com.discord
```

Replace `com.discord` if you use another Discord package. These commands have
not been tried on a device yet. Installing from inside the app (through the
core's settings and bridge) may come later.

To remove a plugin, delete its file and reload Discord (Settings > Fushicho >
About > Reload Discord). To keep it installed but off, add its id to
`plugins.disabled` in `files/fushicho/config.json`.

## Tests

The plugins are tested in Node against a small fake of the core API
(`test/harness.js`), covering modules that never appear, appear late, are
missing a property, and start/stop/start cycles. No dependencies are needed.

```sh
cd plugins
npm test        # node --test test/*.test.js (tested with Node 22)
```

The fake follows the contract in [`docs/architecture.md`](../docs/architecture.md)
§6; it is not the real core and not Discord.
