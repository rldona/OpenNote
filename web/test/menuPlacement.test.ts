import { describe, expect, it } from 'vitest';
import { placeMenu } from '../src/menuPlacement';

const viewport = { top: 0, left: 0, width: 1000, height: 800 };

describe('menu placement', () => {
  it('opens below the caret when there is room', () => {
    const placement = placeMenu({
      caret: { top: 120, bottom: 140, left: 200 },
      viewport,
      menu: { width: 240, height: 300 },
    });
    expect(placement.above).toBe(false);
    expect(placement.top).toBe(146);
    expect(placement.left).toBe(200);
    expect(placement.maxHeight).toBeGreaterThanOrEqual(300);
  });

  it('flips above when the caret is low on the screen', () => {
    const placement = placeMenu({
      caret: { top: 700, bottom: 720, left: 200 },
      viewport,
      menu: { width: 240, height: 300 },
    });
    expect(placement.above).toBe(true);
    expect(placement.top).toBe(394);
    expect(placement.maxHeight).toBeGreaterThanOrEqual(300);
  });

  it('clamps horizontally to the viewport edges', () => {
    expect(placeMenu({ caret: { top: 10, bottom: 30, left: 980 }, viewport, menu: { width: 240, height: 100 } }).left).toBe(752);
    expect(placeMenu({ caret: { top: 10, bottom: 30, left: 2 }, viewport, menu: { width: 240, height: 100 } }).left).toBe(8);
  });

  it('limits the height to the free space and keeps a usable minimum', () => {
    const placement = placeMenu({
      caret: { top: 600, bottom: 620, left: 100 },
      viewport: { ...viewport, height: 640 },
      menu: { width: 240, height: 500 },
      minHeight: 48,
    });
    expect(placement.above).toBe(true);
    expect(placement.maxHeight).toBeGreaterThanOrEqual(48);
    expect(placement.maxHeight).toBe(586);
  });

  it('works with a visual viewport that does not start at the top left', () => {
    const placement = placeMenu({
      caret: { top: 60, bottom: 80, left: 300 },
      viewport: { top: 20, left: 100, width: 500, height: 400 },
      menu: { width: 240, height: 200 },
    });
    expect(placement.left).toBe(300);
    expect(placement.top).toBe(86);
  });
});
