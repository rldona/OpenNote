import { Extension, InputRule, type Editor } from '@tiptap/core';
import type { Node as PMNode, NodeType, ResolvedPos } from '@tiptap/pm/model';
import { liftListItem, wrapRangeInList } from '@tiptap/pm/schema-list';
import { EditorState, Plugin, PluginKey, Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { canJoin } from '@tiptap/pm/transform';

/**
 * Writing behaviour for a note that the extensions in StarterKit do not cover: turning a checklist typed as a list
 * marker (`- [ ] `, `* [x] `) into a real task list, cleaning pasted HTML, and keeping a partial selection out of the
 * lines the user did not select when it becomes a list. Shared by the web editor and the editor embedded in the mobile
 * apps.
 */

/** Nearest ancestor with one of these names, if any. */
function ancestor(state: Editor['state'], names: string[]): string | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (names.includes(name)) return name;
  }
  return null;
}

const checkedFrom = (match: ArrayLike<string | undefined>) => (match[1] ?? '').toLowerCase() === 'x';

/**
 * Turns the list item the marker was typed into into a checklist item. The built-in task item input rule cannot wrap a
 * paragraph that already lives in a bullet list, and turning the whole list would change its other items, so the item is
 * split out of its list (keeping the items before and after as they were) and becomes a task list of its own.
 */
function taskFromTypedMarker(state: Editor['state'], range: { from: number; to: number }, checked: boolean): boolean {
  const $from = state.doc.resolve(range.from);
  let itemDepth = -1;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'taskItem') return false;
    if ($from.node(depth).type.name === 'listItem') {
      itemDepth = depth;
      break;
    }
  }
  const tr = state.tr;
  if (itemDepth < 0) return false;
  const length = range.to - range.from;
  tr.delete(range.from, range.to);
  const listDepth = itemDepth - 1;
  const list = $from.node(listDepth);
  const listStart = $from.before(listDepth);
  const index = $from.index(listDepth);
  const wrap = (from: number, to: number) => {
    const items = [];
    for (let i = from; i < to; i += 1) items.push(list.child(i));
    return list.type.create(list.attrs, items);
  };
  const before = index > 0 ? wrap(0, index) : null;
  const after = index < list.childCount - 1 ? wrap(index + 1, list.childCount) : null;
  const $after = tr.doc.resolve(range.from);
  const current = $after.node(itemDepth);
  const caretOffset = range.from - $after.start(itemDepth);
  const taskItem = state.schema.nodes.taskItem!.create({ checked }, current.content);
  const taskList = state.schema.nodes.taskList!.create(null, [taskItem]);
  const replacement = [...(before ? [before] : []), taskList, ...(after ? [after] : [])];
  tr.replaceWith(listStart, listStart + list.nodeSize - length, replacement);
  tr.setSelection(TextSelection.create(tr.doc, listStart + (before?.nodeSize ?? 0) + 2 + caretOffset));
  return true;
}

/**
 * `[ ] ` inside a bullet list means the whole line is a checklist item that was first typed as a bullet.
 */
const taskFromBullet = new InputRule({
  find: /^\s*\[([ xX]?)\]\s$/,
  handler: ({ state, range, match }) => {
    const $from = state.doc.resolve(range.from);
    let inList = false;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const name = $from.node(depth).type.name;
      if (name === 'taskItem') return null;
      if (name === 'listItem') inList = true;
    }
    if (!inList) return null;
    return taskFromTypedMarker(state, range, checkedFrom(match)) ? undefined : null;
  },
});

/** The whole marker arriving at once (paste as plain text, IME, autocomplete): `- [ ] ` or `* [x] `. */
const taskFromMarker = new InputRule({
  find: /^\s*[-*+]\s+\[([ xX]?)\]\s$/,
  handler: ({ state, range, match, chain }) => {
    if (ancestor(state, ['taskItem'])) return null;
    if (taskFromTypedMarker(state, range, checkedFrom(match))) return undefined;
    state.tr.delete(range.from, range.to);
    const applied = chain().toggleTaskList().updateAttributes('taskItem', { checked: checkedFrom(match) }).run();
    return applied ? undefined : null;
  },
});

const TaskInputRules = Extension.create({
  name: 'taskInputRules',
  priority: 1000,
  addInputRules() {
    return [taskFromMarker, taskFromBullet];
  },
});

