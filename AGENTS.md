# Repository Development Rules

## 本地联调

- 使用 `make dev` 启动本地 Vite 服务，默认端口为 `8011`。
- 浏览器从其他主机访问时使用 `http://172.16.1.18:8011`，不要使用 `localhost`。
- 开发代理由 `config/vite.config.dev.ts` 统一配置，当前指向本机 `http://172.16.1.18:18000` 的 w7panel-server；启动 UI 前先执行 server 项目的 `make dev`。

## UI 与 Server 发布顺序

- 发布涉及 UI 的变更时，先在 `w7panel-ui` 主目录执行 `./build.sh`，将构建产物写入 `w7panel-server/kodata/`。
- 确认 UI 构建成功且 Server 已包含新产物后，再执行 `w7panel-server` 的镜像构建、推送和发布。

## CHANGELOG 更新规则

- 每次修改代码、配置、测试或文档时，必须在同一次变更中追加更新项目根目录的 `CHANGELOG.md`。
- 如果项目根目录不存在 `CHANGELOG.md`，必须先创建，再记录本次变更。
- 只能追加新记录，不得覆盖、删除或改写已有历史记录。
- 每条记录使用 `YYYY-MM-DD` 日期，并简要写明变更内容、影响模块和验证结果。
- 提交前必须检查本次变更是否包含对应的 `CHANGELOG.md` 更新；缺少时不得提交或推送。

## MicroApp 菜单与 Wujie 初始化约定

- 用于 MicroApp 菜单发现、菜单生成、入口选择，以及 Wujie `setupApp`、`preloadApp`、`startApp` 初始化加载的数据链路，不得请求 AppGroup API，也不得依赖 AppGroup 的 `spec.dependencies` 推导 MicroApp 上下文。
- 上述场景只能通过 MicroApp API 和 MicroApp 自身元数据获取上下文，包括 `w7panel.com/group-name`、`w7panel.com/depends.appgroup.*`、展示标签、注解、`spec.bindings` 及前端配置。
- 默认资源菜单、应用详情、工作负载状态、安装、卸载等独立业务允许请求 AppGroup API；不得让这些查询成为 MicroApp 菜单或 Wujie 初始化的前置步骤。
- `app:应用标识?namespace=目标空间#/路由` 的 namespace 查询参数位于 `#` 前，只控制目标 MicroApp 的查询与运行上下文；未指定时沿用来源空间。宿主路由保留来源 namespace，目标缓存、代理、frontprops 和子页面导航须使用目标空间，不覆盖应用自行声明的 namespace 前端属性。


<!-- code-review-graph MCP tools -->
## MCP Tools: code-review-graph

**IMPORTANT: This project has a knowledge graph. ALWAYS use the
code-review-graph MCP tools BEFORE using Grep/Glob/Read to explore
the codebase.** The graph is faster, cheaper (fewer tokens), and gives
you structural context (callers, dependents, test coverage) that file
scanning cannot.

### When to use graph tools FIRST

- **Exploring code**: `semantic_search_nodes_tool` or `query_graph_tool` instead of Grep
- **Understanding impact**: `get_impact_radius_tool` instead of manually tracing imports
- **Code review**: `detect_changes_tool` + `get_review_context_tool` instead of reading entire files
- **Finding relationships**: `query_graph_tool` with callers_of/callees_of/imports_of/tests_for
- **Architecture questions**: `get_architecture_overview_tool` + `list_communities_tool`

Fall back to Grep/Glob/Read **only** when the graph doesn't cover what you need.

### Key Tools

| Tool | Use when |
| ------ | ---------- |
| `detect_changes_tool` | Reviewing code changes — gives risk-scored analysis |
| `get_review_context_tool` | Need source snippets for review — token-efficient |
| `get_impact_radius_tool` | Understanding blast radius of a change |
| `get_affected_flows_tool` | Finding which execution paths are impacted |
| `query_graph_tool` | Tracing callers, callees, imports, tests, dependencies |
| `semantic_search_nodes_tool` | Finding functions/classes by name or keyword |
| `get_architecture_overview_tool` | Understanding high-level codebase structure |
| `refactor_tool` | Planning renames, finding dead code |

### Workflow

1. The graph auto-updates on file changes (via hooks).
2. Use `detect_changes_tool` for code review.
3. Use `get_affected_flows_tool` to understand impact.
4. Use `query_graph_tool` pattern="tests_for" to check coverage.

## Worktree 合并后清理

- 任务 worktree 的改动合并到主分支并完成提交后，确认主项目当前提交已包含全部任务改动，再在主项目目录执行 `$worktree-end 任务名` 删除该 worktree 和任务分支。如仍有未合并差异，停止清理；不得用 `--force` 跳过检查。
