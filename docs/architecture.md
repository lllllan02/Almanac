# Almanac 结构

Almanac 只读内容仓库，自己不保存状态；索引在内存里，文件变了就重建受影响的部分。内容仓库默认是同级的 `../content/`，用 `--dir` 或 `LOG_ROOT` 可以指向任何日志目录。

## 目录

- `core/` 解析和数据模型，纯函数为主，浏览器和 Node 共用：
  - `config.ts` 读内容仓库根的 `log.config.yaml`（zod 校验），词表只从这里来
  - `model.ts` 类型；`frontmatter.ts` 解析 YAML；`links.ts` 链接归类和存在性
  - `parse/` 一类文档一个解析器（day / task / note / issue / report）
  - `markdown/` `mdast.ts`（remark 解析）、`tags.ts`（跳过行内代码和色值）、`render.ts`（标签 / 编号 / 链接在 mdast 阶段处理，`console` 代码块紧跟 `output` 代码块时折成「执行结果」，最后过 rehype-sanitize）、`highlight.ts`（按围栏语言用 highlight.js 给代码块加 token span，`console` 按 shell 高亮，未知语言和纯文本不着色）、`annotations.ts`（`==高亮==` 转 `<mark>`，脚注转旁注按钮和隐藏的批注区）、`sections.ts`
  - `annotations.ts` 批注的源文件操作：定位原句、插入 / 更新 / 删除 `==…==[^n]` 和文末脚注，纯字符串函数
  - `read.ts` 阅读标识的源文件操作：在 frontmatter 写入 / 移除 `read: true`，保留其他字段和正文
  - `task-write.ts` 任务子任务勾选的源文件操作：切换叶子复选框、写 `@YYYY-MM-DD`、同步父项、`status` 和 `updated`，纯字符串函数
  - `lint/` 内容检查，规则集中在 `index.ts`，一条规则一个函数
  - `migrate/` 批量迁移，先打印 diff，`--write` 才写
  - `scan.ts` 列出内容文件并解析成文档
- `cli.ts` 命令行：`lint`、`migrate`、`new`、`tasks`（`new` / `tidy` / `fix` 会写内容仓库）
- `server/` 服务端：
  - `repo.ts` 定位内容仓库根、读写、路径越界检查、监听内容变化
  - `index.ts` 内存索引 `Store`：启动时扫一遍，之后按文件增量重建；同时生成摘要、正文小节、整理 HTML、反向链接和搜索结果
  - `ai.ts` `AiProvider` 接口与 `AcpProvider` 实现：用 Agent Client Protocol（stdio 换行 JSON-RPC）启一个 agent 子进程，默认 `opencode acp`，`AI_ACP_CMD` 可换成 Codex / Claude Code 的 ACP 适配器；把 `session/update`、`session/request_permission` 归一化成 `core/ai.ts` 里的 `AiEvent`；`ai-fake.ts` 是测试和 e2e 用的 `FakeAiProvider`
  - `api.ts` HTTP 路由（含批注写入与 `/api/ai/*` 助手接口）；`main.ts` 启动、SSE、静态文件、`ensureBuild`，并按环境变量选助手 provider
- `server/schedule.ts` 从 `messages.jsonl` 抽取会议日程：按会议详情链接合并邀请 / 变更 / 提醒 / 纪要 / 取消，只输出未取消会议；`/api/schedule` 供回顾页「日程」视图使用
- `core/ai.ts` 前后端共用的助手类型与事件协议（`AiContext`、`AiEvent`、`AiMessage` 等）
- `app/` 前端（Preact + Vite + signals）：
  - `main.tsx` 挂载；`App.tsx` 按路由选页面；`router.ts` hash 路由
  - `layout.tsx` 顶栏、筛选条、命令面板、快捷键帮助、灯箱、复制编号；顶栏「助手」按钮和 `Alt+J` 展开 / 收起助手对话
  - `components/Assistant.tsx` 底部常驻助手：输入框固定在页面底部，模型 / 权限模式选择、SSE 订阅、流式正文与思考、工具卡片、权限确认卡片、上下文 chip
  - `store.ts` 数据加载与 SSE；`api.ts` 请求封装；`filters.ts` 筛选状态；`utils.tsx` 渲染小工具和图标
  - `pages/`：`overview`（首页）、`review`（回顾日历）、`detail`（某天 / 任务 / 文档）、`lists`（任务 / 问题 / 内容检查）、`documents`（统一文档列表）、`knowledge`（笔记与每日学习阅读）
  - `styles/app.css` 全部样式，CSS 变量不分主题
- `test/` 单元测试、`test/fixtures/repo` 小样本仓库、`test/e2e/` Playwright 用例和截图脚本
- `dist/` 构建产物，不进 git；`server/main.ts` 默认服务这里

## 数据流

