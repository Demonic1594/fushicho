// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import pxb.android.axml.Axml
import pxb.android.axml.AxmlReader
import pxb.android.axml.AxmlWriter
import pxb.android.axml.NodeVisitor
import java.io.File

/**
 * How a name in Discord's manifest follows the package when the app is installed under another
 * package name ("install beside the official Discord"). Pure string rules, used by
 * [ManifestRewriter].
 */
object PackageRename {
    /**
     * [value] with the package prefix [old] replaced by [new], when [value] is [old] itself or
     * starts with "[old]." (a name in Discord's own namespace: an authority, a permission, a task
     * affinity, a process); null when it belongs to someone else (for example
     * `com.google.android.c2dm.permission.SEND`, or `com.discordapp.x`).
     */
    fun owned(value: String, old: String, new: String): String? =
        if (value == old || value.startsWith("$old.")) new + value.substring(old.length) else null

    /** A provider's `android:authorities`: a `;`-separated list, each renamed by [owned]. */
    fun authorities(value: String, old: String, new: String): String =
        value.split(';').joinToString(";") { owned(it, old, new) ?: it }

    /**
     * A class name in the manifest, made absolute against [pkg] the way Android's package parser
     * does: ".Foo" and "Foo" (no dot at all) are relative to the manifest's package, anything else
     * is already a full name. Expanded before the package changes, so the classes stay the same.
     */
    fun className(value: String, pkg: String): String = when {
        value.isEmpty() -> value
        value.startsWith(".") -> pkg + value
        '.' !in value -> "$pkg.$value"
        else -> value
    }
}

/**
 * Whether a set of APK files is complete, from what their manifests say. Android checks the same
 * when it installs the set (INSTALL_FAILED_MISSING_SPLIT), but by then the official Discord has
 * already been uninstalled to make room, so picked files are checked before anything is patched.
 */
object RequiredSplits {
    private class Info(val required: Boolean, val requiredTypes: Set<String>, val types: Set<String>)

    /** android:requiredSplitTypes is enforced from Android 13 on; before it, any one split is enough. */
    private const val SPLIT_TYPES_SDK = 33

    /** A message when [base] needs split APKs that aren't among [splits], else null (also for manifests that can't be read). */
    fun problem(base: File, splits: List<File>, sdk: Int): String? {
        val info = read(base) ?: return null
        if (!info.required) return null
        val advice = "Select all of Discord's APK files (base.apk and every split_*.apk), or one complete .apks, .xapk or .apkm bundle."
        if (splits.isEmpty()) return "Discord's split APKs are missing: this base APK doesn't work without them. $advice"
        if (sdk < SPLIT_TYPES_SDK) return null
        val present = splits.flatMap { (read(it) ?: return null).types }.toSet()
        val missing = (info.requiredTypes - present).sorted()
        return if (missing.isEmpty()) null else "A split APK is missing (${missing.joinToString()}). $advice"
    }

    @Suppress("DEPRECATION") // isSplitRequired: older name of the same check, still what Play writes and Android reads.
    private fun read(apk: File): Info? = try {
        ApkRewriter.readEntry(apk, ApkRewriter.MANIFEST)?.let(ManifestRewriter::rootAttributes)?.let { attr ->
            Info(
                required = attr("isSplitRequired", android.R.attr.isSplitRequired).let { it == true || (it is Int && it != 0) },
                requiredTypes = types(attr("requiredSplitTypes", android.R.attr.requiredSplitTypes)),
                types = types(attr("splitTypes", android.R.attr.splitTypes)),
            )
        }
    } catch (e: Exception) {
        null
    }

    private fun types(value: Any?): Set<String> =
        (value as? String).orEmpty().split(',').map { it.trim() }.filter { it.isNotEmpty() }.toSet()
}

/** What to change in one APK's AndroidManifest.xml. */
data class ManifestEdit(
    /** New package name (every APK of the set), or null to keep the package. */
    val newPackage: String? = null,
    /** New launcher name (base APK only), or null to keep Discord's. */
    val label: String? = null,
)

