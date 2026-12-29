# 设计相关的 skill（项目内，可复用）

安装位置：`.agents/skills/`（OpenCode 直接识别），`.claude/skills/` 是指向同一目录的软链，Claude Code 也能用。来源和版本锁在根目录 `skills-lock.json`。

只保留两个在首页重做里实际被证明有用的：

| Skill | 用途 | 在这个项目里怎么用 |
|---|---|---|
| `frontend-design` | 先定视觉方向，做“模板味”反向自查，再写代码 | 改首页或新页面之前，先按它的流程写一小段方向（配色、字体、布局、原则），逐条问“这是不是任何类似页面都会这么设计”；是就换。之前的失败教训是直接沿用了旧设计稿，等于没走这一步。 |
| `impeccable` | 工艺底线和收尾检查 | 用它的 `reference/craft-floor.md` 当自查清单（别掉进大数字 hero、卡片套卡片、渐变文字等模板感）；改完跑 `.agents/skills/impeccable/scripts/impeccable detect --json <改动文件>` 看机械问题。完整的决策页（concept-seed / serve-question）和 finish reviewer 流程偏重，单人对话里可以不走。 |

不装的：`emil-design-eng`、`make-interfaces-feel-better` 在本次首页重做里没有用到，删掉减少上下文噪音，需要时再用 `npx skills add <repo> -s <skill> -a opencode -a claude-code` 装回。

## 与项目设计语言的关系

skill 是通用的，**项目约束优先**：视觉令牌、颜色职责、圆角、字体分工都以 [redesign.md](redesign.md) 为准。通用 skill 负责“别做得像模板、把细节做对”，不覆盖：

- 布局稳定性偏好（固定高度区域、内部滚动不牵动下方内容、隐藏中间滚动条）
- 内容直达（如日程整行跳邮件）
- Almanac 自己的台账气质与松墨绿/赤陶配色

这些需求仍靠使用者反馈补位，写在设计决策里，不要指望 skill 自动检查出来。
