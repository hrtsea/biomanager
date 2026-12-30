# formlab → BioManager 功能移植调研报告

调研对象：`E:\steven\Documents\zotlab\formlab`（源）→ `E:\steven\Documents\zotlab\biomanager`（目标，3.6.4 基线，`dev` 分支已承载 `modules/chem`）。
结论口径：经三轮 `/grill-with-docs` 盘问确认，见「已敲定决策」。

## 1. 结论与建议移植路径

**可行，但不能整包搬运。** formlab 的全部业务域可以在 BioManager 内以独立模块形式落地，复用 BioManager 的会话、角色、审计、Alembic 与 `BIOMANAGER_MODULES` 开关；formlab 的 Supabase 云基础设施（Auth/PostgREST/Storage/Realtime/RLS/Edge Functions）与多租户计费体系不进入目标。

建议路径（按依赖分四阶段、每阶段过门禁后才进下一阶段）：

1. **阶段 1 · 基础模型 + 配方与原料合规**：Project/Client/Ingredient/Formulation（多层嵌套、版本快照、成本汇总、GHS/过敏原/法规状态、SDS/CoA 附件）+ 模块底座与 `<域前缀>_XXXX` 迁移链。
2. **阶段 2 · 库存批次与质量**：Lot/StockMovement/Batch/Sample/TestResult/Measurement/Equipment/Parameter（检测方法）/ProcedureTemplate。
3. **阶段 3 · 协作与流转**：审批与电子签名、审计、NotebookEntry、导入导出、一次性历史数据导入器。
4. **阶段 4 · 其余业务域**：DOE/分析面板/报表/自定义字段与列配置；AI/MCP 云端与多租户计费不在 BioManager 内复现。

直接搬运的合法边界：授权覆盖源码参考与直接搬运；但 BioManager 为 MITNC-1.0、formlab 为专有许可（Copyright (c) 2026 FormVix Software Solutions LLC）。**内部使用可按授权执行；对外再分发前须书面确认许可兼容**，且搬运代码需保留原版权声明。

## 2. 已敲定决策与术语

| 决策 | 结论 |
| --- | --- |
| 授权 | 有源码、有授权；可直接搬运。对外再分发许可兼容列为待书面确认风险 |
| 「移植」含义 | 在 BioManager 原生模块（`modules/<domain>/` + `BIOMANAGER_MODULES` 开关）内重实现功能，不引入 Supabase / Cloudflare / 付费墙 |
| 范围 | 全部业务域；云/多租户基础设施降级为本地等价；沿用 BioManager「一实验室一套数据库/实例」的隔离方式，不做单库 `tenant_id`/RLS 多租户、席位与计费 |
| 部署与数据流 | 自托管；一个实验室对应一套数据库/实例（桌面 SQLite 或实验室服务器 PostgreSQL + `gunicorn`/Caddy/Docker），同一实验室内多用户共享会话与角色，多个实验室以多数据库/多实例承载；不做单库 `tenant_id`/RLS 多租户与 Supabase 双向同步；只提供一次性 JSON/CSV 导入器 |
| 模块与迁移 | 按域拆模块，每域独立 `<域前缀>_XXXX` 迁移链挂上游当前 head；公共底座复用 BioManager |
| 持久层与前端 | 业务算法、校验规则、配方计算与 UI 组件可直搬；持久层改写为 SQLAlchemy ORM + Alembic，前端按 BioManager 静态资源/Tailwind/CSP/i18n 规范接入；不留双真相源 |
| 导入器与门禁 | 导入器覆盖全部域表数据 + 附件，导入前只读备份、导入后行数与校验和对账；全量双库回归 + 域测试 + 行为对照 + Web 冒烟 + CSP/i18n/字号/`git diff --check` |

**术语（canonical，无实现细节）**

- **移植**：把源项目的业务能力与目标系统的原生结构对齐并落地；_Avoid_：整包搬运、外挂 iframe、双向同步。
- **全部业务域**：formlab 中与实验室业务直接相关的全部实体与流程（配方、原料、批次、样品、检测、设备、库存、审批、笔记、报表等）；_Avoid_：全部基础设施、全部 95 张 Supabase 表。
- **一次性导入器**：把源系统既有记录单向导入目标新命名空间的离线过程；_Avoid_：实时同步、双写、增量镜像。
- **本地等价**：在自托管（一实验室一套数据库/实例，桌面或实验室服务器）环境下替代云端能力的实现（服务器本地文件、手动刷新、无云端 AI 与计费）；_Avoid_：降级版、阉割版。

