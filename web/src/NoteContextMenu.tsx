import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { t, type Key } from './i18n';
import { placeMenu } from './menuPlacement';
import { isNoteMenuItem, noteMenuEntries, nextMenuIndex, type NoteMenuAction } from './noteMenu';
import type { NoteSummary } from './api';

interface Props {
  note: NoteSummary;
  /** Viewport coordinates of the pointer, or of the row when a keyboard opens the menu. */
  x: number;
  y: number;
  /** The row that opened it, so focus goes back there when the menu closes. */
  opener: HTMLElement;
  onAction: (action: NoteMenuAction) => void;
  onClose: () => void;
}

/**
 * The note row's own context menu. It is rendered in a portal with fixed coordinates, so neither the list scroller nor a
 * swipe transform can clip it, and it reuses the placement helper of the editor's `/` menu.
 */
export function NoteContextMenu({ note, x, y, opener, onAction, onClose }: Props) {
  const entries = useMemo(
    () => noteMenuEntries({ id: note.id, pinned: note.pinned, trashed: note.trashedAt !== null }),
    [note.id, note.pinned, note.trashedAt],
  );
  const items = useMemo(() => entries.filter(isNoteMenuItem), [entries]);
  const [index, setIndex] = useState(0);
  const [style, setStyle] = useState<CSSProperties>({ left: x, top: y, visibility: 'hidden' });
  const panel = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLElement | null)[]>([]);

  useLayoutEffect(() => {
    const box = panel.current;
    if (!box) return;
    const vv = window.visualViewport;
    const viewport = vv
      ? { top: vv.offsetTop, left: vv.offsetLeft, width: vv.width, height: vv.height }
      : { top: 0, left: 0, width: window.innerWidth || 1024, height: window.innerHeight || 768 };
    const placement = placeMenu({
      caret: { top: y, bottom: y, left: x },
      viewport,
      menu: { width: box.offsetWidth || 220, height: box.offsetHeight || 0 },
      gap: 2,
    });
    setStyle({
      left: placement.left,
      top: placement.top,
      maxHeight: placement.maxHeight,
      visibility: 'visible',
    });
  }, [x, y]);

  // Focus lives on a menu item (roving tabindex): the first one on opening, the chosen one after arrow keys.
  // It waits for the visible frame: in Chromium the panel is still `visibility: hidden` when the first passive effect runs,
  // and focusing a hidden element leaves focus on <body>.
  useEffect(() => {
    if (style.visibility !== 'visible') return;
    buttons.current[index]?.focus();
  }, [index, style.visibility]);

  useEffect(() => {
    const down = (event: Event) => {
      if (!panel.current?.contains(event.target as Node)) onClose();
    };
    const scroll = (event: Event) => {
      // Scrolling the panel's own overflow must not close it.
      if (panel.current?.contains(event.target as Node)) return;
      onClose();
    };
    const away = () => onClose();
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('resize', away);
    window.addEventListener('scroll', scroll, true);
    window.visualViewport?.addEventListener('resize', away);
    window.visualViewport?.addEventListener('scroll', away);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('resize', away);
      window.removeEventListener('scroll', scroll, true);
      window.visualViewport?.removeEventListener('resize', away);
      window.visualViewport?.removeEventListener('scroll', away);
    };
  }, [onClose]);

  useEffect(() => () => {
    if (opener.isConnected) opener.focus();
  }, [opener]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    const next = nextMenuIndex(index, items.length, event.key);
    if (next === null) return;
    event.preventDefault();
    setIndex(next);
  };

  const choose = (action: NoteMenuAction) => {
    onAction(action);
    onClose();
  };

  return createPortal(
    <div
      ref={panel}
      className="popover-panel tool-menu note-menu"
      role="menu"
      aria-label={t('noteActions')}
      style={{ position: 'fixed', ...style }}
      onKeyDown={onKeyDown}
    >
      {entries.map((entry, entryIndex) => {
        if (entry.kind === 'separator') return <div className="menu-sep" role="separator" key={`sep-${entryIndex}`} />;
        const itemIndex = items.indexOf(entry);
        const label: Key = entry.labelKey;
        const common = {
          role: 'menuitem',
          tabIndex: itemIndex === index ? 0 : -1,
          className: entry.danger ? 'danger' : undefined,
          ref: (el: HTMLElement | null) => { buttons.current[itemIndex] = el; },
        };
        if (entry.href) {
          return (
            <a {...common} key={entry.action} href={entry.href} download={entry.download || undefined} onClick={onClose}>
              <Icon name={entry.icon} size={16} />{t(label)}
            </a>
          );
        }
        return (
          <button {...common} key={entry.action} type="button" onClick={() => choose(entry.action)}>
            <Icon name={entry.icon} size={16} />{t(label)}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
