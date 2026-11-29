import { afterEach, describe, expect, it } from 'vitest';
import { indentCodeBlock } from '../src/editorBehavior';
import { destroyEditors, makeEditor } from './editorHelpers';

afterEach(destroyEditors);

describe('indent and outdent in a code block (shared with the mobile bar)', () => {
  it('adds two spaces through the same Tab keymap the keyboard uses', () => {
    const editor = makeEditor('<pre><code>ab</code></pre>');
    editor.commands.setTextSelection(2);

    expect(indentCodeBlock(editor)).toBe(true);
    expect(editor.getJSON().content?.[0]?.content?.[0]?.text).toBe('a  b');
  });

  it('removes two leading spaces through Shift-Tab', () => {
    const editor = makeEditor('<pre><code>  ab</code></pre>');
    editor.commands.setTextSelection(1);

    expect(indentCodeBlock(editor, true)).toBe(true);
    expect(editor.getJSON().content?.[0]?.content?.[0]?.text).toBe('ab');
  });

  it('does nothing outside a code block, leaving lists to their own command', () => {
    const editor = makeEditor('<p>open</p>');
    editor.commands.setTextSelection(2);

    expect(indentCodeBlock(editor)).toBe(false);
    expect(editor.getHTML()).toBe('<p>open</p>');
  });
});
