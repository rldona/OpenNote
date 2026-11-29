import { Extension, type Editor, type Extensions } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { placeMenu } from './menuPlacement';

/**
 * The `/` menu: a ProseMirror plugin with a plain DOM list, shared by the React editor and the one embedded in the mobile
 * apps. It is deliberately not built on @tiptap/suggestion so both hosts get the same behaviour without another dependency.
 */

/** Labels the menu shows, in the language of the host. */
export interface SlashLabels {
  paragraph: string;
  heading1: string;
  heading2: string;
  bullets: string;
  numbers: string;
  checklist: string;
  quote: string;
  code: string;
  table: string;
  rule: string;
  /** Accessible name for the list itself. */
  insert: string;
}

/** English labels, the same words as the toolbar (web/src/i18n.ts). */
export const defaultSlashLabels: SlashLabels = {
  paragraph: 'Normal text',
  heading1: 'Heading 1',
  heading2: 'Heading 2',
  bullets: 'Bullet list',
  numbers: 'Numbered list',
  checklist: 'Checklist',
  quote: 'Quote',
  code: 'Code block',
  table: 'Table',
  rule: 'Divider',
  insert: 'Insert',
};

export interface SlashCommand {
  id: string;
  /** Shown in the menu and searched as the user types. */
  label: string;
  /** Extra words in English and Spanish so `/titulo`, `/heading` and `/lista` all find their command. */
  keywords: readonly string[];
  /** Short text mark, so the menu needs no icon set. */
  icon: string;
  /** False when the command does not apply here; the caller then restores the `/query` it removed. */
  run: (editor: Editor) => boolean;
}

/** Where the caret is, so commands that would damage a list, quote or cell are not offered. */
export interface SlashContext {
  inTable: boolean;
  inList: boolean;
  inBlockquote: boolean;
}

const emptyContext: SlashContext = { inTable: false, inList: false, inBlockquote: false };

