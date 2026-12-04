package app.opennote.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

enum class SaveStatus { SAVED, SAVING, ERROR }

/**
 * Autosave for one note, the same rules as the web editor's (web/src/saveQueue.ts):
 *  - Changes are collected and saved a moment after the last one ([delayMillis]), merged into one write.
 *  - Never two saves at a time: a save that starts while another is running waits for it, so an older text can never be
 *    written after a newer one.
 *  - A save that fails keeps its changes and is tried again after [retryMillis]; changes made since then win over the
 *    ones that failed.
 *
 * Not thread-safe: call it from one thread (the UI's), with a [scope] that runs there too.
 */
class SaveQueue<P : Any>(
    private val scope: CoroutineScope,
    /** [older] with the fields set in [newer] replaced. */
    private val merge: (older: P, newer: P) -> P,
    private val delayMillis: Long = 600,
    private val retryMillis: Long = 5000,
    private val onStatus: (SaveStatus) -> Unit = {},
    private val send: suspend (P) -> Unit,
) {
    private var pending: P? = null
    private var timer: Job? = null
    private val running = Mutex()
    private var disposed = false

    /** Adds [patch] to the next save, which runs [after] milliseconds from now unless more changes come. */
    fun schedule(patch: P, after: Long = delayMillis) {
        // A change after dispose means the note is open again.
        disposed = false
        pending = pending?.let { merge(it, patch) } ?: patch
        onStatus(SaveStatus.SAVING)
        arm(after)
    }

    /** Saves now whatever is waiting; returns when every save asked for so far has finished. */
    suspend fun flush() {
        timer?.cancel()
        timer = null
        running.withLock { saveOnce() }
    }

    /** Last save, when the note is closed. Nothing is retried after it. */
    fun dispose(): Job {
        disposed = true
        return scope.launch { flush() }
    }

    private fun arm(millis: Long) {
        timer?.cancel()
        timer = scope.launch {
            delay(millis)
            timer = null
            flush()
        }
    }

    private suspend fun saveOnce() {
        val patch = pending ?: return
        pending = null
        try {
            send(patch)
            if (pending == null) onStatus(SaveStatus.SAVED)
        } catch (e: CancellationException) {
            pending = pending?.let { merge(patch, it) } ?: patch
            throw e
        } catch (e: Throwable) {
            // What was changed since then is newer than what failed.
            pending = pending?.let { merge(patch, it) } ?: patch
            onStatus(SaveStatus.ERROR)
            if (!disposed) arm(retryMillis)
        }
    }
}

/** This change with the fields set in [newer] replaced: what one save of both writes. */
fun NoteInput.mergedWith(newer: NoteInput) = NoteInput(
    notebookId = newer.notebookId ?: notebookId,
    title = newer.title ?: title,
    content = newer.content ?: content,
    pinned = newer.pinned ?: pinned,
    reminderAt = if (newer.clearReminder) null else newer.reminderAt ?: reminderAt,
    clearReminder = if (newer.reminderAt != null) false else newer.clearReminder || clearReminder,
    sourceUrl = if (newer.clearSourceUrl) null else newer.sourceUrl ?: sourceUrl,
    clearSourceUrl = if (newer.sourceUrl != null) false else newer.clearSourceUrl || clearSourceUrl,
    tags = newer.tags ?: tags,
    createdAt = newer.createdAt ?: createdAt,
    updatedAt = newer.updatedAt ?: updatedAt,
)
