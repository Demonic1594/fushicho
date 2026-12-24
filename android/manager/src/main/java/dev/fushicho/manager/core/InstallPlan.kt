// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** What the manager knows about the Discord app on the phone. */
data class InstalledDiscord(
    val packageName: String,
    val versionName: String?,
    val versionCode: Long,
    /** LSPatch output (has the original APK inside / `lspatch` manifest meta-data). */
    val isLSPatched: Boolean,
    /** Version of the embedded Fushicho loader, null if it isn't embedded. */
    val embeddedLoaderVersion: String?,
    /** Lower-case hex SHA-256 of every signing certificate Android reports (current and past). */
    val signerSha256: Set<String>,
    /**
     * For a separate copy ("install beside the official Discord"): the Discord package it was made
     * from, read from the meta-data the manager adds ([ManifestRewriter.ORIGINAL_PACKAGE_META]).
     * Null for Discord's own packages.
     */
    val originalPackage: String? = null,
    /** It came with the phone: uninstalling only removes its updates and data, never the app itself. */
    val partOfSystem: Boolean = false,
    /** Tells the embedded loader's file apart from other builds ([ApkZip.entryId]), null if unknown. */
    val embeddedLoaderId: String? = null,
) {
    /** The embedded loader, null if there is none. */
    val embeddedLoader: LoaderBuild? get() = embeddedLoaderVersion?.let { LoaderBuild(it, embeddedLoaderId) }
}

enum class DiscordState {
    /** No Discord package is installed. */
    NOT_INSTALLED,

    /** The official app (or any app not patched by LSPatch). */
    OFFICIAL,

    /** Patched with Fushicho and signed with this manager's key: can be updated in place. */
    FUSHICHO_OURS,

    /** Patched with Fushicho but signed with another key (e.g. the manager was reinstalled). */
    FUSHICHO_OTHER_KEY,

    /** Patched by LSPatch without Fushicho (another mod). */
    OTHER_PATCH,
}

data class InstallPlan(
    val state: DiscordState,
    /** Android only replaces an app with one signed by the same key, so a different signer must go first. */
    val needsUninstall: Boolean,
    /** Input for a re-patch: the originals stored inside the installed APKs. */
    val repatchFromInstalled: Boolean,
)

object InstallPlans {

    fun state(installed: InstalledDiscord?, ourSignerSha256: String?): DiscordState {
        if (installed == null) return DiscordState.NOT_INSTALLED
        if (!installed.isLSPatched) return DiscordState.OFFICIAL
        if (installed.embeddedLoaderVersion == null) return DiscordState.OTHER_PATCH
        val ours = ourSignerSha256 != null && installed.signerSha256.any { it.equals(ourSignerSha256, true) }
        return if (ours) DiscordState.FUSHICHO_OURS else DiscordState.FUSHICHO_OTHER_KEY
    }

    /**
     * Plans "install from the Discord on this phone". [ourSignerSha256] is null if the manager has
     * no key yet (it is created on first patch, so nothing installed can be signed with it).
     */
    fun forInstalledSource(installed: InstalledDiscord?, ourSignerSha256: String?): Planned<InstallPlan> {
        val state = state(installed, ourSignerSha256)
        return when (state) {
            DiscordState.NOT_INSTALLED -> Planned.Error(
                "Discord isn't installed. Install it from the Play Store first, or choose \"Use APK files\"."
            )
            DiscordState.OFFICIAL -> if (installed!!.partOfSystem) Planned.Error(PART_OF_SYSTEM)
            else Planned.Ok(InstallPlan(state, needsUninstall = true, repatchFromInstalled = false))
            DiscordState.FUSHICHO_OURS -> Planned.Ok(InstallPlan(state, needsUninstall = false, repatchFromInstalled = true))
            DiscordState.FUSHICHO_OTHER_KEY,
            DiscordState.OTHER_PATCH -> Planned.Ok(InstallPlan(state, needsUninstall = true, repatchFromInstalled = true))
        }
    }

    private const val PART_OF_SYSTEM = "This Discord came with the phone, so it can't be uninstalled, and Android doesn't " +
        "replace it with the patched one. Choose \"Beside the official Discord\" in the patch options instead. Nothing was changed."

    /**
     * A message when [plan] has to uninstall [installed] but can't: a Discord that came with the
     * phone comes back in its first version, with its data gone and still signed by Discord.
     */
    fun systemAppProblem(installed: InstalledDiscord?, plan: InstallPlan): String? =
        if (installed != null && installed.partOfSystem && plan.needsUninstall) PART_OF_SYSTEM else null

    /** Plans "install from APK files": only the installed app's signer matters. */
    fun forFileSource(installed: InstalledDiscord?, ourSignerSha256: String?): InstallPlan {
        val state = state(installed, ourSignerSha256)
        val needsUninstall = state != DiscordState.NOT_INSTALLED && state != DiscordState.FUSHICHO_OURS
        return InstallPlan(state, needsUninstall, repatchFromInstalled = false)
    }

