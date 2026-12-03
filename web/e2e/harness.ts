/**
 * The note editor on a bare page, for the browser tests in this folder. It mounts the same schema and the same stylesheets
 * as the app (`?host=web`, the default) or as the editor embedded in the mobile apps (`?host=embed`), so what the tests
 * measure (alignment, selection, clipboard) is what a user gets. Served by Vite only in development: it is not part of
 * any build.
 */
import { Editor } from '@tiptap/core';
import { noteExtensions } from '../src/editorSchema';
import { filesToInsert } from '../src/editorBehavior';

declare global {
  interface Window {
    editor: Editor;
    /** Files a paste or a drop would have uploaded, by name. */
    uploads: string[];
  }
}

const embed = new URLSearchParams(location.search).get('host') === 'embed';

async function mount() {
  let element: HTMLElement;
  if (embed) {
    await import('../src/prosemirror.css');
    await import('../src/embed/embed.css');
    element = document.createElement('div');
    element.id = 'editor';
    document.body.append(element);
  } else {
    await import('../src/styles.css');
    // The same nesting as Editor.tsx, so the gutters and the scrolling are the app's.
    document.body.innerHTML = '<div class="editor" style="height:100vh"><div class="editor-scroll"><div class="editor-body"></div></div></div>';
    element = document.querySelector<HTMLElement>('.editor-body')!;
  }
  window.uploads = [];
  const upload = (data: DataTransfer | null) => {
    const files = filesToInsert(data);
    window.uploads.push(...files.map((f) => f.name));
    return files.length > 0;
  };
  window.editor = new Editor({
    element,
    extensions: noteExtensions('Write…'),
    content: '<p></p>',
    editorProps: {
      handlePaste: (_view, event) => upload(event.clipboardData),
      handleDrop: (_view, event) => upload(event.dataTransfer),
    },
  });
  document.body.dataset.ready = 'true';
}

void mount();
