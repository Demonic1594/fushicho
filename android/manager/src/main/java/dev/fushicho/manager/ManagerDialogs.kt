// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.widget.LinearLayout
import android.widget.Toast
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.ShareText
import dev.fushicho.manager.ui.ButtonStyle
import dev.fushicho.manager.ui.Design
import dev.fushicho.manager.ui.DesignDialog
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Type
import java.util.concurrent.Executors

/** Background work of the screens other than the patch run (file reads, folder access, exports). */
object Io {
    val executor = Executors.newSingleThreadExecutor()
}

/** Shared by the screens: the about dialog, sharing and copying text. */
object ManagerDialogs {

    /** Shares as plain text; capped so the Intent stays well under Android's binder size limit. */
    fun shareText(activity: Activity, subject: String, text: String) {
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, "Fushicho Manager: $subject")
            .putExtra(Intent.EXTRA_TEXT, ShareText.cap(text))
        try {
            activity.startActivity(Intent.createChooser(send, "Share install log"))
        } catch (e: Exception) {
            Toast.makeText(activity, "Could not share: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    fun copyText(activity: Activity, label: String, text: String) {
        val clipboard = activity.getSystemService(ClipboardManager::class.java)
        if (clipboard == null) {
            Toast.makeText(activity, "Clipboard unavailable", Toast.LENGTH_SHORT).show()
            return
        }
        clipboard.setPrimaryClip(ClipData.newPlainText(label, ShareText.cap(text)))
        Toast.makeText(activity, "Copied", Toast.LENGTH_SHORT).show()
    }

    fun about(activity: Activity, ui: Design) {
        val license = runCatching { activity.assets.open(Fushicho.LICENSE_ASSET).bufferedReader().use { it.readText() } }
            .getOrDefault("GNU General Public License v3.0: https://www.gnu.org/licenses/gpl-3.0.txt")
        val box = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        box.addView(ui.text("Free software under the GNU General Public License v3.0 or later. It includes LSPatch " +
            "(github.com/JingMatrix/LSPatch, GPL-3.0). There is NO WARRANTY, to the extent permitted by law.\n\n" +
            "Source code: https://github.com/Demonic1594/fushicho\n\n" +
            "Some screens follow ideas from Aliucord Manager (github.com/Aliucord/Manager, OSL-3.0); " +
            "no code was copied.\n\n" +
            "Fushicho is not affiliated with Discord. Client mods break Discord's Terms of Service; " +
            "accounts can be banned. Use at your own risk.", Type.BODY, ui.c.onSurfaceVariant).apply { setTextIsSelectable(true) })
        box.addView(DesignDialog.mono(ui, license).apply { setPadding(0, ui.dp(Space.L), 0, 0) })
        DesignDialog(activity, ui).icon(Icon.INFO).title("Fushicho Manager ${appVersion(activity)}")
            .view(box)
            .button("Close", ButtonStyle.PRIMARY)
            .show()
    }

    fun appVersion(activity: Activity): String = runCatching {
        @Suppress("DEPRECATION")
        activity.packageManager.getPackageInfo(activity.packageName, 0).versionName
    }.getOrNull().orEmpty()
}
