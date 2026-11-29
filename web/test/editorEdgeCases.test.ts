import { afterEach, describe, expect, it } from 'vitest';
import {
  caretAfterText,
  caretBeforeText,
  caretInEmptyParagraph,
  cleanPaste,
  countNodes,
  destroyEditors,
  makeEditor,
  press,
  typeText,
} from './editorHelpers';

afterEach(destroyEditors);

describe('paste cleanup edge cases', () => {
  it('does not turn a Google Docs neutral <b font-weight:normal> wrapper into bold for the whole text', () => {
    const editor = makeEditor();
    const html = '<b style="font-weight:normal"><p><span style="font-weight:700">Bold</span> plain</p></b>';
    editor.commands.setContent(cleanPaste(editor, html));
    expect(editor.getHTML()).toBe('<p><strong>Bold</strong> plain</p>');
  });

  it('keeps nested lists, multi-paragraph items and intentional breaks', () => {
    const editor = makeEditor();
    editor.commands.setContent(cleanPaste(editor, '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p><p>d</p></li></ul><p>x</p><p><br></p><p>y</p>'));
    const html = editor.getHTML();
    expect(html).toContain('<ul><li><p>a</p><ul><li><p>b</p></li></ul></li>');
    expect(html).toContain('<li><p>c</p><p>d</p></li>');
    expect(html).toContain('<p>x</p><p><br></p><p>y</p>');
  });

  it('keeps tables, code language and audio', () => {
    const editor = makeEditor();
    editor.commands.setContent(
      cleanPaste(editor, '<table><tr><td><p>x</p></td></tr></table><pre><code class="language-js foo">a  b</code></pre><audio controls src="/api/attachments/2"></audio>'),
    );
    expect(countNodes(editor, 'table')).toBe(1);
    expect(editor.getHTML()).toContain('class="language-js"');
    expect(editor.getHTML()).toContain('a  b');
    expect(editor.getHTML()).toContain('src="/api/attachments/2"');
  });

  it('does not wrap list or table containers in inline marks', () => {
    const editor = makeEditor();
    const cleaned = cleanPaste(
      editor,
      '<ul style="font-weight:700"><li>one</li></ul><table style="font-style:italic"><tr><td>two</td></tr></table>',
    );

    expect(cleaned).not.toMatch(/<(ul|table)[^>]*>\s*<(strong|em)/);
    expect(cleaned).not.toMatch(/<(strong|em)>\s*<(li|tr)/);
    editor.commands.setContent(cleaned);
    expect(countNodes(editor, 'bulletList')).toBe(1);
    expect(countNodes(editor, 'table')).toBe(1);
    expect(editor.getText()).toContain('one');
    expect(editor.getText()).toContain('two');
  });

  it('keeps bold and italic on text blocks and table cells', () => {
    const editor = makeEditor();
    editor.commands.setContent(
      cleanPaste(editor, '<p style="font-weight:700">bold</p><table><tr><td style="font-style:italic">cell</td></tr></table>'),
    );

    const html = editor.getHTML();
    expect(html).toContain('<p><strong>bold</strong></p>');
    expect(html).toContain('<td><p><em>cell</em></p></td>');
  });

  it('keeps an empty paragraph next to a list when copying from OpenNote', () => {
    const editor = makeEditor('<p>before</p><p></p><ul><li><p>one</p></li></ul><p></p><p>after</p>');
    const copied = editor.getHTML();
    editor.commands.setContent(cleanPaste(editor, copied));

    const html = editor.getHTML();
    expect(html).toContain('<p>before</p><p></p><ul>');
    expect(html).toContain('</ul><p></p><p>after</p>');
  });

  it('still drops an empty block that Word or Docs marked as an artefact', () => {
    const editor = makeEditor();
    const cleaned = cleanPaste(editor, '<p class="MsoNormal">&nbsp;</p><p>kept</p>');

    expect(cleaned).not.toContain('MsoNormal');
    expect(cleaned).not.toContain('<p>&nbsp;</p>');
    expect(cleaned).toContain('<p>kept</p>');
  });
});

describe('keys and checklist edge cases', () => {
  it('Shift-Tab on a top-level bullet item leaves it as a paragraph', () => {
    const editor = makeEditor('<ul><li><p>one</p></li></ul>');
    editor.commands.setTextSelection(caretBeforeText(editor, 'one'));
    expect(press(editor, 'Tab', { shiftKey: true })).toBe(true);
    expect(countNodes(editor, 'bulletList')).toBe(0);
    expect(editor.getText()).toContain('one');
  });

  it('Tab inside a table moves to the next cell', () => {
    const editor = makeEditor('<table><tr><td><p>a</p></td><td><p>b</p></td></tr></table>');
    editor.commands.setTextSelection(caretAfterText(editor, 'a'));
    expect(press(editor, 'Tab')).toBe(true);
    expect(editor.getText()).not.toContain('  ');
    expect(editor.state.selection.$from.parent.textContent).toBe('b');
  });

  it('Enter on an empty last task item leaves the checklist', () => {
    const editor = makeEditor(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>one</p></li><li data-type="taskItem" data-checked="false"><p></p></li></ul>',
    );
    editor.commands.setTextSelection(caretInEmptyParagraph(editor));
    expect(press(editor, 'Enter')).toBe(true);
    expect(countNodes(editor, 'taskItem')).toBe(1);
  });

  it('splits an ordered list around the new checklist item', () => {
    const editor = makeEditor('<ol><li><p>one</p></li><li><p>two</p></li></ol>');
    editor.commands.setTextSelection(caretBeforeText(editor, 'two'));
    typeText(editor, '[ ] ');
    const types = (editor.getJSON().content ?? []).map((block) => block.type);
    expect(types.slice(0, 2)).toEqual(['orderedList', 'taskList']);
    expect(editor.getText()).toContain('two');
  });

  it('does not turn the marker into a checklist inside a code block or in the middle of text', () => {
    const code = makeEditor('<pre><code></code></pre>');
    code.commands.setTextSelection(1);
    typeText(code, '- [ ] ');
    expect(countNodes(code, 'taskList')).toBe(0);

    const text = makeEditor('<p>x</p>');
    text.commands.setTextSelection(2);
    typeText(text, ' [ ] ');
    expect(countNodes(text, 'taskList')).toBe(0);
  });
});
