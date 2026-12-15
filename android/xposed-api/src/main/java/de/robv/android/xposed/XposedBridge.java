package de.robv.android.xposed;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Member;
import java.util.Set;

/** Compile-only stub of the Xposed API 82 class of the same name (members used by the loader). */
public final class XposedBridge {
    private XposedBridge() {}

    /** Writes to the Xposed log (and logcat). */
    public synchronized static void log(String text) {
        throw new RuntimeException("Stub!");
    }

    /** Writes a stack trace to the Xposed log (and logcat). */
    public synchronized static void log(Throwable t) {
        throw new RuntimeException("Stub!");
    }

    public static XC_MethodHook.Unhook hookMethod(Member hookMethod, XC_MethodHook callback) {
        throw new RuntimeException("Stub!");
    }

    public static Set<XC_MethodHook.Unhook> hookAllMethods(Class<?> hookClass, String methodName, XC_MethodHook callback) {
        throw new RuntimeException("Stub!");
    }

    /**
     * Calls the original (unhooked) method. rovo89 declares the checked exceptions below, LSPosed
     * declares {@code throws Throwable}; checked exceptions are not part of the JVM descriptor.
     */
    public static Object invokeOriginalMethod(Member method, Object thisObject, Object[] args)
            throws NullPointerException, IllegalAccessException, IllegalArgumentException, InvocationTargetException {
        throw new RuntimeException("Stub!");
    }
}
