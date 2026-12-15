package dev.fushicho.loader.bridge

import dev.fushicho.loader.Hooks
import dev.fushicho.loader.logic.Logger

/**
 * Installs the JS -> loader bridge by hooking
 * `com.facebook.react.modules.blob.FileReaderModule.readAsDataURL(ReadableMap, Promise)`.
 * Maps with a `fushicho` key are handled by [BridgeInvoker] and never reach React Native;
 * everything else goes to the original method untouched.
 */
object NativeBridge {
    private const val FILE_READER = "com.facebook.react.modules.blob.FileReaderModule"
    private const val READABLE_MAP = "com.facebook.react.bridge.ReadableMap"
    private const val PROMISE = "com.facebook.react.bridge.Promise"
    private const val ARGUMENTS = "com.facebook.react.bridge.Arguments"

    fun install(classLoader: ClassLoader, methods: BridgeMethods): Boolean {
        val module = Hooks.findClass(FILE_READER, classLoader)
        val readableMap = Hooks.findClass(READABLE_MAP, classLoader)
        val promise = Hooks.findClass(PROMISE, classLoader)
        val arguments = Hooks.findClass(ARGUMENTS, classLoader)
        if (module == null || readableMap == null || promise == null || arguments == null) {
            Logger.e("Bridge not installed: React Native classes are missing")
            return false
        }
        val invoker = try {
            BridgeInvoker(readableMap, promise, arguments, methods)
        } catch (t: Throwable) {
            Logger.e("Bridge not installed: React Native API mismatch", t)
            return false
        }
        val target = Hooks.findMethod(module, "readAsDataURL", readableMap, promise) ?: run {
            Logger.e("Bridge not installed: FileReaderModule.readAsDataURL(ReadableMap, Promise) not found")
            return false
        }
        return Hooks.before(target, "FileReaderModule.readAsDataURL") { param ->
            val args = param.args
            // Mark the call as answered before handling it, so a failure inside never falls
            // through to React Native with our request map.
            val ours = invoker.isOurs(args.getOrNull(0))
            if (ours) {
                param.result = null
                invoker.handle(args.getOrNull(0), args.getOrNull(1))
            }
        }
    }
}
