# FormLab 移植：四阶段门禁与交付记录

基线：上游 `master` / `322768f8`（BioManager 3.6.4），开发分支 `fl-dev`（独立 worktree）；`master` 与 `upstream/master` 均保持 `322768f8`，未偏离快进关系。

## 阶段边界与门禁

每个阶段只在上一阶段的提交与门禁用例全部落地后进入；提交顺序即阶段进入顺序。跨阶段的双库回归、静态门禁与两态冒烟在 issue 14 于最终 `HEAD` 统一复核。

| 阶段 | issues | 提交 | 边界门禁（应用级 HTTP + 数据库行为） | 迁移 head |
| --- | --- | --- | --- | --- |
| 1 底座、原料合规与配方域 | 01–04 | `4e04cf2c` `3c9dd2fe` `f480db5c` `28d900a4` `b8885230` | `modules.fl.tests.test_module_switch`、`test_ingredients`、`test_formulations`（循环检测、版本快照、嵌套成本）、`test_formulation_process`；折叠导航不破坏既有侧栏断言 | `fl_0002_fl_links` |
| 2 库存批次、样品与检测 | 05–08 | `0a66a8bb` `eb70e094` `015f9444` `88da144e` | `test_batches_lots`、`test_samples`、`test_methods_equipment`、`test_results`（服务端读数判定与附件） | `fl_0006_fl_test_results` |
| 3 审批、笔记、列视图与导入 | 09–12 | `fd2a4a93` `8adde695` `d736e2dc` `9d941a61` | `test_approvals`、`test_notebook_links`、`test_list_views`、`test_import`（源 UID 幂等、引用重映射、只读备份与行数/校验和对账） | `fl_0007_fl_approvals` |
| 4 分析报表与交付收尾 | 13–14 | `d1c28486` + 本提交 | `test_analysis_reports`；全量 SQLite 回归、行为对照、静态门禁、启用/禁用两态冒烟、单 head 升级、许可与文档 | `fl_0007_fl_approvals` |

## 可复核的门禁证据

- **迁移单 head 与已发布 revision**：`migrations/` 共 72 个 revision，唯一 head `fl_0007_fl_approvals`；`git diff --name-status 322768f8..HEAD -- migrations/versions/` 只有 7 个新增 `fl_0001..fl_0007`，原上游 revision 零修改。
- **新空库与旧库升级**：新空库按应用路径 `Base.metadata.create_all` + `stamp head` 得到 `fl_0007_fl_approvals` 与 24 张 `fl_` 表；旧库 `0065_box_also_holds`（3.6.4）逐级 `upgrade head` 同样得到 `fl_0007_fl_approvals` 与 24 张 `fl_` 表。
  - 注：从零对空库直接跑 `alembic upgrade head` 会在上游既有 `0037_cage_litters` 因 `mouse_cages` 不存在而失败，此行为在上游 3.6.4  checkout 完全一致，非本次移植引入。
- **路由与导航快照**：`python scripts/url-map.py` 与 `tests/url_map.txt` 无差异。启用态 757 条路由（含 66 条 `fl.`）、`/fl/` 200、侧栏含 FormLab；禁用态 691 条路由（0 条 `fl.`）、`/fl/` 404、侧栏无 FormLab，路由数与上游 3.6.4 的 691 完全一致；禁用后 `fl_` 表与数据保留（`test_module_switch`）。
- **行为对照**：`test_formulations`（嵌套配方、成本汇总、循环检测、版本快照）、`test_import`（嵌套引用、谱系、附件、对账与幂等）、`test_analysis_reports`（成本/读数/DOE 数字与记录一致）及 31 项定向用例全过。
- **静态门禁**：`git diff --check` 清洁；`tests.test_security`（CSP、nonce、无内联事件处理器）、`tests.test_i18n`、`tests.test_design.TextSizes` 全过（111 项定向运行中仅 2 项为基线已知的 Windows `0o600` 权限失败）。
- **全量 SQLite 回归**：`python scripts/test-parallel.py -j 4`，与上游 3.6.4 基线失败名集合（`biomanager/.scratch/baseline-364-test.log`，41 个唯一失败名）对比零新增；基线失败均来自 Windows 文件锁、chmod 与沙箱阻止 `reg.exe`/`wsl.exe`。

## 未在本机执行的检查

当前 Windows 环境无本地 PostgreSQL 服务，Docker 守护进程也未运行，故 PostgreSQL 实库回归、多 gunicorn worker 并发写入与 PostgreSQL 升级检查无法在此处执行；在 CI 或实验室服务器上按下列命令复核：

- `BIOMANAGER_TEST_DATABASE_URL=postgresql://... python scripts/test-parallel.py -j 4`（CI `.github/workflows/tests.yml` 的 postgres 矩阵）
- `python scripts/upgrade-check.py --postgres postgresql://...`（CI `.github/workflows/upgrade-check.yml`）
- `gunicorn.conf.py` 在 PostgreSQL 下默认 `workers=3`、`threads=4`，由实验室服务器承载多用户并发写入。

## 许可、术语与架构文档

- 版权与再分发结论：[formlab-licence-review.md](formlab-licence-review.md)（未搬运 formlab 源码，无第三方版权头需要保留；MITNC-1.0 无冲突）。
- 架构决策：[adr/0016-formlab-domains-as-separate-modules.md](adr/0016-formlab-domains-as-separate-modules.md)。
- 术语边界：`GLOSSARY.md` 的 `FormLab (the fl_ domain)` 节固定 `fl_` 域词，与 BioManager 既有 Cage、Purpose、Breeder、Lot、Sample、Project、View 区分。
