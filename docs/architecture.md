# Almanac 结构

Almanac 只读内容仓库，自己不保存状态；索引在内存里，文件变了就重建受影响的部分。内容仓库默认是同级的 `../content/`，用 `--dir` 或 `LOG_ROOT` 可以指向任何日志目录。

## 目录

- `core/` 解析和数据模型，纯函数为主，浏览器和 Node 共用：
  - `config.ts` 读内容仓库根的 `log.config.yaml`（zod 校验），词表只从这里来
  - `model.ts` 类型；`frontmatter.ts` 解析 YAML；`links.ts` 链接归类和存在性
  - `parse/` 一类文档一个解析器（day / task / roadmap / weekly / note / issue / report）
  - `markdown/` `mdast.ts`（remark 解析）、`tags.ts`（跳过行内代码和色值）、`render.ts`（标签 / 编号 / 链接在 mdast 阶段处理，`console` 代码块紧跟 `output` 代码块时折成「执行结果」，最后过 rehype-sanitize）、`highlight.ts`（按围栏语言用 highlight.js 给代码块加 token span，`console` 按 shell 高亮，未知语言和纯文本不着色）、`annotations.ts`（`==高亮==` 转 `<mark>`，脚注转旁注按钮和隐藏的批注区）、`weekly.ts`（周计划的「计划」项排成卡片，说明与资料分开）、`sections.ts`
  - `annotations.ts` 批注的源文件操作：定位原句、插入 / 更新 / 删除 `==…==[^n]` 和文末脚注，纯字符串函数
  - `lint/` 内容检查，规则集中在 `index.ts`，一条规则一个函数
  - `migrate/` 批量迁移，先打印 diff，`--write` 才写
  - `scan.ts` 列出内容文件并解析成文档
- `cli.ts` 命令行：`lint`、`migrate`、`new`、`tasks`（`new` / `tidy` / `fix` 会写内容仓库）
- `server/` 服务端：
  - `repo.ts` 定位内容仓库根、读写、路径越界检查、监听内容变化
  - `index.ts` 内存索引 `Store`：启动时扫一遍，之后按文件增量重建；同时生成摘要、正文小节、整理 HTML、反向链接和搜索结果
  - `api.ts` HTTP 路由（含批注写入，Almanac 唯一的写入口）；`main.ts` 启动、SSE、静态文件、`ensureBuild`
- `app/` 前端（Preact + Vite + signals）：
  - `main.tsx` 挂载；`App.tsx` 按路由选页面；`router.ts` hash 路由
  - `layout.tsx` 顶栏、筛选条、命令面板、快捷键帮助、灯箱、复制编号
  - `store.ts` 数据加载与 SSE；`api.ts` 请求封装；`filters.ts` 筛选状态；`utils.tsx` 渲染小工具和图标
  - `pages/`：`overview`（首页）、`review`（回顾日历）、`detail`（某天 / 任务 / 路线 / 文档）、`lists`（任务 / 问题 / 内容检查）、`documents`（统一文档列表）、`study`（每日学习 / 周计划 / 学习路线）、`knowledge`（笔记阅读）
  - `styles/app.css` 全部样式，CSS 变量不分主题
- `test/` 单元测试、`test/fixtures/repo` 小样本仓库、`test/e2e/` Playwright 用例和截图脚本
- `dist/` 构建产物，不进 git；`server/main.ts` 默认服务这里

## 数据流

1. 浏览器打开页面，`store.ts` 先取 `/api/index`（摘要）和各页面需要的 `/api/doc`。
2. 服务端 `Store` 启动时扫描内容文件，用 `core/parse/` 解析成文档对象，同时算好摘要、正文小节、整理 HTML 和标签计数。
3. 前端连 `/api/events`；文件变化后服务端增量重建，推一条 `event: change`，前端重新拉数据。
4. 跨仓库链接走 `/api/doc?path=仓库:相对路径`，服务端用内容仓库 `log.config.yaml` 的 `repos` 解析，只读且限制在仓库内。
5. 阅读页批注走 `POST /api/annotations`：只接受 `learning/` 下的 `.md`，`core/annotations.ts` 按「原句 + 前后文」定位后改文件，写完立即 `rebuildFile` 并广播 `change`。

## 加一个页面

1. 在 `app/router.ts` 的 `Route` 联合类型和 `parseRoute` 里加路由。
2. 在 `app/pages/` 加组件，数据从 `/api/index`、`/api/doc`、`/api/search` 取。
3. 在 `App.tsx` 里接上，需要的话在 `layout.tsx` 的 `NAV` 和快捷键里加一条。
4. 在 `test/e2e/app.spec.ts` 补交互，在 `test/e2e/screenshots.mjs` 的页面表里加一项，拍一张 1440 宽的对比图。

## 加一条 lint 规则

在 `core/lint/index.ts` 里加一个检查分支，规则 id 写进内容仓库的 `docs/upgrade/design.md` 第 8.1 节表，再在 `test/lint.test.ts` 和 `fixtures/repo` 里补正例和反例。写完在内容仓库根跑 `node ../web/cli.ts lint` 看真实仓库的影响。

## 常用命令

```bash
node cli.ts lint                 # 检查全部内容（默认 ../content）
node cli.ts lint --changed       # 只查 git 有改动的文件（hook 用）
node cli.ts tidy [日期]          # 流水按时间排回（默认前一天，--write 写入）
node cli.ts fix [日期]           # 超 120 字的标题按标点拆成子要点（默认前一天，--write 写入）
node cli.ts migrate <名字>       # 看 diff
./start.sh                       # 启动服务，默认读 ../content
npm test                         # 单元测试 + tsc + 构建
npm run lint                     # Biome
npm run e2e                      # Playwright 端到端
```

## 别做的事

- 前端不要直接读 Markdown：正文 HTML、整理片段、正文小节都由服务端渲染好，前端只负责拼页面。
- 内容层（`../content/daily/`、`../content/tasks/` 等）和工具层（本仓库）分开，工具除了用户显式保存批注和 `new` / `tidy` / `fix` 外不写内容。
- 样式只改 `app/styles/app.css`，不要再引第二份 CSS。
