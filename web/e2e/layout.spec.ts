import { expect, test, type Locator, type Page } from '@playwright/test';
import { firstLine, openEditor, task, type Host } from './helpers';

const NOTE = `<p id="para">Paragraph</p>
<ul><li><p id="bullet">Bullet</p><ul><li><p id="bullet2">Nested bullet</p></li></ul></li></ul>
<ol><li><p id="number">Numbered</p></li></ol>
<ul data-type="taskList">
  ${task('<p id="task">Task</p>')}
  <li data-type="taskItem" data-checked="true"><p id="done">Done</p><ul data-type="taskList">${task('<p id="subtask">Subtask still to do</p>')}</ul></li>
  ${task('<p id="holder">Task with lists inside</p><ul><li><p id="inner-bullet">Bullet in a task</p></li></ul><ol><li><p id="inner-number">Number in a task</p></li></ol>')}
  ${task('<p id="dated">A task with a due date and a text long enough to need more than one line on a phone, and then some more words</p>', ' data-due="2026-12-24"')}
</ul>`;

// setContent drops ids (the schema has no such attribute): find the paragraphs by their text instead.
const HOSTS: { host: Host; width: number }[] = [{ host: 'web', width: 1000 }, { host: 'embed', width: 390 }];

for (const { host, width } of HOSTS) {
  test.describe(`lists and checklists line up (${host}, ${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openEditor(page, host, NOTE);
    });

    const line = (page: Page, text: string) => page.locator('.ProseMirror p', { hasText: text }).first();
    /** The checkbox of the task item a paragraph belongs to. */
    const checkbox = (paragraph: Locator) =>
      paragraph.evaluate((p) => {
        const { x, y, width, height } = p.closest('li')!.querySelector(':scope > label input')!.getBoundingClientRect();
        return { x, y, width, height };
      });

    test('the text of bullets, numbers and tasks starts in the same column', async ({ page }) => {
      const bullet = await firstLine(line(page, 'Bullet'));
      const number = await firstLine(line(page, 'Numbered'));
      const item = await firstLine(line(page, 'Task'));
      expect(Math.abs(number.left - bullet.left)).toBeLessThan(0.6);
      expect(Math.abs(item.left - bullet.left)).toBeLessThan(0.6);
    });

    test('a nested list moves in by the same step, whatever its kind', async ({ page }) => {
      const bullet = await firstLine(line(page, 'Bullet'));
      const nestedBullet = await firstLine(line(page, 'Nested bullet'));
      const done = await firstLine(line(page, 'Done'));
      const subtask = await firstLine(line(page, 'Subtask still to do'));
      const step = nestedBullet.left - bullet.left;
      expect(step).toBeGreaterThan(16);
      expect(Math.abs(subtask.left - done.left - step)).toBeLessThan(0.6);
      // The subtask's checkbox sits under the text of its parent, like a nested bullet does.
      const box = await checkbox(line(page, 'Subtask still to do'));
      expect(Math.abs(box.x - done.left)).toBeLessThan(1.5);
    });

    test('every checkbox is centred on the first line of its text', async ({ page }) => {
      for (const text of ['Task', 'Done', 'Subtask still to do', 'A task with a due date']) {
        const paragraph = line(page, text);
        const box = await checkbox(paragraph);
        const first = await firstLine(paragraph);
        expect(Math.abs(box.y + box.height / 2 - first.middle), text).toBeLessThan(1);
      }
    });

    test('bullets and numbers inside a task keep their markers', async ({ page }) => {
      for (const text of ['Bullet in a task', 'Number in a task']) {
        const display = await line(page, text).evaluate((p) => getComputedStyle(p.closest('li')!).display);
        expect(display, text).toBe('list-item');
      }
    });

    test('only the checked task is struck through, not the subtask still to do', async ({ page }) => {
      const decoration = (text: string) =>
        line(page, text).evaluate((p) => {
          // text-decoration is drawn by any ancestor that sets it: look up to the editor.
          for (let element: Element | null = p; element && !element.classList.contains('ProseMirror'); element = element.parentElement) {
            if (getComputedStyle(element).textDecorationLine.includes('line-through')) return 'line-through';
          }
          return 'none';
        });
      expect(await decoration('Done')).toBe('line-through');
      expect(await decoration('Subtask still to do')).toBe('none');
    });

    test('the due date does not squeeze the text of a task on a narrow note', async ({ page }) => {
      const paragraph = line(page, 'A task with a due date');
      const item = page.locator('li[data-due]');
      const itemBox = (await item.boundingBox())!;
      const textBox = (await paragraph.boundingBox())!;
      const indent = (await firstLine(paragraph)).left - itemBox.x;
      if (width <= 480) expect(textBox.width).toBeGreaterThan(itemBox.width - indent - 1);
      else expect(textBox.width).toBeLessThan(itemBox.width - indent - 60);
    });
  });
}

test.describe('clicks around the text', () => {
  test('a click in the side gutter puts the caret on that line', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await openEditor(page, 'web', '<p>first</p><p>second</p><p>third</p>');
    const second = (await page.locator('.ProseMirror p', { hasText: 'second' }).boundingBox())!;
    await page.mouse.click(second.x - 20, second.y + second.height / 2);
    await page.keyboard.type('X');
    expect(await page.evaluate(() => window.editor.getText({ blockSeparator: '|' }))).toBe('first|Xsecond|third');
  });

  test('a click in the empty space below the text puts the caret at the end', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await openEditor(page, 'web', '<p>only line</p>');
    // The editor already has the focus, with the caret somewhere else: the case the browser leaves alone.
    await page.evaluate(() => window.editor.commands.setTextSelection(3));
    await page.mouse.click(500, 700);
    await page.keyboard.type('!');
    expect(await page.evaluate(() => window.editor.getText())).toBe('only line!');
  });

  test('a selected picture or divider shows that it is selected', async ({ page }) => {
    await openEditor(page, 'web', '<p>a</p><hr><p>b</p>');
    await page.locator('.ProseMirror hr').click();
    const outline = await page.locator('.ProseMirror hr').evaluate((hr) => getComputedStyle(hr).outlineStyle);
    expect(outline).toBe('solid');
  });
});