/** Tags Word, Google Docs and other editors add that mean nothing for a note. */
const DROPPED = new Set([
  'head', 'meta', 'link', 'style', 'script', 'title', 'base', 'noscript', 'template', 'iframe', 'object', 'embed', 'canvas',
]);

/** Elements whose only job is carrying presentation styles. Their children are kept. */
const UNWRAPPED = new Set(['span', 'font']);

/** Attributes a note's schema reads; everything else is an editor artefact. */
const KEPT: Record<string, readonly string[]> = {
  a: ['href', 'title', 'target', 'rel'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  audio: ['src', 'controls'],
  li: ['data-type', 'data-checked', 'data-due'],
  ul: ['data-type'],
  ol: ['start', 'type'],
  td: ['colspan', 'rowspan', 'colwidth'],
  th: ['colspan', 'rowspan', 'colwidth'],
  code: ['class'],
  input: ['type', 'checked', 'disabled'],
};

const isBold = (value: string) => value === 'bold' || value === 'bolder' || (/^\d+$/.test(value) && Number(value) >= 600);
const isItalic = (value: string) => value === 'italic' || value === 'oblique';

/** Elements that can live inside a paragraph. Wrapping their children in strong/em keeps the HTML valid. */
const PHRASING = new Set([
  'span', 'a', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'ins', 'font', 'code', 'mark', 'small', 'sub', 'sup', 'br', 'img',
]);
const isPhrasing = (node: Node) =>
  node.nodeType === Node.TEXT_NODE
  || (node.nodeType === Node.ELEMENT_NODE && PHRASING.has((node as Element).tagName.toLowerCase()));
/** A block with a single paragraph, a list or a table cannot have all of its children wrapped in an inline mark. */
const canWrapChildren = (element: Element) => [...element.childNodes].every(isPhrasing);

/** Converts the bold/italic that other editors express only with inline styles into semantic marks. */
function semanticStyles(root: ParentNode) {
  // Google Docs wraps the whole fragment in <b style="font-weight:normal">; it is a neutral wrapper, not bold text.
  for (const element of [...root.querySelectorAll('b[style], i[style]')]) {
    const { fontWeight, fontStyle } = (element as HTMLElement).style;
    const neutral = element.tagName === 'B' ? fontWeight === 'normal' || fontWeight === '400' : fontStyle === 'normal';
    if (!neutral) continue;
    while (element.firstChild) element.parentNode?.insertBefore(element.firstChild, element);
    element.remove();
  }
  for (const element of [...root.querySelectorAll('*')]) {
    if (element.closest('pre, code') || !canWrapChildren(element)) continue;
    const { fontWeight, fontStyle } = (element as HTMLElement).style;
    const doc = element.ownerDocument;
    if (isBold(fontWeight) && !element.closest('b, strong')) {
      const strong = doc.createElement('strong');
      while (element.firstChild) strong.append(element.firstChild);
      element.append(strong);
    }
    if (isItalic(fontStyle) && !element.closest('i, em')) {
      const em = doc.createElement('em');
      while (element.firstChild) em.append(element.firstChild);
      element.append(em);
    }
    const wrapIn = (tag: string) => {
      const wrapper = doc.createElement(tag);
      while (element.firstChild) wrapper.append(element.firstChild);
      element.append(wrapper);
    };
    const style = (element as HTMLElement).style;
    const decoration = `${style.getPropertyValue('text-decoration')} ${style.getPropertyValue('text-decoration-line')}`;
    // A link is underlined by every editor; that is its look, not something the writer underlined.
    if (/\bunderline\b/.test(decoration) && !element.closest('u, ins, a')) wrapIn('u');
    if (/\bline-through\b/.test(decoration) && !element.closest('s, del, strike')) wrapIn('s');
    // Only on a span: the background of a table cell or of a whole block is layout, not a highlighter.
    if (UNWRAPPED.has(element.tagName.toLowerCase()) && isHighlight(style.getPropertyValue('background-color') || style.getPropertyValue('background')) && !element.closest('mark')) {
      wrapIn('mark');
    }
  }
}

/** A background a writer would call highlighted: any colour except none, white and the page's own. */
const NO_HIGHLIGHT = new Set(['', 'transparent', 'none', 'inherit', 'initial', 'unset', 'white', '#fff', '#ffffff', 'rgb(255,255,255)', 'rgba(0,0,0,0)', 'rgba(255,255,255,1)']);
const isHighlight = (value: string) => !NO_HIGHLIGHT.has(value.toLowerCase().replace(/\s+/g, ''));

const WORD_LIST = /mso-list:\s*l\d+\s+level(\d+)/i;
/** `1.`, `a)`, `iv.`: the marker Word wrote in front of a numbered line. Anything else is a bullet. */
const NUMBERED_MARKER = /^(\d+|[a-z]{1,3}|[ivxlcdm]+)[.)]$/i;

