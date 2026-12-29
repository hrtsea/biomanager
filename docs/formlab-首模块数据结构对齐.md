# formlab 首模块数据结构对齐（fl-dev）

- 基线：`master` = `322768f8`（上游 v3.6.4 / `upstream/master`），分支 `fl-dev`，工作树 `biomanager/.scratch/fl-worktree`
- 关联：`docs/adr/0016-formlab-domains-as-separate-modules.md`、`docs/formlab-移植调研.md`、`biomanager/.scratch/formlab-migration/spec.md` 与 `issues/01..14`；源模型 `formlab/docs/DATA_MODEL.md`
- 状态：accepted（2026-12-29，经 `/grill-me` 四轮确认并同步 spec）

## 1. 已敲定决策

1. 不从 `chem_substance` / `chem_lot` 扩展；`dev` 上的化学域仅作二次开发参考，不进入 `fl-dev`。
2. 按业务域拆分为多个独立 `modules/fl*` 模块，统一由 `BIOMANAGER_MODULES` 的 `fl` 键门控，四阶段覆盖 14 个 issue；首阶段优先落地 `modules/fl_formulation/`：`Ingredient`、`Formulation`（含 `CompositionEntry` / `ProcessStep` / `TheoreticalParameter` / `CustomField`）、`formulaVersions`、`Lot`、`StockMovement`、最小 `Project` / `Client`。
3. 全部新建 `fl_` 前缀表；按域使用 `<域前缀>_XXXX` 迁移链，首条 `fl_0001_fl_core` 挂上游 head `0065_box_also_holds`，已发布 revision 永不回改，保持单 head。
4. 底座最小追加、业务表解耦，保留配方与 BioManager 项目/笔记双向链接（Story 19、issues 04/10），详见 §4。

## 2. 公共列与约束

每张 `fl_*` 表均含：`id`（整型 PK）、`source_uid`（formlab UUID，唯一，导入幂等）、`uid`（formlab 展示号，如 `FORM-007`）、`owner`（用户名）、`sync_version`（BigInteger，default 0，index）、`created_at`、`updated_at`。**不加 `tenant_id`**：一实验室一套数据库/实例承担隔离。

- formlab `id` 不作主键，内部外键一律整型；导入器按 `source_uid` 重映射引用。
- 所有 `fl_*` 表加入 `audit.TRACKED_TABLES` 与 `sync_clock.SYNCED_TABLES`。
- SQLite 与 PostgreSQL 双库兼容；Alembic revision 用 `migrations/helpers.py` 的 `has_table` / `has_column` 容错（ADR 0001）。

## 3. 字段级对齐

| formlab（源） | 目标表 | 落列与策略 |
| --- | --- | --- |
| `Ingredient` (`ING-`) | `fl_ingredient` + `fl_ingredient_doc` + `data` JSON | `name/chemical_name/cas/catalog/supplier/grade/state/mw/density/density_unit/function/storage/smiles/aliases_json/cost_value/cost_unit/cost_currency/purity/stock_on_hand/stock_unit/reorder_threshold/ingredient_class/notes` 成列；`safety`、`allergens`、`dietary_flags`、`regulatory`、`custom_fields`、`*Details` 入 `data` JSON；SDS/PDS/COA 元数据入 `fl_ingredient_doc`，文件落 `DATA_DIR/fl/` |
| `Formulation` (`FORM-`) | `fl_formulation` | `project_id`（→ `fl_project`）、`name`、`version_label`（用户标签，与版本历史分开）、`type`、`status`、`shelf_life_months`、`stability_pulls` JSON、`label` JSON、`notes`；`composition`/`steps`/`theoretical_parameters`/`custom_fields` 拆子表 |
| `CompositionEntry` | `fl_composition` | `formulation_id`、`position`、`ingredient_id` XOR `sub_formulation_id`（CHECK 约束二选一）、`amount`、`unit`、`role`、`notes`；服务端环检测 + 深度 ≤ 5；`sub_formula_version_id` 只出现在版本快照 |
| `ProcessStep` | `fl_process_step` | `formulation_id`、`step_order`、`description` |
| `TheoreticalParameter` | `fl_theoretical_param` | `formulation_id`、`name`、`formula`、`unit`、`spec_min`、`spec_max`、`pinned`；公式改白名单解释器（CSP 禁 `new Function`），仅允许 `SUM/AVG/MEAN/MIN/MAX/COUNT/WHERE/PI/E/row.*/ing.*/[Other parameter]` |
| `CustomField` | `fl_custom_field` | `owner_kind`（`ingredient`/`formulation`）、`owner_id`、`field_name`、`field_value`、`unit` |
| `formulaVersions` | `fl_formula_version` | append-only；`formulation_id`、`version_number`、`snapshot_at`、`snapshot_by`、`change_note`、`snapshot` JSON；服务端禁止 UPDATE/DELETE；快照保留 `sub_formula_version_id` |
| `Lot` (`LOT-`) | `fl_lot` | `ingredient_id`、`lot_number`、`qty_received`、`qty_remaining`、`unit`、`supplier`、`manufacturer`、`purity`、`expiry_date`、`coa_doc_id`、`status`、`unit_cost`、`location`；`qty_remaining` 只由 `fl_stock_movement` 推导，禁止直接编辑 |
| `StockMovement` | `fl_stock_movement` | append-only；`ingredient_id`、`lot_id`、`delta`、`unit`、`reason`、`batch_id`、`sample_id`、`note`、`actor`、`at`；服务端禁止 UPDATE/DELETE；`STOCK_QTY_MAX = 1e9` 精度护栏 |
| `Project` (`PROJ-`) | `fl_project` | `name`、`status`、`lead`、`customer`、`client_id`（→ `fl_client`）、`business_unit`、`site`、`exploratory`、`start_date`、`description`；不与 `project_folders` 合并表，按 §4 建立双向链接 |
| `Client` (`CLI-`) | `fl_client` | `name`、`kind`、`code`、`contact`、`email`、`phone`、`aliases` JSON；Client ≠ 出货 customer |

