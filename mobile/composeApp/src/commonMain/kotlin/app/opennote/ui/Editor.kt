package app.opennote.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** What the formatting bar shows, as reported by the embedded editor (web/src/embed/main.ts, EditorState). */
@Serializable
data class EditorState(
    val bold: Boolean = false, val italic: Boolean = false, val underline: Boolean = false, val strike: Boolean = false,
    val highlight: Boolean = false, val link: Boolean = false,
    val paragraph: Boolean = false, val heading1: Boolean = false, val heading2: Boolean = false,
    val blockquote: Boolean = false, val codeBlock: Boolean = false,
    val bulletList: Boolean = false, val orderedList: Boolean = false, val taskList: Boolean = false,
    val heading3: Boolean = false,
    /** left, center, right or justify. */
    val align: String = "left",
    /** The cursor is in a table: the table menu applies. */
    val inTable: Boolean = false,
    val inTask: Boolean = false, val due: String? = null, val canUndo: Boolean = false, val canRedo: Boolean = false,
)

/** Messages from the page: ready, change (html, and the key of the note it belongs to), state, link (href). */
sealed interface EditorEvent {
    data object Ready : EditorEvent
    data class Change(val html: String, val key: String? = null) : EditorEvent
    data class State(val state: EditorState) : EditorEvent
    data class Link(val href: String) : EditorEvent
}

private val json = Json { ignoreUnknownKeys = true }

fun parseEditorMessage(text: String): EditorEvent? {
    val o = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return null
    return when (o["type"]?.jsonPrimitive?.content) {
        "ready" -> EditorEvent.Ready
        "change" -> EditorEvent.Change(o["html"]!!.jsonPrimitive.content, o["key"]?.jsonPrimitive?.content)
        "state" -> EditorEvent.State(json.decodeFromJsonElement(EditorState.serializer(), o["state"] as JsonObject))
        "link" -> EditorEvent.Link(o["href"]!!.jsonPrimitive.content)
        else -> null
    }
}

/** A JavaScript string literal for evaluating calls into the page. */
fun jsString(s: String): String = Json.encodeToString(kotlinx.serialization.json.JsonPrimitive(s))

/** Sends commands to the editor of one screen (the formatting bar holds one). */
class EditorController {
    internal var eval: ((String) -> Unit)? = null

    fun exec(command: String, arg: String? = null) {
        eval?.invoke("OpenNoteEditor.exec(${jsString(command)}${if (arg != null) ", ${jsString(arg)}" else ""})")
    }

    fun flush() = eval?.invoke("OpenNoteEditor.flush()")
    fun focus() = eval?.invoke("OpenNoteEditor.focus()")
}

/**
 * The note body: the web editor in the platform's WebView, loaded once and kept, with the note swapped in by `load`.
 * Android: androidx.webkit WebView with the page served from the app's assets. iOS: WKWebView with the page from the bundle.
 */
@Composable
expect fun NoteBodyEditor(
    noteKey: String,
    html: String,
    dark: Boolean,
    visible: Boolean,
    editable: Boolean,
    controller: EditorController,
    onEvent: (EditorEvent) -> Unit,
    modifier: Modifier = Modifier,
)

/**
 * What the editor page may load besides itself: attachments (`/api/attachments/<id>`, the same URLs as on the web) come from
 * the app's store. Set by the app once the store is open; called on the WebView's own threads.
 */
object EditorFiles {
    var attachment: ((id: String) -> Pair<ByteArray, String>?)? = null

    fun mimeOf(name: String) = when (name.substringAfterLast('.', "").lowercase()) {
        "html" -> "text/html"; "js" -> "text/javascript"; "css" -> "text/css"; "svg" -> "image/svg+xml"; else -> "application/octet-stream"
    }
}

/** The script that loads a note once the page is ready. [key] comes back with every change of this note. */
internal fun loadScript(html: String, dark: Boolean, editable: Boolean, key: String, slashLabels: String = strings.slashLabelsJson()) =
    "OpenNoteEditor.setTheme({dark: $dark}); OpenNoteEditor.load({html: ${jsString(html)}, editable: $editable, placeholder: '…', slash: $slashLabels, key: ${jsString(key)}});"

/**
 * Changes of a note whose screen is gone: the page sends the last edits of a note when it is closed or replaced, and they
 * can arrive after the host has moved on (the WebView answers asynchronously). The app saves them to the note named by
 * the change's key. Set by the app once the store is open.
 */
object EditorChanges {
    var unclaimed: ((key: String, html: String) -> Unit)? = null

    /** The note id in a key made by [noteKey]. */
    fun noteId(key: String) = key.substringBeforeLast(':')

    /** The key of one load of a note: its id and how many times its body was replaced from outside (a restored version). */
    fun noteKey(id: String, revision: Int) = "$id:$revision"

    /**
     * Who saves a change: the screen showing [screenKey] if the change is that note's, the app if it belongs to a note that
     * is no longer open, nobody if it is an older load of the same note (its body was replaced since: the change is stale).
     */
    fun route(changeKey: String?, screenKey: String?): ChangeRoute = when {
        changeKey == null || changeKey == screenKey -> if (screenKey != null) ChangeRoute.SCREEN else ChangeRoute.DROP
        screenKey != null && noteId(changeKey) == noteId(screenKey) -> ChangeRoute.DROP
        else -> ChangeRoute.APP
    }
}

enum class ChangeRoute { SCREEN, APP, DROP }

/** Delivers a message from the page: to the screen's listener or, for a change that no screen takes any more, to the app. */
internal fun deliverEditorEvent(listener: ((EditorEvent) -> Unit)?, e: EditorEvent) {
    if (listener != null) listener(e)
    else if (e is EditorEvent.Change && e.key != null) EditorChanges.unclaimed?.invoke(e.key, e.html)
}