/**
 * Word (the desktop app) does not copy a list as a list: every line is a paragraph with the bullet or the number typed in
 * front of it, and the list it belongs to and its level in an `mso-list` style. This rebuilds the lists, nested by level,
 * and drops the typed markers. Runs first, while the comments and the styles that mark them are still there.
 */
function wordLists(root: HTMLElement) {
  const doc = root.ownerDocument;
  const paragraphs = [...root.querySelectorAll('p')].filter((p) => WORD_LIST.test(p.getAttribute('style') ?? ''));
  type Open = { level: number; list: HTMLElement; item: HTMLElement | null };
  let stack: Open[] = [];
  for (const paragraph of paragraphs) {
    const level = Number(WORD_LIST.exec(paragraph.getAttribute('style') ?? '')![1]);
    // The marker: everything between Word's `[if !supportLists]` and `[endif]`, or the span it tags as ignorable.
    let marker = '';
    const walker = doc.createTreeWalker(paragraph, NodeFilter.SHOW_COMMENT);
    let open: Node | null = null;
    const ranges: [Node, Node][] = [];
    while (walker.nextNode()) {
      const text = walker.currentNode.nodeValue ?? '';
      if (/if\s+!supportLists/i.test(text)) open = walker.currentNode;
      else if (/endif/i.test(text) && open) {
        ranges.push([open, walker.currentNode]);
        open = null;
      }
    }
    for (const [from, to] of ranges) {
      if (from.parentNode !== to.parentNode) continue;
      while (from.nextSibling && from.nextSibling !== to) {
        marker += from.nextSibling.textContent ?? '';
        from.nextSibling.remove();
      }
    }
    for (const ignored of [...paragraph.querySelectorAll('[style*="mso-list" i]')]) {
      if (!/mso-list:\s*ignore/i.test(ignored.getAttribute('style') ?? '')) continue;
      marker += ignored.textContent ?? '';
      ignored.remove();
    }
    const tag = NUMBERED_MARKER.test(marker.replace(/[\s\u00a0]/g, '')) ? 'ol' : 'ul';

    // A paragraph that does not follow the previous list line starts a new list.
    let sibling = paragraph.previousSibling;
    while (sibling && sibling.nodeType === Node.TEXT_NODE && !(sibling.nodeValue ?? '').trim()) sibling = sibling.previousSibling;
    if (stack.length && sibling !== stack[0]!.list) stack = [];

    while (stack.length && stack[stack.length - 1]!.level > level) stack.pop();
    let top = stack[stack.length - 1];
    if (top && top.level === level && top.list.tagName.toLowerCase() !== tag && stack.length > 1) {
      stack.pop();
      top = stack[stack.length - 1];
    }
    if (!top || top.level < level || top.list.tagName.toLowerCase() !== tag) {
      const list = doc.createElement(tag);
      if (top?.item && top.level < level) top.item.append(list);
      else {
        stack = [];
        paragraph.before(list);
      }
      top = { level, list, item: null };
      stack.push(top);
    }
    const item = doc.createElement('li');
    while (paragraph.firstChild) item.append(paragraph.firstChild);
    top.list.append(item);
    top.item = item;
    paragraph.remove();
  }
}

const ALIGNABLE = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const ALIGNMENTS = new Set(['center', 'right', 'justify']);

