import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { caretAfterText, caretBeforeText, destroyEditors, makeEditor, press } from './editorHelpers';

afterEach(destroyEditors);

/** The note without the checkbox markup of a task item, which says nothing about its structure. */
const html = (editor: Editor) => editor.getHTML().replace(/<label>.*?<\/label>/g, '').replace(/<\/?div>/g, '').replace(/<p><\/p>$/, '');
const select = (editor: Editor, from: string, to: string) =>
  editor.commands.setTextSelection({ from: caretBeforeText(editor, from), to: caretAfterText(editor, to) });
const task = (inner: string) => `<li data-checked="false" data-type="taskItem">${inner}</li>`;

describe('a selection that ends at the start of the next block', () => {
  const upToStartOf = (editor: Editor, text: string) => editor.commands.setTextSelection({ from: 1, to: caretBeforeText(editor, text) });

  it('leaves that block out of a list', () => {
    const editor = makeEditor('<p>uno</p><p>dos</p><p>tres</p>');
    upToStartOf(editor, 'dos');
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>uno</p></li></ul><p>dos</p><p>tres</p>');
  });

  it.each([
    ['a heading', (e: Editor) => e.commands.toggleHeading({ level: 1 }), '<h1>uno</h1><p>dos</p>'],
    ['a quote', (e: Editor) => e.commands.toggleBlockquote(), '<blockquote><p>uno</p></blockquote><p>dos</p>'],
    ['a code block', (e: Editor) => e.commands.toggleCodeBlock(), '<pre><code>uno</code></pre><p>dos</p>'],
  ])('leaves that block out of %s', (_name, run, expected) => {
    const editor = makeEditor('<p>uno</p><p>dos</p>');
    upToStartOf(editor, 'dos');
    run(editor);
    expect(html(editor)).toBe(expected);
  });

  it('leaves it as it was when normal text is applied to the headings before it', () => {
    const editor = makeEditor('<h2>uno</h2><h2>dos</h2>');
    upToStartOf(editor, 'dos');
    editor.commands.setParagraph();
    expect(html(editor)).toBe('<p>uno</p><h2>dos</h2>');
  });

  it('does not touch the first item of the list that follows', () => {
    const editor = makeEditor('<p>uno</p><ol><li><p>dos</p></li></ol>');
    upToStartOf(editor, 'dos');
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>uno</p></li></ul><ol><li><p>dos</p></li></ol>');
  });
});

describe('lines joined by hard breaks', () => {
  it('become one item each, and blank lines are dropped', () => {
    const editor = makeEditor('<p>a<br>b<br><br>c</p>');
    editor.commands.selectAll();
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul>');
  });

  it('keep their marks, and a line in the middle leaves the others as paragraphs without stray breaks', () => {
    const editor = makeEditor('<p>a<br><strong>b</strong><br>c</p>');
    const before = editor.getHTML();
    select(editor, 'b', 'b');
    editor.commands.toggleTaskList();
    expect(html(editor)).toBe(`<p>a</p><ul data-type="taskList">${task('<p><strong>b</strong></p>')}</ul><p>c</p>`);
    editor.commands.undo();
    expect(editor.getHTML()).toBe(before);
  });

  it('stay together in one item when there is only a caret in the paragraph', () => {
    const editor = makeEditor('<p>a<br>b</p>');
    editor.commands.setTextSelection(caretAfterText(editor, 'a'));
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>a<br>b</p></li></ul>');
  });
});

describe('a selection across a paragraph and a list', () => {
  it('adds the selected line to the list instead of nesting the list in it', () => {
    const editor = makeEditor('<p>x<br>intro</p><ul><li><p>uno</p></li><li><p>dos</p></li></ul>');
    select(editor, 'intro', 'uno');
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<p>x</p><ul><li><p>intro</p></li><li><p>uno</p></li><li><p>dos</p></li></ul>');
  });

  it('works when the paragraph comes after the list', () => {
    const editor = makeEditor('<ul><li><p>uno</p></li></ul><p>fin<br>y</p>');
    select(editor, 'uno', 'fin');
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>uno</p></li><li><p>fin</p></li></ul><p>y</p>');
  });

  it('leaves blank paragraphs and what is not text between the items alone', () => {
    const editor = makeEditor('<p>a</p><p></p><p>b</p><hr><p>c</p>');
    editor.commands.selectAll();
    editor.commands.toggleOrderedList();
    expect(html(editor)).toBe('<ol><li><p>a</p></li></ol><p></p><ol><li><p>b</p></li></ol><hr><ol><li><p>c</p></li></ol>');
  });
});

