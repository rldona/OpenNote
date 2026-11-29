import { afterEach, describe, expect, it } from 'vitest';
import { caretBeforeText, countNodes, destroyEditors, makeEditor, typeOnce, typeText } from './editorHelpers';

afterEach(destroyEditors);

const checked = (editor: ReturnType<typeof makeEditor>) => {
  const task = editor.getJSON().content?.[0];
  return task?.type === 'taskList' ? task.content?.[0]?.attrs?.checked : undefined;
};

describe('typing checklists', () => {
  it('still turns `[ ] ` in a paragraph into a checklist', () => {
    const editor = makeEditor('<p></p>');
    editor.commands.setTextSelection(1);

    typeText(editor, '[ ] ');
    expect(countNodes(editor, 'taskList')).toBe(1);
    expect(checked(editor)).toBe(false);
  });

  it('turns `- [ ] ` into a checklist instead of a bullet with literal brackets', () => {
    const editor = makeEditor('<p></p>');
    editor.commands.setTextSelection(1);

    typeText(editor, '- [ ] ');
    expect(countNodes(editor, 'taskList')).toBe(1);
    expect(countNodes(editor, 'bulletList')).toBe(0);
    expect(checked(editor)).toBe(false);
  });

  it('respects the checked state of `* [x] `', () => {
    const editor = makeEditor('<p></p>');
    editor.commands.setTextSelection(1);

    typeText(editor, '* [x] ');
    expect(countNodes(editor, 'taskList')).toBe(1);
    expect(checked(editor)).toBe(true);
  });

  it('handles the whole marker arriving in one input event', () => {
    const editor = makeEditor('<p></p>');
    editor.commands.setTextSelection(1);

    typeOnce(editor, '- [ ] ');
    expect(countNodes(editor, 'taskList')).toBe(1);
    expect(checked(editor)).toBe(false);
  });

  it('turns a new item after a bullet list into a checklist and keeps the bullets', () => {
    const editor = makeEditor('<ul><li><p>one</p></li></ul><p></p>');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);

    typeText(editor, '- [ ] ');
    const blocks = editor.getJSON().content ?? [];
    expect(blocks.map((block) => block.type)).toEqual(['bulletList', 'taskList', 'paragraph']);
    expect(blocks[0]?.content).toHaveLength(1);
    expect(blocks[0]?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('one');
  });

  it('splits a list around the item that becomes a checklist, keeping both sides', () => {
    const editor = makeEditor('<ul><li><p>one</p></li><li><p>two</p></li><li><p>three</p></li></ul>');
    editor.commands.setTextSelection(caretBeforeText(editor, 'two'));

    typeText(editor, '- [ ] ');
    const blocks = editor.getJSON().content ?? [];
    expect(blocks.slice(0, 3).map((block) => block.type)).toEqual(['bulletList', 'taskList', 'bulletList']);
    expect(blocks[0]?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('one');
    expect(blocks[1]?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('two');
    expect(blocks[2]?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('three');
    expect(countNodes(editor, 'taskItem')).toBe(1);
  });

  it('keeps the caret in the paragraph where the marker was typed', () => {
    const editor = makeEditor('<ul><li><p>first</p><p>second</p></li></ul>');
    editor.commands.setTextSelection(caretBeforeText(editor, 'second'));

    typeText(editor, '[ ] ');
    const html = editor.getHTML();
    expect(html).toContain('<p>first</p>');
    expect(html).toContain('<p>second</p>');
    const { $from } = editor.state.selection;
    expect($from.parent.textContent).toBe('second');
    expect($from.parentOffset).toBe(0);
  });
});