function cleanAttributes(root: ParentNode) {
  for (const element of [...root.querySelectorAll('*')]) {
    const tag = element.tagName.toLowerCase();
    const kept = KEPT[tag] ?? [];
    // Of all the styles of a paragraph, its alignment is the one a note keeps.
    const align = ALIGNABLE.has(tag) ? (element as HTMLElement).style.textAlign.toLowerCase() : '';
    const indent = ALIGNABLE.has(tag) ? element.getAttribute('data-indent') : null;
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const languageClass = tag === 'code' && name === 'class' && attribute.value.startsWith('language-');
      if (!kept.includes(name) || (name === 'class' && !languageClass)) element.removeAttribute(attribute.name);
    }
    if (ALIGNMENTS.has(align)) element.setAttribute('style', `text-align: ${align}`);
    if (indent && /^[1-6]$/.test(indent)) element.setAttribute('data-indent', indent);
  }
}

function unwrap(root: ParentNode) {
  for (const element of [...root.querySelectorAll([...UNWRAPPED].join(','))]) {
    const parent = element.parentNode;
    if (!parent) continue;
    while (element.firstChild) parent.insertBefore(element.firstChild, element);
    element.remove();
  }
}

const empty = (element: Element) => (element.textContent ?? '').replace(/[\s\u00a0\u200b]/g, '') === '';

/** `li > p` is how Word and Docs wrap a list line; the schema stores the paragraph directly, so keep the text. */
function flattenListParagraphs(root: ParentNode) {
  for (const li of [...root.querySelectorAll('li')]) {
    const paragraphs = [...li.children].filter((child) => child.tagName === 'P');
    if (paragraphs.length !== 1) continue;
    const paragraph = paragraphs[0]!;
    while (paragraph.firstChild) li.insertBefore(paragraph.firstChild, paragraph);
    paragraph.remove();
  }
}

function dropEmptyBlocks(root: ParentNode, wordMarked: ReadonlySet<Element>) {
  for (const element of [...root.querySelectorAll('p, div')]) {
    if (!empty(element) || element.querySelector('br, img, audio, table, ul, ol')) continue;
    // Without a Word/Docs marker an empty paragraph is intentional content (for example, copied from OpenNote itself).
    if (wordMarked.has(element)) element.remove();
  }
}

/**
 * Cleans the HTML of a paste before ProseMirror reads it: drops Word/Docs metadata and presentation attributes, turns
 * inline bold/italic into semantic marks and keeps what the note schema understands. Structural content is untouched.
 */
export function cleanPastedHTML(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const body = doc.body;
  const wordMarked = new Set<Element>();
  for (const element of [...body.querySelectorAll('*')]) {
    if (/mso-/i.test(element.getAttribute('style') ?? '') || /mso/i.test(element.getAttribute('class') ?? '')) {
      wordMarked.add(element);
    }
  }
  wordLists(body);
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  const comments: Node[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((comment) => comment.parentNode?.removeChild(comment));
  for (const element of [...body.querySelectorAll('*')]) {
    if (DROPPED.has(element.tagName.toLowerCase()) || element.tagName.includes(':')) element.remove();
  }
  semanticStyles(body);
  cleanAttributes(body);
  unwrap(body);
  flattenListParagraphs(body);
  dropEmptyBlocks(body, wordMarked);
  return body.innerHTML;
}

/**
 * The files a paste or a drop should add to the note. Word, Excel and other programs put a picture of what was copied
 * next to its text, and a clipboard with a picture in it is not always a picture being pasted: when it also carries HTML
 * with text, the text is what the writer copied and the editor pastes it as usual. A screenshot, a file from the file
 * manager or a picture copied from a page have no text of their own and are uploaded.
 */
export function filesToInsert(data: DataTransfer | null | undefined): File[] {
  const files = [...(data?.files ?? [])];
  if (!files.length) return [];
  const html = data?.getData('text/html') ?? '';
  if (html) {
    const text = new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
    if (text.replace(/[\s\u00a0\u200b]/g, '') !== '') return [];
  }
  return files;
}

/** Applies `cleanPastedHTML` to every paste, in the web editor and in the embedded one. */
const CleanPaste = Extension.create({
  name: 'cleanPaste',
  transformPastedHTML(html) {
    return cleanPastedHTML(html);
  },
});

/**
 * Indent/outdent inside a code block, through the Tab/Shift-Tab keymap StarterKit installs (two spaces), so the mobile
 * formatting bar behaves exactly like the keyboard. Returns false outside a code block.
 */
export function indentCodeBlock(editor: Editor, outdent = false): boolean {
  if (!editor.isActive('codeBlock')) return false;
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: outdent, bubbles: true, cancelable: true });
  return editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, event)) === true;
}

