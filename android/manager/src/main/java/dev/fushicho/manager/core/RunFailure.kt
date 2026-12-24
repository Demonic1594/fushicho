// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.IOException

/** Recognises failures the user can do something about, however deep they are in an error. */
object RunFailure {
    /** True when a file couldn't be written because the phone's storage is full. */
    fun outOfSpace(error: Throwable?): Boolean = causes(error).any { e ->
        e is IOException && e.message.orEmpty().let { "ENOSPC" in it || "No space left" in it || "not enough space" in it }
    }

    /** What to tell the user, or null for an error only the log can explain. */
    fun message(error: Throwable?): String? = when {
        outOfSpace(error) -> "The phone's storage ran full. Free some space, then try again. Nothing on the phone was changed."
        causes(error).any { it is OutOfMemoryError } ->
            "The phone ran out of memory while patching. Close other apps (or restart the phone), then try again."
        else -> null
    }

    private fun causes(error: Throwable?): Sequence<Throwable> = generateSequence(error) { it.cause }.take(20)
}
