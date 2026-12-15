package dev.fushicho.loader.logic

/**
 * Decides whether scripts must be injected for a script-loading call: once per React instance.
 *
 * React Native's bridgeless bundle-loader delegate is an anonymous class created per
 * `loadJSBundle` call, so the key is its enclosing instance (`this$0`, the ReactInstance) when it
 * has one, otherwise the object itself (e.g. CatalystInstanceImpl).
 */
class InjectionTracker {
    private val injected = IdentityWeakSet<Any>()

    /** Returns true the first time it sees the React instance behind [loader]. */
    fun claim(loader: Any): Boolean = injected.add(instanceKey(loader))

    companion object {
        fun instanceKey(loader: Any): Any {
            var cls: Class<*>? = loader.javaClass
            while (cls != null && cls != Any::class.java) {
                try {
                    val field = cls.getDeclaredField("this\$0")
                    field.isAccessible = true
                    return field.get(loader) ?: loader
                } catch (_: NoSuchFieldException) {
                    cls = cls.superclass
                } catch (_: Throwable) {
                    return loader
                }
            }
            return loader
        }
    }
}
