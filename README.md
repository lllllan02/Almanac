# Almanac

本地工作日志的查看与内容检查工具，独立于内容仓库。默认读同级的 `../content/`，也可以用 `--dir` 或 `LOG_ROOT` 指向任何日志目录。

## 跑起来

```bash
npm install
npm run build          # 首次或前端产物过期时
./start.sh             # http://127.0.0.1:8777
./start.sh 8800        # 换端口
./start.sh --dir ~/其他日志目录
```

内容仓库结构、条目写法在 `../content/CLAUDE.md` 和 `../content/docs/spec/`；本仓库只管解析、检查、渲染和服务。

## 常用命令

```bash
node cli.ts lint                 # 检查内容（默认读 ../content）
node cli.ts lint --changed       # 只查 git 有改动的文件
node cli.ts tidy [日期]          # 流水按时间排回（默认前一天，--write 写入）
node cli.ts fix [日期]           # 超 120 字的标题按标点拆成子要点（默认前一天，--write 写入）
node cli.ts migrate <名字>       # 看 diff，--write 写入
node cli.ts new <类型> ...       # 按 templates/ 新建内容文件
npm test                         # 单元测试 + tsc + 构建
npm run lint                     # Biome
npm run e2e                      # Playwright 端到端
```

内容格式变化时，规范、模板、词表在内容仓库，解析和渲染在本仓库，同一件事要两边各提交一次。

目录、数据流、加页面 / 加 lint 规则的步骤见 [docs/architecture.md](docs/architecture.md)。
