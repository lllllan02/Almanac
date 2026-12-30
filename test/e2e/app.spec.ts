import { expect, test } from '@playwright/test';

/** 页面渲染期间不该有未捕获异常 */
function watchErrors(page: import('@playwright/test').Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
}

test('概览：台账报头、近 14 天足迹与工作清单', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/');
  await expect(page.locator('.led-head')).toBeVisible();
  await expect(page.locator('.led-date')).toContainText(/月 · 星期[日一二三四五六]/);
  await expect(page.locator('.led-cell')).toHaveCount(14);
  await expect(page.locator('.led-summary a')).toHaveCount(4);

  // 工作清单：默认全部，可筛选任务，展开看详情
  const workTabs = page.locator('.led-tabs');
  await expect(workTabs.locator('button[aria-pressed="true"]')).toContainText('全部');
  await expect(page.locator('.led-row').first()).toBeVisible();
  await workTabs.locator('button', { hasText: '任务' }).click();
  await expect(page.locator('.led-row')).not.toHaveCount(0);
  await expect(page.locator('.led-row.task')).toHaveCount(await page.locator('.led-row').count());
  await page.locator('.led-row summary').first().click();
  await expect(page.locator('.led-row[open] .led-extra')).toBeVisible();

  // 日程周条：点选其他日期后可回到今天
  const other = page.locator('.led-day:not(.today)').first();
  const otherDay = await other.locator('b').textContent();
  await other.click();
  await expect(page.locator('.led-day.on b')).toHaveText(otherDay ?? '');
  await expect(page.locator('.led-day.on')).not.toHaveClass(/today/);
  await page.locator('.led-side-head button', { hasText: '回到今天' }).click();
  await expect(page.locator('.led-day.today')).toHaveAttribute('aria-pressed', 'true');

  await expect(page.locator('.led-learn')).toBeVisible();
  expect(errors).toEqual([]);
});

test('概览：工作跟进能进任务详情，学习能进每日学习', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/');
  const taskRow = page.locator('.led-row.task summary', { hasText: '配置审计平台：采集' });
  await taskRow.click();
  await page.locator('.led-row[open] .led-extra-foot a', { hasText: '打开任务' }).click();
  await expect(page).toHaveURL(/#\/tasks\/audit$/);
  await expect(page.locator('#pagehead h1')).toContainText('配置审计平台：采集');

  await page.goto('/#/doc/learning/daily/2026-12-01.md');
  await expect(page.locator('.knowledge-article article.md')).toBeVisible();
  await expect(page.locator('#pagehead h1')).toHaveText('12-01 开发实践');
  expect(errors).toEqual([]);
});

test('某一天：子要点可展开，归属筛选生效', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/day/2026-12-01');
  await expect(page.locator('.page-head h1')).toContainText('2026-12-01');
  await page.locator('.tabs button', { hasText: '流水' }).click();
  await expect(page.locator('.entry').first()).toBeVisible();

  const toggle = page.locator('.entry-toggle').first();
  if ((await toggle.count()) > 0) {
    const before = await page.locator('.entry').count();
    await toggle.click();
    await expect(page.locator('.entry')).not.toHaveCount(before);
  }

  await page.locator('#scopes .chip', { hasText: '学习' }).click();
  await expect(page.locator('.entry')).toHaveCount(1);
  await page.locator('#tags .chip', { hasText: '清除筛选' }).click();
  expect(errors).toEqual([]);
});

test('回顾：日历上直接看月报和周报', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/days');
  await expect(page.locator('.cal-month')).toBeVisible();
  // 邻月日期补满整周，只用浅样式（不带分级底色），也不算本月统计
  const nov30 = page.locator('.cal-cell.other', { hasText: /^30$/ }).first();
  await expect(nov30).toBeVisible();
  await expect(nov30.locator('.cal-d')).toHaveText('30');
  await expect(nov30).not.toHaveClass(/lv-/);
  await expect(page.locator('.cal-cell.pad')).toHaveCount(0);
  await expect(page.locator('.cal-sum')).toHaveAttribute('href', /doc\/reports\/2026-12\.md/);
  await expect(page.locator('.cal-wsum.has').first()).toHaveAttribute('href', /doc\/reports\//);
  await page.locator('.cal-wsum.has').first().click();
  await expect(page.locator('#pagehead h1')).toHaveText('2026 年第 49 周总结');
  await page.goto('/#/reports');
  await expect(page.locator('.cal-month')).toBeVisible();
  await expect(page.locator('#pagehead h1')).toHaveText('回顾');
  expect(errors).toEqual([]);
});

