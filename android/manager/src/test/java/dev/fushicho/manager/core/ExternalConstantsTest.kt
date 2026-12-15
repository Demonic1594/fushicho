// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import android.content.pm.PackageInstaller
import org.junit.Assert.assertEquals
import org.junit.Test
import org.lsposed.lspatch.share.Constants

/**
 * Our copies of outside constants must match the originals. Both sources are compile-time
 * constants, so the compiler inlines them and no Android or LSPatch class is loaded at runtime.
 */
class ExternalConstantsTest {
    @Test fun packageInstallerStatusCodes() {
        assertEquals(PackageInstaller.STATUS_PENDING_USER_ACTION, InstallStatus.PENDING_USER_ACTION)
        assertEquals(PackageInstaller.STATUS_SUCCESS, InstallStatus.SUCCESS)
        assertEquals(PackageInstaller.STATUS_FAILURE, InstallStatus.FAILURE)
        assertEquals(PackageInstaller.STATUS_FAILURE_BLOCKED, InstallStatus.FAILURE_BLOCKED)
        assertEquals(PackageInstaller.STATUS_FAILURE_ABORTED, InstallStatus.FAILURE_ABORTED)
        assertEquals(PackageInstaller.STATUS_FAILURE_INVALID, InstallStatus.FAILURE_INVALID)
        assertEquals(PackageInstaller.STATUS_FAILURE_CONFLICT, InstallStatus.FAILURE_CONFLICT)
        assertEquals(PackageInstaller.STATUS_FAILURE_STORAGE, InstallStatus.FAILURE_STORAGE)
        assertEquals(PackageInstaller.STATUS_FAILURE_INCOMPATIBLE, InstallStatus.FAILURE_INCOMPATIBLE)
        assertEquals(PackageInstaller.STATUS_FAILURE_TIMEOUT, InstallStatus.FAILURE_TIMEOUT)
    }

    @Test fun lspatchLayout() {
        assertEquals(Constants.ORIGINAL_APK_ASSET_PATH, LSPatchLayout.ORIGINAL_APK)
        assertEquals(Constants.EMBEDDED_MODULES_ASSET_PATH, LSPatchLayout.MODULES_DIR)
        assertEquals(Constants.SIGBYPASS_LV_PM_OPENAT, LSPatchLayout.DEFAULT_SIG_BYPASS)
    }
}
