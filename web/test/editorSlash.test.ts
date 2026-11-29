import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import {
  applySlashCommand,
  defaultSlashLabels,
  filterSlashCommands,
  normalizeSearch,
  slashCommands,
  slashTrigger,
  type SlashCommand,
} from '../src/editorSlash';
import { noteExtensions } from '../src/editorSchema';
import { makeEditor, caretInEmptyParagraph, countNodes, destroyEditors, press, typeOnce, typeText } from './editorHelpers';

afterEach(destroyEditors);

const menu = () => document.querySelector<HTMLElement>('.slash-menu');
const options = () => [...document.querySelectorAll<HTMLElement>('.slash-menu [role="option"]')];
const labels = () => [...document.querySelectorAll<HTMLElement>('.slash-menu .slash-label')].map((label) => label.textContent);
const visible = () => !!menu() && menu()!.hidden === false;

describe('slash trigger and search (pure)', () => {
  it('accepts a slash at the start of a block or after a space', () => {
    expect(slashTrigger('/')).toEqual({ start: 0, query: '' });
    expect(slashTrigger('/quote')).toEqual({ start: 0, query: 'quote' });
    expect(slashTrigger('hola /quo')).toEqual({ start: 5, query: 'quo' });
  });

  it('ignores a slash in the middle of a word, a URL or after a longer query', () => {
    expect(slashTrigger('word/query')).toBeNull();
    expect(slashTrigger('https://example.com')).toBeNull();
    expect(slashTrigger('see www.example.com/')).toBeNull();
    expect(slashTrigger(`/${'a'.repeat(25)}`)).toBeNull();
  });

  it('normalizes accents and case', () => {
    expect(normalizeSearch('Código')).toBe('codigo');
    expect(normalizeSearch('Título')).toBe('titulo');
  });

  it('filters by label and by English and Spanish keywords', () => {
    const commands = slashCommands(defaultSlashLabels);
    expect(filterSlashCommands(commands, 'h1').map((c) => c.id)).toEqual(['heading1']);
    expect(filterSlashCommands(commands, 'titulo').map((c) => c.id)).toEqual(['heading1', 'heading2']);
    expect(filterSlashCommands(commands, 'codigo').map((c) => c.id)).toEqual(['code']);
    expect(filterSlashCommands(commands, 'cita').map((c) => c.id)).toEqual(['quote']);
    expect(filterSlashCommands(commands, '').map((c) => c.id)).toEqual(commands.map((c) => c.id));
  });

  it('does not offer a table inside a table, list or quote', () => {
    const commands = slashCommands(defaultSlashLabels);
    const safe = { inTable: false, inList: false, inBlockquote: false };
    expect(filterSlashCommands(commands, '', safe).some((c) => c.id === 'table')).toBe(true);
    expect(filterSlashCommands(commands, '', { ...safe, inTable: true }).some((c) => c.id === 'table')).toBe(false);
    expect(filterSlashCommands(commands, '', { ...safe, inList: true }).some((c) => c.id === 'table')).toBe(false);
    expect(filterSlashCommands(commands, '', { ...safe, inBlockquote: true }).some((c) => c.id === 'table')).toBe(false);
  });

  it('does not offer a quote inside a list or a table cell', () => {
    const commands = slashCommands(defaultSlashLabels);
    const safe = { inTable: false, inList: false, inBlockquote: false };
    expect(filterSlashCommands(commands, 'quote', safe).map((c) => c.id)).toEqual(['quote']);
    expect(filterSlashCommands(commands, 'quote', { ...safe, inList: true })).toEqual([]);
    expect(filterSlashCommands(commands, 'quote', { ...safe, inTable: true })).toEqual([]);
    expect(filterSlashCommands(commands, 'quote', { ...safe, inBlockquote: true }).map((c) => c.id)).toEqual(['quote']);
  });
});

describe('slash command safety', () => {
  it('restores the /query and the caret when a command reports that it cannot run', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/quote');
    const to = editor.state.selection.from;
    const failing: SlashCommand = {
      id: 'failing', label: 'Failing', keywords: [], icon: '!', run: () => false,
    };

    expect(applySlashCommand(editor, failing, 1, to)).toBe(false);
    expect(editor.getText()).toBe('/quote');
    expect(editor.state.selection.from).toBe(to);
  });
});