/** The three kinds of list of a note, with the item each one holds. */
const LIST_ITEMS: Record<string, string> = { bulletList: 'listItem', orderedList: 'listItem', taskList: 'taskItem' };
const isList = (node: PMNode) => node.type.name in LIST_ITEMS;

/** Where splitting at a selection edge would break an item or a code line instead of a plain paragraph. */
const UNSELECTABLE_EDGE = new Set(['bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'codeBlock']);

function insideListOrCode($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (UNSELECTABLE_EDGE.has($pos.node(depth).type.name)) return true;
  }
  return false;
}

/** Name of the nearest list around a position, or null outside lists. */
function listAround($pos: ResolvedPos): string | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (isList($pos.node(depth))) return $pos.node(depth).type.name;
  }
  return null;
}

/**
 * A selection made by dragging to the start of the next line, or with Shift+Down, ends at offset 0 of a block the user
 * sees as not selected: nothing in it is highlighted. Block commands work on every block the selection touches, so that
 * block would change too. This gives back the range the user sees: it ends where the previous text ends.
 */
export function visibleRange(state: EditorState): { from: number; to: number } {
  const { selection } = state;
  const { from, to, $to } = selection;
  if (!(selection instanceof TextSelection) || from === to) return { from, to };
  if (!$to.parent.isTextblock || $to.parentOffset !== 0 || $to.depth === 0) return { from, to };
  const previous = Selection.findFrom(state.doc.resolve($to.before()), -1, true);
  if (!previous || previous.head < from) return { from, to };
  return { from, to: previous.head };
}

/** Puts the range the user sees in the transaction, so the block command that follows leaves the next block alone. */
function selectVisibleRange(tr: Transaction, state: EditorState): void {
  const { from, to } = visibleRange(state);
  if (to !== state.selection.to) tr.setSelection(TextSelection.create(tr.doc, from, to));
}

/**
 * A paragraph can hold several visual lines joined by hard breaks, and a selection can start or end in the middle of one.
 * Wrapping works on whole blocks, so a partial selection would turn the entire paragraph into one item and put its bullet
 * next to a line the user never selected. Splitting the block at the selection edges keeps the unselected text out of the
 * list. Each edge is looked at on its own: one of them being inside a list does not stop the other from being split. The
 * hard break that separated the selected line from its neighbour goes away with the split, since the block boundary now
 * does its job. Returns the range after the splits.
 */
function splitSelectionEdges(tr: Transaction, from: number, to: number): { from: number; to: number } {
  if (from === to) return { from, to };
  const start = tr.steps.length;
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  const splitTo = !insideListOrCode($to) && $to.parent.isTextblock && $to.parentOffset > 0 && $to.parentOffset < $to.parent.content.size;
  const splitFrom = !insideListOrCode($from) && $from.parent.isTextblock && $from.parentOffset > 0;
  // Later position first: what happens at `to` leaves `from` where it was.
  if (splitTo) {
    if ($to.nodeAfter?.type.name === 'hardBreak') tr.delete(to, to + 1);
    tr.split(to);
  }
  if (splitFrom) {
    const breakBefore = $from.nodeBefore?.type.name === 'hardBreak';
    // A line that is only the break (the caret sits right after the paragraph's first break) keeps it: there is no
    // text before it to separate from.
    if (breakBefore && $from.parentOffset > 1) {
      tr.delete(from - 1, from);
      tr.split(from - 1);
    } else {
      tr.split(from);
    }
  }
  const mapping = tr.mapping.slice(start);
  return { from: mapping.map(from, 1), to: mapping.map(to, -1) };
}

/** Every text block the range touches, with the list it lives in (if any). */
function touchedTextblocks(doc: PMNode, from: number, to: number) {
  const found: { node: PMNode; pos: number; list: string | null; parent: PMNode; index: number }[] = [];
  const add = (node: PMNode, pos: number) => {
    const $inside = doc.resolve(pos + 1);
    found.push({ node, pos, list: listAround($inside), parent: $inside.node($inside.depth - 1), index: $inside.index($inside.depth - 1) });
  };
  if (from === to) {
    const $from = doc.resolve(from);
    if ($from.parent.isTextblock) add($from.parent, $from.before());
    return found;
  }
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    // A block that only shares a boundary with the range (it ends where the range starts, or the other way) is not in it.
    if (pos + node.nodeSize > from && pos < to) add(node, pos);
    return false;
  });
  return found;
}

