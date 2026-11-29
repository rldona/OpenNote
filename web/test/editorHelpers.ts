import { Editor } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { noteExtensions } from '../src/editorSchema';

const editors: Editor[] = [];

export function makeEditor(content = '<p></p>'): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({ element, extensions: noteExtensions(), content });
  editors.push(editor);
  return editor;
}

export function destroyEditors() {
  while (editors.length) editors.pop()?.destroy();
}

/** The keymap sees the same event a keystroke produces, without depending on the browser's DOM handling. */
export function press(editor: Editor, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  return editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, event)) === true;
}

/** Types text one key at a time so input rules fire exactly as they do in a real editor. */
export function typeText(editor: Editor, text: string) {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp('handleTextInput', (handler) =>
      handler(editor.view, from, to, char, () => editor.state.tr.insertText(char, from, to)),
    );
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(char, from, to));
  }
}

/** Types text in a single input event, as an IME or an autocomplete would. */
export function typeOnce(editor: Editor, text: string) {
  const { from, to } = editor.state.selection;
  const handled = editor.view.someProp('handleTextInput', (handler) =>
    handler(editor.view, from, to, text, () => editor.state.tr.insertText(text, from, to)),
  );
  if (!handled) editor.view.dispatch(editor.state.tr.insertText(text, from, to));
}

function locate(editor: Editor, text: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText || !node.text?.includes(text)) return undefined;
    found = pos + node.text.indexOf(text);
    return undefined;
  });
  if (found < 0) throw new Error(`Text not found: ${text}`);
  return found;
}

export const caretBeforeText = (editor: Editor, text: string) => locate(editor, text);
export const caretAfterText = (editor: Editor, text: string) => locate(editor, text) + text.length;

/** The position of the first empty paragraph's caret, for the "press Enter on an empty item" cases. */
export function caretInEmptyParagraph(editor: Editor): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === 'paragraph' && node.content.size === 0) found = pos + 1;
    return undefined;
  });
  if (found < 0) throw new Error('No empty paragraph');
  return found;
}

export function countNodes(editor: Editor, type: string): number {
  let count = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === type) count += 1;
    return undefined;
  });
  return count;
}

/** Runs the HTML cleaner the editor installs for pasted content. */
export function cleanPaste(editor: Editor, html: string): string {
  return editor.view.someProp('transformPastedHTML', (transform) => transform(html, editor.view)) ?? html;
}

/** Pastes a slice as ProseMirror would, which is what Link's linkOnPaste handler looks at. */
export function pasteText(editor: Editor, text: string): boolean {
  const slice = new Slice(Fragment.from(editor.schema.text(text)), 0, 0);
  const event = new Event('paste') as ClipboardEvent;
  return editor.view.someProp('handlePaste', (handler) => handler(editor.view, event, slice)) === true;
}
