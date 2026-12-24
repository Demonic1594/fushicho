// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import pxb.android.axml.Axml
import pxb.android.axml.AxmlReader
import pxb.android.axml.AxmlWriter
import pxb.android.axml.NodeVisitor

/** Builds and reads small binary AndroidManifest.xml files with pxb's axml (shipped in the LSPatch jar). */
object TestManifests {
    const val NS = ManifestRewriter.ANDROID_NS

    /** Resource ids as aapt2 writes them (android.R.attr values). */
    val IDS = mapOf(
        "label" to 0x01010001, "name" to 0x01010003, "permission" to 0x01010006, "readPermission" to 0x01010007,
        "writePermission" to 0x01010008, "permissionGroup" to 0x0101000a, "sharedUserId" to 0x0101000b,
        "exported" to 0x01010010, "process" to 0x01010011, "taskAffinity" to 0x01010012, "authorities" to 0x01010018,
        "value" to 0x01010024, "targetActivity" to 0x01010202, "isSplitRequired" to 0x01010591,
        "requiredSplitTypes" to 0x0101064e, "splitTypes" to 0x0101064f,
    )

    class El(val tag: String) {
        val attrs = linkedMapOf<String, Any>()
        val children = mutableListOf<El>()
        fun a(name: String, value: Any) = apply { attrs[name] = value }
        fun c(child: El) = apply { children += child }
    }

    fun el(tag: String, vararg attrs: Pair<String, Any>, block: El.() -> Unit = {}) =
        El(tag).apply { attrs.forEach { a(it.first, it.second) } }.apply(block)

    /** Root attributes without a prefix ("package", "split") have no namespace, the rest are android:. */
    fun build(root: El): ByteArray {
        val axml = Axml()
        axml.ns("android", NS, -1)
        axml.firsts.add(node(root, isRoot = true))
        return AxmlWriter().also { axml.accept(it) }.toByteArray()
    }

    private fun node(el: El, isRoot: Boolean): Axml.Node = Axml.Node().apply {
        name = el.tag
        for ((k, v) in el.attrs) {
            attrs.add(Axml.Node.Attr().apply {
                val plain = isRoot && (k == "package" || k == "split")
                ns = if (plain) null else NS
                name = k
                resourceId = if (plain) -1 else IDS[k] ?: -1
                when (v) {
                    is Boolean -> { type = NodeVisitor.TYPE_INT_BOOLEAN; value = v }
                    is Int -> { type = NodeVisitor.TYPE_REFERENCE; value = v }
                    else -> { type = NodeVisitor.TYPE_STRING; value = v.toString() }
                }
            })
        }
        for (child in el.children) children.add(node(child, isRoot = false))
    }

    fun read(bytes: ByteArray): Axml.Node = Axml().also { AxmlReader(bytes).accept(it) }.firsts.single()

    fun Axml.Node.all(tag: String): List<Axml.Node> =
        (if (name == tag) listOf(this) else emptyList()) + children.flatMap { it.all(tag) }

    fun Axml.Node.attr(name: String): Any? = attrs.firstOrNull { it.name == name }?.value

    /** A Discord-like base manifest. */
    fun discordBase(pkg: String = "com.discord") = build(
        el("manifest", "package" to pkg) {
            c(el("uses-permission", "name" to "android.permission.INTERNET"))
            c(el("uses-permission", "name" to "$pkg.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"))
            c(el("uses-permission", "name" to "com.google.android.c2dm.permission.RECEIVE"))
            c(el("permission", "name" to "$pkg.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION", "permissionGroup" to "$pkg.group"))
            c(el("application", "name" to ".DiscordApplication", "label" to 0x7f120001,
                "appComponentFactory" to "org.lsposed.lspatch.metaloader.LSPAppComponentFactoryStub") {
                c(el("activity", "name" to "com.discord.main.MainActivity", "label" to "Discord", "taskAffinity" to pkg,
                    "exported" to true) {
                    c(el("intent-filter") {
                        c(el("action", "name" to "android.intent.action.MAIN"))
                        c(el("category", "name" to "android.intent.category.LAUNCHER"))
                    })
                })
                c(el("activity-alias", "name" to "MainAlias", "targetActivity" to ".main.MainActivity", "label" to "Discord") {
                    c(el("intent-filter") {
                        c(el("action", "name" to "android.intent.action.MAIN"))
                        c(el("category", "name" to "android.intent.category.LAUNCHER"))
                    })
                })
                c(el("activity", "name" to ".ShareActivity", "label" to "Share to Discord"))
                c(el("service", "name" to ".push.PushService", "process" to ":push", "permission" to "$pkg.permission.PUSH"))
                c(el("receiver", "name" to "com.google.firebase.iid.FirebaseInstanceIdReceiver",
                    "permission" to "com.google.android.c2dm.permission.SEND"))
                c(el("provider", "name" to "androidx.core.content.FileProvider", "authorities" to "$pkg.fileprovider"))
                c(el("provider", "name" to "androidx.startup.InitializationProvider", "authorities" to "$pkg.androidx-startup;other.authority"))
                c(el("provider", "name" to "org.lsposed.lspatch.loader.LSPatchDocumentsProvider",
                    "authorities" to "$pkg.lspatch.documents", "permission" to "android.permission.MANAGE_DOCUMENTS"))
                c(el("meta-data", "name" to "lspatch", "value" to "e30="))
            })
        }
    )

    fun split(pkg: String = "com.discord", split: String = "config.arm64_v8a") = build(
        el("manifest", "package" to pkg, "split" to split) {
            c(el("application", "hasCode" to false))
        }
    )
}