## 3. 技术架构与依赖关系

| 维度 | formlab | BioManager（3.6.4） |
| --- | --- | --- |
| 形态 | 纯 HTML/CSS/原生 JS SPA，无框架、无打包器；`index.html` 162 个 `<script>` 顺序加载，`js/` 88 个文件 | Flask 3.1.0 + Jinja2 + Tailwind CSS v4 + Vite 5 notebook 包（TipTap 2 / Yjs / tiptap-markdown / KaTeX / Mermaid） |
| 本地真相源 | `localStorage['formlab_db']` 单 JSON；附件 IndexedDB `formlab_attachments` | SQLite `sqlite:///{DATA_DIR / 'biomanager.db'}`，或 `DATABASE_URL` → PostgreSQL（`postgresql+psycopg://`） |
| 云侧 | Supabase Postgres + Auth + PostgREST + Storage + Realtime + Deno Edge Functions；286 个 SQL 迁移、95 表、约 110 RPC、30 个 functions 目录 | 无云依赖；`SQLAlchemy==2.0.39`、`alembic==1.14.0`、`psycopg[binary]==3.2.6`；72 个 revision（上游 `0001`…`0065` + `chem_0001`…`chem_0007`） |
| 认证与权限 | Supabase Auth + RLS + 付费墙/多租户席位 | 会话 Cookie + 角色 `member/care/facility/admin`；`/api/v1` Bearer token |
| 扩展机制 | 适配层 `fork/tools/adapt/` 三条通道；无 Python 侧注册表 | 蓝图 + `NAV_SECTIONS`；`modules/registry.py` 一处开关；`BLOCKS`、`PRESETS`、`SYNCED_TABLES`、`TRACKED_TABLES`、`i18n` 注册点 |
| 许可 | 专有闭源 | MITNC-1.0 |

依赖结论：两者运行时无共享依赖，唯一可直搬的是 formlab 的原生 JS 业务算法与 UI 组件；Python 侧依赖需新增的只有解析/计算类纯库，不引入 Supabase SDK。

## 4. 功能范围与优先级

按「全部业务域、四阶段」展开：

| 阶段 | 域 / 实体 | BioManager 现有对应 | 增量 |
| --- | --- | --- | --- |
| 1 | Project、Client、Ingredient、Formulation（CompositionEntry / ProcessStep / TheoreticalParameter / CustomField / formulaVersions） | `projects`、`notebook_recipes`、`formulation` 块、`chem_substance`（CAS/formula/MW）、`chem_controlled_list` | 多层嵌套配方与循环检测、版本快照、成本汇总、GHS/过敏原/法规状态、SDS/CoA 附件 |
| 2 | Lot、StockMovement、Batch、Sample、TestResult、Measurement、Equipment、Parameter、ProcedureTemplate | 库存批次、样本、检测、`chem_lot` / `chem_bottle` / `chem_placement` | 库存移动台账、检测方法库、测量读数与判定、步骤预设 |
| 3 | 审批与电子签名、审计、NotebookEntry、附件、导入导出 | `audit.py` 的 `TRACKED_TABLES`、`app/static/notebook-library.js`、一次性导入器 | 电子签名与审批链、formlab 历史数据 JSON/CSV + 附件导入 |
| 4 | DOE/分析面板、报表、列配置（`colConfig`）、AI/MCP 云端、多租户计费 | `utilities`、配方分析 | 前四项按本地等价落地；AI/MCP 云端、计费、平台管理台不做 |

## 5. 接口与数据模型差异

