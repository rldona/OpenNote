import { afterEach, describe, expect, it } from 'vitest';
import { caretAfterText, caretBeforeText, countNodes, destroyEditors, makeEditor } from './editorHelpers';

afterEach(destroyEditors);

const itemTexts = (list: { content?: Array<{ content?: Array<{ content?: Array<{ text?: string }> }> }> }) =>
  (list.content ?? []).map((item) => item.content?.[0]?.content?.[0]?.text);

describe('turning a partial selection into a list', () => {
  it('wraps only the selected lines instead of the whole paragraph above them', () => {
    // The paragraph holds several visual lines joined by hard breaks, as in notes written with Shift-Enter or pasted.
    const editor = makeEditor('<p>Contras de Devin<br><br>Lista:<br><br>sdfa</p><p>safas</p>');
    editor.commands.setTextSelection({
      from: caretBeforeText(editor, 'sdfa'),
      to: caretAfterText(editor, 'safas'),
    });

    expect(editor.chain().toggleBulletList().run()).toBe(true);

    const blocks = editor.getJSON().content ?? [];
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'bulletList', 'paragraph']);
    // The line above the selection keeps its paragraph and does not turn into the bullet.
    expect(JSON.stringify(blocks[0])).toContain('Contras de Devin');
    expect(JSON.stringify(blocks[0])).not.toContain('sdfa');
    expect(itemTexts(blocks[1]!)).toEqual(['sdfa', 'safas']);
  });

  it('keeps the selection when the selected lines start and end inside one paragraph', () => {
    const editor = makeEditor('<p>uno dos tres</p>');
    editor.commands.setTextSelection({
      from: caretBeforeText(editor, 'dos'),
      to: caretAfterText(editor, 'dos'),
    });

    expect(editor.chain().toggleBulletList().run()).toBe(true);

    const blocks = editor.getJSON().content ?? [];
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'bulletList', 'paragraph']);
    expect(itemTexts(blocks[1]!)).toEqual(['dos']);
    expect(editor.state.doc.textContent).toBe('uno dos tres');
  });

  it('wraps whole paragraphs as before when the selection covers them completely', () => {
    const editor = makeEditor('<p>one</p><p>two</p>');
    editor.commands.setTextSelection({
      from: caretBeforeText(editor, 'one'),
      to: caretAfterText(editor, 'two'),
    });

    expect(editor.chain().toggleBulletList().run()).toBe(true);

    const blocks = editor.getJSON().content ?? [];
    expect(blocks.map((block) => block.type)).toEqual(['bulletList', 'paragraph']);
    expect(itemTexts(blocks[0]!)).toEqual(['one', 'two']);
  });

  it('still toggles an existing list off without splitting it', () => {
    const editor = makeEditor('<ul><li><p>one</p></li><li><p>two</p></li></ul>');
    editor.commands.setTextSelection({
      from: caretBeforeText(editor, 'one'),
      to: caretAfterText(editor, 'two'),
    });

    expect(editor.chain().toggleBulletList().run()).toBe(true);
    expect(countNodes(editor, 'bulletList')).toBe(0);
    expect(editor.state.doc.textContent).toBe('onetwo');
  });

  it('applies the same edges to numbered and checklist lists', () => {
    const numbered = makeEditor('<p>above<br><br>first</p><p>second</p>');
    numbered.commands.setTextSelection({
      from: caretBeforeText(numbered, 'first'),
      to: caretAfterText(numbered, 'second'),
    });
    expect(numbered.chain().toggleOrderedList().run()).toBe(true);
    const numberedBlocks = numbered.getJSON().content ?? [];
    expect(numberedBlocks.map((block) => block.type)).toEqual(['paragraph', 'orderedList', 'paragraph']);
    expect(itemTexts(numberedBlocks[1]!)).toEqual(['first', 'second']);

    const tasks = makeEditor('<p>above<br><br>first</p><p>second</p>');
    tasks.commands.setTextSelection({
      from: caretBeforeText(tasks, 'first'),
      to: caretAfterText(tasks, 'second'),
    });
    expect(tasks.chain().toggleTaskList().run()).toBe(true);
    const taskBlocks = tasks.getJSON().content ?? [];
    expect(taskBlocks.map((block) => block.type)).toEqual(['paragraph', 'taskList', 'paragraph']);
    expect(itemTexts(taskBlocks[1]!)).toEqual(['first', 'second']);
  });

  it('does not split a code block into one item per line', () => {
    const code = makeEditor('<pre><code>one\ntwo</code></pre>');
    code.commands.setTextSelection({ from: caretBeforeText(code, 'one'), to: caretAfterText(code, 'one') });
    code.chain().toggleBulletList().run();
    const blocks = code.getJSON().content ?? [];
    expect(blocks[0]?.type).toBe('bulletList');
    expect(blocks[0]?.content).toHaveLength(1);
    expect(code.state.doc.textContent).toBe('one\ntwo');
  });

  it('undoes the split and the list in one step', () => {
    const editor = makeEditor('<p>Contras de Devin<br><br>Lista:<br><br>sdfa</p><p>safas</p>');
    const before = editor.getHTML();
    editor.commands.setTextSelection({
      from: caretBeforeText(editor, 'sdfa'),
      to: caretAfterText(editor, 'safas'),
    });
    editor.chain().toggleBulletList().run();

    editor.commands.undo();

    expect(editor.getHTML()).toBe(before);
  });
});
