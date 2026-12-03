import { expect, test } from '@playwright/test';
import { noteHtml, openEditor, paste } from './helpers';

test.describe('pasting', () => {
  test.beforeEach(async ({ page }) => openEditor(page));

  test('cells copied from a spreadsheet arrive as a table, not as the picture the program adds', async ({ page }) => {
    await paste(page, { html: '<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>', text: 'A\tB\n1\t2', files: ['image.png'] });
    expect(await page.evaluate(() => window.uploads)).toEqual([]);
    expect(await page.locator('.ProseMirror table td').allTextContents()).toEqual(['A', 'B', '1', '2']);
  });

  test('a screenshot is uploaded', async ({ page }) => {
    await paste(page, { files: ['shot.png'] });
    expect(await page.evaluate(() => window.uploads)).toEqual(['shot.png']);
  });

  test('a list copied from Word arrives as a list', async ({ page }) => {
    const line = (marker: string, text: string) =>
      `<p class=MsoListParagraph style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>${text}</p>`;
    await paste(page, { html: `<html><body><!--StartFragment-->${line('·', 'Uno')}${line('·', 'Dos')}<!--EndFragment--></body></html>`, text: '· Uno\n· Dos' });
    expect(await noteHtml(page)).toBe('<ul><li><p>Uno</p></li><li><p>Dos</p></li></ul>');
  });

  test('underline and highlight written as styles survive, as Google Docs writes them', async ({ page }) => {
    await paste(page, {
      html: '<meta charset="utf-8"><b style="font-weight:normal" id="docs-internal-guid-1"><p dir="ltr" style="margin:0"><span style="font-weight:400;text-decoration:underline;background-color:transparent">sub</span><span style="background-color:transparent"> y </span><span style="background-color:#ffff00;font-weight:700">res</span></p></b>',
    });
    expect(await noteHtml(page)).toBe('<p><u>sub</u> y <strong><mark>res</mark></strong></p>');
  });

  test('plain text with several lines becomes one paragraph per line', async ({ page }) => {
    await paste(page, { text: 'uno\ndos\n\ntres' });
    expect(await page.locator('.ProseMirror p').allTextContents()).toEqual(['uno', 'dos', 'tres']);
  });
});
