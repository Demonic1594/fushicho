package de.robv.android.xposed.callbacks;

/** Compile-only stub of the Xposed API 82 interface of the same name. */
public interface IXUnhook<T> {
    T getCallback();

    void unhook();
}
