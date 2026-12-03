import { afterEach, describe, expect, it } from 'vitest';
import { cleanPaste, destroyEditors, makeEditor, pasteText } from './editorHelpers';
import { filesToInsert } from '../src/editorBehavior';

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

describe('pasting from Word and Google Docs', () => {
  const wordLine = (level: number, marker: string, text: string) =>
    `<p class="MsoListParagraph" style="text-indent:-18.0pt;mso-list:l0 level${level} lfo1"><![if !supportLists]><span style="font-family:Symbol"><span style="mso-list:Ignore">${marker}<span style="font:7.0pt 'Times New Roman'">&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>${text}</p>`;

  it('rebuilds the lists Word copies as paragraphs with a typed bullet, nested by level', () => {
    const editor = makeEditor();
    const cleaned = cleanPaste(editor, `<p class="MsoNormal">Intro</p>${wordLine(1, '·', 'Uno')}${wordLine(2, 'o', '<b>Dentro</b>')}${wordLine(1, '·', 'Dos')}<p class="MsoNormal">Fin</p>`);
    editor.commands.setContent(cleaned);
    expect(editor.getHTML()).toBe('<p>Intro</p><ul><li><p>Uno</p><ul><li><p><strong>Dentro</strong></p></li></ul></li><li><p>Dos</p></li></ul><p>Fin</p>');
  });

  it('makes a numbered list from numbered markers, and a new list after a paragraph in between', () => {
    const editor = makeEditor();
    editor.commands.setContent(cleanPaste(editor, `${wordLine(1, '1.', 'Uno')}${wordLine(1, '2.', 'Dos')}<p class="MsoNormal">Texto</p>${wordLine(1, 'a)', 'Otra')}`));
    expect(editor.getHTML()).toBe('<ol><li><p>Uno</p></li><li><p>Dos</p></li></ol><p>Texto</p><ol><li><p>Otra</p></li></ol><p></p>');
  });

  it('keeps underline, strike-through and highlight written as styles', () => {
    const editor = makeEditor();
    editor.commands.setContent(cleanPaste(editor,
      '<p><span style="text-decoration:underline">sub</span> <span style="text-decoration-line:line-through">tach</span> <span style="background-color:#ffff00">res</span> <span style="background-color:transparent;color:#000">nada</span></p>'));
    expect(editor.getHTML()).toBe('<p><u>sub</u> <s>tach</s> <mark>res</mark> nada</p>');
  });

  it('does not underline a link, or highlight a table cell with a background', () => {
    const editor = makeEditor();
    editor.commands.setContent(cleanPaste(editor,
      '<p><a href="https://example.com"><span style="text-decoration:underline;color:#1155cc">enlace</span></a></p><table><tr><td style="background-color:#eee"><p>celda</p></td></tr></table>'));
    const html = editor.getHTML();
    expect(html).not.toContain('<u>');
    expect(html).not.toContain('<mark>');
    expect(html).toContain('href="https://example.com"');
  });
});

describe('a clipboard with files in it', () => {
  const clipboard = (types: Record<string, string>, names: string[]) =>
    ({ files: names.map((name) => new File(['x'], name)), getData: (type: string) => types[type] ?? '' }) as unknown as DataTransfer;

  it('pastes the text when a program adds a picture of what was copied (Word, Excel)', () => {
    expect(filesToInsert(clipboard({ 'text/html': '<table><tr><td>42</td></tr></table>', 'text/plain': '42' }, ['image.png']))).toEqual([]);
  });

  it('uploads a screenshot, a file from the file manager and a picture copied from a page', () => {
    expect(filesToInsert(clipboard({}, ['shot.png']))).toHaveLength(1);
    expect(filesToInsert(clipboard({ 'text/plain': 'informe.pdf' }, ['informe.pdf']))).toHaveLength(1);
    expect(filesToInsert(clipboard({ 'text/html': '<meta charset="utf-8"><img src="https://example.com/a.png">' }, ['a.png']))).toHaveLength(1);
    expect(filesToInsert(null)).toEqual([]);
  });
});
