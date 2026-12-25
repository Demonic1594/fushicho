package dev.fushicho.loader

import dev.fushicho.loader.io.CoreUpdates
import dev.fushicho.loader.io.Http
import dev.fushicho.loader.io.PlainCore
import dev.fushicho.loader.io.SignedZip
import dev.fushicho.loader.logic.CoreUpdatePlan
import dev.fushicho.loader.logic.CoreUpdatePlan.Phase
import dev.fushicho.loader.logic.CoreUpdatePlan.Record
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.BeforeClass
import org.junit.ClassRule
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream
import kotlin.concurrent.thread

class CoreUpdateTest {
    @get:Rule val tmp = TemporaryFolder()

    companion object {
        @ClassRule @JvmField val keys = TemporaryFolder()
        private const val PASSWORD = "test-only"
        private lateinit var ours: File
        private lateinit var other: File
        private lateinit var pin: String

        private fun tool(name: String, vararg args: String): String {
            val exe = File(System.getProperty("java.home"), "bin/$name")
            val p = ProcessBuilder(listOf(exe.path) + args).redirectErrorStream(true).start()
            val out = p.inputStream.bufferedReader().readText()
            check(p.waitFor() == 0) { "$name failed: $out" }
            return out
        }

        private fun key(name: String): File = File(keys.root, "$name.p12").also {
            tool("keytool", "-genkeypair", "-keystore", it.path, "-storetype", "PKCS12", "-alias", "fushicho", "-keyalg", "RSA",
                "-keysize", "2048", "-validity", "10950", "-dname", "CN=$name", "-storepass", PASSWORD, "-keypass", PASSWORD)
        }

        @BeforeClass @JvmStatic fun makeKeys() {
            ours = key("Fushicho")
            other = key("Someone else")
            val store = java.security.KeyStore.getInstance("PKCS12").apply { ours.inputStream().use { load(it, PASSWORD.toCharArray()) } }
            pin = SignedZip.fingerprint(store.getCertificate("fushicho").encoded)
        }
    }

    private fun zip(file: File, vararg entries: Pair<String, String>): File {
        ZipOutputStream(file.outputStream()).use { z ->
            for ((name, text) in entries) { z.putNextEntry(ZipEntry(name)); z.write(text.toByteArray()); z.closeEntry() }
        }
        return file
    }

    private fun sign(file: File, key: File = ours): File {
        tool("jarsigner", "-keystore", key.path, "-storetype", "PKCS12", "-storepass", PASSWORD,
            "-sigalg", "SHA256withRSA", "-digestalg", "SHA-256", file.path, "fushicho")
        return file
    }

    private fun info(build: Long, needsLoader: Int = 1, appBuild: Long = 100) =
        """{"format":1,"build":$build,"version":"0.1.0+b$build","needsLoader":$needsLoader,"appBuild":$appBuild}"""

    private fun core(build: Long, js: String = "core $build", needsLoader: Int = 1, name: String = "core-$build.zip") =
        zip(File(tmp.root, name), "core.json" to info(build, needsLoader), "assets/fushicho.js" to js)

    // --- what core.json says ---

    @Test fun readsCoreJson() {
        val i = CoreUpdatePlan.parseInfo(info(200, needsLoader = 2, appBuild = 150))!!
        assertEquals(200L, i.build)
        assertEquals("0.1.0+b200", i.version)
        assertEquals(2, i.needsLoader)
        assertEquals(150L, i.appBuild)
    }

    @Test fun refusesACoreJsonItDoesNotUnderstand() {
        for (bad in listOf("", "[]", "{}", "not json", info(0), info(-5), info(200).replace("\"format\":1", "\"format\":2"),
            info(200).replace("\"0.1.0+b200\"", "7"), info(200).replace("\"needsLoader\":1", "\"needsLoader\":\"1\""),
            info(200).replace("0.1.0+b200", "x".repeat(200)), info(200).replace("0.1.0+b200", "a\\nb"))) {
            assertNull(bad, CoreUpdatePlan.parseInfo(bad))
        }
    }

    // --- which core a start runs ---

    @Test fun anUpdateIsTriedAndKeptOnceDiscordFinishedStarting() {
        val first = CoreUpdatePlan.next(null, 200, lastStartCrashed = false)
        assertTrue(first.use)
        assertEquals(Record(200, 0, Phase.TRYING), first.record)
        val good = CoreUpdatePlan.next(Record(200, 0, Phase.GOOD), 200, lastStartCrashed = false)
        assertTrue(good.use)
        assertEquals(Phase.GOOD, good.record.phase)
        // A crash later on is the boot guard's: its safe mode runs the built-in core.
        assertTrue(CoreUpdatePlan.next(Record(200, 0, Phase.GOOD), 200, lastStartCrashed = true).use)
    }

