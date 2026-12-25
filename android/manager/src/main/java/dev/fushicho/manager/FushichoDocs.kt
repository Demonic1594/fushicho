// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import dev.fushicho.manager.core.FushichoFolder
import dev.fushicho.manager.core.PluginFiles
import dev.fushicho.manager.core.PluginHeader
import dev.fushicho.manager.core.PluginInfo
import dev.fushicho.manager.core.ReplaceFile
import java.io.ByteArrayOutputStream
import java.io.IOException

/**
 * Fushicho's folder inside a patched Discord, reached through a folder the user granted with the
 * system picker (ACTION_OPEN_DOCUMENT_TREE) from Discord's documents provider. That provider is
 * only there when Discord was patched with files access (LSPatch's DocumentsProvider). Everything
 * goes through the Storage Access Framework: the manager has no other access to Discord's data.
 *
 * Blocking I/O: call off the main thread.
 */
class FushichoDocs(private val resolver: ContentResolver, val tree: Uri) {

    class Child(val id: String, val name: String, val mime: String?, val size: Long) {
        val isDir get() = mime == Document.MIME_TYPE_DIR
    }

    class Problem(message: String, val repick: Boolean) : Exception(message)

    /** Fushicho's folder and what is in it. */
    class Home(val id: String, val pluginsDir: Child?, val config: Child?)

    fun uri(id: String): Uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)

    fun children(parentId: String): List<Child> {
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
        val projection = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE)
        val out = ArrayList<Child>()
        resolver.query(uri, projection, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0) ?: continue
                val name = c.getString(1) ?: continue
                out.add(Child(id, name, c.getString(2), if (c.isNull(3)) -1 else c.getLong(3)))
            }
        } ?: throw IOException("Discord's folder can't be read")
        return out
    }

    private fun displayName(id: String): String? =
        resolver.query(uri(id), arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }

    /** Finds Fushicho's folder (`files/fushicho`) from the granted folder. */
    fun home(): Home {
        val top = DocumentsContract.getTreeDocumentId(tree)
        val topChildren = children(top)
        val path = when (val where = FushichoFolder.locate(displayName(top), topChildren.map { it.name }.toSet())) {
            is FushichoFolder.Where.Path -> where.names
            FushichoFolder.Where.NotCreated -> throw notCreated()
            FushichoFolder.Where.PickedPlugins -> throw Problem("That is the plugins folder itself. Choose Discord's folder " +
                "(or files › fushicho) instead, so the manager can also reach config.json.", repick = true)
            FushichoFolder.Where.Unknown -> throw Problem("Fushicho's folder isn't in the folder you chose. Choose Discord's " +
                "own folder (the one the picker opens on).", repick = true)
        }
        var id = top
        var kids = topChildren
        for (name in path) {
            val next = kids.firstOrNull { it.name == name && it.isDir } ?: throw notCreated()
            id = next.id
            kids = children(id)
        }
        return Home(id, kids.firstOrNull { it.name == FushichoFolder.PLUGINS && it.isDir }, kids.firstOrNull { it.name == FushichoFolder.CONFIG && !it.isDir })
    }

    private fun notCreated() = Problem("Fushicho's folder doesn't exist yet. Open the patched Discord once, close it, " +
        "and come back.", repick = false)

    /** The plugins in [home], with what their headers say, sorted the way the loader runs them (by file name). */
    fun plugins(home: Home): List<Pair<PluginInfo, Child>> {
        val dir = home.pluginsDir ?: return emptyList()
        return children(dir.id).filter { !it.isDir && PluginFiles.isPlugin(it.name) }.sortedBy { it.name }.map { child ->
            val text = runCatching { readHead(child.id, PluginHeader.READ_LIMIT) }.getOrDefault("")
            PluginHeader.parse(child.name, text) to child
        }
    }

    fun readHead(id: String, limit: Int): String = String(readBytes(id, limit.toLong()), Charsets.UTF_8)

    fun readBytes(id: String, limit: Long): ByteArray {
        val input = resolver.openInputStream(uri(id)) ?: throw IOException("Can't open the file")
        input.use {
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0L
            while (total < limit) {
                val n = it.read(buf, 0, minOf(buf.size.toLong(), limit - total).toInt())
                if (n < 0) break
                out.write(buf, 0, n)
                total += n
            }
            return out.toByteArray()
        }
    }

    /** Reads a whole small file, refusing anything over [max] bytes. */
    fun readAll(id: String, max: Long): ByteArray {
        val bytes = readBytes(id, max + 1)
        if (bytes.size > max) throw IOException("The file is larger than ${max / 1024} KB")
        return bytes
    }

    /** The plugins folder, created when it is missing. */
    fun pluginsDir(home: Home): String = home.pluginsDir?.id
        ?: DocumentsContract.createDocument(resolver, uri(home.id), Document.MIME_TYPE_DIR, FushichoFolder.PLUGINS)
            ?.let(DocumentsContract::getDocumentId)
        ?: throw IOException("Couldn't create the plugins folder")

    /**
     * Writes [bytes] as [name] in the folder [parentId], replacing a file of that name. The data is
     * written to a temporary file first and then renamed over the old one (an atomic replace in the
     * provider), so a failed write keeps the old file (see [ReplaceFile]).
     */
    fun writeFile(parentId: String, name: String, mime: String, bytes: ByteArray) {
        val existing = children(parentId).firstOrNull { it.name == name && !it.isDir }
        if (existing == null) {
            val doc = DocumentsContract.createDocument(resolver, uri(parentId), mime, name) ?: throw IOException("Couldn't create $name")
            if (displayNameOf(doc) != name) {
                runCatching { DocumentsContract.deleteDocument(resolver, doc) }
                throw IOException("The folder renamed the new file; nothing was saved")
            }
            try {
                write(doc, bytes)
            } catch (e: Exception) {
                // Half a plugin would be run at Discord's next start.
                runCatching { DocumentsContract.deleteDocument(resolver, doc) }
                throw e
            }
            return
        }
        ReplaceFile.replace(object : ReplaceFile.Folder<Uri> {
            override val old = uri(existing.id)
            override fun readOld() = readAll(existing.id, Int.MAX_VALUE.toLong())

            // The name the loader gives its own temporary files: it clears away one left behind when
            // Android ends the manager half-way (AtomicFiles.sweep).
            override fun createTemp() =
                DocumentsContract.createDocument(resolver, uri(parentId), mime, ".$name.${System.currentTimeMillis()}.tmp")
            override fun write(doc: Uri, bytes: ByteArray) = this@FushichoDocs.write(doc, bytes)
            override fun renameOver(temp: Uri) = DocumentsContract.renameDocument(resolver, temp, name) != null
            override fun delete(doc: Uri) { DocumentsContract.deleteDocument(resolver, doc) }
        }, bytes)
    }

    private fun displayNameOf(doc: Uri): String? =
        resolver.query(doc, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }

    private fun write(doc: Uri, bytes: ByteArray) {
        val out = resolver.openOutputStream(doc, "wt") ?: throw IOException("Can't write the file")
        out.use { it.write(bytes) }
    }

    fun delete(id: String) {
        if (!DocumentsContract.deleteDocument(resolver, uri(id))) throw IOException("Couldn't delete the file")
    }
}