/** A rewritten manifest. [changed] is false when nothing needed changing ([bytes] is then the input). */
class ManifestRewrite(
    val bytes: ByteArray,
    val changed: Boolean,
    /** The package the manifest declared before the edit. */
    val oldPackage: String,
    /** True for a base APK (no `split` attribute). */
    val isBase: Boolean,
    /** Human-readable summary of what changed, for the log. */
    val notes: List<String>,
)

class ManifestRewriteException(message: String) : Exception(message)

/**
 * Rewrites a binary AndroidManifest.xml (as LSPatch wrote it) with pxb's axml library, which LSPatch
 * ships too. For a new package it:
 *
 * - sets `package` (base and every split: Android refuses a set whose APKs disagree);
 * - makes relative class names absolute first, because they resolve against `package`;
 * - renames provider authorities in Discord's namespace (two apps can't declare the same one:
 *   INSTALL_FAILED_CONFLICTING_PROVIDER);
 * - renames Discord's own permissions, permission groups and trees, and every reference to them
 *   (a permission another signer already declared fails with INSTALL_FAILED_DUPLICATE_PERMISSION),
 *   for example the `<package>.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` AndroidX declares;
 * - renames task affinities and process names in Discord's namespace, so the two apps don't share
 *   tasks;
 * - adds a `dev.fushicho.originalPackage` meta-data to the base APK, so the manager can tell a
 *   separate copy from an unrelated app that happens to use the same name;
 * - refuses a manifest with `android:sharedUserId` (a different signer can't join the shared user).
 *
 * For a launcher name it sets the application label and the label of every launcher activity or
 * activity-alias that has its own (an activity's label replaces the application's in the launcher).
 */
object ManifestRewriter {
    const val ANDROID_NS = "http://schemas.android.com/apk/res/android"

    /** Meta-data the manager adds to a separate copy; its value is the original package. */
    const val ORIGINAL_PACKAGE_META = "dev.fushicho.originalPackage"

    private const val MAIN = "android.intent.action.MAIN"
    private const val LAUNCHER = "android.intent.category.LAUNCHER"

    // android.R.attr values (compile-time constants: inlined, no Android class is loaded).
    internal const val ATTR_LABEL = android.R.attr.label
    internal const val ATTR_NAME = android.R.attr.name
    internal const val ATTR_VALUE = android.R.attr.value
    private const val ATTR_MANAGE_SPACE_ACTIVITY = android.R.attr.manageSpaceActivity
    private const val ATTR_PERMISSION = android.R.attr.permission
    private const val ATTR_READ_PERMISSION = android.R.attr.readPermission
    private const val ATTR_WRITE_PERMISSION = android.R.attr.writePermission
    private const val ATTR_PERMISSION_GROUP = android.R.attr.permissionGroup
    @Suppress("DEPRECATION") private const val ATTR_SHARED_USER_ID = android.R.attr.sharedUserId
    private const val ATTR_PROCESS = android.R.attr.process
    private const val ATTR_TASK_AFFINITY = android.R.attr.taskAffinity
    private const val ATTR_AUTHORITIES = android.R.attr.authorities
    private const val ATTR_TARGET_ACTIVITY = android.R.attr.targetActivity
    private const val ATTR_BACKUP_AGENT = android.R.attr.backupAgent
    private const val ATTR_PARENT_ACTIVITY = android.R.attr.parentActivityName
    private const val ATTR_APP_COMPONENT_FACTORY = android.R.attr.appComponentFactory
    private const val ATTR_ZYGOTE_PRELOAD = android.R.attr.zygotePreloadName

    private val COMPONENTS = setOf("activity", "activity-alias", "service", "receiver", "provider")
    private val PERMISSION_DECLARATIONS = setOf("permission", "permission-group", "permission-tree")
    private val PERMISSION_USES = setOf("uses-permission", "uses-permission-sdk-23")