describe('changing the kind of a list', () => {
  const nested = '<ul><li><p>a</p><ul><li><p>a1</p></li></ul></li><li><p>b</p></li></ul>';

  it('keeps the nesting when everything is selected', () => {
    const editor = makeEditor(nested);
    editor.commands.selectAll();
    editor.commands.toggleTaskList();
    expect(html(editor)).toBe(
      `<ul data-type="taskList">${task(`<p>a</p><ul data-type="taskList">${task('<p>a1</p>')}</ul>`)}${task('<p>b</p>')}</ul>`,
    );
    editor.commands.toggleOrderedList();
    expect(html(editor)).toBe('<ol><li><p>a</p><ol><li><p>a1</p></li></ol></li><li><p>b</p></li></ol>');
  });

  it('changes only the item of the caret, and the rest of the list stays as it was', () => {
    const editor = makeEditor(nested);
    editor.commands.setTextSelection(caretAfterText(editor, 'b'));
    editor.commands.toggleOrderedList();
    expect(html(editor)).toBe('<ul><li><p>a</p><ul><li><p>a1</p></li></ul></li></ul><ol><li><p>b</p></li></ol>');
  });

  it('changes only the selected items, splitting the list around them', () => {
    const editor = makeEditor('<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li><li><p>d</p></li></ul>');
    select(editor, 'b', 'c');
    editor.commands.toggleTaskList();
    expect(html(editor)).toBe(`<ul><li><p>a</p></li></ul><ul data-type="taskList">${task('<p>b</p>')}${task('<p>c</p>')}</ul><ul><li><p>d</p></li></ul>`);
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, '|')).toBe('b|c');
    editor.commands.undo();
    expect(html(editor)).toBe('<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li><li><p>d</p></li></ul>');
  });

  it('changes a nested item without touching the item it hangs from', () => {
    const editor = makeEditor('<ul><li><p>a</p><ul><li><p>a1</p></li><li><p>a2</p></li></ul></li><li><p>b</p></li></ul>');
    select(editor, 'a2', 'b');
    editor.commands.toggleOrderedList();
    expect(html(editor)).toBe('<ul><li><p>a</p><ul><li><p>a1</p></li></ul><ol><li><p>a2</p></li></ol></li></ul><ol><li><p>b</p></li></ol>');
  });

  it('joins the lists of the same kind it ends up next to', () => {
    const editor = makeEditor('<ul><li><p>a</p></li></ul><ol><li><p>b</p></li></ol><ul><li><p>c</p></li></ul>');
    editor.commands.setTextSelection(caretAfterText(editor, 'b'));
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul>');
  });

  it('is one step to undo', () => {
    const editor = makeEditor(nested);
    editor.commands.selectAll();
    editor.commands.toggleTaskList();
    editor.commands.undo();
    expect(html(editor)).toBe(nested);
  });
});

describe('taking a list away', () => {
  it('turns nested items into paragraphs too, in one undo step', () => {
    const editor = makeEditor('<ol><li><p>a</p><ol><li><p>a1</p></li></ol></li><li><p>b</p></li></ol>');
    const before = html(editor);
    editor.commands.selectAll();
    editor.commands.toggleOrderedList();
    expect(html(editor)).toBe('<p>a</p><p>a1</p><p>b</p>');
    editor.commands.undo();
    expect(html(editor)).toBe(before);
  });

  it('takes out only the selected items', () => {
    const editor = makeEditor('<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul>');
    select(editor, 'b', 'b');
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>a</p></li></ul><p>b</p><ul><li><p>c</p></li></ul>');
  });
});

describe('lists in other containers', () => {
  it('wraps a heading as a plain item', () => {
    const editor = makeEditor('<h2>Titulo</h2><p>p</p>');
    editor.commands.selectAll();
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>Titulo</p></li><li><p>p</p></li></ul>');
  });

  it('stays inside a quote and inside a table cell', () => {
    const quote = makeEditor('<blockquote><p>q1</p><p>q2</p></blockquote>');
    select(quote, 'q1', 'q2');
    quote.commands.toggleOrderedList();
    expect(html(quote)).toBe('<blockquote><ol><li><p>q1</p></li><li><p>q2</p></li></ol></blockquote>');

    const cell = makeEditor('<table><tr><td><p>c1</p></td><td><p>c2</p></td></tr></table>');
    cell.commands.setTextSelection(caretAfterText(cell, 'c1'));
    cell.commands.toggleTaskList();
    expect(html(cell)).toContain(`<td><ul data-type="taskList">${task('<p>c1</p>')}</ul></td><td><p>c2</p></td>`);
  });
});

describe('a new checklist item', () => {
  it('does not inherit the due date or the check of the item above', () => {
    const editor = makeEditor('<ul data-type="taskList"><li data-type="taskItem" data-checked="true" data-due="2026-12-24"><p>con fecha</p></li></ul>');
    editor.commands.setTextSelection(caretAfterText(editor, 'fecha'));
    press(editor, 'Enter');
    const items = editor.getJSON().content?.[0]?.content ?? [];
    expect(items.map((item) => item.attrs)).toEqual([{ checked: true, due: '2026-12-24' }, { checked: false, due: null }]);
  });
});
