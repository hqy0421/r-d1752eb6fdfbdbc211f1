import assert from 'node:assert/strict';
import test from 'node:test';
import {openProof, startChromium} from './chromium.mjs';

async function rects(page, selector) {
  return page.evaluate(sel => {
    const node = document.querySelector(sel);
    const rect = node.getBoundingClientRect();
    return {top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right};
  }, selector);
}

// 不触发浏览器默认“滚到可点区域”的点击，保证签注时滚动位置不被改动。
async function clickWithoutScroll(page, selector) {
  await page.evaluate(sel => document.querySelector(sel).dispatchEvent(new MouseEvent('click', {
    bubbles: true, cancelable: true, view: window
  })), selector);
}

async function placementText(page) {
  return page.locator('.message-card', {hasText: '定位签注'}).locator('.message-card-value').innerText();
}

test('跳到条目后焦点落在冻结栏下方且完整露出', async () => {
  const runtime = await startChromium();
  try {
    const {page} = await openProof(runtime.browser, runtime.url);
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.getByRole('searchbox', {name: '条目编号或序号'}).fill('S17');
    await page.getByRole('button', {name: '跳到条目'}).click();

    const target = page.getByRole('textbox', {name: 'S17 拟改值'});
    await target.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      'S17 拟改值');

    const field = await rects(page, '#field-S17-value');
    const sticky = await rects(page, '[data-sticky]');
    const view = await rects(page, '[data-proof-scroll]');
    assert.ok(field.top >= sticky.bottom, '字段上沿应在冻结栏下沿之下');
    assert.ok(field.bottom <= view.bottom, '字段下沿应在滚动视口内');
    assert.match(await placementText(page), /^尚未签注定位$/);
    assert.deepEqual(pageErrors, []);
  } finally {
    await runtime.close();
  }
});

test('定位签注区分完整露出、部分遮住和完全不可见，且不改变滚动位置', async () => {
  const runtime = await startChromium();
  try {
    const {page} = await openProof(runtime.browser, runtime.url);
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));
    const locate = '[data-proof-card="S17"] .record-status button';

    // 先跳到 S17，让它完整落在冻结栏下。
    await page.getByRole('searchbox', {name: '条目编号或序号'}).fill('S17');
    await page.getByRole('button', {name: '跳到条目'}).click();
    await page.getByRole('textbox', {name: 'S17 拟改值'}).waitFor();

    const scrollAt = () => page.evaluate(() =>
      Math.round(document.querySelector('[data-proof-scroll]').scrollTop));

    const fullScroll = await scrollAt();
    await clickWithoutScroll(page, locate);
    assert.match(await placementText(page), /^S17 · 完整露出 · 滚动 \d+ px$/);
    assert.equal(await scrollAt(), fullScroll, '完整露出签注不应改动滚动位置');

    // 向上回滚，让 S17 拟改值被冻结栏压住一截。
    const partialScroll = await page.evaluate(() => {
      const box = document.querySelector('[data-proof-scroll]');
      const field = document.querySelector('#field-S17-value');
      const stickyBottom = document.querySelector('[data-sticky]').getBoundingClientRect().bottom;
      box.scrollTop += field.getBoundingClientRect().top - stickyBottom + 12;
      return Math.round(box.scrollTop);
    });
    const fieldRect = await rects(page, '#field-S17-value');
    const stickyRect = await rects(page, '[data-sticky]');
    assert.ok(fieldRect.top < stickyRect.bottom && fieldRect.bottom > stickyRect.bottom,
      '字段应被冻结栏部分遮住');
    await clickWithoutScroll(page, locate);
    assert.match(await placementText(page), /^S17 · 部分遮住 · 滚动 \d+ px$/);
    assert.equal(await scrollAt(), partialScroll, '部分遮住签注不应改动滚动位置');

    // 再向下滚过 S17，使字段完全离开视口。
    const hiddenScroll = await page.evaluate(() => {
      const box = document.querySelector('[data-proof-scroll]');
      const field = document.querySelector('#field-S17-value');
      box.scrollTop += field.getBoundingClientRect().bottom -
        box.getBoundingClientRect().top + 30;
      return Math.round(box.scrollTop);
    });
    await clickWithoutScroll(page, locate);
    assert.match(await placementText(page), /^S17 · 完全不可见 · 滚动 \d+ px$/);
    assert.equal(await scrollAt(), hiddenScroll, '完全不可见签注不应改动滚动位置');

    // 交接预览里也应呈现三态文案。
    await page.getByRole('button', {name: '交接预览'}).click();
    assert.match(await page.locator('.handoff-placement').innerText(), /完全不可见/);
    assert.deepEqual(pageErrors, []);
  } finally {
    await runtime.close();
  }
});

test('窄窗口顶栏换行后跳转仍把条目定位在冻结栏之下', async () => {
  const runtime = await startChromium();
  try {
    const narrow = await runtime.browser.newContext({
      viewport: {width: 380, height: 800},
      locale: 'zh-CN'
    });
    const page = await narrow.newPage();
    page.setDefaultTimeout(7000);
    await page.route('**/*', async route => {
      if (new URL(route.request().url()).origin === new URL(runtime.url).origin) {
        await route.continue();
      } else {
        await route.abort();
      }
    });
    await page.goto(runtime.url);
    await page.getByRole('heading', {name: '青汀河口科学调查'}).waitFor();
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    const wrapped = await page.evaluate(() =>
      getComputedStyle(document.querySelector('.sheet-utilities')).flexDirection);
    assert.equal(wrapped, 'column', '窄窗口下顶栏工具区应纵向换行');

    await page.getByRole('searchbox', {name: '条目编号或序号'}).fill('S17');
    await page.getByRole('button', {name: '跳到条目'}).click();
    await page.getByRole('textbox', {name: 'S17 拟改值'}).waitFor();

    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      'S17 拟改值');
    const field = await rects(page, '#field-S17-value');
    const sticky = await rects(page, '[data-sticky]');
    const view = await rects(page, '[data-proof-scroll]');
    assert.ok(sticky.bottom - sticky.top > 100, '换行后冻结栏应明显增高');
    assert.ok(field.top >= sticky.bottom, '换行后字段仍应在冻结栏下沿之下');
    assert.ok(field.bottom <= view.bottom, '字段应完整落在滚动视口内');
    assert.deepEqual(pageErrors, []);
    await narrow.close();
  } finally {
    await runtime.close();
  }
});