    /**
     * Plans "install beside the official Discord" from the apps on the phone. The source is the
     * newer of the official Discord ([official], any of Discord's packages, patched or not) and the
     * separate copy ([copy], whose originals are stored inside it); on a tie the official app wins.
     * The target is always the separate copy: the official app is never uninstalled. The copy is
     * updated in place when it is ours, and has to be uninstalled first when it is signed with
     * another key. [InstallPlan.state] is the state of the source; [SeparatePlan.target] says what
     * happens to the copy.
     */
    fun forSeparateFromInstalled(
        official: InstalledDiscord?,
        copy: InstalledDiscord?,
        ourSignerSha256: String?,
    ): Planned<SeparatePlan> {
        val target = forSeparateTarget(copy, ourSignerSha256)
        val useCopy = copy != null && copy.isLSPatched && (official == null || copy.versionCode > official.versionCode)
        val source = when {
            useCopy -> copy!!
            official != null -> official
            else -> return Planned.Error(
                "Discord isn't installed. Install it from the Play Store first, or choose \"Use APK files\"."
            )
        }
        val state = state(source, ourSignerSha256)
        return Planned.Ok(SeparatePlan(source, useCopy, InstallPlan(state, target.needsUninstall, repatchFromInstalled = source.isLSPatched), target))
    }

    /**
     * What installing APK files as the separate copy does to [copy] (the app installed under the
     * separate package, or null): nothing to remove when it isn't installed or is ours; otherwise
     * it has to be uninstalled first (only that copy, never the official Discord).
     */
    fun forSeparateTarget(copy: InstalledDiscord?, ourSignerSha256: String?): InstallPlan {
        val state = state(copy, ourSignerSha256)
        val needsUninstall = state != DiscordState.NOT_INSTALLED && state != DiscordState.FUSHICHO_OURS
        return InstallPlan(state, needsUninstall, repatchFromInstalled = false)
    }

    /**
     * Android refuses to install an older versionCode over a newer one. Returns a message when the
     * files the user picked are older than the installed (patched) Discord that would be kept.
     */
    fun downgradeProblem(installed: InstalledDiscord?, plan: InstallPlan, newVersionCode: Long): String? {
        if (installed == null || plan.needsUninstall) return null
        if (newVersionCode >= installed.versionCode) return null
        return "The selected Discord ($newVersionCode) is older than the installed one (${installed.versionCode}). " +
            "Android can't install an older version over a newer one without uninstalling first."
    }
}

/**
 * A plan for "install beside the official Discord" from the phone. [source] is the app whose APKs
 * are patched ([fromCopy]: the separate copy itself, re-patched from the originals inside it);
 * [plan] is the plan for that source; [target] is what happens to the separate copy.
 */
data class SeparatePlan(
    val source: InstalledDiscord,
    val fromCopy: Boolean,
    val plan: InstallPlan,
    val target: InstallPlan,
)

/** Mirrors android.content.pm.PackageInstaller status codes (checked by a unit test). */
object InstallStatus {
    const val PENDING_USER_ACTION = -1
    const val SUCCESS = 0
    const val FAILURE = 1
    const val FAILURE_BLOCKED = 2
    const val FAILURE_ABORTED = 3
    const val FAILURE_INVALID = 4
    const val FAILURE_CONFLICT = 5
    const val FAILURE_STORAGE = 6
    const val FAILURE_INCOMPATIBLE = 7
    const val FAILURE_TIMEOUT = 8

    /**
     * PackageInstaller.EXTRA_DEVELOPER_VERIFICATION_FAILURE_REASON (Android 16 QPR2 and newer): why
     * Android's check of who made the app failed, one of the two below or 0 for "unknown".
     */
    const val EXTRA_DEVELOPER_CHECK = "android.content.pm.extra.DEVELOPER_VERIFICATION_FAILURE_REASON"
    const val DEVELOPER_CHECK_NO_NETWORK = 1
    const val DEVELOPER_CHECK_BLOCKED = 2

    /** Whether the user stopped it. Android gives an install that its checks blocked the same status. */
    fun cancelled(status: Int, rawMessage: String?): Boolean = status == FAILURE_ABORTED && "INSTALL_FAILED_VERIFICATION" !in rawMessage.orEmpty()

