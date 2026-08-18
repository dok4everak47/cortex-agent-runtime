# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/) 规范，版本号遵循 [Semantic Versioning](https://semver.org/)。

## [1.0.0-beta.2] - 2026-08-18

### Added
- **Orchestration 域**：移植 htask 任务编排内核，分三层落地
  - 基础层：任务状态机与运行时（htask 内核移植）
  - 工具层：domain manifest + 一组只读工具（taskStatus / taskMetrics / policyGet / contextSource 等）
  - 推进层：`taskAccept`（人类验收）与 `taskAdvance`（自动推进至合并）
- **pi-extension**：将 34 个 Cortex 工具移植到 pi 编码助手扩展，附扩展 README
- **数据源优先级链（contextSource）**：上下文获取按「静态解析 → 实时命令 → 默认值」分级，每条数据标注来源与新鲜度
- **角色元数据（role manifest）**：声明 explorer / engineer / maintainer 三类角色的工具归属与读写边界
- `toolStats` 工具：输出工具调用统计（调用次数 / 平均耗时 / 最近调用），支持 reset
- 标准化任务模板目录 `.templates/`（TASK / REVIEW / CHANGELOG / ARCHITECTURE）
- CI：新增 Gitea 同步工作流

### Changed
- README 用户价值重写：围绕 Roles 边界与 context source 链重新组织表述

### Fixed
- pi-extension：apiGenerator 的 registry 注册、apiController 的 `--api` 选项、workflowStatus 的 resume

## [1.0.0-beta.1] - 2026-08-01

### Added
- 泛化重构为 **cortex-agent-runtime**：MCP-native AI Agent Framework，项目类型无关
- core + domains 双层架构（`src/core/` 框架层 + `src/domains/` 项目域）
- 新域 `generic`：gitStatus / fileSearch / projectTree 三个语言无关工具
- `core/detector.ts` 项目类型检测（generic 永远加载；laravel 需 composer.json + artisan）
- `CORTEX_PROJECT_PATH` 环境变量（优先于 `LARAVEL_PROJECT_PATH`）
- **IntentGate**：危险/写操作执行前的确认闸门（inspired by oh-my-openagent）
- **LLM 语义层**：intentPlanner 两层路由（规则优先 + LLM 兜底）

### Changed
- 目录改名 `laravel-ai-agent` → `cortex-agent-runtime`（npm/GitHub 同步）
- Laravel 域整体搬迁到 `src/domains/laravel/`，工具名与行为不变
- `tool-registry.ts` → `core/registry.ts`（ToolRegistry 域注册制）

## [0.9.0] - 2026-07-31 (demo)

### Added
- npm 发布 (beta tag)
- GitHub 安装支持
- workflowStatus 工具（list/get/resume/rollback）
- Golden Scenario 测试（5 个 E2E 场景）

## [0.8.0]

### Added
- createFeature workflow（含 Blade 视图）
- debugWorkflow（错误定位/诊断/建议）
- apiGenerator（REST API）
- workflows/index.ts 统一出口

## [0.7.0]

### Added
- security/ 模块（policy/validator/redactor）
- Context Resource（laravel://context）
- 危险命令黑名单（db:wipe/tinker 等）

## [0.6.0]

### Added
- Tool/Workflow 分离
- CRUD 拆分（planner/executor/steps）
- Context Manager（模块化缓存 + mtime 失效）

## [0.5.0]

### Added
- 8 个 Laravel 工具（artisan/schema/model/...）
- 安全白名单
- envInfoSafe 敏感过滤
- 日志系统
