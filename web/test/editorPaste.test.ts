import { afterEach, describe, expect, it } from 'vitest';
import { cleanPaste, destroyEditors, makeEditor, pasteText } from './editorHelpers';

afterEach(destroyEditors);

const WORD_PASTE = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>p { color: red }</style><title>Doc</title></head>
<body><!--StartFragment-->
  <p class="MsoNormal" style="font-weight:700;color:red">Hello <span style="font-style:italic">world</span></p>
  <p>&nbsp;</p>
  <ul data-type="taskList"><li data-type="taskItem" data-checked="true" data-due="2026-01-02" class="MsoListParagraph"><p>Task<br>line</p></li></ul>
  <p style="mso-x:y"></p>
  <img src="/api/attachments/1.png" alt="picture" class="MsoNormal" width="320">
  <a href="https://example.com/docs" class="MsoHyperlink">Docs</a>
<!--EndFragment--></body></html>`;

describe('pasting from other editors', () => {
  it('drops Word and Docs metadata, keeps the structure and converts styles to marks', () => {
    const editor = makeEditor('<p></p>');
    const cleaned = cleanPaste(editor, WORD_PASTE);

    expect(cleaned).not.toMatch(/<meta|<style|<title|Mso|style=|class=|<!--/);
    expect(cleaned).toContain('<strong>Hello <em>world</em></strong>');
    expect(cleaned).toContain('data-type="taskList"');
    expect(cleaned).toContain('data-type="taskItem"');
    expect(cleaned).toContain('data-checked="true"');
    expect(cleaned).toContain('data-due="2026-01-02"');
    expect(cleaned).toContain('Task<br>line');
    expect(cleaned).toContain('src="/api/attachments/1.png"');
    expect(cleaned).toContain('href="https://example.com/docs"');
    expect(cleaned).not.toMatch(/<p>\s*<\/p>/);
  });

  it('pastes as a note with the same checklist attributes, break and image', () => {
    const editor = makeEditor('<p></p>');
    editor.commands.setContent(cleanPaste(editor, WORD_PASTE));

    const html = editor.getHTML();
    expect(html).toContain('<strong>Hello <em>world</em></strong>');
    expect(html).toContain('data-checked="true"');
    expect(html).toContain('data-due="2026-01-02"');
    expect(html).toContain('<br>');
    expect(html).toContain('src="/api/attachments/1.png"');
    expect(html).toContain('alt="picture"');
    expect(html).toContain('href="https://example.com/docs"');
  });

  it('applies a pasted URL to the selected text through Link', () => {
    const editor = makeEditor('<p>Read this</p>');
    editor.commands.setTextSelection({ from: 6, to: 10 });

    expect(pasteText(editor, 'https://example.com/article')).toBe(true);
    expect(editor.getText()).toBe('Read this');
    expect(editor.getHTML()).toContain('href="https://example.com/article"');
    expect(editor.getHTML()).toContain('>this</a>');
  });
});

describe('checklist round trip', () => {
  it('gives back the same HTML for a task with a due date, a hard break and nested lists', () => {
    const source =
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true" data-due="2026-12-01"><p>Ship<br>it</p>' +
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>nested</p></li></ul></li></ul>' +
      '<ul><li><p>bullet</p><ul><li><p>nested bullet</p></li></ul></li></ul>';

    const editor = makeEditor(source);
    const once = editor.getHTML();
    editor.commands.setContent(once);
    const twice = editor.getHTML();
    editor.commands.setContent(twice);
    const thrice = editor.getHTML();

    expect(once).toContain('data-due="2026-12-01"');
    expect(once).toContain('data-checked="true"');
    expect(once).toContain('<br>');
    expect(once).toContain('nested bullet');
    expect(twice).toContain('nested bullet');
    expect(thrice).toBe(twice);
  });
});
