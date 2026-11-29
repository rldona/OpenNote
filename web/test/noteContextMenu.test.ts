import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { NoteSummary } from '../src/api';
import { NoteContextMenu } from '../src/NoteContextMenu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = (over: Partial<NoteSummary> = {}): NoteSummary => ({
  id: 'n1', notebookId: 'b1', title: 'Note', snippet: '', pinned: false, trashedAt: null, reminderAt: null,
  createdAt: 0, updatedAt: 0, tags: [], attachmentCount: 0, ...over,
});

const menu = () => document.querySelector<HTMLElement>('.note-menu');
const items = () => [...document.querySelectorAll<HTMLElement>('.note-menu [role="menuitem"]')];

let container: HTMLDivElement;
let root: Root;
let opener: HTMLButtonElement;

beforeEach(() => {
  container = document.createElement('div');
  opener = document.createElement('button');
  document.body.append(container, opener);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  opener.remove();
});

const render = (over: Partial<NoteSummary> = {}, onClose = vi.fn(), onAction = vi.fn()) => {
  act(() => root.render(createElement(NoteContextMenu, {
    note: note(over), x: 40, y: 40, opener, onClose, onAction,
  })));
  return { onClose, onAction };
};

const press = (target: HTMLElement, key: string) => {
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
};

describe('note context menu component', () => {
  it('renders a menu for a normal note, focuses the first item once the panel is visible and exports as download links', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    render();
    expect(menu()).not.toBeNull();
    expect(menu()!.getAttribute('role')).toBe('menu');
    expect(menu()!.style.position).toBe('fixed');
    expect(menu()!.style.left).toBe('40px');
    expect(menu()!.style.top).toBe('42px');
    expect(items().map((entry) => entry.textContent)).toEqual([
      'Open note', 'Pin', 'Duplicate', 'Save as template', 'Export Markdown', 'Export ENEX', 'Delete',
    ]);
    expect(document.activeElement).toBe(items()[0]);
    const focused = focus.mock.instances.at(-1) as HTMLElement;
    expect(focused).toBe(items()[0]);
    expect(focused.closest<HTMLElement>('.note-menu')!.style.visibility).toBe('visible');
    const links = items().filter((entry) => entry.tagName === 'A');
    expect(links.map((entry) => entry.getAttribute('href'))).toEqual([
      '/api/notes/n1/export.md', '/api/export/enex?note=n1',
    ]);
    expect(links.every((entry) => entry.hasAttribute('download'))).toBe(true);
  });

  it('moves focus with arrows, Home and End, and closes on Escape without choosing an action', () => {
    const { onAction, onClose } = render();
    press(menu()!, 'ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    press(items()[1]!, 'ArrowUp');
    expect(document.activeElement).toBe(items()[0]);
    press(menu()!, 'End');
    expect(document.activeElement).toBe(items()[6]);
    press(menu()!, 'Home');
    expect(document.activeElement).toBe(items()[0]);
    press(menu()!, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('runs the chosen action once and closes', () => {
    const { onAction, onClose } = render();
    act(() => { items()[2]!.click(); });
    expect(onAction).toHaveBeenCalledWith('duplicate');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('only offers restore and permanent deletion in the trash', () => {
    render({ trashedAt: 123 });
    expect(items().map((entry) => entry.textContent)).toEqual(['Restore', 'Delete forever']);
    expect(items().some((entry) => entry.tagName === 'A')).toBe(false);
  });

  it('closes on Tab and returns focus to the opener when it unmounts', () => {
    const { onClose } = render();
    press(items()[0]!, 'Tab');
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    expect(document.activeElement).toBe(opener);
    root = createRoot(container);
  });

  it('ignores scroll inside the panel but closes on scroll elsewhere', () => {
    const { onClose } = render();
    act(() => { menu()!.dispatchEvent(new Event('scroll', { bubbles: true })); });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { document.body.dispatchEvent(new Event('scroll', { bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on an outside pointer down and returns focus to the opener', () => {
    const { onClose } = render();
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    expect(document.activeElement).toBe(opener);
    // afterEach unmounts again; give it a fresh root so it has something to do.
    root = createRoot(container);
  });
});
