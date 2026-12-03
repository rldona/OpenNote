import { expect, test, type Page, type Route } from '@playwright/test';

/** Answers the note's saves; `hold()` keeps the answers back until `release()`. */
async function fakeServer(page: Page) {
  const saves: { title?: string; content?: string }[] = [];
  const held: Route[] = [];
  let holding = false;
  let inFlight = 0;
  let overlapped = false;
  const answer = (route: Route) => {
    inFlight -= 1;
    return route.fulfill({ json: { id: 'n1', title: 'Harness', content: '', tags: [] } });
  };
  await page.route('**/api/notes/n1', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill({ json: {} });
    saves.push(route.request().postDataJSON());
    inFlight += 1;
    if (inFlight > 1) overlapped = true;
    if (holding) held.push(route);
    else await answer(route);
  });
  return {
    saves,
    overlapped: () => overlapped,
    hold: () => { holding = true; },
    release: async () => {
      holding = false;
      for (const route of held.splice(0)) await answer(route);
    },
  };
}

async function openNote(page: Page, content = '<p></p>') {
  await page.goto(`/e2e/note.html?lang=en&content=${encodeURIComponent(content)}`);
  await page.locator('.ProseMirror').click();
}
const html = (page: Page) => page.locator('.ProseMirror').innerHTML();
const button = (page: Page, name: string) => page.getByRole('toolbar').getByRole('button', { name, exact: true });
// A menu item's name starts with its icon: match the label at the end.
const menuItem = (page: Page, name: string) => page.getByRole('menuitem').filter({ hasText: new RegExp(`${name}$`) });

test.describe('autosave', () => {
  test('a burst of typing is one save, with the final text', async ({ page }) => {
    const server = await fakeServer(page);
    await openNote(page);
    await page.keyboard.type('hola mundo', { delay: 20 });
    await expect(page.locator('.status')).toHaveText('Saved');
    expect(server.saves).toHaveLength(1);
    expect(server.saves[0]!.content).toBe('<p>hola mundo</p>');
  });

  test('a save waits for the one before it, and the last one carries the newest text', async ({ page }) => {
    const server = await fakeServer(page);
    await openNote(page);
    server.hold();
    await page.keyboard.type('uno');
    await expect.poll(() => server.saves.length).toBe(1);
    await page.keyboard.type(' dos');
    await page.waitForTimeout(900);
    // The second save has not left: the first is still unanswered.
    expect(server.saves).toHaveLength(1);
    await server.release();
    await expect.poll(() => server.saves.length).toBe(2);
    expect(server.saves[1]!.content).toBe('<p>uno dos</p>');
    expect(server.overlapped()).toBe(false);
    await expect(page.locator('.status')).toHaveText('Saved');
  });

  test('the title and the text travel in the same save', async ({ page }) => {
    const server = await fakeServer(page);
    await openNote(page);
    await page.keyboard.type('texto');
    await page.locator('.title-input').fill('Nuevo');
    await expect(page.locator('.status')).toHaveText('Saved');
    expect(server.saves).toEqual([{ title: 'Nuevo', content: '<p>texto</p>' }]);
  });
});

test.describe('toolbar', () => {
  test.beforeEach(async ({ page }) => {
    await fakeServer(page);
  });

  test('lists, indent and alignment act on the paragraph of the caret', async ({ page }) => {
    await openNote(page, '<p>uno</p><p>dos</p>');
    await page.locator('.ProseMirror p', { hasText: 'dos' }).click();
    await button(page, 'Increase indent').click();
    expect(await html(page)).toContain('<p data-indent="1">dos</p>');
    await button(page, 'Alignment').click();
    await menuItem(page, 'Centre').click();
    expect(await html(page)).toContain('text-align: center');
    await button(page, 'Checklist').click();
    await expect(page.locator('.ProseMirror ul[data-type="taskList"] > li p')).toHaveText('dos');
    await expect(page.locator('.ProseMirror > p')).toHaveText(['uno', '']);
    // In a list the same button nests the item; with nothing above to nest under, it does nothing.
    await expect(page.locator('.ProseMirror [data-indent]')).toHaveCount(0);
  });

  test('text style offers a third heading and clears formatting', async ({ page }) => {
    await openNote(page, '<p><strong>uno</strong></p>');
    await page.locator('.ProseMirror p').click();
    await button(page, 'Text style').click();
    await menuItem(page, 'Heading 3').click();
    await expect(page.locator('.ProseMirror h3')).toHaveText('uno');
    await page.keyboard.press('ControlOrMeta+a');
    await button(page, 'Text style').click();
    await menuItem(page, 'Clear formatting').click();
    expect(await page.locator('.ProseMirror > :first-child').evaluate((block) => block.outerHTML)).toBe('<p>uno</p>');
  });

  test('the table menu appears inside a table and edits its rows and columns', async ({ page }) => {
    await openNote(page);
    await expect(button(page, 'Table')).toHaveCount(0);
    await button(page, 'Insert').click();
    await menuItem(page, 'Table').click();
    await expect(page.locator('.ProseMirror tr')).toHaveCount(3);
    await button(page, 'Table').click();
    await menuItem(page, 'Insert row below').click();
    await button(page, 'Table').click();
    await menuItem(page, 'Insert column right').click();
    await expect(page.locator('.ProseMirror tr')).toHaveCount(4);
    await expect(page.locator('.ProseMirror tr').first().locator('th')).toHaveCount(4);
    await button(page, 'Table').click();
    await menuItem(page, 'Delete row').click();
    await expect(page.locator('.ProseMirror tr')).toHaveCount(3);
    await button(page, 'Table').click();
    await menuItem(page, 'Delete table').click();
    await expect(page.locator('.ProseMirror table')).toHaveCount(0);
  });

  test('a column is resized by dragging its border, and the width is saved with the note', async ({ page }) => {
    const server = await fakeServer(page);
    await openNote(page, '<table><tr><td><p>a</p></td><td><p>b</p></td></tr></table>');
    const cell = (await page.locator('.ProseMirror td').first().boundingBox())!;
    const border = cell.x + cell.width - 1;
    await page.mouse.move(border, cell.y + cell.height / 2);
    await page.mouse.down();
    await page.mouse.move(border - 120, cell.y + cell.height / 2, { steps: 6 });
    await page.mouse.up();
    const resized = (await page.locator('.ProseMirror td').first().boundingBox())!;
    expect(resized.width).toBeLessThan(cell.width - 80);
    await expect.poll(() => server.saves.at(-1)?.content ?? '').toContain('colwidth=');
  });
});
