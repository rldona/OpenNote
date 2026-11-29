import { afterEach, describe, expect, it } from 'vitest';
import { caretAfterText, caretInEmptyParagraph, countNodes, destroyEditors, makeEditor, press } from './editorHelpers';

afterEach(destroyEditors);

describe('writing keys', () => {
  it('splits a list item with Enter', () => {
    const editor = makeEditor('<ul><li><p>one</p></li><li><p>two</p></li></ul>');
    editor.commands.setTextSelection(caretAfterText(editor, 'one'));

    expect(press(editor, 'Enter')).toBe(true);
    const list = editor.getJSON().content?.[0];
    expect(list?.type).toBe('bulletList');
    expect(list?.content).toHaveLength(3);
  });

  it('leaves the list with Enter on an empty item', () => {
    const editor = makeEditor('<ul><li><p>one</p></li><li><p></p></li></ul>');
    editor.commands.setTextSelection(caretInEmptyParagraph(editor));

    expect(press(editor, 'Enter')).toBe(true);
    const blocks = editor.getJSON().content ?? [];
    expect(blocks[0]?.type).toBe('bulletList');
    expect(blocks[0]?.content).toHaveLength(1);
    expect(blocks.some((block) => block.type === 'paragraph')).toBe(true);
  });

  it('leaves an empty quote with Enter', () => {
    const editor = makeEditor('<blockquote><p></p></blockquote><p>after</p>');
    editor.commands.setTextSelection(caretInEmptyParagraph(editor));

    expect(press(editor, 'Enter')).toBe(true);
    expect(countNodes(editor, 'blockquote')).toBe(0);
    expect(editor.getText()).toContain('after');
  });

  it('lifts a task item out with Backspace at its start', () => {
    const editor = makeEditor('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p></p></li></ul>');
    editor.commands.setTextSelection(caretInEmptyParagraph(editor));

    expect(press(editor, 'Backspace')).toBe(true);
    expect(countNodes(editor, 'taskList')).toBe(0);
    expect(countNodes(editor, 'taskItem')).toBe(0);
  });

  it('indents and outdents a bullet item with Tab and Shift-Tab', () => {
    const editor = makeEditor('<ul><li><p>one</p></li><li><p>two</p></li></ul>');
    editor.commands.setTextSelection(caretAfterText(editor, 'two'));

    expect(press(editor, 'Tab')).toBe(true);
    expect(countNodes(editor, 'bulletList')).toBe(2);

    expect(press(editor, 'Tab', { shiftKey: true })).toBe(true);
    expect(countNodes(editor, 'bulletList')).toBe(1);
  });

  it('indents and outdents a checklist item with Tab and Shift-Tab', () => {
    const editor = makeEditor(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>one</p></li><li data-type="taskItem" data-checked="false"><p>two</p></li></ul>',
    );
    editor.commands.setTextSelection(caretAfterText(editor, 'two'));

    expect(press(editor, 'Tab')).toBe(true);
    expect(countNodes(editor, 'taskList')).toBe(2);

    expect(press(editor, 'Tab', { shiftKey: true })).toBe(true);
    expect(countNodes(editor, 'taskList')).toBe(1);
  });

  it('indents with two spaces inside a code block', () => {
    const editor = makeEditor('<pre><code>ab</code></pre>');
    editor.commands.setTextSelection(2);

    expect(press(editor, 'Tab')).toBe(true);
    expect(editor.getJSON().content?.[0]?.content?.[0]?.text).toBe('a  b');
  });

  it('removes two leading spaces from a code block with Shift-Tab', () => {
    const editor = makeEditor('<pre><code>  ab</code></pre>');
    editor.commands.setTextSelection(1);

    expect(press(editor, 'Tab', { shiftKey: true })).toBe(true);
    expect(editor.getJSON().content?.[0]?.content?.[0]?.text).toBe('ab');
  });

  it('leaves Tab to native navigation outside lists, tables and code blocks', () => {
    const editor = makeEditor('<p>hello</p>');
    editor.commands.setTextSelection({ from: 2, to: 4 });
    const before = editor.getHTML();

    expect(press(editor, 'Tab')).toBe(false);
    expect(editor.getHTML()).toBe(before);
    expect(editor.state.selection.from).toBe(2);
    expect(editor.state.selection.to).toBe(4);
  });

  it('leaves Shift-Tab to native navigation outside lists, tables and code blocks', () => {
    const editor = makeEditor('<p>hello</p>');
    editor.commands.setTextSelection(caretAfterText(editor, 'he'));

    expect(press(editor, 'Tab', { shiftKey: true })).toBe(false);
    expect(editor.getHTML()).toBe('<p>hello</p>');
    expect(editor.state.selection.from).toBe(3);
  });

  it('inserts a hard break with Shift-Enter', () => {
    const editor = makeEditor('<p>hello</p>');
    editor.commands.setTextSelection(caretAfterText(editor, 'hel'));

    expect(press(editor, 'Enter', { shiftKey: true })).toBe(true);
    expect(editor.getJSON().content?.[0]?.content?.map((node) => node.type)).toEqual(['text', 'hardBreak', 'text']);
  });
});