/** The commands of the menu, in the order shown, with the labels of the host. */
export const slashCommands = (labels: SlashLabels): SlashCommand[] => [
  {
    id: 'paragraph', label: labels.paragraph, icon: '¶',
    keywords: ['text', 'paragraph', 'normal', 'texto', 'parrafo', 'párrafo'],
    run: (editor) => {
      // A paragraph already lives inside a list item: leave the list first, instead of deleting the text with the query.
      if (editor.isActive('taskItem')) return editor.chain().focus().liftListItem('taskItem').run() || editor.isActive('paragraph');
      if (editor.isActive('listItem')) return editor.chain().focus().liftListItem('listItem').run() || editor.isActive('paragraph');
      return editor.chain().focus().setParagraph().run() || editor.isActive('paragraph');
    },
  },
  {
    id: 'heading1', label: labels.heading1, icon: 'H1',
    keywords: ['heading', 'title', 'h1', 'titulo', 'título'],
    run: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    id: 'heading2', label: labels.heading2, icon: 'H2',
    keywords: ['heading', 'title', 'h2', 'titulo', 'título'],
    run: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: 'bullets', label: labels.bullets, icon: '•≡',
    keywords: ['bullet', 'list', 'ul', 'vinetas', 'viñetas', 'lista'],
    run: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    id: 'numbers', label: labels.numbers, icon: '1.',
    keywords: ['numbered', 'ordered', 'list', 'ol', 'numerada', 'lista'],
    run: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    id: 'checklist', label: labels.checklist, icon: '☑',
    keywords: ['check', 'task', 'todo', 'checkbox', 'tarea', 'lista'],
    run: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
  {
    id: 'quote', label: labels.quote, icon: '❝',
    keywords: ['quote', 'blockquote', 'cita'],
    run: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
  {
    id: 'code', label: labels.code, icon: '</>',
    keywords: ['code', 'pre', 'codigo', 'código'],
    run: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: 'table', label: labels.table, icon: '▦',
    keywords: ['table', 'tabla'],
    run: (editor) => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: 'rule', label: labels.rule, icon: '—',
    keywords: ['divider', 'separator', 'rule', 'hr', 'separador', 'linea', 'línea'],
    run: (editor) => editor.chain().focus().setHorizontalRule().run(),
  },
];

/** Lowercase and strip accents, so `código` and `codigo` match the same command. */
export function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * The `/query` the caret is writing, if any. `textBefore` is the text of the current block up to the caret: the slash must
 * start the block, a line after a hard break (U+FFFC) or follow whitespace and the query cannot contain spaces, which also rules out URLs and mid-word slashes.
 */
export function slashTrigger(textBefore: string): { start: number; query: string } | null {
  const match = /(?:^|[\s\u00a0\ufffc])\/([^\s\ufffc/]{0,24})$/.exec(textBefore);
  if (!match) return null;
  return { start: match.index + match[0].length - match[1]!.length - 1, query: match[1]! };
}

/** Keeps the commands that match the query and are safe for the block the caret is in. */
export function filterSlashCommands(
  commands: readonly SlashCommand[],
  query: string,
  context: SlashContext = emptyContext,
): SlashCommand[] {
  const needle = normalizeSearch(query);
  return commands.filter((command) => {
    // Inserting a table inside a list, quote or cell would replace its container; converting a list line to a quote loses it.
    if (command.id === 'table' && (context.inTable || context.inList || context.inBlockquote)) return false;
    if (command.id === 'quote' && (context.inTable || context.inList)) return false;
    if (!needle) return true;
    return normalizeSearch(`${command.label} ${command.keywords.join(' ')}`).includes(needle);
  });
}

interface Trigger {
  from: number;
  to: number;
  query: string;
}

/** Finds the table, list and quote ancestors of the selection. */
export function slashContext(view: EditorView): SlashContext {
  const context = { ...emptyContext };
  const { $from } = view.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (name === 'tableCell' || name === 'tableHeader') context.inTable = true;
    if (name === 'bulletList' || name === 'orderedList' || name === 'taskList') context.inList = true;
    if (name === 'blockquote') context.inBlockquote = true;
  }
  return context;
}

/** Removes `/query`, runs the command and puts the text back if the command cannot run here. */
export function applySlashCommand(editor: Editor, command: SlashCommand, from: number, to: number): boolean {
  const text = editor.state.doc.textBetween(from, to, undefined, '\ufffc');
  const removed = editor.chain().focus().deleteRange({ from, to }).run();
  if (!removed) return false;
  const applied = command.run(editor);
  if (!applied && text) {
    editor.chain().focus().insertContentAt(from, text).setTextSelection(from + text.length).run();
  }
  return applied;
}

let menuCount = 0;

/** The DOM list and its keyboard/mouse handling. One per editor view; removed on destroy. */
class SlashMenuView {
  private readonly menu: HTMLDivElement;
  private readonly id: string;
  private readonly commands: SlashCommand[];
  private trigger: Trigger | null = null;
  private items: SlashCommand[] = [];
  private index = 0;
  private query = '';
  /** Trigger start the user dismissed with Escape or Tab; while it stays, the menu stays closed. */
  private suppressedFrom: number | null = null;
  private blurred = false;

  private readonly outside = (event: Event) => {
    const target = event.target as Node | null;
    if (!this.trigger || !target) return;
    if (this.menu.contains(target) || this.view.dom.contains(target)) return;
    this.close();
  };
  private readonly viewportChange = () => {
    if (this.trigger) this.position();
  };
  private readonly blur = () => {
    this.blurred = true;
    this.close();
  };
  private readonly focus = () => {
    this.blurred = false;
    this.suppressedFrom = null;
  };

  constructor(private view: EditorView, private readonly editor: Editor, labels: SlashLabels) {
    this.commands = slashCommands(labels);
    menuCount += 1;
    this.id = `slash-menu-${menuCount}`;
    this.menu = document.createElement('div');
    this.menu.id = this.id;
    this.menu.className = 'slash-menu';
    this.menu.setAttribute('role', 'listbox');
    this.menu.setAttribute('aria-label', labels.insert);
    this.menu.hidden = true;
    // Keeping the editor focused is what keeps the IME alive on phones; a tap ends in a normal click.
    this.menu.addEventListener('mousedown', (event) => event.preventDefault());
    this.menu.addEventListener('click', (event) => {
      const option = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-index]');
      if (option) this.apply(Number(option.dataset.index));
    });
    document.body.append(this.menu);
    this.view.dom.addEventListener('blur', this.blur, true);
    this.view.dom.addEventListener('focus', this.focus, true);
    document.addEventListener('pointerdown', this.outside, true);
    window.addEventListener('resize', this.viewportChange);
    window.addEventListener('scroll', this.viewportChange, true);
    window.visualViewport?.addEventListener('resize', this.viewportChange);
    window.visualViewport?.addEventListener('scroll', this.viewportChange);
    this.update(view);
  }

  update(view: EditorView): void {
    this.view = view;
    const next = this.findTrigger();
    if (!next) {
      this.suppressedFrom = null;
      this.close();
      return;
    }
    if (next.from === this.suppressedFrom) {
      this.close();
      return;
    }
    this.suppressedFrom = null;
    const queryChanged = this.query !== next.query;
    this.trigger = next;
    this.query = next.query;
    this.items = filterSlashCommands(this.commands, next.query, slashContext(view));
    if (!this.items.length) {
      this.close();
      return;
    }
    if (queryChanged) this.index = 0;
    this.index = Math.min(this.index, this.items.length - 1);
    this.render();
  }

  keydown(event: KeyboardEvent): boolean {
    if (!this.trigger || event.isComposing || event.keyCode === 229) return false;
    if (event.altKey || event.ctrlKey || event.metaKey) return false;
    // Tab keeps its navigation/indent behaviour, but the menu closes and stays closed for this same `/query`.
    if (event.key === 'Tab') {
      this.close(true);
      return false;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.move(event.key === 'ArrowDown' ? 1 : -1);
      return true;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.apply(this.index);
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close(true);
      return true;
    }
    return false;
  }

  destroy(): void {
    this.view.dom.removeEventListener('blur', this.blur, true);
    this.view.dom.removeEventListener('focus', this.focus, true);
    document.removeEventListener('pointerdown', this.outside, true);
    window.removeEventListener('resize', this.viewportChange);
    window.removeEventListener('scroll', this.viewportChange, true);
    window.visualViewport?.removeEventListener('resize', this.viewportChange);
    window.visualViewport?.removeEventListener('scroll', this.viewportChange);
    this.menu.remove();
    this.setEditorAria(false);
  }

  private findTrigger(): Trigger | null {
    const state = this.view.state;
    if (!this.view.editable || this.blurred || !state.selection.empty) return null;
    const { $from } = state.selection;
    if ($from.parent.type.name === 'codeBlock') return null;
    const marks = [...$from.marks(), ...(state.storedMarks ?? [])];
    if (marks.some((mark) => mark.type.name === 'code')) return null;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
    const match = slashTrigger(textBefore);
    if (!match) return null;
    const from = $from.start() + match.start;
    return { from, to: state.selection.from, query: match.query };
  }

  private move(step: number): void {
    if (!this.items.length) return;
    this.index = (this.index + step + this.items.length) % this.items.length;
    this.render();
  }

  private apply(index: number): void {
    const trigger = this.trigger;
    const command = this.items[index];
    if (!trigger || !command) return;
    this.close();
    applySlashCommand(this.editor, command, trigger.from, trigger.to);
  }

  private render(): void {
    this.menu.replaceChildren();
    this.items.forEach((command, index) => {
      const option = document.createElement('div');
      option.className = 'slash-option';
      option.id = `${this.id}-${index}`;
      option.dataset.index = String(index);
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === this.index));
      const icon = document.createElement('span');
      icon.className = 'slash-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = command.icon;
      const label = document.createElement('span');
      label.className = 'slash-label';
      label.textContent = command.label;
      option.append(icon, label);
      this.menu.append(option);
    });
    this.menu.hidden = false;
    this.setEditorAria(true);
    this.position();
    const selected = this.menu.children[this.index] as HTMLElement | undefined;
    selected?.scrollIntoView?.({ block: 'nearest' });
  }

  private position(): void {
    if (this.menu.hidden) return;
    const caret = this.caretBox();
    const vv = window.visualViewport;
    const viewport = vv
      ? { top: vv.offsetTop, left: vv.offsetLeft, width: vv.width, height: vv.height }
      : { top: 0, left: 0, width: window.innerWidth || 1024, height: window.innerHeight || 768 };
    const placement = placeMenu({
      caret,
      viewport,
      menu: { width: this.menu.offsetWidth || 240, height: this.menu.offsetHeight || 0 },
    });
    this.menu.style.left = `${placement.left}px`;
    this.menu.style.top = `${placement.top}px`;
    this.menu.style.maxHeight = `${placement.maxHeight}px`;
  }

  /** Coords come from ProseMirror; jsdom has no layout, so a zero box keeps the menu usable in tests. */
  private caretBox(): { top: number; bottom: number; left: number } {
    const position = this.trigger?.to ?? this.view.state.selection.from;
    try {
      const rect = this.view.coordsAtPos(position);
      if ([rect.top, rect.bottom, rect.left].every(Number.isFinite)) return rect;
    } catch {
      // No layout engine (jsdom) or a detached view: fall back to a point at the editor's edge.
    }
    const box = this.view.dom.getBoundingClientRect?.();
    return { top: box?.top ?? 0, bottom: (box?.top ?? 0) + 20, left: box?.left ?? 0 };
  }

  private close(suppress = false): void {
    if (suppress && this.trigger) this.suppressedFrom = this.trigger.from;
    this.trigger = null;
    this.items = [];
    this.query = '';
    this.menu.hidden = true;
    this.setEditorAria(false);
  }

  private setEditorAria(open: boolean): void {
    const dom = this.view.dom as HTMLElement;
    if (!open) {
      dom.removeAttribute('aria-expanded');
      dom.removeAttribute('aria-controls');
      dom.removeAttribute('aria-activedescendant');
      return;
    }
    dom.setAttribute('aria-expanded', 'true');
    dom.setAttribute('aria-controls', this.id);
    dom.setAttribute('aria-activedescendant', `${this.id}-${this.index}`);
  }
}

