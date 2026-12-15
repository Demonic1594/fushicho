package dev.fushicho.loader.logic

/** Request/response shapes of the bridge (docs/architecture.md section 4). */
object BridgeProtocol {
    const val KEY = "fushicho"

    sealed class Parsed {
        /** The map has no `fushicho` key: let React Native handle it. */
        object NotOurs : Parsed()

        class Malformed(val message: String) : Parsed()

        class Call(val method: String, val args: List<Any?>) : Parsed()
    }

    fun parse(request: Map<String, Any?>?): Parsed {
        if (request == null || !request.containsKey(KEY)) return Parsed.NotOurs
        val call = request[KEY] as? Map<*, *> ?: return Parsed.Malformed("'$KEY' must be an object")
        val method = call["method"] as? String ?: return Parsed.Malformed("'method' must be a string")
        if (method.isEmpty()) return Parsed.Malformed("'method' must not be empty")
        val args = when (val raw = call["args"]) {
            null -> emptyList()
            is List<*> -> raw.toList()
            else -> return Parsed.Malformed("'args' must be an array")
        }
        return Parsed.Call(method, args)
    }

    fun result(value: Any?): Map<String, Any?> = linkedMapOf("result" to value)

    fun error(message: String): Map<String, Any?> = linkedMapOf("error" to message)

    /** A readable message for any failure, without stack traces (reflection wrappers are unwrapped). */
    fun describe(t: Throwable): String {
        var e = t
        while ((e is java.lang.reflect.InvocationTargetException || e is java.lang.reflect.UndeclaredThrowableException) &&
            e.cause != null
        ) {
            e = e.cause!!
        }
        return e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName
    }
}