- **存储形态**：formlab 单 JSON 文档库 + 内嵌子对象（嵌套配方、过程步骤、变体、测量）；BioManager 规范化 SQL 列。落地时嵌套结构需拆成主表 + 子表（如 `fl_formulation`、`fl_composition`、`fl_process_step`、`fl_formula_version`），并保留 JSON 快照列以便无损回读历史配方。
- **ID 约定**：formlab `genUid()` 字符串 UID；BioManager 整型主键 + 字符串业务键。导入器需保留 `source_uid` 列做幂等与引用重映射。
- **接口层**：formlab 前端直接读写全局 `db`（同步本地事务）+ Supabase RPC；BioManager 为 Flask 蓝图 + JSON API + CSRF/会话。搬运 UI 组件时须把 `db.save()/db.get()` 替换为模块 API 层，禁止前端直连数据库。
- **附件**：formlab IndexedDB `formlab_attachments`；BioManager 本地文件目录 + 数据库元数据。导入器需按附件 ID 重建文件并校验哈希。
- **配方算法**：formlab `js/nesting.js`（递归、循环检测、版本快照）与 `js/formulations.js`（分析面板）为纯计算逻辑，可优先直搬并补 Python 侧等价校验。
- **命名冲突**：formlab 通用词 `Ingredient / Lot / Batch / Sample / Recipe` 与 BioManager `chem_substance / chem_lot / inventory_items / notebook_recipes` 语义重叠。模块内统一 `fl_` 前缀建表，并在术语表固定每个词的边界，避免与 `chem_*` 混义。

## 6. 兼容性与集成约束

1. **一处开关**：新模块统一由 `modules/registry.py` 的 `BIOMANAGER_MODULES` 门控（如 `fl` 或按域多键）；禁用后不注册蓝图、导航、种子、审计/同步表集合与前端块，保留表与迁移链。
2. **迁移防冲突**：每域 `<域前缀>_XXXX`，首条 `down_revision` 挂同步后的上游 head；已发布 revision 永不回改，单 head。
3. **上游同步**：`master` 只快进 `upstream/master`，开发在 `dev`；同步前检查新增上游迁移号，避免撞号。
4. **CSP / i18n / 构建**：模板不得有内联事件与内联脚本；中文文案进模块译文目录并过 i18n 门禁；静态 JS 经 Vite/CSP 检查，不引入 `eval`、动态 `new Function` 与不受控 CDN。
5. **认证与权限**：所有新路由走 `@login_required` 与 BioManager 角色体系，不另建用户表；Supabase RLS 策略改写为服务端权限校验。跨实验室人员协作沿用 BioManager 既有的访客通行证（`app/guests.py`，1–30 天一次性代码、临时只读+自建记录账号）、申请加入审批、项目组（`app/groups.py`）与 Tailscale 访问，新域不自建跨库共享或数据联邦层。
6. **一实验室一套数据库/实例（自托管）**：桌面用 SQLite，实验室服务器用 PostgreSQL + `gunicorn -c gunicorn.conf.py wsgi:app`（Caddy 反向代理，或 Dockerfile），同一实验室内多用户共享会话与角色；桌面端可将当前实验室挪到 `old-labs` 并带回或新建（`README.md:1859-1865`），手机端可自建独立 master copy 且永不与服务器实验室合并（ADR 0011）；多个实验室因此以多数据库/多实例承载，新表不加 `tenant_id`。附件与导出落在服务器 `DATA_DIR` 并纳入备份；模块注册表与蓝图在 `preload_app` 导入时固定，切换模块需重启服务；不使用 Supabase Realtime，列表刷新沿用 BioManager 既有机制。
7. **许可**：搬运的 formlab 源码保留版权头；对外分发前完成许可书面确认。

## 7. 风险评估与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 专有源码直接进 MITNC-1.0 仓 | 对外再分发许可冲突 | 保留版权声明；对外发布前书面确认；内部使用按授权执行 |
| 162 个 `<script>` 顺序加载依赖 | 接入现有页面易出加载顺序/全局命名冲突 | 按模块切分并显式依赖；用 Vite/静态 bundle 封装全局作用域，不污染 `window` |
| 单 JSON → 规范化 SQL 的嵌套/循环引用 | 配方递归丢失或无限循环 | 复用 `nesting.js` 循环检测 + 服务端深度/环校验 + 版本快照 |
| 95 表 / 110 RPC / 286 迁移全量搬运 | 迁移链爆炸、与上游冲突、不可测 | 只搬业务模型，按域 `<域前缀>_XXXX` 新建迁移，不搬 Supabase RPC 与平台表 |
| 历史导入数据失真 | 业务数据不可逆损坏 | 导入前只读备份；`source_uid` 幂等；行数/校验和对账；导入器只在空新命名空间执行 |
| 双真相源（localStorage + SQL） | 数据漂移、难以排查 | 禁止前端持久化到 localStorage；附件统一落 BioManager |
| 全量范围导致交付周期长 | 半成品长期停留在 `dev` | 四阶段分阶段过门禁，每阶段可独立禁用回滚 |