export interface SlashMenuOptions {
  labels: SlashLabels;
}

/** The extension used by noteExtensions; it cannot be added twice to the same editor. */
export const SlashMenu = Extension.create<SlashMenuOptions>({
  name: 'slashMenu',
  // Above StarterKit's keymap: Enter opens the selected command instead of splitting the paragraph while the menu is open.
  priority: 1000,
  addOptions() {
    return { labels: defaultSlashLabels };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    const labels = this.options.labels;
    let menu: SlashMenuView | null = null;
    return [
      new Plugin({
        props: {
          handleKeyDown: (_view, event) => menu?.keydown(event) ?? false,
        },
        view: (view) => {
          menu = new SlashMenuView(view, editor, labels);
          return {
            update: (updated) => menu?.update(updated),
            destroy: () => {
              menu?.destroy();
              menu = null;
            },
          };
        },
      }),
    ];
  },
});

/** Adds the slash menu to a note's extension list, unless the host turns it off. */
export function withSlashMenu(extensions: Extensions, slash: boolean | Partial<SlashLabels> | undefined): Extensions {
  if (slash === false) return extensions;
  const labels = slash && slash !== true ? { ...defaultSlashLabels, ...slash } : defaultSlashLabels;
  return [...extensions, SlashMenu.configure({ labels })];
}