    @Test fun anUpdateThatNeverRanIsSkippedOnceAndTheSecondTimeForGood() {
        val skipped = CoreUpdatePlan.next(Record(200, 0, Phase.TRYING), 200, lastStartCrashed = false)
        assertFalse(skipped.use)
        assertFalse(skipped.drop)
        assertNotNull(skipped.why)
        val again = CoreUpdatePlan.next(skipped.record, 200, lastStartCrashed = false)
        assertTrue(again.use)
        val off = CoreUpdatePlan.next(again.record, 200, lastStartCrashed = false)
        assertFalse(off.use)
        assertTrue(off.drop)
    }

    @Test fun closingDiscordEarlyIsNoFailureButACrashIs() {
        val closed = CoreUpdatePlan.next(Record(200, 0, Phase.HEARD), 200, lastStartCrashed = false)
        assertTrue(closed.use)
        assertEquals(0, closed.record.failures)
        val crashed = CoreUpdatePlan.next(Record(200, 0, Phase.HEARD), 200, lastStartCrashed = true)
        assertFalse(crashed.use)
        assertEquals(1, crashed.record.failures)
    }

    @Test fun anotherBuildStartsAfresh() {
        val step = CoreUpdatePlan.next(Record(200, 2, Phase.TRYING), 201, lastStartCrashed = true)
        assertTrue(step.use)
        assertEquals(Record(201, 0, Phase.TRYING), step.record)
    }

    @Test fun theNoteSurvivesBeingWrittenAndReadAndABrokenOneIsNone() {
        for (p in Phase.entries) assertEquals(Record(1766650000, 1, p), CoreUpdatePlan.parse(CoreUpdatePlan.format(Record(1766650000, 1, p))))
        for (bad in listOf(null, "", "200", "200 1", "200 1 nope", "x 1 good", "200 -1 good", "200 1 good more")) assertNull(bad, CoreUpdatePlan.parse(bad))
    }

    // --- the signature ---

    @Test fun acceptsAZipSignedWithThePinnedKey() {
        SignedZip.verify(sign(core(200)), pin, setOf("core.json", "assets/fushicho.js"))
    }

    /** What scripts/build-core-update.sh makes, when scripts/test/build-core-update.test.sh left it here (CI, and by hand). */
    @Test fun acceptsWhatThePublishingScriptMakes() {
        val made = System.getenv("FUSHICHO_MADE_UPDATE")?.let(::File)
        org.junit.Assume.assumeTrue(made != null && made.isDirectory)
        val file = File(made, "fushicho-core.zip")
        SignedZip.verify(file, File(made, "pin").readText(), setOf("core.json", "assets/fushicho.js", "assets/fushicho.98.hbc"))
        assertEquals(1766650000L, CoreUpdatePlan.parseInfo(File(made, "fushicho-core.json").readText())!!.build)
        refused("another pin", file)
    }

    private fun refused(what: String, file: File, cert: String = pin) {
        try {
            SignedZip.verify(file, cert, setOf("core.json", "assets/fushicho.js"))
        } catch (e: IOException) {
            assertTrue(e.message, e.message!!.isNotBlank())
            return
        }
        fail("accepted: $what")
    }

