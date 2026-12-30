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

    // 不需要先唤醒助手：底部输入框一开始就在，右侧对话面板初始不显示
    const dock = page.locator('.ai-compose-dock');
    const panel = page.locator('.ai-panel');
    await expect(dock).toBeVisible();
    await expect(panel).toHaveCount(0);
    const textarea = dock.locator('textarea');
    await expect(textarea).toBeEnabled();
    await textarea.fill('总结这篇笔记');
    await textarea.press('Enter');
    await expect(panel).toBeVisible();
    await expect(dock.locator('.ai-ctx')).toContainText('learning/notes/cmdb-boundary.md');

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
    await expect(dock.locator('button', { hasText: '发送' })).toBeVisible();

    // 收起右侧对话面板后底部输入框仍在原处，再展开对话内容还在
    const dockBox = await dock.boundingBox();
    await panel.locator('header button[aria-label="收起助手对话"]').click();
    await expect(panel).toHaveCount(0);
    await expect(dock.locator('textarea')).toBeVisible();
    const dockAfter = await dock.boundingBox();
    expect(dockAfter!.x).toBeCloseTo(dockBox!.x, 0);
    expect(dockAfter!.y).toBeCloseTo(dockBox!.y, 0);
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
    const dock = page.locator('.ai-compose-dock');
    await expect(panel).toBeVisible();

    const textarea = dock.locator('textarea');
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
    await dock.locator('.ai-picker-btn').click();
    await dock.locator('.ai-picker-foot .ai-picker-chip', { hasText: '全部允许' }).click();
    await dock.locator('.ai-picker-btn').click();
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
    await expect(page.locator('.ai-compose-dock .ai-ctx')).toContainText('已选');
    await page.locator('.ai-compose-dock .ai-ctx-x').click();
    await expect(page.locator('.ai-compose-dock .ai-ctx')).toHaveCount(0);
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
    const panel = page.locator('.ai-panel');
    const dock = page.locator('.ai-compose-dock');
    await expect(panel).toBeVisible();
    await expect(dock.locator('.ai-quote')).toContainText(selected.trim().slice(0, 4));
    // 发出去后用户消息里仍保留引用内容
    const textarea = dock.locator('textarea');
    await textarea.fill('解释一下这句');
    await textarea.press('Enter');
    await expect(panel.locator('.ai-msg.user .ai-msg-quote')).toContainText(
      selected.trim().slice(0, 4),
    );
    await expect(panel.locator('.ai-msg.user .ai-bubble')).toContainText('解释一下这句');
    await expect(dock.locator('.ai-quote')).toHaveCount(0);
    await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', {
      timeout: 10_000,
    });
  });


  test('文档页：图片放大后可引用到助手，提问气泡和输入框显示缩略图', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/#/doc/docs%2Flinks.md');
    const img = page.locator('article.md img.zoom-img').first();
    await expect(img).toBeVisible();
    await img.click();
    await expect(page.locator('.lightbox')).toBeVisible();
    await page.locator('.lightbox-quote').click();
    await expect(page.locator('.lightbox')).toHaveCount(0);
    const dock = page.locator('.ai-compose-dock');
    await expect(dock.locator('.ai-quote-image img')).toBeVisible();
    await dock.locator('textarea').fill('解释这张图');
    await dock.locator('textarea').press('Enter');
    const panel = page.locator('.ai-panel');
    await expect(panel.locator('.ai-msg.user .ai-msg-quote .ai-quote-image img')).toBeVisible();
    await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', { timeout: 10_000 });
    await expect(dock.locator('.ai-quote-image')).toHaveCount(0);
    // 夹具文档里还有一张故意缺失的图片，忽略它自身的 404/403 资源日志
    expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
  });

  test('多次引用会累加在输入框里，不会覆盖之前的引用，可逐条移除', async ({ page }) => {
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    const para = page.locator('article.md p').first();
    await expect(para).toBeVisible();
    const selectAndQuote = async () => {
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
      const box = (await para.boundingBox())!;
      await page.mouse.move(box.x + 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 8 });
      await page.mouse.up();
      const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
      await page.locator('.ai-quote-pick').click();
      return selected.trim();
    };
    const dock = page.locator('.ai-compose-dock');
    const panel = page.locator('.ai-panel');
    const first = await selectAndQuote();
    const second = await selectAndQuote();
    await expect(dock.locator('.ai-quote')).toHaveCount(2);
    await expect(dock.locator('.ai-quote')).toContainText([first.slice(0, 3), second.slice(0, 3)]);
    // 逐条移除只删对应的一条
    await dock.locator('.ai-quote-x').first().click();
    await expect(dock.locator('.ai-quote')).toHaveCount(1);
    await expect(dock.locator('.ai-quote')).toContainText(second.slice(0, 3));
    // 再追加一条回复引用，发送后气泡里保留全部
    const textarea = dock.locator('textarea');
    await textarea.fill('对比一下');
    await textarea.press('Enter');
    await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', {
      timeout: 10_000,
    });
    const assistant = panel.locator('.ai-msg.assistant').last();
    await assistant.locator('.ai-msg-act', { hasText: '引用' }).click();
    await selectAndQuote();
    await expect(dock.locator('.ai-quote')).toHaveCount(2);
    await textarea.fill('再对比');
    await textarea.press('Enter');
    await expect(panel.locator('.ai-msg.user').last().locator('.ai-msg-quote')).toHaveCount(2);
    await expect(dock.locator('.ai-quote')).toHaveCount(0);
  });

  test('助手：对话里的回复和选中文字都能引用', async ({ page }) => {
    await page.goto('/#/');
    const panel = page.locator('.ai-panel');
    const dock = page.locator('.ai-compose-dock');
    const textarea = dock.locator('textarea');
    await textarea.fill('记住引用测试');
    await textarea.press('Enter');
    await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', {
      timeout: 10_000,
    });

    // 提问气泡和助手回复都直接带复制 / 引用按钮
    await expect(panel.locator('.ai-msg.user .ai-msg-act', { hasText: '复制' })).toBeVisible();
    await expect(panel.locator('.ai-msg.assistant .ai-msg-act', { hasText: '复制' })).toBeVisible();

    // 点击助手回复下方的「引用」，整条回复进入输入框引用条
    const assistant = panel.locator('.ai-msg.assistant').last();
    await assistant.locator('.ai-msg-act', { hasText: '引用' }).click();
    await expect(dock.locator('.ai-quote')).toContainText('假助手');
    await textarea.fill('展开说说');
    await textarea.press('Enter');
    await expect(panel.locator('.ai-msg.user').last().locator('.ai-msg-quote')).toContainText(
      '假助手',
    );
    await expect(dock.locator('.ai-quote')).toHaveCount(0);
    await expect(panel.locator('.ai-msg.assistant .md').last()).toContainText('假助手', {
      timeout: 10_000,
    });

    // 在对话里拖选一段文字，也会出现「引用到助手」
    const ok = await page.evaluate(() => {
      const el = document.querySelector('.ai-panel .ai-msg.assistant .md p')?.firstChild;
      if (!el) return false;
      const range = document.createRange();
      const len = el.nodeValue?.length ?? 0;
      range.setStart(el, 0);
      range.setEnd(el, Math.min(6, len));
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return true;
    });
    expect(ok).toBe(true);
    const pick = page.locator('.ai-quote-pick');
    await expect(pick).toBeVisible();
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    await pick.click();
    await expect(dock.locator('.ai-quote')).toContainText(selected.trim().slice(0, 2));
  });

  test('助手：对话仍在右侧并推开正文，输入框固定在底部居中，可放大', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
    await expect(page.locator('article.md')).toBeVisible();
    const dock = page.locator('.ai-compose-dock');
    await expect(dock).toBeVisible();

    // 输入框固定在底部居中，不打开助手也在
    const dockBox = await dock.boundingBox();
    expect(dockBox!.x + dockBox!.width / 2).toBeCloseTo(720, 0);
    expect(Math.abs(dockBox!.y + dockBox!.height - (900 - 16))).toBeLessThanOrEqual(4);
    await expect(page.locator('.ai-panel')).toHaveCount(0);

    // 打开后对话面板回到右侧并推开正文，不放宽输入框
    await page.locator('.ai-toggle').click();
    const panel = page.locator('.ai-panel');
    await expect(panel).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox!.width).toBeGreaterThanOrEqual(400);
    await expect
      .poll(async () => {
        const pageBox = await page.locator('.page').boundingBox();
        return pageBox ? pageBox.x + pageBox.width : Infinity;
      })
      .toBeLessThanOrEqual(panelBox!.x + 1);
    // 打开助手后输入框仍在视口底部居中，不随面板移动
    const openDockBox = await dock.boundingBox();
    expect(openDockBox!.x + openDockBox!.width / 2).toBeCloseTo(720, 0);
    // 对话面板停在输入框上方，不被底部常驻输入框遮挡
    const openPanelBox = await panel.boundingBox();
    expect(openPanelBox!.y + openPanelBox!.height).toBeLessThanOrEqual(openDockBox!.y + 1);

    // 放大：铺满顶栏以下的整页，正文列居中限宽
    await panel.locator('button[aria-label="放大助手"]').click();
    await expect(panel).toHaveClass(/expanded/);
    const expandedBox = await panel.boundingBox();
    expect(expandedBox!.x).toBe(0);
    expect(expandedBox!.width).toBe(1440);
    const streamBox = await panel.locator('.ai-stream').boundingBox();
    expect(streamBox!.width).toBeLessThanOrEqual(780);
    await expect(dock).toBeVisible();
    await panel.locator('button[aria-label="还原助手"]').click();
    await expect(panel).not.toHaveClass(/expanded/);
  });

  test('助手：输入框常驻，Esc 收起对话，Alt+J 切换，快捷键帮助里有说明', async ({ page }) => {
    await page.goto('/#/');
    await expect(page.locator('.ai-toggle')).toBeVisible();
    const dock = page.locator('.ai-compose-dock');
    const panel = page.locator('.ai-panel');
    await expect(panel).toHaveCount(0);
    await expect(dock.locator('textarea')).toBeVisible();
    await page.keyboard.press('Alt+j');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(dock.locator('textarea')).toBeVisible();
    await dock.locator('textarea').blur();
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
    const dock = page.locator('.ai-compose-dock');
    await expect(panel.locator('.ai-offline')).toContainText('OpenCode 服务未启动');
    await expect(dock.locator('textarea')).toBeDisabled();
    await expect(dock.locator('button', { hasText: '发送' })).toBeDisabled();
  });
});

test('助手：刷新页面与历史对话里都能看到之前的记录', async ({ page }) => {
  await page.goto('/#/');
  const panel = page.locator('.ai-panel');
  const dock = page.locator('.ai-compose-dock');
  const textarea = dock.locator('textarea');
  await textarea.fill('记住这个历史问题');
  await textarea.press('Enter');
  await expect(panel.locator('.ai-msg.assistant .md')).toContainText('假助手', {
    timeout: 10_000,
  });
  await expect(dock.locator('button', { hasText: '发送' })).toBeVisible();

  // 刷新后自动恢复上次会话并展开右侧面板
  await page.reload();
  await expect(panel).toBeVisible();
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