    /** Class-name attributes, per element ("application" or a component). */
    private val CLASS_ATTRS = listOf(
        "name" to ATTR_NAME,
        "targetActivity" to ATTR_TARGET_ACTIVITY,
        "backupAgent" to ATTR_BACKUP_AGENT,
        "manageSpaceActivity" to ATTR_MANAGE_SPACE_ACTIVITY,
        "parentActivityName" to ATTR_PARENT_ACTIVITY,
        "appComponentFactory" to ATTR_APP_COMPONENT_FACTORY,
        "zygotePreloadName" to ATTR_ZYGOTE_PRELOAD,
    )
    private val PERMISSION_ATTRS = listOf(
        "permission" to ATTR_PERMISSION,
        "readPermission" to ATTR_READ_PERMISSION,
        "writePermission" to ATTR_WRITE_PERMISSION,
    )

    /** The `package` attribute of a binary manifest, or null if it can't be read. */
    fun packageOf(manifest: ByteArray): String? = runCatching { root(read(manifest)).packageAttr()?.value as? String }.getOrNull()

    /** Reads android: attributes of the <manifest> element, by name and resource id. Throws when [manifest] can't be read. */
    fun rootAttributes(manifest: ByteArray): (String, Int) -> Any? {
        val root = root(read(manifest))
        return { name, id -> root.find(name, id)?.value }
    }

    fun rewrite(manifest: ByteArray, edit: ManifestEdit): ManifestRewrite {
        val axml = try {
            read(manifest)
        } catch (e: Exception) {
            throw ManifestRewriteException("Can't read AndroidManifest.xml: ${e.message}")
        }
        val root = root(axml)
        val old = root.packageAttr()?.value as? String
            ?: throw ManifestRewriteException("AndroidManifest.xml has no package name")
        val isBase = root.attrs.none { it.ns == null && it.name == "split" }
        val notes = mutableListOf<String>()
        var changed = false

        val newPackage = edit.newPackage?.takeIf { it != old }
        if (newPackage != null) {
            if (root.find("sharedUserId", ATTR_SHARED_USER_ID) != null) {
                throw ManifestRewriteException("This Discord uses android:sharedUserId, which can't be renamed safely.")
            }
            val counts = Counts()
            renameTree(root, old, newPackage, counts)
            root.packageAttr()!!.setString(newPackage)
            if (isBase) {
                root.children.firstOrNull { it.name == "application" }?.let { app ->
                    app.children.removeAll { it.name == "meta-data" && it.find("name", ATTR_NAME)?.value == ORIGINAL_PACKAGE_META }
                    app.children.add(0, metaData(ORIGINAL_PACKAGE_META, old))
                }
            }
            notes += "package $old -> $newPackage"
            counts.describe()?.let(notes::add)
            changed = true
        }

        val label = edit.label
        if (label != null && isBase) {
            val app = root.children.firstOrNull { it.name == "application" }
            if (app != null) {
                if (setLabel(app, label)) {
                    changed = true
                    notes += "application label"
                }
                var activities = 0
                for (component in app.children) {
                    if (component.name != "activity" && component.name != "activity-alias") continue
                    if (!isLauncher(component)) continue
                    val own = component.find("label", ATTR_LABEL) ?: continue
                    if (own.type == NodeVisitor.TYPE_STRING && own.value == label) continue
                    own.setString(label)
                    activities++
                }
                if (activities > 0) {
                    changed = true
                    notes += "label of $activities launcher activit${if (activities == 1) "y" else "ies"}"
                }
            }
        }

        if (!changed) return ManifestRewrite(manifest, false, old, isBase, emptyList())
        val writer = AxmlWriter()
        axml.accept(writer)
        return ManifestRewrite(writer.toByteArray(), true, old, isBase, notes)
    }

    private class Counts {
        var classes = 0
        var authorities = 0
        var permissions = 0
        var other = 0
        fun describe(): String? = listOf(
            classes to "class name(s) made absolute",
            authorities to "provider authorit(y/ies) renamed",
            permissions to "permission name(s) renamed",
            other to "task affinit(y/ies) or process name(s) renamed",
        ).filter { it.first > 0 }.joinToString(", ") { "${it.first} ${it.second}" }.ifEmpty { null }
    }