1. 浏览器打开页面，`store.ts` 先取 `/api/index`（摘要）和各页面需要的 `/api/doc`。
2. 服务端 `Store` 启动时扫描内容文件，用 `core/parse/` 解析成文档对象，同时算好摘要、正文小节、整理 HTML 和标签计数。
3. 前端连 `/api/events`；文件变化后服务端增量重建，推一条 `event: change`，前端重新拉数据。
4. 跨仓库链接走 `/api/doc?path=仓库:相对路径`，服务端用内容仓库 `log.config.yaml` 的 `repos` 解析，只读且限制在仓库内。
5. 阅读页批注走 `POST /api/annotations`：只接受 `learning/` 下的 `.md`，`core/annotations.ts` 按「原句 + 前后文」定位后改文件，写完立即 `rebuildFile` 并广播 `change`。
6. 阅读标识走 `POST /api/read`：接受任意本地 `.md`，`core/read.ts` 只改 frontmatter 的 `read` 字段（`true` / 移除），写入后 `rebuildFile` 并广播；文档页按钮用于标记 / 取消，文档列表可按已读 / 未读筛选。
6. 助手走 `/api/ai/*`：`status` 查可用性、模型和当前权限模式；`POST /api/ai/session` 建会话（可带 `model` 和 `permissions`），`PATCH` 切模型 / 权限，`DELETE` 关闭；`GET /api/ai/events` 是一条 SSE，按 `sessionID` 分发归一化事件；`POST .../prompt` 提问（自动拼当前文档路径、标题、选区），`.../interrupt` 停止，`.../permission` 回答权限请求。后端走 ACP（`AcpProvider`），OpenCode / Codex / Claude Code 的差异只在启动命令和 `configOptions` 里的模型列表，换 agent 不用改前端和路由。
7. 任务子任务勾选走 `POST /api/task/subtask`：只接受 `tasks/` 下的 `.md` 和最底层复选框，`core/task-write.ts` 写回 `[x]` + `@YYYY-MM-DD`（取消时移除）、同步父项复选框、任务 `status` 和 `updated`，写入后 `rebuildFile` 并广播。任务页编辑走 `POST /api/task`（create/update/delete 软删除/restore/hardDelete 删文件）和 `/api/task/subtask`（add/edit/delete 硬删除/softDelete `[-]` + 日期/restore），均带 base 乐观校验、文件锁和原子写；软删除保留条目并划线展示，硬删除真正移除。


## 助手

助手是整站抽屉，不是单独页面；文档页打开时自动带上当前文档的路径、标题和选中原文，可点 × 本次不附带。工作目录默认内容仓库根，用 `AI_CWD` 覆盖。会话历史由 `server/ai-history.ts` 记录：每次提问/事件终态把消息快照写入工具层状态目录（`~/.local/state/almanac/ai/<内容仓库哈希>.json`，不写内容仓库），`GET /api/ai/sessions` 列历史，`GET /api/ai/session/:id/messages` 在 agent 会话已不存在时回退到历史快照；前端记住上次会话（localStorage），打开助手自动恢复，页头「历史」可切换查看过去对话，重启后历史仅可查看不可继续，点「新对话」开始新会话且不删除旧历史。

展示按「对话在右、输入框固定底部」来设计：对话面板仍是右侧停靠（桌面宽屏 ≥1200px 打开时推开正文，左边缘可拖动调宽 400–760px，双击还原，宽度记在 localStorage；「放大」切到铺满顶栏以下整页的阅读视图，正文列限宽 780px），而输入框单独固定在页面底部居中常驻，打开或收起右侧对话面板都不改变位置，不打开面板也能直接输入回车提问；面板底部按输入框实际高度留出净空（放大视图在面板内留出同高底部内边距），避免对话内容被输入框遮挡；提问时自动展开右侧对话面板，页头「助手」或 `Alt+J` 可展开 / 收起面板，收起不影响输入框位置，正文底部留出空间避免被盖住。窄屏和手机上对话面板是底部抽屉，同样可放大。思考过程与工具调用收进同一个「思考与执行」折叠块，默认折叠，标题行随流式更新显示最新一步（执行中的工具、最近一次工具结果或最后一行思考），点开看完整内容；消息流只在用户本来就在底部时自动跟随，往上翻时出现「回到底部」；空状态居中放建议问题，模型 / 权限选择收进输入框底栏；每条对话消息（用户提问和助手回复）下方都直接提供「引用 / 复制」按钮，不靠拖选；引用支持多条累加，输入框逐条显示并可单独移除，发送后都随提问保留；文档/对话里的图片放大后点「引用图片到助手」会把缩略图带入输入框和提问气泡，后端按 attachments 路径读取原图，随问题以 ACP image 内容块发给模型（读不到时退回文字里的图片路径）；等待模型时显示“正在思考… Ns”。

| 环境变量 | 作用 |
| --- | --- |
| `AI_ENABLED=0` | 关闭助手，接口返回 503，前端显示离线原因 |
| `ALMANAC_AI_FAKE=1` | 用 `FakeAiProvider`（测试 / e2e 用，不联网不碰文件） |
| `AI_ACP_CMD` | ACP agent 启动命令，默认 `opencode acp` |
| `AI_MODEL` | 默认模型，取 agent `session/new` 返回的 model 选项值（如 `my-relay/Lanz-Medium`）；旧名 `OPENCODE_MODEL` 仍兼容 |
| `AI_CWD` | 助手工作目录，默认内容仓库根 |
| `AI_STALL_MS` | 模型多久没有任何输出就判卡住并中止本轮，默认 `60000` 毫秒 |
| `ALMANAC_AI_HISTORY` | 助手历史文件路径；`0` 关闭落盘，不设时进 `~/.local/state/almanac/ai/` |

模型长时间没输出（包括 agent 吞掉网络/证书错误的情况）时，`AcpProvider` 会发 `session/cancel` 并让本轮以明确报错结束，页面等待期间一直显示「正在思考」；等用户点权限卡片的时间不算卡住。

权限模式：`ask` 时 agent 发 `session/request_permission` 就弹卡片确认；`allow` 时不弹卡片，自动选允许项回复。权限请求和模型切换（`session/set_config_option` 的 `model`）都可以在会话中途改。ACP agent 自己怎么决定要不要请求权限由它的配置管（如 OpenCode 的 `opencode.json`），Almanac 只负责应答。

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
- 内容层（`../content/daily/`、`../content/tasks/` 等）和工具层（本仓库）分开，工具除了用户显式保存批注、标记阅读完成、勾选任务子任务和 `new` / `tidy` / `fix` 外不写内容。
- 样式只改 `app/styles/app.css`，不要再引第二份 CSS。
