package de.robv.android.xposed;

/** Compile-only stub of the Xposed API 82 interface of the same name. */
public interface IXposedHookZygoteInit extends IXposedMod {
    void initZygote(StartupParam startupParam) throws Throwable;

    final class StartupParam {
        /* package */ StartupParam() {}

        /** Path of the module's APK. */
        public String modulePath;

        /** True if this is the zygote that also starts system_server. */
        public boolean startsSystemServer;
    }
}
