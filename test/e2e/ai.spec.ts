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
  test('底部常驻输入框直接提问，带上下文流式回答', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    await expect(page.locator('#pagehead h1')).toBeVisible();

    // 不需要先唤醒助手：底部输入框一开始就在，直接输入回车
    const panel = page.locator('.ai-dock');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.ai-conv')).toHaveCount(0);
    const textarea = panel.locator('textarea');
    await expect(textarea).toBeEnabled();
    await textarea.fill('总结这篇笔记');
    await textarea.press('Enter');
    await expect(panel.locator('.ai-conv')).toBeVisible();
    await expect(panel.locator('.ai-ctx')).toContainText('learning/notes/cmdb-boundary.md');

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

    // 收起对话后底部输入框仍在，再打开对话内容还在
    // 收起的是对话面板，底部输入框仍在原处
    const footBox = await panel.locator('.ai-foot').boundingBox();
    await panel.locator('header button[aria-label="收起助手对话"]').click();
    await expect(panel.locator('.ai-conv')).toHaveCount(0);
    await expect(panel.locator('textarea')).toBeVisible();
    const footAfter = await panel.locator('.ai-foot').boundingBox();
    expect(footAfter!.y).toBeCloseTo(footBox!.y, 0);
    await page.locator('.ai-toggle').click();
    await expect(page.locator('.ai-dock .ai-msg.assistant .md')).toContainText('假助手');

    // 新对话清空
    await page.locator('.ai-dock header button', { hasText: '新对话' }).click();
    await expect(page.locator('.ai-dock .ai-msg')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('助手：写文件前要确认，可拒绝，也可切全部允许', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/#/');
    await expect(page.locator('.ai-toggle')).toBeVisible();
    await page.keyboard.press('Alt+j');
    const panel = page.locator('.ai-dock');
    await expect(panel).toBeVisible();

    const textarea = panel.locator('textarea');
    await textarea.fill('帮我改一下这个文件');
    await textarea.press('Enter');

    const perm = panel.locator('.ai-perm');
    await expect(perm).toBeVisible({ timeout: 10_000 });
    await expect(panel.locator('.ai-tool')).toContainText('edit');
    // 思考和执行过程默认折叠，标题行显示最新进展
    const process = panel.locator('.ai-process');
    await expect(process).not.toHaveAttribute('open', '');
    await expect(process.locator('.ai-process-brief')).toContainText('edit');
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
    await expect(page.locator('.ai-dock .ai-ctx')).toContainText('已选');
    await page.locator('.ai-dock .ai-ctx-x').click();
    await expect(page.locator('.ai-dock .ai-ctx')).toHaveCount(0);
  });

  test('正文选中文字后可引用到助手', async ({ page }) => {
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    const para = page.locator('article.md p').first();
    await expect(para).toBeVisible();
    // 真实拖选一段文字，松开鼠标后按钮不能被随后的 click 清掉
    const box = (await para.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    expect(selected.length).toBeGreaterThan(0);
    const pick = page.locator('.ai-quote-pick');
    await expect(pick).toBeVisible();
    await pick.click();
    const panel = page.locator('.ai-dock');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.ai-quote')).toContainText(selected.trim().slice(0, 4));
    // 发出去后用户消息里仍保留引用内容
    const textarea = panel.locator('textarea');
    await textarea.fill('解释一下这句');
    await textarea.press('Enter');
    await expect(panel.locator('.ai-msg.user .ai-msg-quote')).toContainText(
      selected.trim().slice(0, 4),
    );
    await expect(panel.locator('.ai-msg.user .ai-bubble')).toContainText('解释一下这句');
    await expect(panel.locator('.ai-quote')).toHaveCount(0);
    await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', {
      timeout: 10_000,
    });
  });

  test('助手：固定在底部居中，可放大到整页再还原', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    await expect(page.locator('article.md')).toBeVisible();
    const panel = page.locator('.ai-dock');
    await expect(panel).toBeVisible();

    // 底部居中停靠，正文不被左右推开
    const panelBox = await panel.boundingBox();
    expect(panelBox!.width).toBeGreaterThanOrEqual(800);
    expect(panelBox!.x + panelBox!.width / 2).toBeCloseTo(720, 0);
    expect(Math.abs(panelBox!.y + panelBox!.height - (900 - 16))).toBeLessThanOrEqual(4);
    const pageBox = await page.locator('.page').boundingBox();
    expect(pageBox!.x).toBeLessThan(panelBox!.x);

    // 展开对话面板，放大：铺满顶栏以下的整页，正文列居中限宽
    await page.locator('.ai-toggle').click();
    await expect(panel.locator('.ai-conv')).toBeVisible();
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

  test('助手：输入框常驻，Esc 收起对话，Alt+J 切换，快捷键帮助里有说明', async ({ page }) => {
    await page.goto('/#/');
    await expect(page.locator('.ai-toggle')).toBeVisible();
    const panel = page.locator('.ai-dock');
    await expect(panel.locator('.ai-conv')).toHaveCount(0);
    await expect(panel.locator('textarea')).toBeVisible();
    await page.keyboard.press('Alt+j');
    await expect(panel.locator('.ai-conv')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel.locator('.ai-conv')).toHaveCount(0);
    await expect(panel.locator('textarea')).toBeVisible();
    await panel.locator('textarea').blur();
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
    const panel = page.locator('.ai-dock');
    await expect(panel.locator('.ai-offline')).toContainText('OpenCode 服务未启动');
    await expect(panel.locator('textarea')).toBeDisabled();
    await expect(panel.locator('button', { hasText: '发送' })).toBeDisabled();
  });
});

test('助手：刷新页面与历史对话里都能看到之前的记录', async ({ page }) => {
  await page.goto('/#/');
  await page.locator('.ai-toggle').click();
  const panel = page.locator('.ai-dock');
  const textarea = panel.locator('textarea');
  await textarea.fill('记住这个历史问题');
  await textarea.press('Enter');
  await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', {
    timeout: 10_000,
  });
  await expect(panel.locator('button', { hasText: '发送' })).toBeVisible();

  // 刷新后自动恢复上次会话
  await page.reload();
  await expect(panel.locator('.ai-msg.user .ai-bubble')).toContainText('记住这个历史问题');
  await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', {
    timeout: 10_000,
  });

  // 新对话清空当前视图，但旧会话留在历史里
  await panel.locator('header button', { hasText: '新对话' }).click();
  await expect(panel.locator('.ai-msg')).toHaveCount(0);
  await panel.locator('header button', { hasText: '历史' }).click();
  const item = panel.locator('.ai-history-item', { hasText: '记住这个历史问题' });
  await expect(item).toContainText('记住这个历史问题');
  await item.click();
  await expect(panel.locator('.ai-msg.user .ai-bubble')).toContainText('记住这个历史问题');
  await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', {
    timeout: 10_000,
  });
});
