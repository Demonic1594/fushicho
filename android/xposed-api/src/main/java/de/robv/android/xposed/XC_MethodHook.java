package de.robv.android.xposed;

import de.robv.android.xposed.callbacks.IXUnhook;
import de.robv.android.xposed.callbacks.XCallback;

import java.lang.reflect.Member;

/**
 * Compile-only stub of the Xposed API 82 class of the same name. Only the members used by
 * the loader are declared; descriptors match rovo89/XposedBridge and LSPosed.
 */
public abstract class XC_MethodHook extends XCallback {
    public XC_MethodHook() {
        super();
    }

    public XC_MethodHook(int priority) {
        super(priority);
    }

    protected void beforeHookedMethod(MethodHookParam param) throws Throwable {}

    protected void afterHookedMethod(MethodHookParam param) throws Throwable {}

    public static final class MethodHookParam extends XCallback.Param {
        /* package */ MethodHookParam() {
            throw new RuntimeException("Stub!");
        }

        public Member method;
        public Object thisObject;
        public Object[] args;

        public Object getResult() {
            throw new RuntimeException("Stub!");
        }

        /** Setting a result in a before hook skips the original method. */
        public void setResult(Object result) {
            throw new RuntimeException("Stub!");
        }

        public Throwable getThrowable() {
            throw new RuntimeException("Stub!");
        }

        public boolean hasThrowable() {
            throw new RuntimeException("Stub!");
        }

        public void setThrowable(Throwable throwable) {
            throw new RuntimeException("Stub!");
        }

        public Object getResultOrThrowable() throws Throwable {
            throw new RuntimeException("Stub!");
        }
    }

    public class Unhook implements IXUnhook<XC_MethodHook> {
        /* package */ Unhook() {
            throw new RuntimeException("Stub!");
        }

        public Member getHookedMethod() {
            throw new RuntimeException("Stub!");
        }

        @Override
        public XC_MethodHook getCallback() {
            throw new RuntimeException("Stub!");
        }

        @Override
        public void unhook() {
            throw new RuntimeException("Stub!");
        }
    }
}
