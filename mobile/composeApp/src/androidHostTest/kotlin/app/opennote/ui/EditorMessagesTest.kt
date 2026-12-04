package app.opennote.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The messages of the embedded editor (web/src/embed/main.ts) as the native screen reads them (web/test/embedBridge.test.ts). */
class EditorMessagesTest {
    @Test
    fun readsTheStateOfTheFormattingBarWithHeading3AlignmentAndTables() {
        val e = parseEditorMessage(
            """{"type":"state","state":{"bold":true,"heading3":true,"align":"center","inTable":true,"inTask":false,"due":null}}""",
        )
        val state = assertIs<EditorEvent.State>(e).state
        assertTrue(state.bold && state.heading3 && state.inTable)
        assertEquals("center", state.align)
    }

    @Test
    fun readsAStateFromAnOlderPageWithTheNewFieldsAtTheirDefaults() {
        val state = assertIs<EditorEvent.State>(parseEditorMessage("""{"type":"state","state":{"heading1":true}}""")).state
        assertEquals("left", state.align)
        assertEquals(false, state.inTable)
        assertEquals(false, state.heading3)
    }

    @Test
    fun readsTheKeyOfAChange() {
        assertEquals(EditorEvent.Change("<p>x</p>", "n1:0"), parseEditorMessage("""{"type":"change","html":"<p>x</p>","key":"n1:0"}"""))
        assertNull(assertIs<EditorEvent.Change>(parseEditorMessage("""{"type":"change","html":"<p>x</p>"}""")).key)
    }

    @Test
    fun savesEachChangeToTheNoteItBelongsTo() {
        val a0 = EditorChanges.noteKey("a", 0)
        // The note on screen.
        assertEquals(ChangeRoute.SCREEN, EditorChanges.route(a0, a0))
        assertEquals(ChangeRoute.SCREEN, EditorChanges.route(null, a0))
        // The last edits of another note, sent when the page moved on from it: the app saves them to that note.
        assertEquals(ChangeRoute.APP, EditorChanges.route(a0, EditorChanges.noteKey("b", 0)))
        assertEquals(ChangeRoute.APP, EditorChanges.route(a0, null))
        // The same note before its body was replaced (a restored version): stale, not saved over the restored text.
        assertEquals(ChangeRoute.DROP, EditorChanges.route(a0, EditorChanges.noteKey("a", 1)))
        assertEquals("a:b", EditorChanges.noteId(EditorChanges.noteKey("a:b", 3)))
    }

    @Test
    fun aChangeWithNoScreenGoesToTheApp() {
        val got = mutableListOf<Pair<String, String>>()
        EditorChanges.unclaimed = { key, html -> got += key to html }
        try {
            deliverEditorEvent(null, EditorEvent.Change("<p>late</p>", "a:0"))
            deliverEditorEvent(null, EditorEvent.State(EditorState()))
            var seen: EditorEvent? = null
            deliverEditorEvent({ seen = it }, EditorEvent.Change("<p>here</p>", "b:0"))
            assertEquals(listOf("a:0" to "<p>late</p>"), got)
            assertEquals(EditorEvent.Change("<p>here</p>", "b:0"), seen)
        } finally {
            EditorChanges.unclaimed = null
        }
    }

    @Test
    fun passesTheKeyToTheLoadScript() {
        val js = loadScript("<p>it's</p>", dark = false, editable = true, key = "n1:2", slashLabels = "{}")
        assertTrue(js.contains("key: \"n1:2\""), js)
        assertTrue(js.contains("html: \"<p>it's</p>\""), js)
    }
}