    @Test fun refusesEverythingElse() {
        refused("unsigned", core(200, name = "a.zip"))
        refused("another key", sign(core(200, name = "b.zip"), other))
        refused("no pinned key", sign(core(200, name = "c.zip")), "")
        refused("not a zip", File(tmp.root, "d.zip").apply { writeText("<html>") })
        refused("cut short", File(tmp.root, "e.zip").apply { writeBytes(sign(core(200, name = "e0.zip")).readBytes().let { it.copyOf(it.size / 2) }) })
        refused("an entry is missing", sign(zip(File(tmp.root, "f.zip"), "core.json" to info(200))))

        // Changed after signing: every other entry, the manifest and the signature stay as they were.
        val signed = sign(core(200, name = "g0.zip"))
        fun rebuilt(name: String, change: (String, ByteArray) -> ByteArray?, extra: Pair<String, String>? = null): File {
            val out = File(tmp.root, name)
            ZipFile(signed).use { z ->
                ZipOutputStream(out.outputStream()).use { o ->
                    for (e in z.entries()) {
                        val bytes = change(e.name, z.getInputStream(e).readBytes()) ?: continue
                        o.putNextEntry(ZipEntry(e.name)); o.write(bytes); o.closeEntry()
                    }
                    if (extra != null) { o.putNextEntry(ZipEntry(extra.first)); o.write(extra.second.toByteArray()); o.closeEntry() }
                }
            }
            return out
        }
        SignedZip.verify(rebuilt("same.zip", { _, b -> b }), pin, setOf("core.json", "assets/fushicho.js"))
        refused("changed code", rebuilt("h.zip", { n, b -> if (n == "assets/fushicho.js") "evil".toByteArray() else b }))
        refused("an added entry", rebuilt("i.zip", { _, b -> b }, "assets/fushicho.98.hbc" to "evil"))
        refused("the signature is gone", rebuilt("j.zip", { n, b -> if (n.endsWith(".RSA")) null else b }))
        refused("the manifest is gone", rebuilt("k.zip", { n, b -> if (n.endsWith("MANIFEST.MF")) null else b }))
    }

    // --- from the download to the start that uses it ---

    private val served = HashMap<String, ByteArray>()
    private val asked = ArrayList<String>()
    private var clock = 1_000_000L

    private fun updates(builtIn: Long = 100, cert: String = pin, contract: Int = 1) = CoreUpdates(
        File(tmp.root, "home").apply { mkdirs() }, CoreUpdatePlan.Info(builtIn, "0.1.0+b$builtIn", contract, builtIn), cert,
        { name, limit, into ->
            asked += name
            val bytes = served[name] ?: throw IOException("HTTP 404")
            if (bytes.size > limit) throw IOException("too big")
            into.writeBytes(bytes)
        }, { clock },
    )

    private fun publish(build: Long, needsLoader: Int = 1, key: File = ours, hint: String = info(build, needsLoader), js: String = "core $build") {
        served["fushicho-core.json"] = hint.toByteArray()
        served["fushicho-core.zip"] = sign(core(build, js, needsLoader, "pub-$build-${served.size}.zip").also { }, key).readBytes()
    }

    private fun textOf(zip: File?): String? = zip?.let { f -> ZipFile(f).use { z -> z.getInputStream(z.getEntry("assets/fushicho.js")).readBytes().decodeToString() } }

    @Test fun aNewerCoreIsDownloadedAndUsedAtTheNextStart() {
        val u = updates()
        assertNull("nothing downloaded yet", u.choose(false))
        publish(200)
        u.check()
        assertEquals("core 200", textOf(updates().choose(false)))
        @Suppress("UNCHECKED_CAST") val ready = u.state()["ready"] as Map<String, Any?>
        assertEquals("0.1.0+b200", ready["version"])
        assertNull(u.state()["error"])
        // Nothing half-finished is left.
        assertEquals(setOf("core.zip", "checked"), File(tmp.root, "home/update").list()!!.toSet() - "state")
    }

    @Test fun theExtractionThatReadsTheApkReadsAnUpdateToo() {
        publish(200)
        updates().check()
        val apk = zip(File(tmp.root, "loader.apk"), "assets/fushicho.js" to "built in")
        val target = File(tmp.root, "home/fushicho.js")
        val plain = PlainCore(apk, "assets/fushicho.js", target) { null }
        plain.verify()
        assertEquals("built in", target.readText())
        plain.source = updates().choose(false)
        plain.verify()
        assertEquals("core 200", target.readText())
        plain.source = apk
        plain.verify()
        assertEquals("built in", target.readText())
    }

    @Test fun anOldOrEqualCoreIsNotEvenDownloaded() {
        publish(100)
        val u = updates()
        u.check()
        assertEquals(listOf("fushicho-core.json"), asked)
        assertNull(updates().choose(false))
        assertEquals(clock, (u.state()["checkedAt"] as Number).toLong())
    }

    @Test fun aHintThatPromisesMoreThanTheSignedFileHoldsIsNotBelieved() {
        publish(90, hint = info(300))
        val u = updates()
        u.check()
        assertNull(updates().choose(false))
        assertNotNull(u.state()["error"])
    }