describe('slash menu in the editor', () => {
  it('opens at the start of a block and after a space', () => {
    const start = makeEditor('<p></p>');
    typeText(start, '/');
    expect(visible()).toBe(true);
    expect(labels()).toContain('Normal text');
    start.destroy();

    const afterSpace = makeEditor('<p></p>');
    typeText(afterSpace, 'hola /');
    expect(visible()).toBe(true);
  });

  it('does not open in the middle of a word, in a URL, in a code block or in inline code', () => {
    const word = makeEditor('<p></p>');
    typeText(word, 'word/');
    expect(visible()).toBe(false);
    word.destroy();

    const url = makeEditor('<p></p>');
    typeText(url, 'https://example.com');
    expect(visible()).toBe(false);
    url.destroy();

    const codeBlock = makeEditor('<pre><code></code></pre>');
    codeBlock.commands.setTextSelection(1);
    typeText(codeBlock, '/');
    expect(visible()).toBe(false);
    codeBlock.destroy();

    const inlineCode = makeEditor('<p></p>');
    inlineCode.commands.setTextSelection(1);
    inlineCode.chain().setCode().run();
    typeText(inlineCode, '/');
    expect(visible()).toBe(false);
  });

  it('detects text inserted at once by an IME', () => {
    const editor = makeEditor('<p></p>');
    typeOnce(editor, '/check');
    expect(visible()).toBe(true);
    expect(labels()).toEqual(['Checklist']);
  });

  it('filters as the query is typed and hides when nothing matches', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/heading');
    expect(labels()).toEqual(['Heading 1', 'Heading 2']);
    editor.destroy();

    const second = makeEditor('<p></p>');
    typeText(second, '/h2');
    expect(labels()).toEqual(['Heading 2']);
    second.destroy();

    const none = makeEditor('<p></p>');
    typeText(none, '/zzz');
    expect(visible()).toBe(false);
  });

  it('moves with the arrow keys, wraps around and keeps the editor focused', () => {
    const editor = makeEditor('<p></p>');
    const before = document.activeElement;
    typeText(editor, '/heading');
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');

    expect(press(editor, 'ArrowUp')).toBe(true);
    expect(options()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(editor.view.dom.getAttribute('aria-activedescendant')).toBe(options()[1]?.id);

    expect(press(editor, 'ArrowDown')).toBe(true);
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(before);
  });

  it('applies the selected command with Enter and removes the /query', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/quote');
    expect(press(editor, 'Enter')).toBe(true);

    expect(visible()).toBe(false);
    expect(editor.getJSON().content?.[0]?.type).toBe('blockquote');
    expect(editor.getText()).not.toContain('/quote');
  });

  it('applies a command with the mouse without leaving text behind', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/check');
    options()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(visible()).toBe(false);
    expect(editor.getJSON().content?.[0]?.type).toBe('taskList');
    expect(editor.getText()).not.toContain('/check');
  });

  it('closes with Escape without deleting the text, stays closed while the same trigger grows, then allows a new slash', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/quo');
    expect(press(editor, 'Escape')).toBe(true);
    expect(visible()).toBe(false);
    expect(editor.getText()).toBe('/quo');

    typeText(editor, 't');
    expect(visible()).toBe(false);
    expect(editor.getText()).toBe('/quot');

    editor.commands.setContent('<p></p>');
    typeText(editor, '/');
    expect(visible()).toBe(true);
  });

  it('clears the Escape suppression when the trigger disappears and a new slash is typed at the same place', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/quo');
    press(editor, 'Escape');
    expect(visible()).toBe(false);

    editor.commands.deleteRange({ from: 1, to: editor.state.selection.from });
    typeText(editor, '/');
    expect(visible()).toBe(true);
  });

  it('closes on Tab without taking navigation, and does not reopen for the same query', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/quo');
    expect(press(editor, 'Tab')).toBe(false);
    expect(visible()).toBe(false);
    expect(editor.getText()).toBe('/quo');

    typeText(editor, 't');
    expect(visible()).toBe(false);

    editor.commands.setContent('<p></p>');
    typeText(editor, '/');
    expect(visible()).toBe(true);
  });

  it('does not take shortcuts away from the editor', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/quo');
    press(editor, 'Enter', { altKey: true });
    expect(visible()).toBe(true);
    expect(editor.getText()).toBe('/quo');
    expect(press(editor, 'ArrowDown', { altKey: true })).toBe(false);
    expect(visible()).toBe(true);
  });

  it('closes when the editor loses focus, stays closed while blurred and works again after focus', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/quo');
    expect(visible()).toBe(true);

    editor.view.dom.dispatchEvent(new Event('blur'));
    expect(visible()).toBe(false);
    typeText(editor, 't');
    expect(visible()).toBe(false);

    editor.view.dom.dispatchEvent(new Event('focus'));
    typeText(editor, 'e');
    expect(visible()).toBe(true);
  });

  it('does not offer the table inside a table', () => {
    const editor = makeEditor('<table><tr><td><p></p></td></tr></table>');
    editor.commands.setTextSelection(3);
    typeText(editor, '/');
    expect(visible()).toBe(true);
    expect(labels()).not.toContain('Table');
  });

  it('hides unsafe table and quote commands inside a list without losing the list', () => {
    const table = makeEditor('<ul><li><p>one</p></li><li><p></p></li></ul>');
    table.commands.setTextSelection(caretInEmptyParagraph(table));
    typeText(table, '/table');
    expect(visible()).toBe(false);
    expect(countNodes(table, 'bulletList')).toBe(1);
    expect(table.getText()).toContain('one');
    table.destroy();

    const quote = makeEditor('<ul><li><p>one</p></li><li><p></p></li></ul>');
    quote.commands.setTextSelection(caretInEmptyParagraph(quote));
    typeText(quote, '/quote');
    expect(visible()).toBe(false);
    expect(countNodes(quote, 'bulletList')).toBe(1);
    expect(quote.getText()).toContain('one');
  });

  it('hides the table inside a quote', () => {
    const editor = makeEditor('<blockquote><p></p></blockquote>');
    typeText(editor, '/table');
    expect(visible()).toBe(false);
    expect(countNodes(editor, 'blockquote')).toBe(1);
  });

  it('leaves a list as Normal text without deleting its content', () => {
    const editor = makeEditor('<ul><li><p>one</p></li><li><p></p></li></ul>');
    editor.commands.setTextSelection(caretInEmptyParagraph(editor));
    typeText(editor, '/paragraph');
    expect(press(editor, 'Enter')).toBe(true);

    expect(editor.getText()).toContain('one');
    expect(editor.getText()).not.toContain('/paragraph');
    expect(countNodes(editor, 'bulletList')).toBe(1);
  });

  it('exposes ARIA on the editor and cleans its DOM and listeners up on destroy', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/');
    const dom = editor.view.dom;
    expect(dom.getAttribute('aria-expanded')).toBe('true');
    expect(dom.getAttribute('aria-controls')).toBe(menu()!.id);

    editor.destroy();
    expect(menu()).toBeNull();
    expect(dom.hasAttribute('aria-expanded')).toBe(false);
  });

  it('positions the menu with fixed coordinates', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/');
    expect(menu()!.style.left).toMatch(/px$/);
    expect(menu()!.style.top).toMatch(/px$/);
    expect(menu()!.style.maxHeight).toMatch(/px$/);
  });

  it('can be left out of the schema without changing anything else', () => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({ element, extensions: noteExtensions(undefined, { slash: false }), content: '<p></p>' });
    typeText(editor, '/');
    expect(visible()).toBe(false);
    editor.destroy();
    element.remove();
  });
});