    private fun renameTree(node: Axml.Node, old: String, new: String, counts: Counts) {
        val tag = node.name
        if (tag == "application" || tag in COMPONENTS) {
            for ((name, id) in CLASS_ATTRS) {
                val attr = node.find(name, id) ?: continue
                val value = attr.value as? String ?: continue
                val full = PackageRename.className(value, old)
                if (full != value) {
                    attr.setString(full)
                    counts.classes++
                }
            }
            node.find("process", ATTR_PROCESS)?.let { attr ->
                val value = attr.value as? String
                if (value != null && !value.startsWith(":")) {
                    PackageRename.owned(value, old, new)?.let { attr.setString(it); counts.other++ }
                }
            }
            node.find("taskAffinity", ATTR_TASK_AFFINITY)?.let { attr ->
                (attr.value as? String)?.let { PackageRename.owned(it, old, new) }?.let { attr.setString(it); counts.other++ }
            }
        }
        if (tag == "provider") {
            node.find("authorities", ATTR_AUTHORITIES)?.let { attr ->
                val value = attr.value as? String
                if (value != null) {
                    val renamed = PackageRename.authorities(value, old, new)
                    if (renamed != value) {
                        attr.setString(renamed)
                        counts.authorities++
                    }
                }
            }
        }
        if (tag in PERMISSION_DECLARATIONS || tag in PERMISSION_USES) {
            renameAttr(node, "name", ATTR_NAME, old, new) { counts.permissions++ }
        }
        if (tag == "permission") renameAttr(node, "permissionGroup", ATTR_PERMISSION_GROUP, old, new) { counts.permissions++ }
        for ((name, id) in PERMISSION_ATTRS) renameAttr(node, name, id, old, new) { counts.permissions++ }
        for (child in node.children) renameTree(child, old, new, counts)
    }

    private inline fun renameAttr(node: Axml.Node, name: String, id: Int, old: String, new: String, onRenamed: () -> Unit) {
        val attr = node.find(name, id) ?: return
        val value = attr.value as? String ?: return
        val renamed = PackageRename.owned(value, old, new) ?: return
        attr.setString(renamed)
        onRenamed()
    }

    private fun isLauncher(component: Axml.Node): Boolean = component.children.any { filter ->
        filter.name == "intent-filter" &&
            filter.children.any { it.name == "action" && it.find("name", ATTR_NAME)?.value == MAIN } &&
            filter.children.any { it.name == "category" && it.find("name", ATTR_NAME)?.value == LAUNCHER }
    }

    /** Sets the application's label to [label]; false if it already was exactly that string. */
    private fun setLabel(app: Axml.Node, label: String): Boolean {
        val attr = app.find("label", ATTR_LABEL)
        if (attr != null) {
            if (attr.type == NodeVisitor.TYPE_STRING && attr.value == label) return false
            attr.setString(label)
            return true
        }
        app.attrs.add(androidAttr("label", ATTR_LABEL, label))
        return true
    }

    private fun metaData(name: String, value: String) = Axml.Node().apply {
        this.name = "meta-data"
        attrs.add(androidAttr("name", ATTR_NAME, name))
        attrs.add(androidAttr("value", ATTR_VALUE, value))
    }

    private fun androidAttr(name: String, id: Int, value: String) = Axml.Node.Attr().apply {
        ns = ANDROID_NS
        this.name = name
        resourceId = id
        type = NodeVisitor.TYPE_STRING
        this.value = value
    }

    private fun read(bytes: ByteArray): Axml = Axml().also { AxmlReader(bytes).accept(it) }

    private fun root(axml: Axml): Axml.Node =
        axml.firsts.firstOrNull { it.name == "manifest" } ?: throw ManifestRewriteException("AndroidManifest.xml has no <manifest>")

    private fun Axml.Node.packageAttr(): Axml.Node.Attr? = attrs.firstOrNull { it.ns == null && it.name == "package" }

    /** An android: attribute, by resource id (what Android itself reads) or by name. */
    private fun Axml.Node.find(name: String, id: Int): Axml.Node.Attr? =
        attrs.firstOrNull { it.resourceId == id } ?: attrs.firstOrNull { it.name == name && it.ns == ANDROID_NS }

    private fun Axml.Node.Attr.setString(value: String) {
        type = NodeVisitor.TYPE_STRING
        this.value = value
    }
}