/** Selected paragraphs outside lists become one paragraph per visual line, so each line gets its own list item. */
function splitLinesIntoParagraphs(tr: Transaction, from: number, to: number): { from: number; to: number } {
  const start = tr.steps.length;
  const targets = touchedTextblocks(tr.doc, from, to).filter(
    (block) => block.list === null && block.node.type.name === 'paragraph' && block.pos >= from - 1 && block.pos + block.node.nodeSize <= to + 1,
  );
  for (const { node, pos } of targets.reverse()) {
    const lines: PMNode[] = [];
    let lineStart = 0;
    let offset = 0;
    let breaks = 0;
    const close = (end: number) => {
      if (end > lineStart) lines.push(node.type.create(node.attrs, node.content.cut(lineStart, end)));
    };
    node.forEach((child) => {
      if (child.type.name === 'hardBreak') {
        close(offset);
        lineStart = offset + child.nodeSize;
        breaks += 1;
      }
      offset += child.nodeSize;
    });
    close(offset);
    if (breaks === 0 || lines.length === 0) continue;
    tr.replaceWith(pos, pos + node.nodeSize, lines);
  }
  const mapping = tr.mapping.slice(start);
  return { from: mapping.map(from, -1), to: mapping.map(to, 1) };
}

/** Whether the range reaches the text of the item itself, and not only a list nested in it. */
function itemTouched(item: PMNode, pos: number, from: number, to: number): boolean {
  let touched = false;
  item.forEach((child, offset) => {
    if (!child.isTextblock) return;
    const start = pos + 1 + offset;
    const end = start + child.nodeSize;
    if (from === to ? start < from && from < end : end > from && start < to) touched = true;
  });
  return touched;
}

/**
 * Turns the items the range touches into items of `listType`, in every list of another kind. Only those: the items
 * before and after them stay in a list of the kind they had, and so does a list nested in an item whose own text is not
 * selected. A converted item keeps its content, nested lists included. Returns the range after the lists were split.
 */
function convertLists(tr: Transaction, from: number, to: number, listType: NodeType, itemType: NodeType): { from: number; to: number } {
  const positions: number[] = [];
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (isList(node) && node.type !== listType) positions.push(pos);
    return !node.isTextblock;
  });
  // Splitting a list moves what comes after it. The conversion itself does not change any size, and it replaces the
  // list as a whole, so the range is carried by hand instead of through the transaction's mapping, which would collapse
  // it to the edges of the replaced list.
  const split = (at: number) => {
    tr.split(at, 1);
    const map = tr.steps[tr.steps.length - 1]!.getMap();
    from = map.map(from, 1);
    to = map.map(to, -1);
  };
  // Last and deepest first: a list is looked at when everything inside and after it is already done.
  for (const pos of positions.reverse()) {
    const list = tr.doc.nodeAt(pos);
    if (!list) continue;
    let first = -1;
    let last = -1;
    const starts: number[] = [];
    list.forEach((item, offset, index) => {
      starts.push(pos + 1 + offset);
      if (!itemTouched(item, pos + 1 + offset, from, to)) return;
      if (first < 0) first = index;
      last = index;
    });
    if (first < 0) continue;
    const afterLast = starts[last]! + list.child(last).nodeSize;
    if (last < list.childCount - 1) split(afterLast);
    let start = pos;
    if (first > 0) {
      split(starts[first]!);
      start = starts[first]! + 1;
    }
    const selected = tr.doc.nodeAt(start);
    if (!selected) continue;
    const items: PMNode[] = [];
    selected.forEach((item) => items.push(itemType.create(null, item.content, item.marks)));
    tr.replaceWith(start, start + selected.nodeSize, listType.create(null, items));
  }
  return { from, to };
}

