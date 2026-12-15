package dev.fushicho.loader

import dev.fushicho.loader.logic.SafePath
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class SafePathTest {
    private fun ok(input: String, expected: String, allowRoot: Boolean = false) =
        assertEquals(expected, SafePath.normalize(input, allowRoot))

    private fun bad(input: Any?, allowRoot: Boolean = false) {
        assertThrows(SafePath.InvalidPathException::class.java) { SafePath.normalize(input, allowRoot) }
    }

    @Test fun plainPaths() {
        ok("config.json", "config.json")
        ok("plugins/hello.js", "plugins/hello.js")
        ok("a/b/c/d.txt", "a/b/c/d.txt")
    }

    @Test fun redundantSegmentsAreDropped() {
        ok("./a", "a")
        ok("a//b", "a/b")
        ok("a/./b/", "a/b")
        ok("plugins/", "plugins")
    }

    @Test fun traversalIsRejected() {
        bad("../x")
        bad("..")
        bad("a/../../b")
        bad("a/..")
        bad("a/../b") // even when it would stay inside home
        bad("./../x")
        bad("plugins/../../../data/data/com.discord/shared_prefs/x.xml")
    }

    @Test fun absolutePathsAreRejected() {
        bad("/etc")
        bad("/etc/passwd")
        bad("/")
        bad("//x")
    }

    @Test fun separatorsAndControlCharactersAreRejected() {
        bad("..\\x")
        bad("a\\b")
        bad("a\u0000b")
        bad("a\nb")
        bad("a\u007fb")
    }

    @Test fun emptyIsOnlyAllowedAsRoot() {
        bad("")
        bad(".")
        bad("./")
        ok("", "", allowRoot = true)
        ok(".", "", allowRoot = true)
        ok("./", "", allowRoot = true)
    }

    @Test fun nonStringsAreRejected() {
        bad(null)
        bad(42)
        bad(listOf("a"))
    }

    @Test fun unicodeNamesAreAllowed() {
        ok("plugins/插件.js", "plugins/插件.js")
        ok("thème/çà.json", "thème/çà.json")
        ok("emoji/🔥.txt", "emoji/🔥.txt")
        // Look-alike dots are ordinary characters on Linux, not traversal.
        ok("．．/x", "．．/x")
    }

    @Test fun dotNamesThatAreNotTraversalAreAllowed() {
        ok("...", "...")
        ok("..a", "..a")
        ok("a..", "a..")
        ok(".hidden", ".hidden")
    }

    @Test fun lengthLimits() {
        ok("a".repeat(255), "a".repeat(255))
        bad("a".repeat(256))
        // 86 three-byte characters = 258 UTF-8 bytes in one segment.
        bad("界".repeat(86))
        bad("a/".repeat(600))
    }
}