    @Test fun aWrongSignatureIsRefusedAndTheEarlierUpdateStays() {
        publish(200)
        updates().check()
        served.clear()
        publish(300, key = other)
        val u = updates()
        u.check()
        assertTrue(u.state()["error"].toString(), "signed" in u.state()["error"].toString())
        assertEquals("core 200", textOf(updates().choose(false)))
    }

    @Test fun anUpdateForANewerAppIsLeftAloneAndSaysSo() {
        publish(200, needsLoader = 2)
        val u = updates()
        u.check()
        assertEquals(listOf("fushicho-core.json"), asked)
        assertEquals(true, u.state()["newApp"])
        assertNull(updates().choose(false))
    }

    @Test fun aNewerAppIsReportedEvenWhenTheCoreIsUpToDate() {
        publish(100, hint = info(100, appBuild = 101))
        val u = updates()
        u.check()
        assertEquals(true, u.state()["newApp"])
        // Also in the next start, before it asks again; and gone once that app is installed.
        assertEquals(true, updates().state()["newApp"])
        assertEquals(false, updates(builtIn = 101).state()["newApp"])
    }

    @Test fun aNewerAppsOwnCoreReplacesAnOlderDownload() {
        publish(200)
        updates().check()
        val u = updates(builtIn = 250)
        assertNull(u.choose(false))
        assertFalse(File(tmp.root, "home/update/core.zip").exists())
    }

    @Test fun afterTwoStartsThatFailedTheUpdateIsDroppedAndNotLoadedAgain() {
        publish(200)
        updates().check()
        assertNotNull(updates().choose(false))
        val second = updates()
        assertNull("it never answered", second.choose(false))
        assertNotNull(second.state()["note"])
        assertNotNull("one more try", updates().choose(false))
        assertNull(updates().choose(false))
        asked.clear()
        updates().check()
        assertEquals("the same build isn't loaded again", listOf("fushicho-core.json"), asked)
        served.clear()
        publish(201)
        updates().check()
        assertEquals("core 201", textOf(updates().choose(false)))
    }

    @Test fun aStartThatReachedBootOkKeepsTheUpdate() {
        publish(200)
        updates().check()
        val u = updates()
        u.choose(false)
        u.heard()
        u.bootOk()
        repeat(3) { assertNotNull(updates().choose(true)) }
    }

    @Test fun aReloadInTheSameProcessIsNoFailure() {
        publish(200)
        updates().check()
        val u = updates()
        repeat(4) { assertNotNull(u.choose(true)) }
    }

    @Test fun anUpdateDownloadedWhileDiscordRunsIsUsedByAReload() {
        val u = updates()
        assertNull(u.choose(false))
        publish(200)
        u.check()
        assertNotNull(u.choose(false))
        @Suppress("UNCHECKED_CAST") val running = u.state()["running"] as Map<String, Any?>
        assertEquals("update", running["source"])
        assertNull(u.state()["ready"])
    }

    @Test fun aSecondUpdateInTheSameProcessGetsItsOwnVerdict() {
        val u = updates()
        for (build in listOf(200L, 201L)) {
            served.clear()
            publish(build)
            u.check()
            assertNotNull(u.choose(false))
            u.heard()
            u.bootOk()
            assertEquals("$build 0 good", File(tmp.root, "home/update/state").readText())
        }
    }

    @Test fun safeModeRunsTheBuiltInCoreWithoutCountingAgainstTheUpdate() {
        publish(200)
        updates().check()
        val u = updates()
        assertNotNull(u.choose(false))
        u.notUsed("safe mode")
        u.heard()
        u.bootOk()
        @Suppress("UNCHECKED_CAST") val running = u.state()["running"] as Map<String, Any?>
        assertEquals("built-in", running["source"])
        val next = updates()
        assertNotNull(next.choose(false))
    }

    @Test fun goingBackRemovesTheUpdateUntilANewerOneComes() {
        publish(200)
        updates().check()
        val u = updates()
        assertNotNull(u.choose(false))
        u.useBuiltIn()
        assertNull(updates().choose(false))
        updates().check()
        assertNull(updates().choose(false))
        served.clear()
        publish(201)
        updates().check()
        assertNotNull(updates().choose(false))
    }

    @Test fun askingAgainByHandAfterGoingBackLoadsItAgain() {
        publish(200)
        updates().check()
        updates().useBuiltIn()
        updates().check(byHand = true)
        assertNotNull(updates().choose(false))
    }

