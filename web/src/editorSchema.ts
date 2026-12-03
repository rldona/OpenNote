import type { Extensions } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Audio } from './AudioNode';
import { writingBehaviour } from './editorBehavior';
import { NoteFormat } from './editorFormat';
import { withSlashMenu, type SlashLabels } from './editorSlash';

/** Checklist item that can carry a due date, stored as data-due="YYYY-MM-DD". */
export const DueTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      due: {
        default: null,
        // A new item made with Enter starts without the date of the one above it.
        keepOnSplit: false,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-due'),
        renderHTML: (attrs: Record<string, unknown>) => (attrs.due ? { 'data-due': attrs.due as string } : {}),
      },
    };
  },
});

/**
 * The note schema: what a note's HTML may contain. The web editor and the editor embedded in the mobile apps
 * (src/embed) use this same list, so a note reads and saves the same everywhere (docs/SYNC-FORMAT.md 3.2).
 * The `/` menu is on by default with English labels; a host passes its own labels, or `false` to leave it out.
 */
export const noteExtensions = (
  placeholder = '…',
  options: { slash?: boolean | Partial<SlashLabels> } = {},
): Extensions => [
  // Links are handled by each host: internal note links navigate, external ones open outside.
  StarterKit.configure({
    link: { openOnClick: false },
    // Tab indents inside a code block, as in every code editor; elsewhere lists handle it and Tab keeps native navigation.
    codeBlock: { enableTabIndentation: true, tabSize: 2 },
  }),
  Image,
  Audio,
  Highlight,
  TaskList,
  DueTaskItem.configure({ nested: true }),
  // Paragraphs and headings can be centred, right-aligned or justified (style="text-align: …") and indented (data-indent).
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  NoteFormat,
  // Columns are resized by dragging their border; the width is stored in the cells (colwidth), as the schema always allowed.
  Table.configure({ resizable: true }),
  TableRow,
  TableHeader,
  TableCell,
  Placeholder.configure({ placeholder }),
  ...writingBehaviour,
  ...withSlashMenu([], options.slash),
];
