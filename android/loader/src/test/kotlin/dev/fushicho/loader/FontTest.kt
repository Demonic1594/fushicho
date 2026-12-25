package dev.fushicho.loader

import dev.fushicho.loader.bridge.BridgeInvoker
import dev.fushicho.loader.io.FontFiles
import dev.fushicho.loader.io.HomeFs
import dev.fushicho.loader.logic.FontPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

class FontTest {
    @get:Rule val tmp = TemporaryFolder()

    private val file = """{"v":1,
        "text":{"name":"Lexend","faces":[{"file":"fonts/lexend/a.ttf","min":100,"max":900}]},
        "code":{"name":"Comic Mono","faces":[{"file":"fonts/comic/r.ttf","min":400,"max":400},{"file":"fonts/comic/b.otf","min":700,"max":700},{"file":"fonts/comic/i.ttf","min":400,"max":400,"italic":true}]}}"""

    private fun pick(asset: String, text: String = file) = FontPlan.parse(text)!!.pick(asset)?.let { "${it.file} ${it.weight}${if (it.italic) " italic" else ""}${if (it.variable) " axis" else ""}" }

    @Test
    fun `each of Discord's font files gets the face nearest to it`() {
        assertEquals("fonts/lexend/a.ttf 400 axis", pick("fonts/ggsans-Normal.ttf"))
        assertEquals("fonts/lexend/a.ttf 500 axis", pick("fonts/ggsans-Medium.ttf"))
        assertEquals("fonts/lexend/a.ttf 600 axis", pick("fonts/ggsans-SemiboldItalic.ttf")) // Android slants it
        assertEquals("fonts/lexend/a.ttf 800 axis", pick("fonts/ABCGintoNord-ExtraBold.ttf"))
        assertEquals("fonts/lexend/a.ttf 900 axis", pick("fonts/ABCGintoDiscordNord-BlackItalic.ttf"))
        assertEquals("fonts/lexend/a.ttf 700 axis", pick("fonts/ggsans-Normal_bold.ttf")) // how React Native asks for a bold one
        assertEquals("fonts/comic/r.ttf 400", pick("fonts/SourceCodePro-Normal.ttf"))
        assertEquals("fonts/comic/b.otf 700", pick("fonts/ggmono-Bold.ttf"))
        assertEquals("fonts/comic/i.ttf 400 italic", pick("fonts/ggmono-NormalItalic.otf"))
    }

    @Test
    fun `other files keep Discord's font`() {
        // The letters the picked font lacks come from NotoSans; the rest are pictures and profile fonts.
        for (asset in listOf("fonts/NotoSans-Normal.ttf", "fonts/AIVisualIdentityGlyphs-Normal.ttf", "fonts/Sakura-Normal.ttf", "ggsans-Normal.ttf", "fonts/x/ggsans-Normal.ttf", "fonts/ggsans", "")) {
            assertNull(asset, pick(asset))
        }
        val onlyCode = """{"v":1,"code":{"name":"X","faces":[{"file":"fonts/x.ttf","min":100,"max":900}]}}"""
        assertNull(pick("fonts/ggsans-Normal.ttf", onlyCode))
        assertEquals("fonts/x.ttf 700 axis", pick("fonts/ggmono-Bold.ttf", onlyCode))
    }

    @Test
    fun `a broken file, or one that names files elsewhere, changes nothing`() {
        for (text in listOf("", "[]", "{}", """{"v":2,"text":{"name":"a","faces":[{"file":"fonts/a.ttf","min":1,"max":900}]}}""", """{"v":1,"text":{"name":"a","faces":[]}}""")) {
            assertNull(text, FontPlan.parse(text))
        }
        for (bad in listOf("../a.ttf", "fonts/../a.ttf", "/fonts/a.ttf", "plugins/a.ttf", "fonts/a.js", "fonts//a.ttf")) {
            assertNull(bad, FontPlan.parse("""{"v":1,"text":{"name":"a","faces":[{"file":"$bad","min":100,"max":900}]}}"""))
        }
        assertNull(FontPlan.parse("""{"v":1,"text":{"name":"a","faces":[{"file":"fonts/a.ttf","min":900,"max":100}]}}"""))
        assertEquals("Lexend, code: Comic Mono", FontPlan.parse(file)!!.name)
    }

