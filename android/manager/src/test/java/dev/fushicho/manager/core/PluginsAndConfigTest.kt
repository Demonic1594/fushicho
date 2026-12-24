// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginsAndConfigTest {
    private val sample = """
        /*
         * Hello — sample plugin that proves the plugin system works.
         *
         * On start it shows a toast.
         */
        (function () {
          "use strict";
          if (typeof fushicho === "undefined" || !fushicho.plugins) return;
          fushicho.plugins.register({
            id: "hello",
            name: "Hello",
            description: "Shows a toast when Fushicho starts, to prove plugins run.",
            version: "1.0.0",
            authors: ["Fushicho"],
            start: function (api) { api.log.info("x", { name: "not this" }); },
          });
        })();
    """.trimIndent()

    /** The start of a plugins/vd-*.js file as core/src/compat/install.ts writes it. */
    private val vendettaWrapper = """
        // @name Message Logger
        // @version 1.2.0
        // @description Keeps deleted messages (Vendetta plugin)
        // @id vd.message-logger-1a2b3c
        // Vendetta-format plugin installed by Fushicho from https://example.github.io/plugins/message-logger/
        // sha256 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef. An update replaces this whole file: don't edit it.
        (function () {
          if (typeof fushicho === "undefined" || !fushicho.vendetta) return;
          fushicho.vendetta.define({"id":"vd.message-logger-1a2b3c","name":"x"}, function (vendetta) {
        return (function () { fushicho.plugins.register({ id: "not-this", name: "Not this" }); })()
          });
        })();
    """.trimIndent()

    @Test
    fun readsVendettaWrapperHeader() {
        val p = PluginHeader.parse("vd-message-logger-1a2b3c.js", vendettaWrapper)
        assertEquals("Message Logger", p.name)
        assertEquals("1.2.0", p.version)
        assertEquals("vd.message-logger-1a2b3c", p.id)
        assertEquals("Keeps deleted messages (Vendetta plugin)", p.description)
        assertTrue(PluginFiles.isPlugin("vd-message-logger-1a2b3c.js"))
    }

    @Test
    fun readsRegisterFields() {
        val p = PluginHeader.parse("hello.js", sample)
        assertEquals("Hello", p.name)
        assertEquals("1.0.0", p.version)
        assertEquals("hello", p.id)
        assertEquals("Shows a toast when Fushicho starts, to prove plugins run.", p.description)
    }

    @Test
    fun tagsInTheLeadingCommentWin() {
        val text = "// @name Silent Typing\n// @version 2.1.0\n// @description Hides typing\nfushicho.plugins.register({ id: 'st', name: 'x', version: '0' });"
        val p = PluginHeader.parse("st.js", text)
        assertEquals("Silent Typing", p.name)
        assertEquals("2.1.0", p.version)
        assertEquals("st", p.id)
        assertEquals("Hides typing", p.description)
    }

    @Test
    fun fallsBackToCommentTitleThenFileName() {
        assertEquals("Clean links", PluginHeader.parse("c.js", "/*\n * Clean links — removes tracking\n */\nvar x = 1;").name)
        val bare = PluginHeader.parse("my-plugin.js", "console.log('hi')")
        assertEquals("my-plugin", bare.name)
        assertNull(bare.version)
        assertEquals("plain", PluginHeader.parse("plain.js", "/* A sentence without a title dash. */").name)
    }

    @Test
    fun handlesEscapesSingleQuotesAndControlCharacters() {
        val p = PluginHeader.parse("q.js", "fushicho.plugins.register({ name: 'It\\'s mine', version: \"1.0\\u0000\" })")
        assertEquals("It's mine", p.name)
        assertEquals("1.0\\u0000", p.version) // not decoded: shown as written
        val ctl = PluginHeader.parse("c.js", "fushicho.plugins.register({ name: \"a\tb\" })")
        assertEquals("a b", ctl.name)
        assertEquals(PluginHeader.MAX_FIELD, PluginHeader.parse("l.js", "// @name ${"x".repeat(500)}").name.length)
    }

    @Test
    fun pluginFileNames() {
        assertTrue(PluginFiles.isPlugin("hello.js"))
        assertFalse(PluginFiles.isPlugin(".hidden.js"))
        assertFalse(PluginFiles.isPlugin("notes.txt"))
        assertFalse(PluginFiles.isPlugin(".js"))
        assertEquals("hello.js", PluginFiles.safeName("hello.js"))
        assertEquals("hello.js", PluginFiles.safeName("hello"))
        assertEquals("my-plugin-1.js", PluginFiles.safeName("my plugin (1).js"))
        assertEquals("evil.js", PluginFiles.safeName("../../evil.js"))
        assertEquals("x.js", PluginFiles.safeName("..x.js"))
        assertNull(PluginFiles.safeName("...js"))
        assertNull(PluginFiles.safeName(null))
        assertNull(PluginFiles.safeName("文字.js"))
    }

    @Test
    fun pluginTextCheck() {
        assertTrue(PluginFiles.looksLikeText("var a = 'é';".toByteArray()))
        assertFalse(PluginFiles.looksLikeText(byteArrayOf(0x50, 0x4b, 0x03, 0x04, 0)))
        assertFalse(PluginFiles.looksLikeText(byteArrayOf(0xC3.toByte(), 0x28)))
    }

    @Test
    fun locatesFushichoFolder() {
        assertEquals(FushichoFolder.Where.Path(listOf("files", "fushicho")),
            FushichoFolder.locate("Discord", setOf("files", "cache", "shared_prefs")))
        assertEquals(FushichoFolder.Where.Path(listOf("fushicho")), FushichoFolder.locate("files", setOf("fushicho", "x")))
        assertEquals(FushichoFolder.Where.Path(emptyList()), FushichoFolder.locate("fushicho", emptySet()))
        assertEquals(FushichoFolder.Where.Path(emptyList()), FushichoFolder.locate("renamed", setOf("plugins", "config.json")))
        assertEquals(FushichoFolder.Where.PickedPlugins, FushichoFolder.locate("plugins", setOf("hello.js")))
        assertEquals(FushichoFolder.Where.NotCreated, FushichoFolder.locate("files", setOf("other")))
        assertEquals(FushichoFolder.Where.NotCreated, FushichoFolder.locate("Discord", setOf("shared_prefs", "databases")))
        assertEquals(FushichoFolder.Where.Unknown, FushichoFolder.locate("Download", setOf("a.pdf")))
    }

    /** The provider shows Discord's data folder under the app's label, which the user chooses (Patch options › App name). */
    @Test
    fun anAppNamedLikeAFolderIsStillDiscordsDataFolder() {
        val data = setOf("files", "cache", "shared_prefs", "databases")
        val inData = FushichoFolder.Where.Path(listOf("files", "fushicho"))
        assertEquals(inData, FushichoFolder.locate("fushicho", data))
        assertEquals(inData, FushichoFolder.locate("plugins", data))
        assertEquals(inData, FushichoFolder.locate("files", data))
        // Installed but never opened: there is no files folder yet.
        assertEquals(FushichoFolder.Where.NotCreated, FushichoFolder.locate("fushicho", setOf("cache", "code_cache")))
        assertEquals(FushichoFolder.Where.NotCreated, FushichoFolder.locate("plugins", setOf("cache", "code_cache")))
    }

    @Test
    fun providerAuthorities() {
        assertEquals("com.discord.lspatch.documents", FushichoFolder.authorityFor("com.discord"))
        assertEquals("dev.fushicho.discord", FushichoFolder.packageOf("dev.fushicho.discord.lspatch.documents"))
        assertNull(FushichoFolder.packageOf("com.android.externalstorage.documents"))
        assertNull(FushichoFolder.packageOf(".lspatch.documents"))
        assertNull(FushichoFolder.packageOf(null))
    }

    private val config = """
        {
          "safeMode": false,
          "devCore": false,
          "tweaks": { "noTrack": true },
          "plugins": { "disabled": ["a"], "settings": { "x": { "n": -1.5e3, "s": "safeMode\"}" } } },
          "unknown": [1, null, true]
        }
    """.trimIndent()

    @Test
    fun readsSafeMode() {
        assertEquals(false, ConfigJson.safeMode(config))
        assertEquals(true, ConfigJson.safeMode("{\"safeMode\":true}"))
        assertNull(ConfigJson.safeMode("{\"safeMode\":\"yes\"}"))
        assertNull(ConfigJson.safeMode("{}"))
        assertNull(ConfigJson.safeMode("{\"plugins\":{\"safeMode\":true}}")) // only the top level counts
        assertEquals(true, ConfigJson.safeMode("{\"safeMode\":false,\"safeMode\":true}")) // last one wins
        assertEquals(true, ConfigJson.safeMode("\uFEFF{\"safeMode\": true }"))
    }

    @Test
    fun changesOnlyTheSafeModeValue() {
        val on = ConfigJson.withSafeMode(config, true)
        assertEquals(config.replaceFirst("\"safeMode\": false", "\"safeMode\": true"), on)
        assertEquals(config, ConfigJson.withSafeMode(on, false))
        assertEquals("{\"safeMode\":true,\"safeMode\":true}", ConfigJson.withSafeMode("{\"safeMode\":false,\"safeMode\":0}", true))
    }

    @Test
    fun addsSafeModeWhenMissing() {
        assertEquals("{\n  \"safeMode\": true\n}", ConfigJson.withSafeMode("{}", true))
        assertEquals("{\n  \"safeMode\": true,\n  \"a\": 1\n}", ConfigJson.withSafeMode("{\n  \"a\": 1\n}", true))
        assertEquals("{ \"safeMode\": false,\"a\":1}", ConfigJson.withSafeMode("{\"a\":1}", false))
        assertEquals(true, ConfigJson.safeMode(ConfigJson.withSafeMode("{\"a\":{\"b\":[]}}", true)))
    }

    @Test
    fun refusesInvalidJson() {
        for (bad in listOf("", "[]", "{", "{\"a\":}", "{\"a\":1,}", "{a:1}", "{\"a\":01}", "{\"a\":tru}", "{\"a\":\"x\ny\"}",
                "{\"a\":1} x", "{\"a\":\"\\q\"}", "{\"a\":1.}", "{\"a\" 1}", "{'a':1}", "{\"a\":[1 2]}")) {
            assertThrows(bad, ConfigJson.Invalid::class.java) { ConfigJson.withSafeMode(bad, true) }
        }
        assertThrows(ConfigJson.Invalid::class.java) { ConfigJson.safeMode("[".repeat(1000) + "]".repeat(1000)) }
        assertThrows(ConfigJson.Invalid::class.java) { ConfigJson.safeMode("{\"a\":" + "[".repeat(1000) + "]".repeat(1000) + "}") }
    }

    @Test
    fun homeCards() {
        val official = InstalledDiscord("com.discord", "250.0", 250000, false, null, setOf("aa"))
        val ours = InstalledDiscord("com.discord", "250.0", 250000, true, "1.0.0", setOf("bb"))
        val c1 = HomeCards.card(official, DiscordState.OFFICIAL, LoaderBuild("1.1.0"), patchSource = true, separate = false, label = null)
        assertEquals("Install Fushicho", c1.primary)
        assertFalse(c1.canUninstall)
        assertNull(c1.badge)
        val c2 = HomeCards.card(ours, DiscordState.FUSHICHO_OURS, LoaderBuild("1.1.0"), patchSource = true, separate = false, label = null)
        assertEquals("Update loader", c2.primary)
        assertEquals("Update available", c2.badge)
        assertTrue(c2.canUninstall)
        assertEquals("Patch again", HomeCards.card(ours, DiscordState.FUSHICHO_OURS, LoaderBuild("1.0.0"), true, false, null).primary)
        val otherBuild = HomeCards.card(ours.copy(embeddedLoaderId = "a"), DiscordState.FUSHICHO_OURS, LoaderBuild("1.0.0", "b"), true, false, null)
        assertEquals("Update loader", otherBuild.primary)
        assertEquals("Update available", otherBuild.badge)
        assertNull(HomeCards.card(ours.copy(packageName = "com.discord.beta"), DiscordState.FUSHICHO_OURS, LoaderBuild("1.0.0"), false, false, null).primary)
        val sep = HomeCards.card(ours.copy(packageName = "dev.fushicho.discord"), DiscordState.FUSHICHO_OURS, LoaderBuild("1.0.0"), false, true, "Fushicho")
        assertEquals("Patch again", sep.primary)
        assertEquals("Fushicho (separate app)", sep.title)
        assertEquals("Discord Beta", HomeCards.title("com.discord.beta", false, null))
        assertEquals(listOf("com.discord", "dev.x.y"), HomeCards.packages("dev.x.y") { it == "com.discord" || it == "dev.x.y" })
        assertEquals(listOf("com.discord"), HomeCards.packages("com.discord") { it == "com.discord" })
        assertEquals("Loader in this manager: 1.1.0 (update available)", HomeCards.loaderLine(LoaderBuild("1.1.0"), LoaderBuild("1.0.0")))
        assertEquals("Loader in this manager: 1.0.0 (update available: another build of the same version)",
            HomeCards.loaderLine(LoaderBuild("1.0.0", "b"), LoaderBuild("1.0.0", "a")))
        assertEquals("Loader in this manager: missing", HomeCards.loaderLine(null, null))
        assertEquals("fushicho-patched-20260105-090807", ExportNames.folder(2026, 1, 5, 9, 8, 7))
    }
}