## 8. 验证方案

每个阶段提交前全部通过：

1. `python -m compileall -q app modules scripts tests`。
2. 启用态导入检查：路由数、模块注册表、导航项、模板可加载、译文条数。
3. 禁用态导入检查：路由回落到该阶段基线、模块路由 404、前端产物无模块字符串。
4. 新空库 `upgrade head` 到单 head；旧库逐级 `upgrade head`。
5. `python scripts/test-parallel.py` 全量 SQLite 回归，与基线失败名集合对比新增零回归；**实验室服务器部署形态要求 PostgreSQL 实库回归通过**（`BIOMANAGER_TEST_DATABASE_URL`），含多 worker 并发写入与迁移升级。
6. 新增域测试 + 对照 formlab 行为用例（嵌套配方计算、循环检测、成本汇总、导入对账、附件读写）。
7. Web 冒烟 + CSP/i18n/字号/`git diff --check` 与行尾 LF 门禁。

## 9. 落地目录建议

```text
biomanager/
  modules/
    registry.py                 # ALL_MODULES 追加域键
    fl/                         # formlab 业务域集合（或按域拆 fl_recipes/ fl_qc/ ...）
      models.py                 # fl_* ORM，独立 declarative registry 命名空间
      routes.py                 # Flask 蓝图，@login_required
      api.py                    # 前端模块 API 层（替代 localStorage 直连）
      importer.py               # 一次性 JSON/CSV + 附件导入器
      frontend/                 # 直搬的纯计算与 UI 组件，按 CSP/Vite 规范封装
      templates/
      translations/zh/
      tests/
  migrations/versions/
    fl_0001_...py ...           # 每域独立链，挂同步后上游 head
  docs/
    formlab-移植调研.md
    adr/0016-formlab-domains-as-separate-modules.md
```

关联 ADR：`docs/adr/0016-formlab-domains-as-separate-modules.md`；化学域先例：`docs/化学域移植记录.md`。

## 10. 工作量与难点判断（「主要是 JS，是否容易移植」）

语言不是主要难点，**耦合点才是**。formlab 的 JS 可直搬，但代码里随处可见对全局 `db`（`localStorage['formlab_db']`）、IndexedDB 附件与 Supabase RPC 的读写，这些必须替换为 BioManager 的 API/SQL 层，否则会形成双真相源。

| 层 | 难度 | 原因 |
| --- | --- | --- |
| 纯计算与业务算法（`nesting.js` 递归/循环检测、`formulations.js` 分析、成本与当量换算） | 低 | 无后端耦合，有授权即可直搬并补对照用例 |
| 独立 UI 组件与表单 | 低–中 | 原生 JS 无框架依赖，但需适配 Tailwind/CSP/i18n 与 162 个 `<script>` 的顺序加载全局耦合 |
| 持久层（单 JSON + 内嵌子对象 → 规范化 SQL） | 中–高 | 需拆表、保留 `source_uid` 与版本快照、重写全部读写路径 |
| 基础设施（Supabase Auth/RLS/Realtime/Storage/Edge Functions） | 中–高 | 权限改服务端校验、附件落 `DATA_DIR`、刷新代替 Realtime |
| 历史数据导入与对账 | 中 | 三种数据来源、附件哈希、幂等与校验和 |

分阶段看：阶段 1 相对容易（BioManager 已有 `notebook_recipes` / `formulation` / `chem_substance` 重叠最多）；阶段 2–3 中等；阶段 4 与全量导入工作量最大。结论是「业务逻辑易搬、端到端落地不等于容易」。
