package app.opennote.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** The same cases as the web editor's autosave queue (web/test/saveQueue.test.ts). */
@OptIn(ExperimentalCoroutinesApi::class)
class SaveQueueTest {
    /** A store whose answers the test releases one by one. */
    private class Store {
        val received = mutableListOf<NoteInput>()
        private val waiting = ArrayDeque<CompletableDeferred<Unit>>()
        suspend fun send(patch: NoteInput) {
            received += patch
            CompletableDeferred<Unit>().also { waiting.addLast(it) }.await()
        }
        fun answer() = waiting.removeFirst().complete(Unit)
        fun fail() = waiting.removeFirst().completeExceptionally(IllegalStateException("disk full"))
    }

    private fun TestScope.queue(store: Store, statuses: MutableList<SaveStatus> = mutableListOf()) =
        SaveQueue<NoteInput>(backgroundScope, NoteInput::mergedWith, onStatus = { statuses += it }, send = store::send)

    @Test
    fun mergesChangesIntoOneSaveAfterThePause() = runTest {
        val store = Store()
        val saver = queue(store)
        saver.schedule(NoteInput(content = "a"))
        saver.schedule(NoteInput(content = "ab"))
        saver.schedule(NoteInput(title = "T"))
        advanceTimeBy(599)
        runCurrent()
        assertEquals(emptyList(), store.received)
        advanceTimeBy(2)
        runCurrent()
        assertEquals(listOf(NoteInput(title = "T", content = "ab")), store.received)
    }

    @Test
    fun neverHasTwoSavesInFlightAndTheSecondCarriesTheNewestText() = runTest {
        val store = Store()
        val saver = queue(store)
        saver.schedule(NoteInput(content = "one"))
        backgroundScope.launch { saver.flush() }
        runCurrent()
        saver.schedule(NoteInput(content = "two"))
        backgroundScope.launch { saver.flush() }
        runCurrent()
        assertEquals(listOf(NoteInput(content = "one")), store.received)
        store.answer()
        runCurrent()
        assertEquals(listOf(NoteInput(content = "one"), NoteInput(content = "two")), store.received)
    }

    @Test
    fun reportsSavedOnlyWhenNothingIsLeft() = runTest {
        val store = Store()
        val statuses = mutableListOf<SaveStatus>()
        val saver = queue(store, statuses)
        saver.schedule(NoteInput(title = "a"))
        backgroundScope.launch { saver.flush() }
        runCurrent()
        saver.schedule(NoteInput(title = "b"))
        store.answer()
        runCurrent()
        assertEquals(SaveStatus.SAVING, statuses.last())
        advanceTimeBy(601)
        runCurrent()
        store.answer()
        runCurrent()
        assertEquals(SaveStatus.SAVED, statuses.last())
    }

    @Test
    fun keepsAFailedSaveAndLetsNewerChangesWin() = runTest {
        val store = Store()
        val statuses = mutableListOf<SaveStatus>()
        val saver = queue(store, statuses)
        saver.schedule(NoteInput(title = "old", content = "kept"))
        backgroundScope.launch { saver.flush() }
        runCurrent()
        store.fail()
        runCurrent()
        assertEquals(SaveStatus.ERROR, statuses.last())
        saver.schedule(NoteInput(title = "new"))
        advanceTimeBy(601)
        runCurrent()
        assertEquals(NoteInput(title = "new", content = "kept"), store.received[1])
    }

    @Test
    fun retriesOnItsOwnAfterAFailure() = runTest {
        val store = Store()
        val saver = queue(store)
        saver.schedule(NoteInput(title = "a"))
        backgroundScope.launch { saver.flush() }
        runCurrent()
        store.fail()
        runCurrent()
        advanceTimeBy(5001)
        runCurrent()
        assertEquals(listOf(NoteInput(title = "a"), NoteInput(title = "a")), store.received)
    }

    @Test
    fun disposeSavesWhatIsWaitingAndDoesNotRetry() = runTest {
        val store = Store()
        val saver = queue(store)
        saver.schedule(NoteInput(content = "last words"))
        saver.dispose()
        runCurrent()
        assertEquals(listOf(NoteInput(content = "last words")), store.received)
        store.fail()
        advanceTimeBy(60_000)
        runCurrent()
        assertEquals(1, store.received.size)
    }

    @Test
    fun mergingKeepsClearsAndValuesApart() {
        val reminder = NoteInput(reminderAt = 5).mergedWith(NoteInput(clearReminder = true))
        assertEquals(null, reminder.reminderAt)
        assertEquals(true, reminder.clearReminder)
        val again = reminder.mergedWith(NoteInput(reminderAt = 9))
        assertEquals(9, again.reminderAt)
        assertEquals(false, again.clearReminder)
        assertEquals(NoteInput(title = "t", content = "c"), NoteInput(title = "t").mergedWith(NoteInput(content = "c")))
    }
}
