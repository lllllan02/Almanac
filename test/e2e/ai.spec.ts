import { expect, test } from '@playwright/test';

/** 页面渲染期间不该有未捕获异常 */
function watchErrors(page: import('@playwright/test').Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon/.test(msg.text())) errors.push(msg.text());
  });
  return errors;
}

test.describe('Almanac 助手（假后端）', () => {
  test('文档页：打开助手直接提问，带上下文流式回答', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    await expect(page.locator('#pagehead h1')).toBeVisible();

    await page.locator('.ai-toggle').click();
    const panel = page.locator('.ai-panel');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.ai-ctx')).toContainText('learning/notes/cmdb-boundary.md');

    const textarea = panel.locator('textarea');
    await textarea.fill('总结这篇笔记');
    await textarea.press('Enter');

    await expect(panel.locator('.ai-msg.user .ai-bubble')).toHaveText('总结这篇笔记');
    // 模型还没吐出第一个字时也要有反馈
    await expect(panel.locator('.ai-wait')).toContainText('正在思考');
    await expect(panel.locator('.ai-msg.assistant .md')).toContainText('这是假助手的回答', {
      timeout: 10_000,
    });
    await expect(panel.locator('.ai-msg.assistant .md')).toContainText('CMDB 与监控的边界', {
      timeout: 10_000,
    });
    // 流结束后按钮回到发送
    await expect(panel.locator('button', { hasText: '发送' })).toBeVisible();

    // 关闭后再打开，对话还在
    await panel.locator('header button[aria-label="关闭助手"]').click();
    await expect(panel).toHaveCount(0);
    await page.locator('.ai-toggle').click();
    await expect(page.locator('.ai-panel .ai-msg.assistant .md')).toContainText('假助手');

    // 新对话清空
    await page.locator('.ai-panel header button', { hasText: '新对话' }).click();
    await expect(page.locator('.ai-panel .ai-msg')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('助手：写文件前要确认，可拒绝，也可切全部允许', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/#/');
    await expect(page.locator('.ai-toggle')).toBeVisible();
    await page.keyboard.press('Alt+j');
    const panel = page.locator('.ai-panel');
    await expect(panel).toBeVisible();

    const textarea = panel.locator('textarea');
    await textarea.fill('帮我改一下这个文件');
    await textarea.press('Enter');

    const perm = panel.locator('.ai-perm');
    await expect(perm).toBeVisible({ timeout: 10_000 });
    await expect(panel.locator('.ai-tool')).toContainText('edit');
    await perm.locator('button', { hasText: '拒绝' }).click();
    await expect(perm).toHaveCount(0);
    await expect(panel.locator('.ai-msg.assistant .ai-text')).toContainText('不改了');

    // 切到全部允许：同样的请求不再弹确认
    await panel.locator('.ai-control select').nth(1).selectOption('allow');
    await textarea.fill('帮我改一下这个文件');
    await textarea.press('Enter');
    await expect(panel.locator('.ai-msg.assistant .ai-text').last()).toContainText('假助手', {
      timeout: 10_000,
    });
    await expect(panel.locator('.ai-perm')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('文档页：选中原文后提问，上下文显示已选字数', async ({ page }) => {
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    await expect(page.locator('article.md')).toBeVisible();
    const ok = await page.evaluate(() => {
      const p = document.querySelector('article.md p');
      if (!p || !p.firstChild) return false;
      const range = document.createRange();
      const text = p.firstChild;
      range.setStart(text, 0);
      range.setEnd(text, Math.min(4, text.nodeValue?.length ?? 0));
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return true;
    });
    expect(ok).toBe(true);
    await page.locator('.ai-toggle').click();
    await expect(page.locator('.ai-panel .ai-ctx')).toContainText('已选');
    await page.locator('.ai-panel .ai-ctx-x').click();
    await expect(page.locator('.ai-panel .ai-ctx')).toHaveCount(0);
  });

  test('正文选中文字后可引用到助手', async ({ page }) => {
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    await expect(page.locator('article.md p').first()).toBeVisible();
    await page.evaluate(() => {
      const p = document.querySelector('article.md p');
      if (!p?.firstChild) return;
      const range = document.createRange();
      range.setStart(p.firstChild, 0);
      range.setEnd(p.firstChild, Math.min(6, p.firstChild.textContent?.length ?? 0));
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const pick = page.locator('.ai-quote-pick');
    await expect(pick).toBeVisible();
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    await pick.click();
    const panel = page.locator('.ai-panel');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.ai-quote')).toContainText(selected.slice(0, 4));
    await panel.locator('.ai-quote-x').click();
    await expect(panel.locator('.ai-quote')).toHaveCount(0);
  });

  test('助手：可放大到整页，宽屏下悬浮在右侧不改变正文布局', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    await expect(page.locator('article.md')).toBeVisible();
    const before = await page.locator('.page').boundingBox();
    await page.locator('.ai-toggle').click();
    const panel = page.locator('.ai-panel');
    await expect(panel).toBeVisible();

    // 侧栏悬浮在右侧，正文排版位置和宽度都不变
    const panelBox = await panel.boundingBox();
    expect(panelBox!.width).toBeGreaterThanOrEqual(400);
    const after = await page.locator('.page').boundingBox();
    expect(after).toEqual(before);

    // 放大：铺满顶栏以下的整页，正文列居中限宽
    await panel.locator('button[aria-label="放大助手"]').click();
    await expect(panel).toHaveClass(/expanded/);
    const expandedBox = await panel.boundingBox();
    expect(expandedBox!.x).toBe(0);
    expect(expandedBox!.width).toBe(1440);
    const streamBox = await panel.locator('.ai-stream').boundingBox();
    expect(streamBox!.width).toBeLessThanOrEqual(780);
    await panel.locator('button[aria-label="还原助手"]').click();
    await expect(panel).not.toHaveClass(/expanded/);
  });

  test('助手：Esc 关闭、Alt+J 切换、快捷键帮助里有说明', async ({ page }) => {
    await page.goto('/#/');
    await expect(page.locator('.ai-toggle')).toBeVisible();
    await page.keyboard.press('Alt+j');
    await expect(page.locator('.ai-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.ai-panel')).toHaveCount(0);
    await page.keyboard.press('?');
    await expect(page.locator('.help-box')).toContainText('打开 / 关闭助手');
  });

  test('助手不可用时显示离线原因', async ({ page }) => {
    await page.route('**/api/ai/status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          available: false,
          provider: 'opencode',
          reason: 'OpenCode 服务未启动（先执行 opencode service start）',
          cwd: '/tmp',
          model: '',
          models: [],
          permissions: 'ask',
        }),
      }),
    );
    await page.goto('/#/');
    await page.locator('.ai-toggle').click();
    const panel = page.locator('.ai-panel');
    await expect(panel.locator('.ai-offline')).toContainText('OpenCode 服务未启动');
    await expect(panel.locator('textarea')).toBeDisabled();
    await expect(panel.locator('button', { hasText: '发送' })).toBeDisabled();
  });
});