## 4. 与 BioManager 的交互契约

**底座最小追加**（复用既有机制，不另起框架）：

| 接线点 | 位置 | 做法 |
| --- | --- | --- |
| 开关 | `modules/registry.py` | `ALL_MODULES` 追加 `"fl"`，统一门控全部 `modules/fl*`；禁用后不注册蓝图/导航/种子/审计/同步/译文/前端，表保留 |
| 认证与判权 | `@login_required`、`g.user` | 不建用户表；Supabase RLS/席位改为服务端按 owner + `member/care/facility/admin` + 组作用域判权 |
| 蓝图/导航/模板 | `app/app.py` | 注册蓝图、`NAV_SECTIONS` 追加入口、`ChoiceLoader` 挂 `modules/fl/templates`、`inject_enabled_modules()` |
| 审计/撤销/同步 | `app/audit.py` `TRACKED_TABLES`、`app/undo.py`、`app/sync_clock.py` `SYNCED_TABLES` | 追加 `fl_*` 表集合 |
| ORM/迁移 | `app/models.py` 末尾、`migrations/versions/` | 条件导入 `modules.fl.models` 到同一 `Base.metadata`；`fl_0001_fl_core` 挂 `0065_box_also_holds` |
| 前端 | `frontend/vite.config.js` | 编译期布尔 `__FL_ENABLED__` + `@fl` alias；模板无内联事件/脚本，中文进 `modules/fl/translations/zh` |
| 附件 | `DATA_DIR/fl/` | 文件落盘 + 数据库元数据，不写 localStorage/IndexedDB |

**业务边界**：`fl_ingredient` / `fl_lot` / `fl_stock_movement` 与 `chem_substance` / `chem_lot` / `inventory_items` 无外键、无自动双写、无自动扣减；唯一物料交叉是按 CAS/名称只读展示 BioManager「化学品」库作参考。按 Story 19 与 `issues/04`、`issues/10`，`fl_formulation` 与 BioManager 项目/笔记建立双向链接：配方详情可关联 `project_folders` 与实验记录本页面，项目与笔记侧可跳回配方，并可在笔记中插入域记录块；链接只是引用，不合并表，也不改变库存真相源。

## 5. 门禁

`python -m compileall -q app modules scripts tests`；启用/禁用态路由与模块开关对照；空库 `upgrade head` 单 head + 旧库逐级升级；`python scripts/test-parallel.py` 全量 SQLite 零回归，服务器部署形态另过 PostgreSQL 实库；配方嵌套/环检测/成本与理论参数/版本快照/库存流水对账用例；Web 冒烟 + CSP/i18n/字号/LF/`git diff --check`。
