import type { IconName } from './Icon';
import type { Key } from './i18n';

/** The operations a note's context menu can run. */
export type NoteMenuAction =
  | 'open'
  | 'pin'
  | 'unpin'
  | 'duplicate'
  | 'template'
  | 'exportMd'
  | 'exportEnex'
  | 'trash'
  | 'restore'
  | 'deleteForever';

export interface NoteMenuItem {
  kind: 'item';
  action: NoteMenuAction;
  labelKey: Key;
  icon: IconName;
  danger?: boolean;
  /** Export items are plain links, as in the note header menu. */
  href?: string;
  download?: boolean;
}

export type NoteMenuEntry = NoteMenuItem | { kind: 'separator' };

export interface NoteMenuTarget {
  id: string;
  pinned: boolean;
  trashed: boolean;
}

/** Where the menu starts on the note row: a full note, or the two actions a trashed note has. */
const item = (
  action: NoteMenuAction,
  labelKey: Key,
  icon: IconName,
  extra: Pick<NoteMenuItem, 'danger' | 'href' | 'download'> = {},
): NoteMenuItem => ({ kind: 'item', action, labelKey, icon, ...extra });

export function noteMenuEntries({ id, pinned, trashed }: NoteMenuTarget): NoteMenuEntry[] {
  if (trashed) {
    return [
      item('restore', 'restore', 'history'),
      item('deleteForever', 'deleteForever', 'trash', { danger: true }),
    ];
  }
  return [
    item('open', 'openNote', 'notes'),
    item(pinned ? 'unpin' : 'pin', pinned ? 'unpin' : 'pin', 'pin'),
    item('duplicate', 'duplicate', 'copy'),
    item('template', 'saveTemplate', 'template'),
    item('exportMd', 'exportMd', 'download', { href: `/api/notes/${id}/export.md`, download: true }),
    item('exportEnex', 'exportEnex', 'download', { href: `/api/export/enex?note=${id}`, download: true }),
    { kind: 'separator' },
    item('trash', 'delete', 'trash', { danger: true }),
  ];
}

export const isNoteMenuItem = (entry: NoteMenuEntry): entry is NoteMenuItem => entry.kind === 'item';

/** Index to focus after a navigation key, or null when the key is not one of the menu's. */
export function nextMenuIndex(index: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown': return (index + 1) % count;
    case 'ArrowUp': return (index - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}
