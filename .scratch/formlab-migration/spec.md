# Spec: 将 formlab 全部业务域移植为 BioManager 可开关模块

Status: ready-for-agent
Source: `/grill-with-docs` 三轮决策（2026-12-29）+ `/grill-me` 基线决策（2026-12-29）+ `docs/formlab-移植调研.md` + `docs/adr/0016-formlab-domains-as-separate-modules.md` + `docs/formlab-首模块数据结构对齐.md`

## Problem Statement

实验室在干净的 BioManager 3.6.4 上游基线（`fl-dev` 分支，从 `master`/`322768f8` 分出，独立 worktree `biomanager/.scratch/fl-worktree`）上维护动物设施、实验记录本与项目，但缺少 formlab 提供的多层嵌套配方、成本汇总、GHS/过敏原/法规合规、批次与库存移动、样品检测、审批签名及历史数据承接能力。formlab 真相源在浏览器 `localStorage` 单 JSON + IndexedDB 附件 + Supabase 云侧，二者无法共存于同一实验室：数据分散、无统一认证与审计、无法随 BioManager 一处开关禁用，且 formlab 的单库 RLS/席位多租户形态与 BioManager「一实验室一套数据库」的隔离方式不同。用户拥有 formlab 源码与授权，希望把全部业务域落地到 BioManager，同时不破坏与上游 `gaspolymerase/biomanager` 的同步能力。`dev` 上的化学域（`modules/chem`）仅作为二次开发结构与迁移命名参考，不进入 `fl-dev`。

## Solution

在 BioManager 内按业务域建立独立原生模块，统一由 `BIOMANAGER_MODULES` 开关门控；把 formlab 的业务算法、校验规则与 UI 组件以自有实现或授权源码直搬的方式接入，持久层改写为 BioManager 的 SQLAlchemy ORM + Alembic 独立命名空间迁移链，公共底座（会话、角色、审计、附件存储）复用 BioManager 现有能力。云/多租户基础设施以本地等价替代：本地文件与刷新机制，不做 Supabase 双向同步、单库 `tenant_id`/RLS 多租户、席位与计费；沿用 BioManager「一实验室一套数据库/实例」的隔离方式，多个实验室以多数据库或多实例承载。一次性导入器承接 formlab 历史 JSON/CSV 与附件。部署沿用 BioManager 已支持的两种形态：桌面单机 SQLite，或实验室服务器 PostgreSQL + gunicorn/Caddy/Docker 供同一实验室内多用户共享（会话与角色统一）。整体按四阶段按依赖交付，每阶段通过全量双库回归与行为对照门禁后才进入下一阶段，禁用开关后回落至上游基线。

## User Stories

