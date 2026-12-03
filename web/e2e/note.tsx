/**
 * The note pane of the app (toolbar, title, autosave) on a bare page, for the browser tests in this folder. The server is
 * whatever the test answers to `/api/…` with; nothing here talks to a real one.
 */
import { createRoot } from 'react-dom/client';
import { NoteEditor } from '../src/Editor';
import type { Note } from '../src/api';
import '../src/styles.css';

const note = {
  id: 'n1', title: 'Harness', content: new URLSearchParams(location.search).get('content') ?? '<p></p>',
  notebookId: 'nb', pinned: false, trashedAt: null, reminderAt: null, sourceUrl: null, isTemplate: false,
  createdAt: 0, updatedAt: 0, tags: [], snippet: '',
} as unknown as Note;

createRoot(document.getElementById('root')!).render(<NoteEditor note={note} onSaved={() => undefined} />);
