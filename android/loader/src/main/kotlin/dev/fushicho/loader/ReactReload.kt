package dev.fushicho.loader

import android.os.Handler
import android.os.Looper
import dev.fushicho.loader.logic.Logger
import java.lang.ref.WeakReference
import java.lang.reflect.Method
import java.lang.reflect.Modifier
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * "Reload": React Native runs Discord's JavaScript again in this process (bridge `app.reload`).
 * The script injector's hooks see the new React instance load the bundle and inject Fushicho
 * again, so Discord stays open and comes back with plugins applied. Used when Discord's own
 * BundleUpdaterManager.reload isn't there (the core tries that first).
 *
 * Bridgeless React Native: `ReactHost.reload(String)` on the app's ReactHost, found through
 * `Application.getReactHost()` or, failing that, from the React instance the injector saw last.
 * Older React Native: `ReactInstanceManager.recreateReactContextInBackground()`.
 */
object ReactReload {
    private const val WAIT_MS = 3000L

    @Volatile
    private var lastInstance: WeakReference<Any>? = null

    /** Called by the script injector for each React instance that loads Discord's bundle. */
    fun remember(instance: Any) {
        lastInstance = WeakReference(instance)
    }

    /** Starts the reload; returns how it was done. Throws when React Native's reload wasn't found. */
    fun reload(): String {
        val app = DiscordInfo.application() ?: throw IllegalStateException("no application context yet")
        val tried = mutableListOf<String>()
        val host = call(app, "getReactHost")
        if (host != null) {
            reloadMethod(host)?.let { return run("ReactHost.reload via Application.getReactHost (${host.javaClass.name})") { it.invoke(host, REASON) } }
            tried += "Application.getReactHost() gave ${host.javaClass.name} without reload(String)"
        } else {
            tried += "Application.getReactHost() missing or null"
        }
        val instance = lastInstance?.get()
        if (instance != null) {
            val found = hostNear(instance)
            if (found != null) return run("ReactHost.reload via the React instance's ${found.first.javaClass.name}") { found.second.invoke(found.first, REASON) }
            tried += "no ReactHost in the fields of ${instance.javaClass.name}"
        } else {
            tried += "no React instance seen yet"
        }
        val manager = call(app, "getReactNativeHost")?.let { call(it, "getReactInstanceManager") }
        val recreate = manager?.let { publicMethod(it.javaClass, "recreateReactContextInBackground") }
        if (manager != null && recreate != null) {
            return run("ReactInstanceManager.recreateReactContextInBackground") { recreate.invoke(manager) }
        }
        tried += "no ReactInstanceManager"
        Logger.w("Reload: React Native's reload was not found (${tried.joinToString("; ")})")
        throw IllegalStateException("React Native's reload was not found in this Discord version")
    }

    private const val REASON = "Fushicho: reload"

    /** Runs [action] on the main thread and waits briefly for it, so a failure reaches the caller. */
    private fun run(how: String, action: () -> Unit): String {
        Logger.i("Reload: using $how")
        val error = AtomicReference<Throwable?>(null)
        val latch = CountDownLatch(1)
        val task = Runnable {
            try {
                action()
            } catch (t: Throwable) {
                error.set((t as? java.lang.reflect.InvocationTargetException)?.targetException ?: t)
            }
            latch.countDown()
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            task.run()
        } else {
            Handler(Looper.getMainLooper()).post(task)
            if (!latch.await(WAIT_MS, TimeUnit.MILLISECONDS)) {
                Logger.w("Reload: the main thread is busy; the reload starts when it is free")
                return how
            }
        }
        error.get()?.let {
            Logger.e("Reload: $how failed", it)
            throw IllegalStateException("reloading failed: ${it.javaClass.simpleName}: ${it.message}")
        }
        Logger.i("Reload: started; Discord's JavaScript loads again and Fushicho is injected into it")
        return how
    }

    private fun call(target: Any, name: String): Any? = try {
        publicMethod(target.javaClass, name)?.invoke(target)
    } catch (t: Throwable) {
        Logger.w("Reload: ${target.javaClass.name}.$name() failed", t)
        null
    }

    private fun publicMethod(cls: Class<*>, name: String, vararg params: Class<*>): Method? = try {
        cls.getMethod(name, *params)
    } catch (_: NoSuchMethodException) {
        null
    } catch (t: Throwable) {
        Logger.w("Reload: looking up ${cls.name}.$name failed", t)
        null
    }

    private fun reloadMethod(host: Any): Method? = publicMethod(host.javaClass, "reload", String::class.java)

    private fun looksLikeHost(cls: Class<*>): Boolean {
        var c: Class<*>? = cls
        while (c != null && c != Any::class.java) {
            if (c.name.contains("ReactHost")) return true
            if (c.interfaces.any { it.name.contains("ReactHost") }) return true
            c = c.superclass
        }
        return false
    }

    /** A ReactHost (with reload(String)) in the fields of [root] or of the objects they hold, two levels deep. */
    private fun hostNear(root: Any): Pair<Any, Method>? {
        var level = listOf(root)
        val seen = java.util.IdentityHashMap<Any, Boolean>()
        repeat(3) {
            val next = mutableListOf<Any>()
            for (obj in level) {
                if (seen.put(obj, true) != null) continue
                if (obj !== root && looksLikeHost(obj.javaClass)) {
                    reloadMethod(obj)?.let { return obj to it }
                }
                var c: Class<*>? = obj.javaClass
                while (c != null && c != Any::class.java) {
                    if (c.name.startsWith("java.") || c.name.startsWith("android.")) break
                    for (field in Hooks.declaredFields(c)) {
                        if (Modifier.isStatic(field.modifiers) || field.type.isPrimitive) continue
                        val value = try {
                            field.isAccessible = true
                            field.get(obj)
                        } catch (_: Throwable) {
                            null
                        } ?: continue
                        next += value
                    }
                    c = c.superclass
                }
            }
            level = next
        }
        return null
    }
}
