import type { Locator, Page } from '@playwright/test';

export type Host = 'web' | 'embed';

/** Opens the harness with the stylesheets of the web app or of the editor embedded in the mobile apps. */
export async function openEditor(page: Page, host: Host = 'web', html = '<p></p>') {
  await page.goto(`/e2e/harness.html?host=${host}`);
  await page.locator('body[data-ready="true"]').waitFor();
  await setContent(page, html);
}

export async function setContent(page: Page, html: string) {
  await page.evaluate((content) => {
    window.editor.commands.setContent(content);
    window.editor.commands.focus('start');
  }, html);
  // The focus arrives a frame later; a key pressed before that would go to the page instead of the editor.
  await page.locator('.ProseMirror-focused').waitFor();
}

/** The note's HTML without the checkbox markup of task items and without the empty paragraph that closes a note. */
export const noteHtml = (page: Page) =>
  page.evaluate(() => window.editor.getHTML().replace(/<label>.*?<\/label>/g, '').replace(/<\/?div>/g, '').replace(/<p><\/p>$/, ''));

export const selectedText = (page: Page) =>
  page.evaluate(() => {
    const { from, to } = window.editor.state.selection;
    return window.editor.state.doc.textBetween(from, to, '|');
  });

/** Where the first line of an element's text is drawn. */
export const firstLine = (locator: Locator) =>
  locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const rect = range.getClientRects()[0]!;
    return { left: rect.left, top: rect.top, bottom: rect.bottom, middle: (rect.top + rect.bottom) / 2 };
  });

/** A paste as the browser delivers it, with whatever the clipboard of another program would carry. */
export async function paste(page: Page, data: { html?: string; text?: string; files?: string[] }) {
  await page.evaluate(({ html, text, files }) => {
    const transfer = new DataTransfer();
    if (html) transfer.setData('text/html', html);
    if (text) transfer.setData('text/plain', text);
    for (const name of files ?? []) transfer.items.add(new File(['x'], name, { type: 'image/png' }));
    window.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);
}

export const task = (inner: string, attrs = '') => `<li data-type="taskItem" data-checked="false"${attrs}>${inner}</li>`;