    /**
     * A message the user can act on, from the installer's status code and raw message.
     * [developerCheck]: the value of [EXTRA_DEVELOPER_CHECK], null when it isn't there.
     */
    fun describe(status: Int, rawMessage: String?, developerCheck: Int? = null): String {
        val raw = rawMessage.orEmpty()
        val known = when {
            developerCheck == DEVELOPER_CHECK_NO_NETWORK ->
                "Android couldn't check who made the app because the phone is offline. Connect to the internet and try again."
            developerCheck != null ->
                "Android blocked the app because it can't confirm who made it: the patched Discord is signed with a key made " +
                    "on this phone, not by a developer Google has verified. You can allow such apps in Android's developer " +
                    "options (it takes a day), then try again. See Help."
            "INSTALL_FAILED_VERIFICATION" in raw ->
                "Android's app check (Play Protect) blocked it. Try again, and when Play Protect warns, tap \"More details\", " +
                    "then \"Install anyway\"."
            "INSTALL_FAILED_USER_RESTRICTED" in raw ->
                "This phone doesn't allow the manager to install apps (a setting of the phone, a work profile or parental controls)."
            "DELETE_FAILED_DEVICE_POLICY" in raw || "DELETE_FAILED_USER_RESTRICTED" in raw || "DELETE_FAILED_OWNER_BLOCKED" in raw ||
                "DELETE_FAILED_APP_PINNED" in raw ->
                "This phone doesn't allow Discord to be uninstalled (a work profile, parental controls or a pinned app)."
            "DELETE_FAILED" in raw && status != FAILURE_ABORTED -> "Android couldn't uninstall it: $raw"
            "INSTALL_FAILED_MISSING_SPLIT" in raw ->
                "A required split APK is missing. Select all of Discord's APK files (base and every split), " +
                    "or use the Discord installed from the Play Store."
            "INSTALL_FAILED_NO_MATCHING_ABIS" in raw ->
                "These APK files are for a different processor type than this phone."
            "INSTALL_FAILED_UPDATE_INCOMPATIBLE" in raw ->
                "A Discord signed with a different key is still installed. Uninstall it first. If you don't see one, look in " +
                    "the phone's other places for apps: Secure Folder, a second or cloned app, a work profile, another user."
            "INSTALL_FAILED_VERSION_DOWNGRADE" in raw ->
                "The installed Discord is newer than these files. Uninstall it first or pick newer files."
            "INSTALL_FAILED_INSUFFICIENT_STORAGE" in raw ->
                "Not enough storage to install. Free up space and try again."
            "INSTALL_FAILED_CONFLICTING_PROVIDER" in raw ->
                "Another installed app already uses one of this app's content providers. For a separate copy, " +
                    "choose another package name; otherwise report it with the log."
            "INSTALL_FAILED_DUPLICATE_PERMISSION" in raw ->
                "Another installed app already declares one of this app's permissions. For a separate copy, " +
                    "choose another package name; otherwise report it with the log."
            "INSTALL_FAILED_OLDER_SDK" in raw ->
                "This Discord version needs a newer Android version than this phone has."
            "INSTALL_PARSE_FAILED" in raw || "INSTALL_FAILED_INVALID_APK" in raw ->
                "Android could not read the patched APK files. Try again; if it keeps failing, report it with the log."
            else -> null
        }
        if (known != null) return known
        return when (status) {
            SUCCESS -> "Installed."
            FAILURE_ABORTED -> "Cancelled."
            FAILURE_BLOCKED -> "Installation was blocked (for example by Play Protect or a device policy)."
            FAILURE_CONFLICT -> "Another app with the same name and a different signature is installed. Uninstall it first."
            FAILURE_STORAGE -> "Not enough storage to install. Free up space and try again."
            FAILURE_INCOMPATIBLE -> "Discord is not compatible with this phone."
            FAILURE_INVALID -> "Android could not read the patched APK files."
            FAILURE_TIMEOUT -> "The installer timed out. Try again."
            else -> "Installation failed" + if (raw.isNotBlank()) ": $raw" else "."
        }
    }
}

/**
 * After the manager sends the user to Android's "install unknown apps" screen, coming back should
 * finish the install of the APKs that are already patched. Without this the user tends to tap
 * "Install Fushicho" again, which patches everything a second time.
 */
object ResumeInstall {
    /** Back from that screen, with the permission still off: say so, instead of doing nothing. */
    fun stillRefused(awaitingPermission: Boolean, canInstall: Boolean, hasPending: Boolean, busy: Boolean): Boolean =
        awaitingPermission && !canInstall && hasPending && !busy

    fun shouldContinue(awaitingPermission: Boolean, canInstall: Boolean, hasPending: Boolean, busy: Boolean): Boolean =
        awaitingPermission && canInstall && hasPending && !busy
}

/** Which of this app's own PackageInstaller sessions may be abandoned before a new install. */
object InstallSessions {
    /**
     * Only sessions that were never committed: a committed one may be waiting in Android's install
     * dialog. Android 9 can't tell (SessionInfo.isCommitted is Android 10+), so nothing is abandoned
     * there; Android removes old sessions by itself.
     */
    fun isStale(sdk: Int, committed: Boolean): Boolean = sdk >= 29 && !committed
}
