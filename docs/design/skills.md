# 设计相关的 skill（项目内，可复用）

安装位置：`.agents/skills/`（OpenCode 直接识别），`.claude/skills/` 是指向同一目录的软链，Claude Code 也能用。来源和版本锁在根目录 `skills-lock.json`。

2026-12-29 为全项目风格重构补充了 `ui-ux-pro-max` 和 `web-design-guidelines`，加上原有的两个：

| Skill | 用途 | 在这个项目里怎么用 |
|---|---|---|
| `frontend-design` | 先定视觉方向，做“模板味”反向自查，再写代码 | 改首页或新页面之前，先按它的流程写一小段方向（配色、字体、布局、原则），逐条问“这是不是任何类似页面都会这么设计”；是就换。之前的失败教训是直接沿用了旧设计稿，等于没走这一步。 |
| `impeccable` | 工艺底线和收尾检查 | 用它的 `reference/craft-floor.md` 当自查清单（别掉进大数字 hero、卡片套卡片、渐变文字等模板感）；改完跑 `.agents/skills/impeccable/scripts/impeccable detect --json <改动文件>` 看机械问题。完整的决策页（concept-seed / serve-question）和 finish reviewer 流程偏重，单人对话里可以不走。 |
| `ui-ux-pro-max` | 可检索的样式 / 产品配色 / 字体搭配 / UX 规则库（本地 Python 脚本，无外部依赖） | 大面积改版、定设计系统时先查：`python3 .agents/skills/ui-ux-pro-max/scripts/search.py "<关键词>" --domain style`，或用 `--design-system` 生成一组令牌建议；再按 [redesign.md](redesign.md) 的职责约束取舍。查到的风格只作候选，不直接当结论。 |
| `web-design-guidelines` | Vercel Web Interface Guidelines 审查（可访问性、交互、表单、动效、性能） | 改完一轮后按 `references/command.md` 的规则过一遍改动文件，输出 `file:line` 问题清单；作为重构后的验收检查，不替代项目设计约束。 |

## 本次评估后没装的

- `design-taste-frontend`（Taste Skill）：方向性和 `frontend-design` 重叠，仓库带 3500+ 文件、122MB 的素材和脚本，并在 SKILL.md 里挂 Stop hook 跑 gate，对这个小项目太重，已卸载。需要时再单独装到别处试。
- `emil-design-eng`、`make-interfaces-feel-better`：首页重做时没用上，删掉减少上下文噪音，需要时再用 `npx skills add <repo> -s <skill> -a opencode -a claude-code` 装回。
- `shadcn`、`apple-design`、`hallmark`：技术栈或场景不匹配（项目是 Preact + 自写 CSS，不是营销落地页）。

## 与项目设计语言的关系

skill 是通用的，**项目约束优先**：视觉令牌、颜色职责、圆角、字体分工都以 [redesign.md](redesign.md) 为准。通用 skill 负责“别做得像模板、把细节做对”，不覆盖：

- 布局稳定性偏好（固定高度区域、内部滚动不牵动下方内容、隐藏中间滚动条）
- 内容直达（如日程整行跳邮件）
- Almanac 自己的台账气质与松墨绿/赤陶配色

这些需求仍靠使用者反馈补位，写在设计决策里，不要指望 skill 自动检查出来。