describe('every slash command matches its direct command', () => {
  const cases = [
    { query: 'paragraph', run: (editor: Editor) => editor.chain().setParagraph().run() },
    { query: 'h1', run: (editor: Editor) => editor.chain().toggleHeading({ level: 1 }).run() },
    { query: 'h2', run: (editor: Editor) => editor.chain().toggleHeading({ level: 2 }).run() },
    { query: 'bullet', run: (editor: Editor) => editor.chain().toggleBulletList().run() },
    { query: 'ordered', run: (editor: Editor) => editor.chain().toggleOrderedList().run() },
    { query: 'task', run: (editor: Editor) => editor.chain().toggleTaskList().run() },
    { query: 'quote', run: (editor: Editor) => editor.chain().toggleBlockquote().run() },
    { query: 'code', run: (editor: Editor) => editor.chain().toggleCodeBlock().run() },
    { query: 'table', run: (editor: Editor) => editor.chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { query: 'divider', run: (editor: Editor) => editor.chain().setHorizontalRule().run() },
  ];

  for (const { query, run } of cases) {
    it(`applies ${query}`, () => {
      const viaSlash = makeEditor('<p></p>');
      typeText(viaSlash, `/${query}`);
      expect(press(viaSlash, 'Enter')).toBe(true);
      const slashHTML = viaSlash.getHTML();
      viaSlash.destroy();

      const direct = makeEditor('<p></p>');
      run(direct);
      expect(slashHTML).toBe(direct.getHTML());
      direct.destroy();
    });
  }
});

describe('slash menu: ranges, Unicode, undo and touch', () => {
  it('deletes exactly the /query after emoji and accented text', () => {
    const editor = makeEditor('<p>😀 canción</p>');
    editor.commands.focus('end');
    typeText(editor, ' /cita');
    expect(visible()).toBe(true);
    press(editor, 'Enter');
    expect(editor.getJSON().content?.[0]?.type).toBe('blockquote');
    expect(editor.getText().trim()).toBe('😀 canción');
  });

  it('keeps the text after the caret when the slash is typed in the middle of a block', () => {
    const editor = makeEditor('<p>hola mundo</p>');
    editor.commands.setTextSelection(6);
    typeText(editor, '/quote');
    press(editor, 'Enter');
    expect(editor.getText().trim()).toBe('hola mundo');
    expect(editor.getHTML()).not.toContain('/quote');
  });

  it('opens at the start of a line after a hard break and removes only the /query', () => {
    const editor = makeEditor('<p>uno<br></p>');
    editor.commands.focus('end');
    typeText(editor, '/cita');
    expect(visible()).toBe(true);
    press(editor, 'Enter');
    expect(editor.getJSON().content?.[0]?.type).toBe('blockquote');
    expect(editor.getHTML()).toContain('uno');
    expect(editor.getHTML()).not.toContain('/cita');
  });

  it('one undo removes the command together with its effect, never restoring a stale /query twice', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/quote');
    press(editor, 'Enter');
    editor.commands.undo();
    expect(editor.getJSON().content?.[0]?.type).not.toBe('blockquote');
    expect(editor.getText().replace('/quote', '')).toBe('');
  });

  it('applies a tapped option once, through the normal click', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/divider');
    const option = options()[0]!;
    option.dispatchEvent(new Event('touchstart', { bubbles: true, cancelable: true }));
    expect(countHr(editor)).toBe(0);
    option.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(editor.getHTML()).toContain('<hr');
    expect(editor.getText()).not.toContain('/divider');
    expect(countHr(editor)).toBe(1);
  });

  it('does not run an option when the touch turns into a scroll gesture', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/divider');
    const option = options()[0]!;
    option.dispatchEvent(new Event('touchstart', { bubbles: true, cancelable: true }));
    option.dispatchEvent(new Event('touchmove', { bubbles: true, cancelable: true }));
    expect(countHr(editor)).toBe(0);
    expect(editor.getText()).toBe('/divider');
  });

  it('closes on an outside pointerdown and leaves the text', () => {
    const editor = makeEditor('<p></p>');
    typeText(editor, '/qu');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(visible()).toBe(false);
    expect(editor.getText()).toBe('/qu');
  });

  it('does not nest a table when the command runs inside a table cell', () => {
    const editor = makeEditor('<table><tbody><tr><td><p></p></td></tr></tbody></table>');
    editor.commands.focus('start');
    typeText(editor, '/table');
    expect(visible()).toBe(false);
    expect(editor.getHTML().match(/<table/g)?.length).toBe(1);
  });
});

const countHr = (editor: Editor) => editor.getHTML().match(/<hr/g)?.length ?? 0;