    @Test fun aBuildWithoutAKeyOrNumberNeverUpdates() {
        publish(200)
        for (u in listOf(updates(cert = ""), updates(builtIn = 0))) {
            u.check(byHand = true)
            assertNull(u.choose(false))
            assertEquals(false, u.state()["supported"])
            assertNotNull(u.state()["note"])
        }
        assertEquals(emptyList<String>(), asked)
    }

    @Test fun asksAtMostOnceInSixHoursAndSoonerAfterAFailure() {
        publish(100)
        assertTrue(updates().due())
        updates().check()
        assertFalse(updates().due())
        clock += CoreUpdatePlan.CHECK_EVERY_MS
        assertTrue(updates().due())
        served.clear()
        updates().check()
        assertTrue("a failed check doesn't count", updates().due())
        // A clock set back must not stop checks for ever.
        publish(100)
        updates().check()
        clock -= 10 * CoreUpdatePlan.CHECK_EVERY_MS
        assertTrue(updates().due())
    }

    @Test fun checksInTheBackgroundOneAtATimeAndTellsWhileItRuns() {
        publish(200)
        val gate = java.util.concurrent.CountDownLatch(1)
        val u = CoreUpdates(File(tmp.root, "home").apply { mkdirs() }, CoreUpdatePlan.Info(100, "0.1.0", 1, 100), pin, { name, _, into ->
            asked += name
            gate.await()
            into.writeBytes(served[name]!!)
        }, { clock })
        val first = u.checkInBackground(byHand = true)!!
        assertEquals(true, u.state()["checking"])
        assertNull("one is running", u.checkInBackground(byHand = true))
        gate.countDown()
        first.join(10_000)
        assertEquals(false, u.state()["checking"])
        assertEquals(listOf("fushicho-core.json", "fushicho-core.zip"), asked)
        assertNotNull(u.choose(false))
    }

    @Test fun aDamagedDownloadIsRemovedInsteadOfStoppingTheStart() {
        val u = updates()
        File(tmp.root, "home/update").mkdirs()
        File(tmp.root, "home/update/core.zip").writeText("half a file")
        assertNull(u.choose(false))
        assertFalse(File(tmp.root, "home/update/core.zip").exists())
    }

    // --- the download itself ---

    @Test fun downloadsWithALimitAndOnlyOverHttps() {
        // Android's test classpath has no com.sun.net.httpserver.
        val server = ServerSocket(0, 8, InetAddress.getLoopbackAddress())
        var agent: String? = null
        thread(isDaemon = true) {
            while (true) {
                val client = try { server.accept() } catch (_: IOException) { break }
                client.use {
                    val head = generateSequence(it.getInputStream().bufferedReader()::readLine).takeWhile(String::isNotEmpty).toList()
                    agent = head.firstOrNull { line -> line.startsWith("User-Agent: ", ignoreCase = true) }?.substringAfter(": ")
                    val answer = when (head.first().split(" ")[1]) {
                        "/ok" -> "200 OK\r\nContent-Length: 5\r\n\r\nhello"
                        "/moved" -> "302 Found\r\nLocation: /ok\r\nContent-Length: 0\r\n\r\n"
                        "/loop" -> "302 Found\r\nLocation: /loop\r\nContent-Length: 0\r\n\r\n"
                        "/big" -> "200 OK\r\n\r\n" + "x".repeat(2000) // without its length
                        else -> "404 Not Found\r\nContent-Length: 0\r\n\r\n"
                    }
                    it.getOutputStream().run { write(("HTTP/1.1 " + answer.replaceFirst("\r\n", "\r\nConnection: close\r\n")).toByteArray()); flush() }
                }
            }
        }
        try {
            val base = "http://127.0.0.1:${server.localPort}"
            val into = File(tmp.root, "dl")
            Http.download("$base/ok", 100, into, plainAllowed = true)
            assertEquals("hello", into.readText())
            assertEquals("Fushicho", agent) // says nothing about the phone or its user
            into.delete()
            Http.download("$base/moved", 100, into, plainAllowed = true)
            assertEquals("hello", into.readText())
            for (bad in listOf("$base/big", "$base/gone", "$base/loop")) {
                into.delete()
                try {
                    Http.download(bad, 1000, into, plainAllowed = true)
                    fail(bad)
                } catch (_: IOException) {
                }
                assertFalse("$bad left a file", into.exists())
            }
            try {
                Http.download("$base/ok", 100, into)
                fail("plain http")
            } catch (e: IOException) {
                assertTrue(e.message, "https" in e.message!!)
            }
        } finally {
            server.close()
        }
    }
}
