# Almanac

本地工作日志的查看与检查工具。日志本身是普通的 Markdown 文件和一套约定，放在独立的内容仓库里；这里负责把它读出来、渲染成可翻的页面，并检查格式。

- **按天记录**：每天一篇流水，标归属和类型，带子要点、链接、代码块。
- **按主题回看**：任务、问题、学习路线、周 / 月总结各有页面，互相之间有链接。
- **只管读**：内容目录里不写状态，索引在内存里，文件改了自动重建。
- **顺带检查**：`lint` 查格式和链接，`tidy`、`fix`、`migrate` 帮着整理旧内容。

配套的内容仓库和格式规范见 [AlmanacContent](https://github.com/lllllan02/AlmanacContent)（`CLAUDE.md` 与 `docs/spec/`）。下面截图用的是演示数据。

## 界面

首页把当天的流水、进行中的任务和记录密度放在一屏里：

![概览](docs/screenshots/overview.png)

日志按月排成日历，格子深浅是当天的条数，右边是周总结：

![日志日历](docs/screenshots/days.png)

一天里分「整理」和「流水」两层，可以按归属和类型筛，条目能直接链到任务、问题和笔记：

![一天的流水](docs/screenshots/day.png)

任务是带时间轴的一条线：节点、待决、子任务和进度都在一页：

![任务详情](docs/screenshots/task.png)

学习路线按步骤解锁，只展开当前这一步，知识点下的资料折在节点里：

![学习路线](docs/screenshots/roadmap.png)

笔记按原文组织，能加批注、折叠命令输出，右侧是本文目录：

![笔记与批注](docs/screenshots/note.png)

`Ctrl K` 搜索全部内容，标题、正文和标签都在索引里：

![搜索](docs/screenshots/search.png)

## 跑起来

需要 Node 24 以上。

```bash
npm install
npm run build        # 首次，或前端源码改动后（启动时也会自动补构建）
./start.sh           # http://127.0.0.1:8777
```

内容目录按这个顺序找：

1. `--dir <目录>`
2. 环境变量 `LOG_ROOT`
3. 当前目录下有 `log.config.yaml` 就当内容目录
4. 同级的 `../content/`

```bash
./start.sh 8800                    # 换端口
./start.sh --dir ~/notes/almanac   # 指向别的内容目录
LOG_ROOT=~/notes/almanac npm start # 用环境变量
```

内容目录里至少要有 `log.config.yaml`（归属、类型、项目、状态这些词表），其余目录按需建：

```text
daily/YYYY/YYYY-MM-DD.md   每日流水与整理
tasks/                     任务，带节点和子任务
issues/                    问题，记录根因和解决
learning/                  主线、周计划、路线、笔记
reports/                   周总结、月总结
attachments/               图片等附件
```

每条流水一行，开头是时间、归属和类型：

```markdown
- 10:05 #work #decision 全文检索用 SQLite 的 FTS5，不引入外部搜索引擎
    - 理由：数据量在十万条以内，够用；少一个服务，备份仍然只有一个库文件
```

## 命令

```bash
node cli.ts lint                 # 检查内容（默认读 ../content）
node cli.ts lint --changed       # 只查 git 有改动的文件
node cli.ts tidy [日期]          # 流水按时间排回去（默认前一天，--write 写入）
node cli.ts fix [日期]           # 超 120 字的标题按标点拆成子要点（--write 写入）
node cli.ts migrate <名字>       # 格式迁移，先看 diff，--write 写入
node cli.ts new <类型> …         # 按 templates/ 新建内容文件
node cli.ts tasks                # 在终端列任务
```

`new` 的类型：`day`、`task`、`issue`、`note`、`roadmap`、`weekly`、`report`。

## 开发

```bash
npm test          # node --test + tsc + vite build
npm run lint      # Biome
npm run e2e       # Playwright 端到端（用 test/fixtures/repo 这份样例内容）
```

目录划分、数据流、加页面和加 lint 规则的步骤见 [docs/architecture.md](docs/architecture.md)。

内容格式要变时，规范和模板在内容仓库，解析和渲染在这里，同一件事两边各提交一次。