1. As a lab manager, I want all formlab business domains available inside BioManager, so that I no longer maintain two disconnected systems.
2. As a lab manager, I want the new domains gated by a single module switch, so that I can disable everything and return to the unmodified upstream baseline.
3. As an administrator, I want disabling the modules to remove routes, navigation links, seeds, audit/sync table sets and frontend blocks, so that the disabled app behaves exactly like upstream 3.6.4.
4. As an administrator, I want disabling the modules to keep the tables and migration chain intact, so that re-enabling never loses data.
5. As an administrator, I want Alembic to maintain a single head after every upstream sync, so that schema upgrades stay predictable.
6. As a developer, I want each domain's migrations to use its own `<domain-prefix>_XXXX` namespace hanging off the current upstream head, so that upstream linear numeric revisions never collide.
7. As a developer, I want never to modify published revisions, so that existing databases can upgrade cleanly.
8. As a lab manager, I want upstream `master` to keep fast-forwarding `upstream/master` while development stays on `fl-dev` (branched from `master`/`322768f8` in its own worktree), so that upstream updates remain traceable without disturbing `dev` or the chemistry module.
9. As a formulation scientist, I want to create an ingredient with classification-specific detail fields, CAS, formula, molecular weight, purity, GHS hazards and allergen flags, so that raw materials are described once and reused everywhere.
10. As a formulation scientist, I want to attach SDS and CoA documents to an ingredient, so that compliance evidence lives beside the material record.
11. As a formulation scientist, I want to track an ingredient's regulatory status, so that restricted or approved-status materials are visible before use.
12. As a formulation scientist, I want to create a formulation whose composition references ingredients and supports nested sub-formulations, so that intermediate concentrates can be reused.
13. As a formulation scientist, I want the editor to detect circular references in nested formulations, so that a cycle cannot corrupt totals or hang the calculation.
14. As a formulation scientist, I want process steps and theoretical parameters stored on a formulation, so that preparation instructions travel with the recipe.
15. As a formulation scientist, I want custom fields on a formulation, so that lab-specific attributes fit without schema churn.
16. As a formulation scientist, I want every formulation saved to create a versioned snapshot, so that earlier compositions remain auditable after edits.
17. As a formulation scientist, I want cost roll-up across nested compositions, so that I know the cost of a finished formulation.
18. As a formulation scientist, I want mass/mole/equivalent calculations to reuse the upstream BioManager formulation math, so that numbers agree with the notebook.
19. As a formulation scientist, I want to link a formulation to a BioManager project and notebook page, so that work stays connected to the experiment record.
20. As a lab technician, I want to create a batch from a formulation with a version snapshot, so that production is tied to an exact recipe.
21. As a lab technician, I want to record lots and stock movements for ingredients and consumables, so that inventory changes have a history.
22. As a lab technician, I want lot numbers, expiry dates and storage locations on inventory records, so that I can find and audit physical material.
23. As a lab technician, I want to create samples with variants derived from batches, so that sample lineage is traceable.
24. As a quality analyst, I want a library of test methods and parameters, so that measurements use consistent definitions.
25. As a quality analyst, I want to record test results with measurements, one number and one verdict per reading, so that pass/fail decisions are unambiguous.
26. As a quality analyst, I want to attach files to test results, so that instrument exports support the verdict.
27. As a lab technician, I want equipment records, so that measurements can reference the instrument used.
28. As a quality analyst, I want step presets / procedure templates, so that routine tests are reproducible.
29. As a lab manager, I want approval workflows with electronic signatures on sensitive records, so that release decisions are attributable.
30. As an administrator, I want all new domain writes included in BioManager's audit log, so that history is recorded in one place.
31. As a researcher, I want ELN notes in BioManager linked to formlab domain records, so that observations and formulations stay together.
32. As a lab manager, I want column configuration and saved views per table, so that each role sees the columns it needs.
33. As a lab technician, I want CSV and printable export of domain tables, so that results can be shared outside the app.
34. As an administrator, I want attachments stored in BioManager's local data directory with metadata, so that no IndexedDB or cloud storage remains a second truth source.
35. As an administrator, I want authentication and role checks to use BioManager sessions and roles only, so that no parallel user table or RLS layer is introduced.
36. As an administrator, I want every new route protected by login and role checks on the server, so that permissions cannot be bypassed from the browser.
37. As a developer, I want formlab UI components encapsulated without polluting the global namespace, so that the 162 ordered script tags do not break existing pages.
38. As a developer, I want all new templates and static assets to pass CSP without inline scripts or inline event handlers, so that the security policy stays intact.
39. As a translator, I want all new UI text in the module translation catalog, so that Chinese localization passes the i18n gate.
40. As a lab manager, I want a one-time importer that reads formlab `localStorage` JSON, Supabase exports and IndexedDB attachments, so that historical work is preserved.
41. As a lab manager, I want the importer to preserve source UIDs and remap references, so that nested compositions and sample lineage survive migration.
42. As a lab manager, I want a read-only backup and row-count/checksum reconciliation around import, so that a failed import can be rolled back safely.
43. As a lab manager, I want the importer to be idempotent and run only against fresh namespace tables, so that re-running cannot duplicate records.
44. As a lab manager, I want local equivalents for cloud capabilities (local files, page refresh instead of realtime), so that a single lab runs without Supabase.
45. As a lab manager, I want DOE/analysis panel and reporting capabilities available as local features, so that analytical workflows remain covered.
46. As a developer, I want the migration delivered in four dependency-ordered phases with gate checks at each boundary, so that risk is contained.
47. As a developer, I want tests to run under both SQLite and PostgreSQL via the existing parallel runner, so that both supported backends are verified.
48. As a developer, I want formlab behavior comparison cases for nested formulation math, cost roll-up, cycle detection and import reconciliation, so that ported algorithms match the source.
49. As a developer, I want a Web smoke check on both enabled and disabled states, so that navigation and route snapshots stay consistent.
50. As a legal reviewer, I want ported formlab source files to keep their original copyright headers and a written redistribution review before any external release, so that the proprietary licence and MITNC-1.0 boundary stay documented.
51. As a lab server administrator, I want the new domains to run under PostgreSQL with gunicorn/Caddy or Docker for multiple concurrent users, so that the whole lab shares one database and one session/role model without multi-tenant infrastructure.
52. As a lab server administrator, I want attachments and exports to live under the server data directory with backups, so that server restarts and module toggles never lose files.