    @Test
    fun `the weights come from the font itself`() {
        fun font(vararg tables: Pair<String, ByteArray>): ByteArray {
            var at = 12 + 16 * tables.size
            val head = java.nio.ByteBuffer.allocate(at).putInt(0x00010000).putShort(tables.size.toShort()).putShort(0).putShort(0).putShort(0)
            for ((tag, body) in tables) { head.put(tag.toByteArray()).putInt(0).putInt(at).putInt(body.size); at += body.size }
            return tables.fold(head.array()) { all, t -> all + t.second }
        }
        val os2 = java.nio.ByteBuffer.allocate(8).putShort(4, 700).array()
        fun axis(tag: String, min: Int, max: Int) = java.nio.ByteBuffer.allocate(20).put(tag.toByteArray()).putInt(min shl 16).putInt(400 shl 16).putInt(max shl 16).putInt(0).array()
        val fvar = java.nio.ByteBuffer.allocate(16).putInt(0x00010000).putShort(16).putShort(2).putShort(2).putShort(20).putShort(0).putShort(0).array() +
            axis("opsz", 14, 32) + axis("wght", 200, 900)
        assertEquals(700..700, FontPlan.weightsOf(font("OS/2" to os2)))
        assertEquals(200..900, FontPlan.weightsOf(font("OS/2" to os2, "fvar" to fvar)))
        assertEquals(400..400, FontPlan.weightsOf(font("glyf" to os2)))
        assertEquals(400..400, FontPlan.weightsOf(ttf))
        assertEquals(400..400, FontPlan.weightsOf(font("OS/2" to os2, "fvar" to fvar).copyOf(60)))
        assertEquals("a+b", FontPlan.parse(file.replaceFirst("{", "{\"key\":\"a+b\","))!!.key)
    }

    private val ttf = byteArrayOf(0, 1, 0, 0) + ByteArray(60) { it.toByte() }

    private fun fonts(served: ByteArray?) = FontFiles(HomeFs(tmp.root)) { _, limit, into ->
        if (served == null) throw IOException("the server answered 404")
        if (served.size > limit) throw IOException("too big")
        into.writeBytes(served)
    }

    @Test
    fun `a font is downloaded into its folder, and only a font`() {
        val sha = java.security.MessageDigest.getInstance("SHA-256").digest(ttf).joinToString("") { "%02x".format(it) }
        val target = File(tmp.root, "fonts/lexend/a.ttf")
        assertEquals(mapOf("size" to 64, "sha256" to sha, "min" to 400, "max" to 400), fonts(ttf).download("https://x/a.ttf", "fonts/lexend/a.ttf", null))
        assertTrue(target.readBytes().contentEquals(ttf))
        assertEquals(sha, fonts(ttf).download("https://x/a.ttf", "fonts/lexend/a.ttf", sha)["sha256"])

        fun refused(served: ByteArray?, path: Any?, sha256: Any? = null, url: Any? = "https://x/a.ttf") =
            assertThrows(Exception::class.java) { fonts(served).download(url, path, sha256) }.message!!
        assertTrue(refused("<!DOCTYPE html>".toByteArray(), "fonts/b.ttf").contains("not a font"))
        assertTrue(refused(ttf, "fonts/b.ttf", "0".repeat(64)).contains("another file"))
        assertTrue(refused(null, "fonts/b.ttf").contains("404"))
        for (path in listOf("plugins/a.ttf", "fonts/../plugins/a.ttf", "fonts/a.js", "fonts", null, 5)) refused(ttf, path)
        for (url in listOf("file:///etc/hosts", null, "")) refused(ttf, "fonts/b.ttf", url = url)
        assertTrue(target.readBytes().contentEquals(ttf)) // a failed download leaves the font from before
        assertEquals(listOf("lexend"), File(tmp.root, "fonts").list()!!.toList())
        assertEquals(listOf("a.ttf"), File(tmp.root, "fonts/lexend").list()!!.toList())
    }

    @Test
    fun `a slow call is answered from another thread, everything else at once`() {
        val waiting = mutableListOf<() -> Unit>()
        val home = HomeFs(tmp.root)
        val methods = BridgeInvokerTest.methods(tmp.root, FontFiles(home) { _, _, into -> into.writeBytes(ttf) })
        val invoker = BridgeInvoker(FakeReadableMap::class.java, FakePromise::class.java, FakeArguments::class.java, methods) { waiting += it }
        fun call(method: String, vararg args: Any?) = FakePromise().also {
            assertTrue(invoker.handle(FakeMap(mapOf("fushicho" to mapOf("method" to method, "args" to args.toList()))), it))
        }
        val quick = call("fs.exists", "fonts")
        assertEquals(1, quick.resolved.size)
        val slow = call("fonts.download", "https://x/a.ttf", "fonts/a.ttf", null)
        assertEquals(0, slow.resolved.size)
        assertFalse(File(tmp.root, "fonts/a.ttf").exists())
        waiting.single()()
        assertNotNull((slow.resolved.single() as NativeMapMarker).map["result"])
        assertTrue(File(tmp.root, "fonts/a.ttf").exists())
    }
}
