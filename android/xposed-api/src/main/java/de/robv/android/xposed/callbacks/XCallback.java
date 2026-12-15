package de.robv.android.xposed.callbacks;

/**
 * Compile-only stub of the Xposed API 82 class of the same name. The {@code callbacks} field of
 * {@link Param} is left out on purpose: its type differs between rovo89 (Object[]) and LSPosed
 * (XCallback[]), and the loader never reads it.
 */
public abstract class XCallback implements Comparable<XCallback> {
    public final int priority;

    public XCallback() {
        this.priority = PRIORITY_DEFAULT;
    }

    public XCallback(int priority) {
        this.priority = priority;
    }

    public static abstract class Param {
        protected Param() {
            throw new RuntimeException("Stub!");
        }
    }

    @Override
    public int compareTo(XCallback other) {
        throw new RuntimeException("Stub!");
    }

    public static final int PRIORITY_DEFAULT = 50;
    public static final int PRIORITY_LOWEST = -10000;
    public static final int PRIORITY_HIGHEST = 10000;
}