## Implementation Decisions

- 模块形态：按业务域拆分为多个独立原生 `modules/fl*` 模块（配方/原料合规、库存批次与质量、协作与流转、分析与报表），统一由 `BIOMANAGER_MODULES` 门控，沿用 `modules/registry.py` 一处开关；模块结构参考 `dev`/`chem-source` 的二次开发先例，但 `modules/chem` 代码不进入 `fl-dev`。
- 架构决策：遵循 `docs/adr/0016-formlab-domains-as-separate-modules.md` 与 `docs/adr/0001-schema-changes-are-alembic-revisions-that-tolerate-the-change.md`；公共底座复用 BioManager 的认证、会话、角色、审计与附件存储。
- Schema：基线为上游 `0065_box_also_holds`（`master`/`322768f8`）；按域使用 `<域前缀>_XXXX` Alembic 链，首条 `fl_0001_fl_core` 的 `down_revision = "0065_box_also_holds"`，已发布 revision 永不回改，每次上游同步后保持单 head；表统一 `fl_` 前缀避免与上游 `chemical_references`、库存与记录本术语冲突；嵌套结构拆为规范化主/子表并保留版本快照列与 `source_uid` 幂等键；不搬运 Supabase 的 286 个迁移、95 张平台表与约 110 个 RPC。
- 持久层：formlab 单 JSON 文档读写全部改写为 SQLAlchemy ORM + Flask API 层；禁止前端持久化到 `localStorage`；附件落本地 `DATA_DIR`，不做双写或双向同步。
- 前端：业务算法、校验规则、配方计算与 UI 组件可直搬并保留原版权声明；拆分 162 个顺序加载脚本的全局耦合，接入 BioManager 静态资源、Tailwind/CSP、i18n 规范；不引入 Supabase SDK、Cloudflare 或 `eval`。
- API 契约：每个域提供蓝图路由与 JSON API，使用 BioManager 会话 Cookie 与角色校验；表单提交沿用现有 CSRF 与错误响应约定。
- 交互：配方块/Notebook 与域记录双向链接；导航入口走 `NAV_SECTIONS` 注册钩子；禁用态不注册前端块与菜单。
- 交付顺序：阶段 1 基础模型 + 配方/原料合规；阶段 2 库存批次/样品/检测；阶段 3 审批签名/审计/笔记/导入导出；阶段 4 DOE/报表/其余域。
- 术语：以 `docs/formlab-移植调研.md` 中的「移植」「全部业务域」「一次性导入器」「本地等价」为准，避免与 `GLOSSARY.md` 既有词（Cage、Purpose、Breeder、Lot 等）混义。
- 跨实验室人员协作：沿用 BioManager 既有机制（访客通行证、申请加入审批、项目组与 Tailscale 访问），新域路由一律走 BioManager 会话与角色，不自建跨库共享或数据联邦层。
- 许可：内部按已有授权执行；对外再分发前完成专有许可与 MITNC-1.0 的书面兼容确认。

## Testing Decisions

