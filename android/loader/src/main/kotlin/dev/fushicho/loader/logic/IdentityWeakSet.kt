package dev.fushicho.loader.logic

import java.lang.ref.WeakReference

/**
 * A set compared by identity (`===`) that does not keep its items alive. Used to remember
 * which React instances already got the scripts, without leaking a reloaded instance.
 */
class IdentityWeakSet<T : Any> {
    private val refs = ArrayList<WeakReference<T>>()

    /** Adds [item]; returns false if it was already present. */
    @Synchronized
    fun add(item: T): Boolean {
        purge()
        if (refs.any { it.get() === item }) return false
        refs += WeakReference(item)
        return true
    }

    @Synchronized
    operator fun contains(item: T): Boolean = refs.any { it.get() === item }

    @Synchronized
    fun size(): Int {
        purge()
        return refs.size
    }

    private fun purge() {
        refs.removeAll { it.get() == null }
    }
}