test('某一天：整理与流水两个页签', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/day/2026-12-01');
  await expect(page.locator('.tabs button', { hasText: '整理' })).toHaveClass(/on/);
  await expect(page.locator('.summary h2', { hasText: '工作整理' })).toBeVisible();
  // 标题不再带 markdown 前缀，目录并进右侧栏
  await expect(page.locator('.summary h2').first()).toHaveText('工作整理');
  const toc = page.locator('.day-side #toc');
  await expect(toc).toBeVisible();
  await expect(toc.locator('a').first()).toHaveText('工作整理');
  // 目录排在侧栏最后，吸附时不会压住上面的卡片
  await expect(page.locator('.day-side > :last-child')).toHaveId('toc');
  await page.locator('.tabs button', { hasText: '流水' }).click();
  await expect(page.locator('.entry').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('某一天：前后一天的方向和快捷键一致', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/day/2026-12-02');
  // ← 和 [ 都是更早一天
  await expect(page.locator('.daynav a')).toHaveText('← 12月1日');
  await page.keyboard.press('[');
  await expect(page.locator('h1')).toContainText('2026-12-01');
  // → 和 ] 都是更晚一天
  await expect(page.locator('.daynav a')).toHaveText('12月2日 →');
  await page.keyboard.press(']');
  await expect(page.locator('h1')).toContainText('2026-12-02');
  expect(errors).toEqual([]);
});

test('任务：列表与详情页签', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/tasks');
  await expect(page.locator('.task-row')).toHaveCount(1);
  await page.locator('.task-row').first().click();
  await expect(page.locator('.task-progress')).toBeVisible();
  // 完成度和时间节点合并成一条，任务头不再单独放 Meter
  await expect(page.locator('.task-progress .meter')).toHaveCount(0);
  await expect(page.locator('.tp-timeline .tp-dot').first()).toBeVisible();
  const dot = page.locator('.tp-timeline .tp-dot').first();
  await expect(dot).toHaveAttribute('data-tip', /\S/);
  await dot.hover();
  const tip = await dot.evaluate((el) => {
    const style = getComputedStyle(el, '::after');
    return { content: style.content, opacity: style.opacity, visibility: style.visibility };
  });
  expect(tip.visibility).toBe('visible');
  expect(Number(tip.opacity)).toBeGreaterThan(0);
  await page.locator('.tabs button', { hasText: '待决' }).click();
  await expect(page.locator('.pending-list', { hasText: 'Q25' })).toBeVisible();
  await page.locator('.tabs button', { hasText: '子任务' }).click();
  await expect(page.locator('.subtasks .st').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('任务：点编号复制有反馈，且不会离开列表', async ({ page, context }) => {
  const errors = watchErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/#/tasks');

  const chip = page.locator('.task-row .copy-chip').first();
  await expect(chip).toHaveText('T-001');
  await chip.click();

  // 按钮自己先变成「已复制」，右上角再给一条提示
  await expect(chip).toHaveText('已复制');
  await expect(chip).toHaveClass(/is-copied/);
  await expect(page.locator('.toast.show')).toContainText('已复制 T-001');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe('T-001');
  // 编号在任务卡片链接里，复制不能顺手打开任务
  await expect(page).toHaveURL(/#\/tasks$/);
  expect(errors).toEqual([]);
});

test('工作入口直达任务列表，文档按分类和关键词筛选', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/work');
  await expect(page.locator('#pagehead h1')).toHaveText('任务');
  await expect(page.locator('.task-row').first()).toBeVisible();
  await expect(page.locator('.ws-filters')).toHaveCount(0);

  // 旧知识库入口和文档入口都进统一列表
  await page.goto('/#/knowledge');
  await expect(page.locator('#pagehead h1')).toHaveText('文档');
  await expect(page.locator('.knowledge-item').first()).toBeVisible();
  await expect(page.locator('.knowledge-item')).toHaveCount(4);
  await expect(page.locator('.doc-kind')).toHaveText(['专题', '实践', '专题', '专题']);
  // 标题前标签显示分类；文档类型不再单独一排页签，每日学习和笔记分类都进「分类」下拉
  await expect(page.locator('.ws-doc-kinds')).toHaveCount(0);
  await page.locator('select[aria-label="分类"]').selectOption('专题');
  await expect(page.locator('.knowledge-item')).toHaveCount(3);
  await expect(page.locator('.knowledge-item').first()).toContainText('专题');
  await expect(page.locator('.doc-kind')).toHaveText(['专题', '专题', '专题']);
  await page.locator('select[aria-label="分类"]').selectOption('实践');
  await expect(page.locator('.knowledge-item')).toHaveCount(1);
  await expect(page.locator('.knowledge-item')).toContainText('12-01 开发实践');
  await page.locator('input[aria-label="搜索文档"]').fill('不存在的关键词');
  await expect(page.locator('.knowledge-list .ws-empty')).toContainText('没有符合条件的文档');
  await page.locator('button.ws-action', { hasText: '清空筛选' }).click();
  await expect(page.locator('.knowledge-item')).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('文档：混排、跨类型搜索、打开后返回保留筛选', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/documents');
  await expect(page.locator('#pagehead h1')).toHaveText('文档');
  // 默认按更新时间倒序混排
  await expect(page.locator('.knowledge-item-title')).toHaveText([
    /专题.*带批注的笔记/,
    /实践.*12-01 开发实践/,
    /专题.*CMDB 与监控的边界/,
    /专题.*旧写法笔记/,
  ]);

  // 一个搜索框跨类型查标题和摘要
  await page.locator('input[aria-label="搜索文档"]').fill('CMDB');
  await expect(page.locator('.knowledge-list')).toContainText('CMDB 与监控的边界');
  await page.locator('input[aria-label="搜索文档"]').fill('先量后改');
  await expect(page.locator('.knowledge-item')).toHaveCount(1);
  await expect(page.locator('.knowledge-item')).toContainText('实践');
  await page.locator('input[aria-label="搜索文档"]').fill('');

  // 选中分类筛选后打开文档
  await page.locator('select[aria-label="分类"]').selectOption('专题');
  await page.locator('select[aria-label="领域"]').selectOption({ label: '配置管理' });
  await page.locator('.knowledge-item', { hasText: 'CMDB 与监控的边界' }).click();
  await expect(page.locator('#pagehead h1')).toHaveText('CMDB 与监控的边界');
  await expect(page.locator('.knowledge-article article.md')).toBeVisible();

  // 返回列表仍保留分类和领域筛选
  await page.locator('a.crumb').click();
  await expect(page.locator('#pagehead h1')).toHaveText('文档');
  await expect(page.locator('select[aria-label="分类"]')).toHaveValue('专题');
  await expect(page.locator('select[aria-label="领域"]')).toHaveValue('配置管理');
  await expect(page.locator('.knowledge-item')).toHaveCount(1);

  // 每日学习按普通文档展示
  await page.locator('select[aria-label="分类"]').selectOption('');
  await page.locator('select[aria-label="领域"]').selectOption('');
  await page.locator('.knowledge-item', { hasText: '12-01 开发实践' }).click();
  await expect(page.locator('#pagehead h1')).toHaveText('12-01 开发实践');
  const dailyBody = page.locator('.knowledge-article article.md');
  await expect(dailyBody).toBeVisible();
  await expect(dailyBody.locator('p', { hasText: '先量后改' })).toBeVisible();
  await expect(dailyBody.locator('h2', { hasText: '浮动表头高度' })).toBeVisible();
  await expect(dailyBody.locator('h2', { hasText: '没有句点的问题' })).toBeVisible();
  await expect(dailyBody.locator('h2', { hasText: '回看现场' })).toBeVisible();
  await expect(page.locator('.ws-filters, .ws-subtabs')).toHaveCount(0);
  await page.locator('a.crumb').click();
  await expect(page.locator('.knowledge-item')).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('回顾页用月历回看：日历、周报和月报', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/review');
  await expect(page.locator('#pagehead h1')).toHaveText('回顾');
  await expect(page.locator('.cal-month')).toBeVisible();
  await expect(page.locator('.day-preview')).toHaveCount(0);
  await expect(page.locator('.cal-wsum.has').first()).toBeVisible();
  // 点某天直接进当天页，不在列表页做悬浮预览
  await page.locator('.cal-cell.has').first().click();
  await expect(page).toHaveURL(/#\/day\/\d{4}-\d{2}-\d{2}/);
  expect(errors).toEqual([]);
});

test('问题、学习、内容检查', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/issues');
  await expect(page.locator('.doc-row').first()).toBeVisible();

  await page.goto('/#/doc/learning/daily/2026-12-01.md');
  await expect(page.locator('.knowledge-article article.md')).toBeVisible();
  await expect(page.locator('#pagehead h1')).toHaveText('12-01 开发实践');

  await page.goto('/#/problems');
  await expect(page.locator('#pagehead h1')).toHaveText('内容检查');
  expect(errors).toEqual([]);
});

test('文档：地址统一为文件路径，旧链接兼容', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/documents');
  await expect(page.locator('.knowledge-item', { hasText: 'CMDB 与监控的边界' })).toHaveAttribute(
    'href',
    '#/doc/learning/notes/cmdb-boundary.md',
  );
  await expect(page.locator('.knowledge-item', { hasText: '12-01 开发实践' })).toHaveAttribute(
    'href',
    '#/doc/learning/daily/2026-12-01.md',
  );

  // 旧知识库、学习页地址都落到同一份文档
  await page.goto('/#/knowledge/learning%2Fnotes%2Fcmdb-boundary.md');
  await expect(page.locator('#pagehead h1')).toHaveText('CMDB 与监控的边界');
  await expect(page.locator('.knowledge-article article.md')).toBeVisible();

  await page.goto('/#/learning/daily/learning%2Fnotes%2Fpractice-2026-12-01.md');
  await expect(page.locator('#pagehead h1')).toHaveText('12-01 开发实践');
  await expect(
    page.locator('.knowledge-article article.md h2', { hasText: '浮动表头高度' }),
  ).toBeVisible();

  // 已删除的周计划和路线旧地址回落到文档列表
  await page.goto('/#/learning/weekly/learning%2Fweekly%2F2026-W48.md');
  await expect(page.locator('#pagehead h1')).toHaveText('文档');
  await page.goto('/#/roadmap/cmdb');
  await expect(page.locator('#pagehead h1')).toHaveText('文档');
  await expect(page.locator('.knowledge-item')).toHaveCount(4);
  await page.goto('/#/learning/roadmap');
  await expect(page.locator('#pagehead h1')).toHaveText('文档');
  await expect(page.locator('.knowledge-item')).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('文档页：笔记正文和标题', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/documents');
  await page.locator('.knowledge-item', { hasText: 'CMDB 与监控的边界' }).click();
  await expect(page.locator('#pagehead h1')).toHaveText('CMDB 与监控的边界');
  await expect(
    page.locator('.knowledge-article article.md h2', { hasText: '一句话' }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('文档页：命令块可复制，执行结果默认折叠', async ({ page, context }) => {
  const errors = watchErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');

  const cmd = page.locator('article.md pre').filter({ hasText: '$ cmdbctl sync --all' });
  await expect(cmd).toBeVisible();

  // 结果折在命令下面，点开才看得到
  const out = page.locator('article.md details.term-out');
  await expect(out.locator('summary')).toHaveText('执行结果');
  await expect(out.locator('pre code')).toBeHidden();
  await out.locator('summary').click();
  await expect(out.locator('pre code')).toHaveText('synced 3 items');

  // 复制命令时去掉 `$ ` 提示符
  const copyButton = page
    .locator('article.md .code-block')
    .filter({ has: page.locator('pre', { hasText: '$ cmdbctl sync --all' }) })
    .locator('.copy-code');
  await expect(copyButton).toHaveAttribute('aria-label', '复制这段代码');
  await expect(copyButton.locator('svg')).toBeVisible();
  await copyButton.click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe('cmdbctl sync --all\n');
  // 按钮图形临时变成勾，右上角同时给提示
  await expect(copyButton).toHaveClass(/is-copied/);
  await expect(copyButton.locator('svg path')).toHaveAttribute('d', 'm20 6-11 11-5-5');
  await expect(page.locator('.toast.show')).toContainText('已复制代码');
  expect(errors).toEqual([]);
});

test('文档页：被引用链接回到来源那一天的流水', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/doc/issues%2F2026-11-24-demo.md');
  const row = page.locator('.backlinks .doc-row', { hasText: '2026-12-01' });
  await expect(row).toHaveAttribute('href', '#/day/2026-12-01');
  await row.click();
  await expect(page).toHaveURL(/#\/day\/2026-12-01$/);
  await expect(page.locator('.page-head h1')).toContainText('2026-12-01');

  // 旧链接 #/doc/daily/… 也要落到当天的页面，不能是空白文档
  await page.goto('/#/doc/daily%2F2026%2F2026-12-01.md');
  await expect(page.locator('.page-head h1')).toContainText('2026-12-01');
  await expect(page.locator('.tabs')).toBeVisible();
  expect(errors).toEqual([]);
});

test('文档页：宽屏目录在正文右侧，窄屏收起', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/doc/issues%2F2026-11-24-demo.md');
  const toc = page.locator('#toc');
  await expect(toc).toBeVisible();
  await expect(toc.locator('a')).toHaveCount(4);
  const content = await page.locator('#content').boundingBox();
  const box = await toc.boundingBox();
  expect(box!.x).toBeGreaterThan(content!.x + content!.width - 1);
  expect(box!.y).toBeLessThan(content!.y + 200);

  await page.setViewportSize({ width: 1200, height: 900 });
  await expect(toc).toBeHidden();
  expect(errors).toEqual([]);
});

test('文档页：阅读完成按钮固定在视口右下，滚到最下面也能直接点', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/doc/learning%2Fnotes%2Fcmdb-boundary.md');
  const toggle = page.locator('.read-toggle-wrap.is-floating .read-toggle');
  await expect(toggle).toBeVisible();
  const before = await toggle.getAttribute('aria-pressed');
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight }));
  await expect(toggle).toBeInViewport();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
  // 恢复原状态，避免污染夹具
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', before === 'true' ? 'true' : 'false');
  expect(errors).toEqual([]);
});

test('搜索面板和快捷键', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/');
  await expect(page.locator('.nav-item').first()).toBeVisible();

  await page.keyboard.press('Control+k');
  const input = page.locator('.palette-box input');
  await expect(input).toBeVisible();
  await input.fill('CMDB');
  await expect(page.locator('.palette-box .pl-item').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.palette-box')).toHaveCount(0);

  await page.keyboard.press('g');
  await page.keyboard.press('w');
  await expect(page).toHaveURL(/#\/tasks$/);
  expect(errors).toEqual([]);
});

test('文档页：批注数字点开显示旁注，侧栏列出全部', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/doc/learning%2Fnotes%2Fannotated.md');

  const mark = page.locator('mark.annot-mark');
  await expect(mark).toContainText('digest');
  const ref = page.locator('.annot-ref');
  await expect(ref).toHaveText('1');

  // 脚注正文不占阅读流，点数字才出现
  await expect(page.locator('section.footnotes')).toHaveCount(0);
  await ref.click();
  await expect(page.locator('.annot-view .annot-body')).toContainText('已经写好的批注');

  // 右上角入口打开侧栏
  await page.locator('.annot-open').click();
  await expect(page.locator('.annot-drawer li')).toHaveCount(1);
  await expect(page.locator('.annot-drawer li')).toContainText('已经写好的批注');
  expect(errors).toEqual([]);
});

test('文档页：批注入口滚动时吸附在顶栏下面', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/doc/learning%2Fnotes%2Fannotated.md');
  const open = page.locator('.annot-open');
  await expect(open).toBeVisible();

  // 笔记本身太短，补几段让页面能真正滚起来
  await page.evaluate(() => {
    const article = document.querySelector('article.md');
    for (let i = 0; i < 40; i += 1) {
      const p = document.createElement('p');
      p.textContent = `滚动占位 ${i}`;
      article?.append(p);
    }
  });
  const topbar = (await page.locator('#topbar').boundingBox())!;
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(600);

  // 滚动后仍挂在顶栏下沿，而不是跟着正文滚走
  const box = (await open.boundingBox())!;
  expect(box.y).toBeGreaterThan(topbar.height - 2);
  expect(box.y).toBeLessThan(topbar.height + 40);

  await open.click();
  await expect(page.locator('.annot-drawer')).toBeVisible();
  expect(errors).toEqual([]);
});
