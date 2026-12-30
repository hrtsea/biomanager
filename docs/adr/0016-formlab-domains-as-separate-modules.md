# ADR 0016: formlab 业务域以独立模块与独立迁移命名空间落地

- 状态：accepted（2026-12-29，经 `/grill-with-docs` 三轮决策确认）
- 关联：`docs/formlab-移植调研.md`、`docs/adr/0001-schema-changes-are-alembic-revisions-that-tolerate-the-change.md`、`docs/化学域移植记录.md`

## Context

需要将 `formlab` 的全部业务域移植到 BioManager 3.6.4。formlab 是原生 JS SPA + `localStorage` 单 JSON + Supabase（286 迁移、95 表、约 110 RPC、30 个 functions 目录、Auth/Storage/Realtime/RLS），专有许可；BioManager 是 Flask + SQLAlchemy + Alembic（72 个线性 revision）+ `modules/registry.py` 一处开关，MITNC-1.0。用户有 formlab 源码与授权，允许直接搬运源码。目标为自托管，沿用 BioManager「一实验室一套数据库/实例」的隔离方式（桌面 SQLite 或实验室服务器 PostgreSQL + gunicorn/Caddy/Docker，同一实验室内多用户共享；多个实验室以多数据库/多实例承载），全部业务域进入范围，不做单库 `tenant_id`/RLS 多租户、席位与计费。

上游同步是常态：核心迁移号线性递增，直接沿用 formlab 的 Supabase 迁移或改写上游公共文件会造成不可维护的冲突。

## Decision

1. 按业务域拆分为 `modules/fl*` 独立模块，统一由 `modules/registry.py` 的 `BIOMANAGER_MODULES` 门控；禁用后不注册蓝图/导航/种子/审计与同步表集合/前端块，保留表与迁移链。
2. 每域使用独立 `<域前缀>_XXXX` Alembic 迁移链，首条 `down_revision` 挂同步后的上游 head；已发布 revision 永不回改，保持单 head。不搬运 Supabase 的 286 个迁移与 110 个 RPC。
3. 业务算法、校验规则、配方计算与 UI 组件可直接搬运并保留原版权声明；持久层改写为 BioManager SQLAlchemy ORM + Alembic，前端接入 BioManager 静态资源/CSP/i18n 规范，禁止 `localStorage` 双真相源。
4. 公共底座（认证、会话、角色、审计、附件存储）复用 BioManager，同时支持桌面 SQLite 与实验室服务器 PostgreSQL + gunicorn/Caddy/Docker 多用户共享；云能力以本地等价替代，不做 Supabase 双向同步、单库 `tenant_id`/RLS 多租户、席位与计费；新表不加租户列，实验室间隔离由 BioManager 既有的「一实验室一套数据库/实例」承担。
5. 对外再分发前须书面确认 formlab 专有许可与 MITNC-1.0 的兼容；内部使用按已有授权执行。

## Consequences

正面：与上游核心文件保持最小接线、迁移不撞号、可一键禁用回滚、可按四阶段分阶段交付与验证，复用既有门禁。

代价：formlab 的 162 个顺序加载脚本需切分并封装全局作用域；单 JSON 嵌套模型需拆表并保留 `source_uid` 与版本快照；一次性导入器需承担历史数据对账；直接搬运专有源码在对外分发时留下许可待确认项。

被否决的替代方案：整包搬运 formlab 前端与 Supabase 迁移（冲突爆炸、双真相源、违反单实验室自托管）；外挂/iframe 集成（无法复用 BioManager 认证/审计/权限）；仅借鉴设计不搬源码（与已有授权下的用户选择不符）。
