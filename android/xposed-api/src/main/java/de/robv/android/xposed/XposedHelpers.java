package de.robv.android.xposed;

/** Compile-only stub of the Xposed API 82 class of the same name (members used by the loader). */
public final class XposedHelpers {
    private XposedHelpers() {}

    /** Returns the class, or null if it can't be found. Never throws for a missing class. */
    public static Class<?> findClassIfExists(String className, ClassLoader classLoader) {
        throw new RuntimeException("Stub!");
    }
}