/** Wraps the text blocks of the range that are outside any list, each run of neighbours as one list. */
function wrapPlainBlocks(tr: Transaction, from: number, to: number, listType: NodeType): { from: number; to: number } {
  const start = tr.steps.length;
  const touched = touchedTextblocks(tr.doc, from, to);
  const outside = touched.filter((block) => block.list === null);
  // Blank lines inside a longer selection (and the empty paragraph that closes a note) stay blank instead of becoming
  // empty items.
  const plain = touched.length > 1 ? outside.filter((block) => block.node.content.size > 0) : outside;
  const runs: (typeof plain)[] = [];
  for (const block of plain) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (run && last && last.parent === block.parent && last.index + 1 === block.index && last.pos + last.node.nodeSize === block.pos) run.push(block);
    else runs.push([block]);
  }
  const paragraph = tr.doc.type.schema.nodes.paragraph!;
  for (const run of runs.reverse()) {
    const first = run[0]!;
    const last = run[run.length - 1]!;
    // An item starts with a paragraph: a heading or a code block keeps its text and loses its block style.
    // Its indent goes too: in a list, the level of the item says how far in it is.
    for (const block of run) {
      if (block.node.type !== paragraph || block.node.attrs.indent) tr.setNodeMarkup(block.pos, paragraph, { ...block.node.attrs, indent: 0 });
    }
    const range = tr.doc.resolve(first.pos + 1).blockRange(tr.doc.resolve(last.pos + last.node.nodeSize - 1));
    if (range) wrapRangeInList(tr, range, listType);
  }
  const mapping = tr.mapping.slice(start);
  return { from: mapping.map(from, -1), to: mapping.map(to, 1) };
}

/** Joins lists of `listType` that ended up next to each other in or around the range, so they read as one list. */
function joinNeighbourLists(tr: Transaction, from: number, to: number, listType: NodeType): { from: number; to: number } {
  const start = tr.steps.length;
  const size = tr.doc.content.size;
  const seams = new Set<number>();
  tr.doc.nodesBetween(Math.max(0, from - 1), Math.min(size, to + 1), (node, pos) => {
    if (node.type === listType) {
      const $before = tr.doc.resolve(pos);
      const $after = tr.doc.resolve(pos + node.nodeSize);
      if ($before.nodeBefore?.type === listType) seams.add(pos);
      if ($after.nodeAfter?.type === listType) seams.add(pos + node.nodeSize);
    }
    return !node.isTextblock;
  });
  for (const seam of [...seams].sort((a, b) => b - a)) {
    if (canJoin(tr.doc, seam)) tr.join(seam);
  }
  const mapping = tr.mapping.slice(start);
  return { from: mapping.map(from, -1), to: mapping.map(to, 1) };
}

/**
 * The list buttons, as a writer expects them from a word processor:
 *  - everything selected is already in a list of this kind: the list is taken away, nested items included;
 *  - otherwise the selected lines become items of one list of this kind. Lines of a paragraph joined by hard breaks become
 *    one item each, text outside the selection stays out, the selected items of a list of another kind change kind (the
 *    others keep theirs) with their nesting, and a paragraph selected together with a list joins that list instead of
 *    swallowing it.
 * One transaction, so one undo.
 */
