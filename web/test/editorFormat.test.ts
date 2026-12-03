import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { caretAfterText, caretBeforeText, cleanPaste, destroyEditors, makeEditor, press } from './editorHelpers';

afterEach(destroyEditors);

const html = (editor: Editor) => editor.getHTML().replace(/<p><\/p>$/, '');
const caret = (editor: Editor, text: string) => editor.commands.setTextSelection(caretAfterText(editor, text));

describe('indent and outdent', () => {
  it('moves a paragraph in and out, within its limits', () => {
    const editor = makeEditor('<p>uno</p><p>dos</p>');
    caret(editor, 'uno');
    expect(editor.commands.outdent()).toBe(false);
    editor.commands.indent();
    editor.commands.indent();
    expect(html(editor)).toBe('<p data-indent="2">uno</p><p>dos</p>');
    for (let i = 0; i < 10; i += 1) editor.commands.indent();
    expect(html(editor)).toBe('<p data-indent="6">uno</p><p>dos</p>');
    editor.commands.outdent();
    expect(html(editor)).toBe('<p data-indent="5">uno</p><p>dos</p>');
  });

  it('indents every selected paragraph, but not the one the selection only reaches the start of', () => {
    const editor = makeEditor('<p>uno</p><h2>dos</h2><p>tres</p>');
    editor.commands.setTextSelection({ from: 1, to: caretBeforeText(editor, 'tres') });
    editor.commands.indent();
    expect(html(editor)).toBe('<p data-indent="1">uno</p><h2 data-indent="1">dos</h2><p>tres</p>');
  });

  it('nests a list item and indents a line of code instead', () => {
    const list = makeEditor('<ul><li><p>a</p></li><li><p>b</p></li></ul>');
    caret(list, 'b');
    list.commands.indent();
    expect(html(list)).toBe('<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>');
    list.commands.outdent();
    expect(html(list)).toBe('<ul><li><p>a</p></li><li><p>b</p></li></ul>');

    const code = makeEditor('<pre><code>x</code></pre>');
    code.commands.setTextSelection(1);
    code.commands.indent();
    expect(code.state.doc.textContent).toBe('  x');
    code.commands.outdent();
    expect(code.state.doc.textContent).toBe('x');
    expect(code.commands.outdent()).toBe(false);

    const lines = makeEditor('<pre><code>a\n  b\nc</code></pre>');
    lines.commands.setTextSelection({ from: 1, to: 6 });
    lines.commands.indent();
    expect(lines.state.doc.textContent).toBe('  a\n    b\nc');
  });

  it('Backspace at the start of an indented paragraph takes a step off before joining the one above', () => {
    const editor = makeEditor('<p>uno</p><p data-indent="1">dos</p>');
    editor.commands.setTextSelection(caretBeforeText(editor, 'dos'));
    expect(press(editor, 'Backspace')).toBe(true);
    expect(html(editor)).toBe('<p>uno</p><p>dos</p>');
  });

  it('is dropped when the paragraph becomes a list item', () => {
    const editor = makeEditor('<p data-indent="2">uno</p>');
    caret(editor, 'uno');
    editor.commands.toggleBulletList();
    expect(html(editor)).toBe('<ul><li><p>uno</p></li></ul>');
  });
});

describe('alignment', () => {
  it('is stored on the paragraph and read back', () => {
    const editor = makeEditor('<p>uno</p>');
    caret(editor, 'uno');
    editor.commands.setTextAlign('center');
    expect(html(editor)).toBe('<p style="text-align: center;">uno</p>');
    const again = makeEditor(editor.getHTML());
    expect(again.isActive({ textAlign: 'center' })).toBe(true);
    again.commands.unsetTextAlign();
    expect(html(again)).toBe('<p>uno</p>');
  });

  it('survives a paste, alone among the styles of a paragraph', () => {
    const editor = makeEditor();
    editor.commands.setContent(cleanPaste(editor, '<p style="text-align:center;margin-left:36pt;color:red" data-indent="2">uno</p><p style="text-align:left">dos</p>'));
    expect(html(editor)).toBe('<p style="text-align: center;" data-indent="2">uno</p><p>dos</p>');
  });
});

describe('clear formatting', () => {
  it('takes marks, heading, alignment and indent off the selection and keeps links and lists', () => {
    const editor = makeEditor(
      '<h2 style="text-align: center" data-indent="1"><strong>Titulo</strong> <a href="https://example.com"><em>enlace</em></a></h2><ul><li><p><mark>item</mark></p></li></ul><p><u>fuera</u></p>',
    );
    editor.commands.setTextSelection({ from: 1, to: caretAfterText(editor, 'item') });
    editor.commands.clearFormatting();
    expect(html(editor)).toBe(
      '<p>Titulo <a target="_blank" rel="noopener noreferrer nofollow" href="https://example.com">enlace</a></p><ul><li><p>item</p></li></ul><p><u>fuera</u></p>',
    );
  });
});

describe('tables', () => {
  const table = '<table><tr><th><p>a</p></th><th><p>b</p></th></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></table>';
  const shape = (editor: Editor) => {
    const rows = editor.getJSON().content?.[0]?.content ?? [];
    return rows.map((row) => (row.content ?? []).map((cell) => cell.content?.[0]?.content?.[0]?.text ?? '').join(','));
  };

  it('adds and deletes rows and columns around the cell of the caret', () => {
    const editor = makeEditor(table);
    caret(editor, 'c');
    editor.commands.addRowAfter();
    editor.commands.addColumnBefore();
    expect(shape(editor)).toEqual([',a,b', ',c,d', ',,']);
    editor.commands.deleteColumn();
    expect(shape(editor)).toEqual([',b', ',d', ',']);
    editor.commands.deleteRow();
    expect(shape(editor)).toHaveLength(2);
  });

  it('keeps the width of a resized column in the note', () => {
    const editor = makeEditor('<table><tr><td colwidth="180"><p>a</p></td><td><p>b</p></td></tr></table>');
    expect(editor.getHTML()).toContain('colwidth="180"');
    expect(editor.getJSON().content?.[0]?.content?.[0]?.content?.[0]?.attrs?.colwidth).toEqual([180]);
  });
});
