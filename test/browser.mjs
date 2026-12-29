import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'vite';

test('Редактор и просмотр используют одни правила, позиции и контекст React', async (t) => {
  const result = await build({
    logLevel: 'error',
    build: { write: false, lib: { entry: 'test/preview.tsx', formats: ['iife'], name: 'Fixture' } },
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.setDefaultTimeout(10000);
  await page.route('**/*', (r) => r.abort());
  await page.setContent('<!doctype html><body></body>');
  await page.addScriptTag({ content: result[0].output.find((o) => o.type === 'chunk').code });
  const input = page.locator('textarea');
  const source = await input.inputValue();
  for (const scope of ['section', '.cm-content']) {
    await page.waitForSelector(scope + ' td i');
    assert.deepEqual(await page.locator(scope + ' b').allTextContents(), ['stone ×2 шт.', 'id ×4 шт.', 'a ×1 шт.']);
    assert.equal(await page.locator(scope + ' th').count(), 2);
    assert.equal(await page.locator(scope + ' td').count(), 2);
    await page.waitForSelector(scope + ' img[src$="file:ok"]');
  }
  await page.locator('section input').last().click();
  assert.equal(await input.inputValue(), source.replace('[x]', '[ ]'));
  assert.equal(await page.locator('output').textContent(), '8');
  await page.locator('section input').first().dblclick();
  assert.equal(await page.locator('output').textContent(), '7');
  await page.locator('.cm-content td').first().click();
  await page.waitForSelector('.cm-content table', { state: 'detached' });
  await page.keyboard.press('Tab');
  await page.locator('button').click();
  assert.equal(Number(await page.locator('output').textContent()), source.indexOf('@two'));
  await page.waitForSelector('.cm-content td i');
  await input.fill('![a](pending:1) ![b](file:missing) ![c](data:image/png;base64,QQ==)');
  for (const scope of ['section', '.cm-content']) {
    await page.waitForFunction((s) => document.querySelector(s)?.textContent.includes('Не найдено: c'), scope);
    const text = await page.locator(scope).textContent();
    assert.match(text, /Загрузка.*Не найдено: b/);
  }
  await input.fill('![a](file:slow)');
  await input.fill('![a](file:new)');
  await page.waitForTimeout(250);
  assert.equal(await page.locator('img[src$="file:new"]').count(), 2);
  assert.equal(await page.locator('img[src$="file:slow"]').count(), 0);
  assert.deepEqual(errors, []);
});
