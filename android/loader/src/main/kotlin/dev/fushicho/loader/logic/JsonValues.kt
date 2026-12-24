package dev.fushicho.loader.logic

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

/**
 * Conversions between org.json and "plain" values: `null`, [Boolean], [Int], [Double], [String],
 * [List] and [Map] with String keys. Plain values are what crosses the bridge
 * (React Native's `ReadableMap.toHashMap()` produces them, and `Arguments.makeNativeMap` accepts them).
 */
object JsonValues {
    const val MAX_DEPTH = 64

    class InvalidValueException(message: String) : IllegalArgumentException(message)

    /**
     * Normalizes any value into plain form. Numbers become Int when they are integral and fit,
     * otherwise Double; non-finite numbers become null (JSON can't hold them).
     */
    fun toPlain(value: Any?): Any? = toPlain(value, 0)

    private fun toPlain(value: Any?, depth: Int): Any? {
        if (depth > MAX_DEPTH) throw InvalidValueException("value is nested too deeply")
        return when (value) {
            null -> null
            JSONObject.NULL -> null
            is String, is Boolean -> value
            is Char -> value.toString()
            is Number -> normalizeNumber(value)
            is JSONObject -> {
                val out = LinkedHashMap<String, Any?>()
                val keys = value.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    out[key] = toPlain(value.opt(key), depth + 1)
                }
                out
            }
            is JSONArray -> {
                val out = ArrayList<Any?>(value.length())
                for (i in 0 until value.length()) out += toPlain(value.opt(i), depth + 1)
                out
            }
            is Map<*, *> -> {
                val out = LinkedHashMap<String, Any?>()
                for ((k, v) in value) {
                    if (k !is String) throw InvalidValueException("object keys must be strings")
                    out[k] = toPlain(v, depth + 1)
                }
                out
            }
            is Iterable<*> -> value.mapTo(ArrayList()) { toPlain(it, depth + 1) }
            is Array<*> -> value.mapTo(ArrayList()) { toPlain(it, depth + 1) }
            else -> throw InvalidValueException("unsupported value type: ${value.javaClass.name}")
        }
    }

    fun normalizeNumber(n: Number): Any? = when (n) {
        is Int -> n
        is Short, is Byte -> n.toInt()
        is Long -> if (n >= Int.MIN_VALUE && n <= Int.MAX_VALUE) n.toInt() else n.toDouble()
        else -> {
            val d = n.toDouble()
            when {
                d.isNaN() || d.isInfinite() -> null
                // Keep -0.0 as a Double so its sign survives.
                d == Math.rint(d) && d >= Int.MIN_VALUE && d <= Int.MAX_VALUE &&
                    !(d == 0.0 && 1.0 / d < 0) -> d.toInt()
                else -> d
            }
        }
    }

    /** Plain value to an org.json value (JSONObject/JSONArray/primitive/JSONObject.NULL). */
    fun fromPlain(value: Any?): Any = fromPlain(toPlain(value), 0)

    private fun fromPlain(value: Any?, depth: Int): Any {
        if (depth > MAX_DEPTH) throw InvalidValueException("value is nested too deeply")
        return when (value) {
            null -> JSONObject.NULL
            is String, is Boolean, is Int, is Double -> value
            is Map<*, *> -> {
                val obj = JSONObject()
                for ((k, v) in value) obj.put(k as String, fromPlain(v, depth + 1))
                obj
            }
            is List<*> -> {
                val arr = JSONArray()
                for (v in value) arr.put(fromPlain(v, depth + 1))
                arr
            }
            else -> throw InvalidValueException("unsupported value type: ${value.javaClass.name}")
        }
    }

    /**
     * Serializes a plain map as a JSON object text.
     * @param wrapped how many levels [map] adds around values that are within [MAX_DEPTH] themselves.
     */
    fun stringify(map: Map<String, Any?>, indent: Int = 0, wrapped: Int = 0): String {
        val obj = fromPlain(toPlain(map, -wrapped), -wrapped) as JSONObject
        return if (indent > 0) obj.toString(indent) else obj.toString()
    }

    /**
     * Parses a JSON object text strictly enough to detect corruption: the top level must be an
     * object and nothing but whitespace may follow it. Returns a plain map.
     */
    fun parseObject(text: String): Map<String, Any?> {
        val tokener = JSONTokener(text)
        val value = try {
            tokener.nextValue()
        } catch (e: JSONException) {
            throw InvalidValueException("invalid JSON: ${e.message}")
        }
        if (value !is JSONObject) throw InvalidValueException("top level is not a JSON object")
        if (tokener.nextClean() != '\u0000') throw InvalidValueException("unexpected text after the JSON object")
        @Suppress("UNCHECKED_CAST")
        return toPlain(value) as Map<String, Any?>
    }
}
