import { describe, expect, it } from 'vitest';
import { isNoteMenuItem, nextMenuIndex, noteMenuEntries } from '../src/noteMenu';

const actions = (trashed: boolean, pinned = false) =>
  noteMenuEntries({ id: 'n1', pinned, trashed }).flatMap((entry) => (isNoteMenuItem(entry) ? [entry.action] : []));

describe('note context menu layout', () => {
  it('offers the normal note actions in order, with the two exports as links', () => {
    expect(actions(false)).toEqual(['open', 'pin', 'duplicate', 'template', 'exportMd', 'exportEnex', 'trash']);
    const entries = noteMenuEntries({ id: 'n1', pinned: false, trashed: false });
    expect(entries.map((entry) => entry.kind)).toEqual(['item', 'item', 'item', 'item', 'item', 'item', 'separator', 'item']);
    const links = entries.flatMap((entry) => (isNoteMenuItem(entry) && entry.href ? [entry] : []));
    expect(links.map((entry) => entry.href)).toEqual(['/api/notes/n1/export.md', '/api/export/enex?note=n1']);
    expect(links.every((entry) => entry.download)).toBe(true);
  });

  it('switches pin for unpin', () => {
    expect(actions(false, true)).toEqual(['open', 'unpin', 'duplicate', 'template', 'exportMd', 'exportEnex', 'trash']);
  });

  it('only offers restore and permanent deletion in the trash', () => {
    expect(actions(true)).toEqual(['restore', 'deleteForever']);
    expect(noteMenuEntries({ id: 'n1', pinned: false, trashed: true }).every((entry) => entry.kind === 'item')).toBe(true);
  });
});

describe('note context menu keyboard order', () => {
  it('moves, wraps and jumps to the ends', () => {
    expect(nextMenuIndex(0, 7, 'ArrowDown')).toBe(1);
    expect(nextMenuIndex(6, 7, 'ArrowDown')).toBe(0);
    expect(nextMenuIndex(0, 7, 'ArrowUp')).toBe(6);
    expect(nextMenuIndex(3, 7, 'Home')).toBe(0);
    expect(nextMenuIndex(3, 7, 'End')).toBe(6);
  });

  it('ignores other keys and an empty menu', () => {
    expect(nextMenuIndex(0, 7, 'Enter')).toBeNull();
    expect(nextMenuIndex(0, 7, 'Escape')).toBeNull();
    expect(nextMenuIndex(0, 0, 'ArrowDown')).toBeNull();
  });
});
