package dev.fushicho.loader

import dev.fushicho.loader.logic.JsonValues
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class JsonValuesTest {
    @Test fun numbersAreNormalized() {
        assertEquals(5, JsonValues.toPlain(5.0)) // React Native sends every number as a Double
        assertEquals(5, JsonValues.toPlain(5L))
        assertEquals(1.5, JsonValues.toPlain(1.5))
        assertEquals(3_000_000_000.0, JsonValues.toPlain(3_000_000_000L))
        assertEquals(-0.0, JsonValues.toPlain(-0.0) as Double, 0.0)
        assertTrue(1.0 / (JsonValues.toPlain(-0.0) as Double) < 0)
        assertNull(JsonValues.toPlain(Double.NaN))
        assertNull(JsonValues.toPlain(Double.POSITIVE_INFINITY))
        assertEquals(7, JsonValues.toPlain(7.toShort()))
        assertEquals(2.5, JsonValues.toPlain(java.math.BigDecimal("2.5")))
    }

    @Test fun orgJsonToPlainAndBack() {
        val obj = JSONObject("""{"a":1,"b":[true,null,"x",{"c":2.5}],"d":{}}""")
        val plain = JsonValues.toPlain(obj)
        assertEquals(mapOf("a" to 1, "b" to listOf(true, null, "x", mapOf("c" to 2.5)), "d" to emptyMap<String, Any?>()), plain)
        val back = JsonValues.fromPlain(plain) as JSONObject
        assertEquals(plain, JsonValues.toPlain(back))
    }

    @Test fun rejectsUnsupportedValues() {
        assertThrows(JsonValues.InvalidValueException::class.java) { JsonValues.toPlain(Any()) }
        assertThrows(JsonValues.InvalidValueException::class.java) { JsonValues.toPlain(mapOf(1 to "x")) }
    }

    @Test fun depthIsLimited() {
        var deep: Any? = "leaf"
        repeat(JsonValues.MAX_DEPTH + 5) { deep = listOf(deep) }
        assertThrows(JsonValues.InvalidValueException::class.java) { JsonValues.toPlain(deep) }
        var ok: Any? = "leaf"
        repeat(JsonValues.MAX_DEPTH - 1) { ok = mapOf("k" to ok) }
        JsonValues.toPlain(ok)
    }

    @Test fun parseObjectAcceptsObjectsOnly() {
        assertEquals(mapOf("x" to 1), JsonValues.parseObject("""  {"x": 1}  """))
        for (bad in listOf("[]", "null", "5", "\"s\"", "{", "{\"a\":}", "{\"a\":1} trailing", "{\"a\":1}{}")) {
            assertThrows(bad, JsonValues.InvalidValueException::class.java) { JsonValues.parseObject(bad) }
        }
    }

    @Test fun parseObjectHandlesUnicodeAndEscapes() {
        val parsed = JsonValues.parseObject("""{"name":"插件","emoji":"🔥","quote":"a\"b"}""")
        assertEquals("插件", parsed["name"])
        assertEquals("🔥", parsed["emoji"])
        assertEquals("a\"b", parsed["quote"])
    }

    @Test fun hugeNumbersNeverCrash() {
        // Android's org.json rejects 1e400 while parsing (the config is then treated as corrupted);
        // other implementations parse it, and it becomes null. Either way nothing else is thrown.
        val parsed = try {
            JsonValues.parseObject("""{"big":1e400}""")
        } catch (e: JsonValues.InvalidValueException) {
            return
        }
        assertTrue(parsed.containsKey("big"))
        assertNull(parsed["big"])
        JsonValues.stringify(parsed)
    }

    @Test fun stringifyRoundTrips() {
        val map = linkedMapOf<String, Any?>("s" to "x y", "n" to null, "l" to listOf(1, 2), "m" to mapOf("t" to true))
        assertEquals(map, JsonValues.parseObject(JsonValues.stringify(map)))
        assertEquals(map, JsonValues.parseObject(JsonValues.stringify(map, indent = 2)))
        assertTrue(JsonValues.fromPlain(listOf(1)) is JSONArray)
    }
}