const toggleListOf = (listName: string) => ({ tr, state, chain, dispatch }: { tr: Transaction; state: EditorState; chain: () => Record<'toggleList' | 'liftListItem', (...args: string[]) => { run: () => boolean }>; dispatch?: unknown }) => {
  const itemName = LIST_ITEMS[listName]!;
  const listType = state.schema.nodes[listName];
  const itemType = state.schema.nodes[itemName];
  if (!listType || !itemType) return false;
  const visible = visibleRange(state);
  const blocks = touchedTextblocks(state.doc, visible.from, visible.to);
  if (!blocks.length) return chain().toggleList(listName, itemName).run();
  // Blank paragraphs caught in a longer selection (the one that closes a note, say) do not decide anything.
  const written = blocks.length > 1 ? blocks.filter((block) => block.list !== null || block.node.content.size > 0) : blocks;
  if (written.length > 0 && written.every((block) => block.list === listName)) {
    if (!dispatch) return true;
    // One item at a time, from the top: an item nested in another comes out one level per lift, and a selection that
    // spans items of different depths cannot be lifted as a single range.
    const start = tr.steps.length;
    const mapped = () => {
      const mapping = tr.mapping.slice(start);
      return { from: mapping.map(visible.from, -1), to: mapping.map(visible.to, 1) };
    };
    for (let lifts = 0; lifts < 500; lifts += 1) {
      const range = mapped();
      const next = touchedTextblocks(tr.doc, range.from, range.to).find((block) => block.list === listName);
      if (!next) break;
      // ProseMirror's command expects a transaction without earlier steps: run it on the document as it is now and
      // bring its steps over.
      const now = EditorState.create({ doc: tr.doc, selection: TextSelection.create(tr.doc, next.pos + 1) });
      if (!liftListItem(itemType)(now, (lift) => lift.steps.forEach((step) => tr.step(step)))) break;
    }
    const range = mapped();
    tr.setSelection(range.from === range.to ? TextSelection.near(tr.doc.resolve(range.from)) : TextSelection.between(tr.doc.resolve(range.from), tr.doc.resolve(range.to)));
    return true;
  }
  if (!dispatch) return true;
  const caret = visible.from === visible.to;
  let range = splitSelectionEdges(tr, visible.from, visible.to);
  if (!caret) range = splitLinesIntoParagraphs(tr, range.from, range.to);
  range = convertLists(tr, range.from, range.to, listType, itemType);
  range = wrapPlainBlocks(tr, range.from, range.to, listType);
  range = joinNeighbourLists(tr, range.from, range.to, listType);
  const $from = tr.doc.resolve(range.from);
  tr.setSelection(caret ? TextSelection.near($from) : TextSelection.between($from, tr.doc.resolve(range.to)));
  return true;
};

/**
 * Wraps the three list commands of the toolbar, the mobile formatting bar, the `/` menu and the keyboard shortcuts: they
 * all go through these command names.
 */
const ListSelectionEdges = Extension.create({
  name: 'listSelectionEdges',
  addCommands() {
    return {
      toggleBulletList: () => toggleListOf('bulletList'),
      toggleOrderedList: () => toggleListOf('orderedList'),
      toggleTaskList: () => toggleListOf('taskList'),
    } as never;
  },
});

/**
 * The block style commands (normal text, headings, quote, code) for the range the user sees, see `visibleRange`. They are
 * the same commands as the ones of StarterKit, run after the selection has been trimmed.
 */
const BlockSelectionEdges = Extension.create({
  name: 'blockSelectionEdges',
  addCommands() {
    // `chain()` and not `commands`: a chain started here reads the selection this command has just put in the transaction.
    type Chain = Record<string, (...args: unknown[]) => { run: () => boolean }>;
    type Props = { tr: Transaction; state: EditorState; dispatch?: unknown; chain: () => Chain };
    const trimmed = (run: (chain: Chain) => { run: () => boolean }) => ({ tr, state, dispatch, chain }: Props) => {
      if (dispatch) selectVisibleRange(tr, state);
      return run(chain()).run();
    };
    return {
      setParagraph: () => trimmed((chain) => chain.setNode!('paragraph')),
      toggleHeading: (attributes: { level: number }) => trimmed((chain) => chain.toggleNode!('heading', 'paragraph', attributes)),
      toggleBlockquote: () => trimmed((chain) => chain.toggleWrap!('blockquote')),
      toggleCodeBlock: (attributes?: { language?: string }) => trimmed((chain) => chain.toggleNode!('codeBlock', 'paragraph', attributes)),
    } as never;
  },
});

/**
 * A click on the editor's own padding (the gutters beside the text, the space between two blocks, the empty area below
 * the last line) puts the caret on the nearest line. The browser does that on the first click and then stops: with the
 * editor already focused, such a click leaves the caret where it was.
 */
const ClickAround = Extension.create({
  name: 'clickAround',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('clickAround'),
        props: {
          handleClick(view, pos, event) {
            if (event.target !== view.dom || event.button !== 0 || event.shiftKey) return false;
            const { doc } = view.state;
            const selection = Selection.near(doc.resolve(pos), pos >= doc.content.size ? -1 : 1);
            view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
            view.focus();
            return true;
          },
        },
      }),
    ];
  },
});

export const writingBehaviour = [TaskInputRules, CleanPaste, ListSelectionEdges, BlockSelectionEdges, ClickAround];