- 单一高层 seam：**模块开关边界下的应用级 HTTP + 数据库行为**。测试通过真实 BioManager 应用在 `BIOMANAGER_MODULES` 启用/禁用两种状态下驱动 HTTP 路由与 Alembic 迁移，断言可见路由、导航、渲染页面、schema 与落库数据；不针对内部辅助函数新增 mock seam。
- 好测试的标准：只断言外部可观察行为（状态码、导航项、表格行、计算输出、迁移 head、导入对账结果），不绑定内部实现细节或文件路径。
- 被测试的模块：新增各 `modules/fl*` 域的 API 与迁移、模块开关、导入器、前端块注册与禁用回落。
- 测试先例：`scripts/test-parallel.py`（官方全量分 worker 分库运行器）、`tests/test_chemicals.py`、`tests/test_notebook_blocks.py`、`tests/url_map.txt` 路由快照（`modules/chem/tests/` 仅作写法参考，不进入 `fl-dev`）；CSP、i18n、字号与 `git diff --check` 现有门禁。
- 阶段验收：全量 SQLite 回归与基线失败名集合对比零新增；**PostgreSQL 实库回归必过**（服务器部署形态，含 `BIOMANAGER_TEST_DATABASE_URL` 与多 gunicorn worker 并发写入）；新空库 `upgrade head` 与旧库逐级 `upgrade head`；formlab 行为对照用例；Web 冒烟（启用/禁用两态）。

## Out of Scope

- Supabase Auth/PostgREST/Storage/Realtime/RLS、Deno Edge Functions、286 个 Supabase 迁移与约 110 个 RPC 原样搬运。
- 单库多租户（`tenant_id` 列、行级 RLS、租户级配额与席位）、付费墙、支付计费、平台管理台与云端 AI/MCP；多个实验室按 BioManager 既有方式以独立数据库/实例承载。
- 与 formlab 的双向实时同步或增量镜像（仅一次性离线导入）。
- `modules/chem` 代码、`chem_*` 表与 `chem_XXXX` 迁移链（`fl-dev` 从干净上游 3.6.4 分出，化学域仅作二次开发参考）。
- 既有已发布旧库从 `0045`–`0051_chemical_*` 到 `chem_XXXX` 的 `alembic_version` 桥接迁移（独立事项）。
- 设置页/管理 API 热切换模块（已确认无法即时热切换，维持一处环境变量开关）。
- 配方卡片 `17.96 g` 与配方详情 `17958 g` 的上游显示不一致定位（独立缺陷）。

## Further Notes

- 过程约定（2026-12-30 retro）：**本 spec 与 `issues/01..14` 是唯一决策权威**——工作树内的分析/对齐文档只写事实（字段映射、迁移链、调研依据），决策与口径修订一律先改本 spec/issues，不再另立平行文档事后对账。**implementer 按 issue 里程碑分批提交**（允许 WIP commit），subagent 被 503/中断杀掉后不得遗留大量未提交改动。

- 基线修订（2026-12-29，`/grill-me` 确认）：以 `fl-dev` 干净上游 3.6.4（`322768f8`）为唯一开发基线，不再扩展 `chem_substance`/`chem_lot`，化学域仅作二次开发参考；保留配方与 BioManager 项目/笔记的双向链接（Story 19、issues 04/10）；保留按业务域拆多个 `modules/fl*`、四阶段覆盖 14 issues 的交付粒度。字段级对齐见 `docs/formlab-首模块数据结构对齐.md`（`fl-dev` 提交 `f6436a05`），其中单模块与阶段边界表述以本 spec 的按域多模块粒度为准。

- 原型裁决（2026-12-29）：编辑页配方载入选 **C（块内浮层）**——与上游 `Load from library` 的块内浮层语义一致，不挤压编辑区、不与评论/共享/历史抽屉互斥；全局导航选 **B（侧栏可展开分区，参考 formlab 的 `.nav-section` 可折叠分区）**——分区标题点击折叠/展开、带 `aria-expanded` 与键盘支持，在 BioManager 既有 `.rail-group` / `.rail-group-label` 与 `NAV_SECTIONS` 上原生接入，折叠状态走 BioManager 既有偏好机制而非业务数据写 `localStorage`，禁用态整个分区不渲染。四个 throwaway 原型文件（编辑页抽屉与全局导航各 `.html`/`.js`）已删除；对照验证脚本留在 `.scratch/ego-demo/` 作历史记录。
- 调研一手依据：`docs/formlab-移植调研.md`（含架构/依赖对比、域映射、差异、约束、风险、难度判断）与 `docs/adr/0016-formlab-domains-as-separate-modules.md`。
- 测试 seam 选择：优先复用现有官方运行器与模块开关边界，不新增测试框架或底层 seam；若实现阶段发现某域必须新增 seam，应提出在最高层（HTTP/API）而非 DAO/工具函数层。
