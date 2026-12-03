import { expect, test } from '@playwright/test';
import { noteHtml, openEditor, selectedText, task } from './helpers';

const MOD = 'ControlOrMeta';

test.describe('the keyboard, as the browser delivers it', () => {
  test('Enter starts a paragraph and Shift+Enter a line inside it', async ({ page }) => {
    await openEditor(page);
    await page.keyboard.type('a');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('b');
    await page.keyboard.press('Enter');
    await page.keyboard.type('c');
    expect(await noteHtml(page)).toBe('<p>a<br>b</p><p>c</p>');
  });

  test('a list is typed, continued, nested and left with the keyboard alone', async ({ page }) => {
    await openEditor(page);
    await page.keyboard.type('- uno');
    await page.keyboard.press('Enter');
    await page.keyboard.type('dos');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('tres');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('fuera');
    expect(await noteHtml(page)).toBe('<ul><li><p>uno</p><ul><li><p>dos</p></li></ul></li><li><p>tres</p></li></ul><p>fuera</p>');
  });

  test('a checklist is typed with its marker, and Enter on a task with a date starts one without it', async ({ page }) => {
    await openEditor(page);
    await page.keyboard.type('[ ] comprar');
    await page.evaluate(() => window.editor.commands.updateAttributes('taskItem', { due: '2026-12-24' }));
    await page.keyboard.press('Enter');
    await page.keyboard.type('pagar');
    expect(await noteHtml(page)).toBe(
      `<ul data-type="taskList"><li data-checked="false" data-due="2026-12-24" data-type="taskItem"><p>comprar</p></li>${'<li data-checked="false" data-type="taskItem"><p>pagar</p></li>'}</ul>`,
    );
  });

  test('Shift+Down selects a line and the list shortcut changes that line only', async ({ page }) => {
    await openEditor(page, 'web', '<p>uno</p><p>dos</p><p>tres</p>');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press(`${MOD}+Shift+8`);
    expect(await noteHtml(page)).toBe('<ul><li><p>uno</p></li></ul><p>dos</p><p>tres</p>');
  });

  test('a heading applied to that same selection leaves the next paragraph alone', async ({ page }) => {
    await openEditor(page, 'web', '<p>uno</p><p>dos</p>');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press(`${MOD}+Alt+1`);
    expect(await noteHtml(page)).toBe('<h1>uno</h1><p>dos</p>');
  });
});

test.describe('the mouse', () => {
  const box = async (page: import('@playwright/test').Page, text: string) => (await page.locator('.ProseMirror p', { hasText: text }).boundingBox())!;

  test('a drag across two tasks selects their text, and only they change kind', async ({ page }) => {
    await openEditor(page, 'web', `<ul data-type="taskList">${task('<p>uno</p>')}${task('<p>dos</p>')}${task('<p>tres</p>')}</ul>`);
    const from = await box(page, 'uno');
    const to = await box(page, 'dos');
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    expect(await selectedText(page)).toBe('uno|dos');
    await page.evaluate(() => window.editor.commands.toggleBulletList());
    expect(await noteHtml(page)).toBe(`<ul><li><p>uno</p></li><li><p>dos</p></li></ul><ul data-type="taskList">${'<li data-checked="false" data-type="taskItem"><p>tres</p></li>'}</ul>`);
  });

  test('a drag that ends at the start of the next line does not take that line into the list', async ({ page }) => {
    await openEditor(page, 'web', '<p>uno</p><p>dos</p><p>tres</p>');
    const from = await box(page, 'uno');
    const to = await box(page, 'dos');
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x - 10, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.evaluate(() => window.editor.commands.toggleOrderedList());
    expect(await noteHtml(page)).toBe('<ol><li><p>uno</p></li></ol><p>dos</p><p>tres</p>');
  });

  test('a triple click selects one paragraph, and a list made from it holds only that paragraph', async ({ page }) => {
    await openEditor(page, 'web', '<p>uno</p><p>dos</p><p>tres</p>');
    const target = await box(page, 'dos');
    await page.mouse.click(target.x + 5, target.y + target.height / 2, { clickCount: 3 });
    expect(await selectedText(page)).toBe('dos');
    await page.evaluate(() => window.editor.commands.toggleTaskList());
    expect(await noteHtml(page)).toBe(`<p>uno</p><ul data-type="taskList">${'<li data-checked="false" data-type="taskItem"><p>dos</p></li>'}</ul><p>tres</p>`);
  });

  test('a click on a checkbox checks the task and leaves the text unselected', async ({ page }) => {
    await openEditor(page, 'web', `<ul data-type="taskList">${task('<p>uno</p>')}</ul>`);
    const checked = () => page.evaluate(() => window.editor.state.doc.firstChild?.firstChild?.attrs.checked as boolean);
    await page.locator('.ProseMirror li input[type="checkbox"]').click();
    expect(await checked()).toBe(true);
    expect(await selectedText(page)).toBe('');
    // Just beside the box, inside its column: still the checkbox, for a finger.
    const input = (await page.locator('.ProseMirror li input[type="checkbox"]').boundingBox())!;
    await page.mouse.click(input.x + input.width + 3, input.y + input.height / 2);
    expect(await checked()).toBe(false);
    expect(await selectedText(page)).toBe('');
  });

  test('lines of one paragraph selected with the mouse become one item each', async ({ page }) => {
    await openEditor(page, 'web', '<p>uno<br>dos<br>tres</p>');
    await page.keyboard.press(`${MOD}+a`);
    await page.evaluate(() => window.editor.commands.toggleBulletList());
    expect(await noteHtml(page)).toBe('<ul><li><p>uno</p></li><li><p>dos</p></li><li><p>tres</p></li></ul>');
  });
});
