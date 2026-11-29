import { Extension, InputRule, type Editor } from '@tiptap/core';
import type { ResolvedPos } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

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
  }
}

function cleanAttributes(root: ParentNode) {
  for (const element of [...root.querySelectorAll('*')]) {
    const tag = element.tagName.toLowerCase();
    const kept = KEPT[tag] ?? [];
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const languageClass = tag === 'code' && name === 'class' && attribute.value.startsWith('language-');
      if (!kept.includes(name) || (name === 'class' && !languageClass)) element.removeAttribute(attribute.name);
    }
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

/** Where splitting at a selection edge would break an item or a code line instead of a plain paragraph. */
const UNSELECTABLE_EDGE = new Set(['bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'codeBlock']);

function insideListOrCode($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (UNSELECTABLE_EDGE.has($pos.node(depth).type.name)) return true;
  }
  return false;
}

/**
 * A paragraph can hold several visual lines joined by hard breaks, and a selection can start or end in the middle of one.
 * The list commands of Tiptap wrap whole blocks, so a partial selection would turn the entire paragraph into one item and
 * put its bullet next to a line the user never selected. Splitting the block at the selection edges keeps the unselected
 * text out of the list, and the split and the wrapping share one transaction, so a single undo puts the note back.
 */
function splitSelectionEdges(tr: Transaction, state: EditorState): void {
  const { from, to } = state.selection;
  if (from === to) return;
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  if (insideListOrCode($from) || insideListOrCode($to)) return;
  const splitTo = $to.parent.isTextblock && $to.parentOffset > 0 && $to.parentOffset < $to.parent.content.size;
  const splitFrom = $from.parent.isTextblock && $from.parentOffset > 0;
  if (!splitFrom && !splitTo) return;
  // Later position first: splitting at `to` keeps `from` valid without remapping it by hand.
  if (splitTo) tr.split(to);
  if (splitFrom) tr.split(from);
  tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(from, 1), tr.mapping.map(to, -1)));
}

/**
 * Wraps the three list commands of the toolbar, the mobile formatting bar, the `/` menu and the keyboard shortcuts: they
 * all go through these command names. The wrapping itself is Tiptap's own `toggleList`, so toggling an existing list off
 * and converting between list types keep working exactly as before.
 */
const ListSelectionEdges = Extension.create({
  name: 'listSelectionEdges',
  addCommands() {
    return {
      toggleBulletList: () => ({ tr, state, chain, dispatch }) => {
        if (dispatch) splitSelectionEdges(tr, state);
        return chain().toggleList('bulletList', 'listItem').run();
      },
      toggleOrderedList: () => ({ tr, state, chain, dispatch }) => {
        if (dispatch) splitSelectionEdges(tr, state);
        return chain().toggleList('orderedList', 'listItem').run();
      },
      toggleTaskList: () => ({ tr, state, chain, dispatch }) => {
        if (dispatch) splitSelectionEdges(tr, state);
        return chain().toggleList('taskList', 'taskItem').run();
      },
    };
  },
});

export const writingBehaviour = [TaskInputRules, CleanPaste, ListSelectionEdges];
