import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { visibleRange } from './editorBehavior';

/**
 * Paragraph formatting a note shares with a word processor and StarterKit leaves out: indenting a paragraph, one command
 * to indent whatever the caret is in (a list item, a line of code, a paragraph) and clearing the formatting of a
 * selection. Shared by the web editor and the editor embedded in the mobile apps.
 */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    noteFormat: {
      /** Nests a list item, indents a line of code or moves a paragraph one step to the right. */
      indent: () => ReturnType;
      /** The opposite of `indent`. */
      outdent: () => ReturnType;
      /** Takes the character formatting (links stay), the heading style, the alignment and the indent off the selection. */
      clearFormatting: () => ReturnType;
    };
  }
}

/** Steps a paragraph can be indented, stored as data-indent="1"…"6" (prosemirror.css draws them). */
export const MAX_INDENT = 6;
const INDENTED = ['paragraph', 'heading'];

const insideList = (state: EditorState, pos: number) => {
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (['listItem', 'taskItem'].includes($pos.node(depth).type.name)) return true;
  }
  return false;
};

/** The paragraphs and headings the selection touches, outside lists (an item is indented by nesting it). */
function plainBlocks(state: EditorState): { node: PMNode; pos: number }[] {
  const { from, to } = visibleRange(state);
  const found: { node: PMNode; pos: number }[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    if (INDENTED.includes(node.type.name) && !insideList(state, pos + 1)) found.push({ node, pos });
    return false;
  });
  return found;
}

function shiftIndent(state: EditorState, tr: Transaction, dispatch: unknown, by: number): boolean {
  const blocks = plainBlocks(state).filter(({ node }) => {
    const next = ((node.attrs.indent as number) || 0) + by;
    return next >= 0 && next <= MAX_INDENT;
  });
  if (!blocks.length) return false;
  if (dispatch) for (const { node, pos } of blocks) tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: ((node.attrs.indent as number) || 0) + by });
  return true;
}

/** Two spaces more or less at the start of every line of code the selection touches, as Tab does with one line. */
function shiftCode(state: EditorState, tr: Transaction, dispatch: unknown, by: number): boolean {
  const { $from, from, to } = state.selection;
  const start = $from.start();
  const lines = $from.parent.textContent.split('\n');
  const edits: { at: number; remove: number }[] = [];
  let offset = 0;
  for (const line of lines) {
    const lineStart = start + offset;
    const lineEnd = lineStart + line.length;
    if (lineEnd >= from && lineStart <= to) edits.push({ at: lineStart, remove: by > 0 ? 0 : Math.min(CODE_INDENT.length, line.length - line.trimStart().length) });
    offset += line.length + 1;
  }
  if (by < 0 && edits.every((edit) => edit.remove === 0)) return false;
  if (dispatch) {
    for (const { at, remove } of edits.reverse()) {
      if (by > 0) tr.insertText(CODE_INDENT, at);
      else if (remove) tr.delete(at, at + remove);
    }
  }
  return true;
}
const CODE_INDENT = '  ';

const move = (by: 1 | -1) => ({ editor, state, tr, dispatch, commands }: { editor: Editor; state: EditorState; tr: Transaction; dispatch?: unknown; commands: Editor['commands'] }) => {
  if (editor.isActive('codeBlock')) return shiftCode(state, tr, dispatch, by);
  for (const item of ['taskItem', 'listItem']) {
    if (editor.isActive(item)) return by > 0 ? commands.sinkListItem(item) : commands.liftListItem(item);
  }
  return shiftIndent(state, tr, dispatch, by);
};

export const NoteFormat = Extension.create({
  name: 'noteFormat',
  addGlobalAttributes() {
    return [
      {
        types: INDENTED,
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element: HTMLElement) => Math.max(0, Math.min(MAX_INDENT, Number(element.getAttribute('data-indent')) || 0)),
            renderHTML: (attributes: Record<string, unknown>) => (attributes.indent ? { 'data-indent': String(attributes.indent) } : {}),
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      indent: () => move(1),
      outdent: () => move(-1),
      clearFormatting: () => ({ state, tr, dispatch }) => {
        if (!dispatch) return true;
        const { from, to } = visibleRange(state);
        for (const mark of Object.values(state.schema.marks)) {
          // A link is content, not formatting: a word processor keeps it too.
          if (mark.name !== 'link' && from < to) tr.removeMark(from, to, mark);
        }
        tr.setStoredMarks([]);
        const paragraph = state.schema.nodes.paragraph!;
        for (const { node, pos } of plainBlocks(state)) {
          const plain = node.type === paragraph && !node.attrs.indent && !node.attrs.textAlign;
          if (!plain) tr.setNodeMarkup(pos, paragraph, null);
        }
        return true;
      },
    };
  },
  addKeyboardShortcuts() {
    return {
      'Mod-]': () => this.editor.commands.indent(),
      'Mod-[': () => this.editor.commands.outdent(),
      'Mod-\\': () => this.editor.commands.clearFormatting(),
      // Backspace at the start of an indented paragraph takes one step of indent off before it joins the block above.
      Backspace: () => {
        const { selection } = this.editor.state;
        const { $from } = selection;
        if (!selection.empty || $from.parentOffset !== 0 || !$from.parent.attrs.indent) return false;
        if (insideList(this.editor.state, $from.pos)) return false;
        return this.editor.commands.outdent();
      },
    };
  },
});
