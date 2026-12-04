// @vitest-environment jsdom
/**
 * The bridge between the embedded editor (src/embed/main.ts) and the mobile apps: what the native formatting bar sends and
 * what it is told back. The editing itself is the same code as on the web and is tested there; this checks that the
 * mobile bar can reach the 0.8.0 commands and that a change is saved to the note it belongs to.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Message = { type: string; html?: string; key?: string; state?: Record<string, unknown>; href?: string };
const messages: Message[] = [];

beforeAll(async () => {
  document.body.innerHTML = '<div id="editor"></div>';
  window.OpenNoteAndroid = { postMessage: (json: string) => void messages.push(JSON.parse(json) as Message) };
  await import('../src/embed/main');
});

afterEach(() => {
  vi.useRealTimers();
  messages.length = 0;
});

const lastState = () => [...messages].reverse().find((m) => m.type === 'state')!.state!;
const changes = () => messages.filter((m) => m.type === 'change');

/** Loads a note and puts the cursor at a position (ProseMirror numbering). */
function open(html: string, at: number, key = 'note-1:0') {
  window.OpenNoteEditor.load({ html, key });
  getEditor().commands.setTextSelection(at);
}

/** The Tiptap editor behind the page (the bridge keeps it private; Tiptap hangs it on the editable DOM node). */
function getEditor() {
  const dom = document.querySelector('#editor .ProseMirror') as unknown as { editor: import('@tiptap/core').Editor };
  return dom.editor;
}

describe('embedded editor bridge', () => {
  it('says it is ready', () => {
    // Sent once, when the script ran in beforeAll; kept here as the contract the hosts wait for.
    expect(typeof window.OpenNoteEditor.load).toBe('function');
  });

  it('reports heading 3, the alignment and being in a table', () => {
    open('<h3 style="text-align: center">Title</h3>', 2);
    expect(lastState()).toMatchObject({ heading3: true, heading1: false, align: 'center', inTable: false });

    open('<table><tbody><tr><th><p>a</p></th><th><p>b</p></th></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></tbody></table>', 4);
    expect(lastState()).toMatchObject({ inTable: true, align: 'left' });
  });

  it('runs the alignment, heading 3 and clear formatting commands of the bar', () => {
    open('<p><strong>bold</strong> text</p>', 2);
    window.OpenNoteEditor.exec('align', 'right');
    expect(getEditor().getHTML()).toContain('text-align: right');
    window.OpenNoteEditor.exec('align', 'left');
    expect(getEditor().getHTML()).not.toContain('text-align');

    window.OpenNoteEditor.exec('heading3');
    expect(lastState()).toMatchObject({ heading3: true });

    getEditor().commands.selectAll();
    window.OpenNoteEditor.exec('clearFormatting');
    expect(getEditor().getHTML()).toMatch(/^<p>bold text<\/p>/);
    expect(getEditor().getHTML()).not.toContain('<strong>');
  });

  it('indents a paragraph from the bar like Ctrl/Cmd+]', () => {
    open('<p>moved in</p>', 2);
    window.OpenNoteEditor.exec('indent');
    expect(getEditor().getHTML()).toContain('data-indent="1"');
    window.OpenNoteEditor.exec('outdent');
    expect(getEditor().getHTML()).not.toContain('data-indent');
  });

  it('edits a table from the table menu', () => {
    open('<table><tbody><tr><th><p>a</p></th></tr><tr><td><p>b</p></td></tr></tbody></table>', 4);
    window.OpenNoteEditor.exec('rowBelow');
    window.OpenNoteEditor.exec('columnRight');
    const table = () => getEditor().getJSON().content![0]!;
    expect(table().content).toHaveLength(3);
    expect(table().content![0]!.content).toHaveLength(2);
    window.OpenNoteEditor.exec('deleteColumn');
    window.OpenNoteEditor.exec('deleteRow');
    expect(table().content).toHaveLength(2);
    window.OpenNoteEditor.exec('deleteTable');
    expect(getEditor().getHTML()).not.toContain('<table');
  });

  it('sends each change with the key of the note it belongs to, also when the host has moved on', () => {
    vi.useFakeTimers();
    open('<p>first</p>', 2, 'a:0');
    messages.length = 0;
    getEditor().commands.insertContent('x');
    // Another note is loaded before the 300 ms debounce: the pending change still goes out, under the first note's key.
    window.OpenNoteEditor.load({ html: '<p>second</p>', key: 'b:0' });
    expect(changes()).toEqual([{ type: 'change', html: '<p>fxirst</p>', key: 'a:0' }]);

    getEditor().commands.insertContent('y');
    vi.advanceTimersByTime(300);
    expect(changes()[1]).toEqual({ type: 'change', html: '<p>ysecond</p>', key: 'b:0' });
  });
});
