# 调研：能否及如何替换 formlab 的全局 `db` 对象以改用 BioManager（fl-dev）数据库

调研范围与路径约定（均为一手源码）：
- `formlab/...` = `E:\steven\Documents\zotlab\formlab\...`
- `fl-dev/...` = `E:\steven\Documents\zotlab\fl-dev\...`
- `spec.md` / `issues/NN-*.md` = `E:\steven\Documents\zotlab\biomanager\.scratch\formlab-migration\...`
- 行号来自本次实读；未读到的内容显式说明。

---

## 1. 全局 `db` 的生命周期与所有写入口

### 1.1 声明、身份与形态
- 唯一的全局声明：`formlab/js/db.js:2869` `let db = loadDB();`。它是 classic script 顶层词法绑定（非 `window.db`）；`formlab/js/pro/index.js:12-16` 明确说明 pro 脚本「CLASSIC script … shares global scope with js/db.js, so it can read the `db` global, call saveDB()」。
- 加载顺序：`formlab/index.html:912` `<script src="/js/db.js?...">` 是主业务脚本之一；`formlab/index.html:1054` 加载 `js/init.js`；`formlab/index.html:207-216` 在 `fv_tier=pro` 时用 `document.write` 在 `db.js` **之前**注入 `js/pro/index.js`。
- 默认结构：`formlab/js/db.js:1080-1132` `defaultDB()` 返回单一工作区对象（25 个顶层键：`projects/ingredients/formulations/batches/samples/testResults/templates/parameters/equipment/stockMovements/lots/suppliers/clients/attachments/savedCompares/doeDesigns/assembler/colConfig/customUnits/lotStrategy/defaultShelfLifeMonths/uidHighWater/uidRetiredChildren/entitlement` 等）；附加数组在 `formlab/js/db.js:1168-1169` 与 `1228-1235` 补齐（`trash/auditLog/formulaVersions/notebookEntries/procedureTemplates/instrumentImportTemplates`）。
- 存储键选择：`formlab/js/db.js:31` `DB_KEY='formlab_db'`、`:54` `DB_KEY_CLOUD='formlab_db_cloud'`、`:55` `DB_KEY_LOCAL`（已退役）；`:45-53` 决定 `_flLocalAtBoot`，`:67-69` 从 `fv_tier=pro` cookie 决定 `_flCloudAtBoot`，`:70-80` `activeDbKey()` 在所有 `loadDB`/`saveDB`/`dbReady`/restore 路径上统一选键。

### 1.2 整体赋值 / 原地替换（身份保持 vs 身份丢弃）
| 位置 | 行为 | 是否更换对象身份 |
|---|---|---|
| `formlab/js/db.js:2869` | `let db = loadDB()` 初始赋值 | 初次绑定 |
| `formlab/js/db.js:1157-1186` `applyDataset(next)` | `:1162` `db = next || {}`；`:1164` `flScrubDbIds(db)`；`:1166-1171` 用 `defaultDB()` 补键并保留 `entitlement`/`customUnits`；`:1177-1178` 清理 favorites/recents；`:1182-1184` 触发 `window.__pro.onBulkReplace()` | **是**（换引用） |
| `formlab/js/db.js:2239-2260` `_flTabReloadDb()` | `:2249-2250` 读 localStorage+IDB；`:2252` `_normalizeDb`；`:2255` `Object.keys(db).forEach(k => delete db[k])`；`:2256` `Object.assign(db, parsed)`；`:2257-2258` 保留 `trash` 与 `structureImg` | 否（原地删键再赋值） |
| `formlab/js/db.js:2764-2779` `dbReady()` | `:2767` `_dbIdbGet(key)`；`:2769` 比较时间戳；`:2771-2772` `Object.keys(db).forEach(delete); Object.assign(db, _normalizeDb(parsed))` | 否（原地） |
| `formlab/js/report-engine.js:312-316` `_reportWithDb(view, fn)` | `:314` `const keep = db; db = view;`；`:315` `finally { db = keep; }` —— **同步临时切换全局 `db` 以生成受限视图报表** | 是（临时换引用） |
| `formlab/js/pro/index.js:10985-11008` `_doSwitchWorkspace()` | `:10986` 逐实体 `db[spec.dbKey] = got.snap[spec.dbKey] || []`；`:10990-10991` `db.auditLog=[]; db.trash=[]`；`:10998` `saveDB()` | 否（原地换内容） |
| `formlab/js/pro/index.js:5796-5797` `_pullOnce()` | `MERGE.mergeRecords(db[spec.dbKey] || [], rows, ...)` 后 `db[spec.dbKey] = out.merged`；`:5811` `saveDB()` | 否（原地按实体数组赋值） |
| `formlab/js/pro/index.js:5409-5418` `_forgetPurgedElsewhere()` | 按 id 过滤 `db[spec.dbKey]` 与 `db.trash`；`:5421` `saveDB()` | 否 |

全局 `db` 在本仓库 classic 脚本中**除上述位置外无其他赋值**；`formlab/js/attachments.js:89`、`formlab/js/db-hosts.js:76`、`formlab/js/gemini.js:992`、`formlab/js/db.js:1202,1531,1592` 的 `const/var db` 都是函数/块作用域局部变量，与主 `db` 无关。

### 1.3 `loadDB` / `_normalizeDb` / `defaultDB` / `saveDB` / `dbReady` 的调用点
- `defaultDB()`：定义 `formlab/js/db.js:1080`；调用 `formlab/js/db.js:1165`（`applyDataset`）、`:1191`、`:1193`（`loadDB`）、`:1203`（`_normalizeDb`）、`:5896`（`_importShapeProblem`）。
- `_normalizeDb(parsed)`：定义 `formlab/js/db.js:1200`，内联向前兼容迁移（`:1205` `flScrubDbIds`、`:1207-1235` 字段回填，`:1396` 末尾异常兜底 `return defaultDB()`）；调用 `formlab/js/db.js:1192`（`loadDB`）、`:2252`（`_flTabReloadDb`）、`:2772`（`dbReady`）。
- `loadDB()`：定义 `formlab/js/db.js:1188-1194`，唯一实际调用 `formlab/js/db.js:2869`；另有 `formlab/js/pro/index.js:2939` 调用 `loadDB()` 但丢弃返回值（注释 `formlab/js/pro/index.js:905` 说明它曾导致缓存未写回）。
- `saveDB()`：定义 `formlab/js/db.js:2478-2598`；在 `js/` 下 **239 处 `saveDB()` 调用、分布在 36 个文件**（含注释与声明之外的调用）。路径：`:2479` `_saveHold` 延迟；`:2483` 仅编辑 tab 写；`:2491` `flPassInvalidate()`；`:2494` Tour 只读短路；`:2498` stale tab 拒绝；`:2520` `serializeDb()`（`:2794-2798` 剥离 `structureImg`，Pro Cloud 剥离 `trash`）；`:2532` **先写 IndexedDB**（`_dbIdbPut`，fire-and-forget，`:2530-2531` 注释「callers do not await saveDB() and never have」）；`:2546` Tour 仅 IDB；`:2558` localStorage boot cache；`:2561` 写时间戳 `<key>__at`；`:2565` `_markOwnWrite()`；`:2572` `_refreshNavCounts()`；`:2573-2597` quota 退避（`STORAGE_RETRY_MS=60s`，`:2787`）与 `flFreeBootCache()`。
- `flHoldSaves(fn)`：`formlab/js/db.js:2468-2476` 批量写只落一次 `saveDB()`；`_dbAdoptHeld` / `_dbAdoptRelease` 在 `formlab/js/db.js:2750-2763` 启动期持锁 10 s 上限。
- `dbReady()`：定义 `formlab/js/db.js:2764`；由 `flDbReadyOnce()`（`formlab/js/db.js:2736-2739`，共享 `_dbReadyP`）调用，触发点：`formlab/js/db.js:2761`（`setTimeout(...,0)`）、`formlab/js/init.js:119`、`formlab/js/pro/index.js:3216`。`js/db.js:2728` 注释明确「Awaited once at boot, before anything reads `db`」。
- `applyDataset()`：定义 `formlab/js/db.js:1157`；调用点 `formlab/js/db.js:211`（restore point）、`:5982`（JSON import）、`formlab/js/init.js:95`（`?industry=` demo）、`formlab/js/tour.js:80`、`formlab/js/tour-steps.js:182,268`、`formlab/js/backups.js:241,447`、`formlab/js/views/data.js:2552,3753,3862,3967`、`formlab/js/views/dataDemo.js:622`、`formlab/js/views/dataShowcase.js:2188`、`formlab/js/views/data-stress.js:983`。
- CRUD 惯例：`formlab/js/db.js:2905-2915`（`createProject` 示例：`db.projects.push(p)` → `_audit` → `saveDB(); _proHook(...)`）；统一封装 `_persistAndSync` 在 `formlab/js/db.js:2840-2847`；`migrateUids()` 在 `formlab/js/db.js:2888-2901`，由 `formlab/js/init.js:127` 调用。

---

## 2. 同步性约束

- `db` 在脚本加载时即被同步读取完毕：`formlab/js/db.js:2610-2613` 原文解释「`let db = loadDB()` runs at script scope, long before any promise could settle, and hundreds of call sites assume `db` is there」；localStorage 保留的唯一理由正是「the only store readable synchronously」（同处）。
- `js/` 下 `db.<field>` 直接属性访问共 **3868 处**（`formlab/` 88 个 `js/*.js` 文件统计），集中在 `formlab/js/db.js`(508)、`formlab/js/views/formulations.js`(232)、`formlab/js/views/testing.js`(180)、`formlab/js/views/batches.js`(177)、`formlab/js/pro/index.js`(142)、`formlab/js/views/assembler.js`(140)、`formlab/js/gemini.js`(127) 等。
- 具体同步读取形态：`db.ingredients.find(...)` / `db.formulations.find(...)` 出现在计算与渲染核心，例如 `formlab/js/cost.js:1382,1410,1551,1760-1763,2450-2451,3209,3244`、`formlab/js/nesting.js:54,84,107,117,257,335,368`、`formlab/js/properties.js:140,188,216`、`formlab/js/documents.js:93,115,140,404,438,462`、`formlab/js/db.js:4168` `getFormulation`、`formlab/js/utils.js:666,679,700`。这些都是同步函数返回对象/数组，无法改为 `await`。
- 同步渲染入口：`formlab/js/router.js:412` `function navigate(view, params, ...)`（无 `async`）；`formlab/js/init.js:206-207` 在 DOMContentLoaded 回调中同步 `navigate(...)`；`formlab/js/report-engine.js:311-316` 的 `_reportWithDb` 依赖同步 `try/finally` 临时替换 `db`。
- 同步写入契约：`formlab/js/db.js:2478` `saveDB()` 是同步函数，239 处调用均不 await（`formlab/js/db.js:2530-2531` 证实）。`formlab/js/db.js:2840-2847` `_persistAndSync` 同步写 `rec.updatedAt`、`saveDB()`、`_proHook()` 后 `return true`。

**判断**：必须保持同步的路径不是少数几处，而是整个视图渲染、配方/成本/嵌套计算、报表和 CRUD 层（3868 处 `db.*`）。因此**在浏览器侧，远端数据源只能以「启动期异步拉全量快照 → 原地填充全局 `db` → 后续变更同步改内存并异步推送」的形态接入**。异步按字段读取（getter 里 fetch）或把 `db` 整个变成 Promise 都会破坏 `db.ingredients.find(...)`、`Object.keys(db)`、`JSON.stringify(db)`（`formlab/js/db.js:2796`）与 `try/finally` 临时替换。注意：这一形态并不保证「唯一可行」——另一条路是彻底不在 formlab 侧替换 `db`（见 §6(c)）。但**只要保留 formlab 的 JS 业务代码，预加载快照 + 写回推送就是唯一可行形态**，且 `formlab/js/pro/index.js:19` 已声明 Pro 的模型就是「It only REACTS to mutations — IndexedDB/localStorage stays the source of truth」，`:5796-5797,5811` 的 pull 正是原地合并 `db[spec.dbKey]` 再 `saveDB()`。

---

## 3. 所有挂钩点（hooks）与绕过路径

### 3.1 `_proHook` 机制
- 定义：`formlab/js/db.js:759-772`。`:760` stale tab 拒绝；`:762-763` 调 `window.__pro.onMutation(entity, action, data)`；`:769` 若 Pro 未注入则缓存到 `window._proHookPending`；`formlab/js/pro/index.js:3328-3333` 在会话/角色确定后排空该缓冲。
- 契约注释：`formlab/js/db.js:720-757`（「Core code never reads fv_tier… only calls `window.__pro?.xxx?.()`」）；`formlab/js/db.js:2905-2909` 说明每个 CRUD 在 `saveDB()` 后紧跟一个 `_proHook()`。
- 规模：`js/` 下 110 处 `_proHook(` 调用、17 个文件；`formlab/scripts/check-sync-hooks.sh:3-23,29-37,56-78` 是发布门禁，专门捕捉「`saveDB()` 无配对同步 hook」的函数，并用 `ALLOW_FILES_REGEX`（`:29`）与 `// sync-exempt:` 注释（`:19-21`）豁免设备本地写入。
- `window.__pro` 实现：`formlab/js/pro/index.js:1745` 起的对象字面量，至少 **80+ 个方法**；`onMutation` 在 `:1751-1779`，按 `isLocalMode()`、`:1757` `_isEditorTab()`、`:1760` `_isViewer()`、`:1765` `_diverged` 过滤后 `enqueue(_op)`（`:1735-1740`）并 `scheduleFlush()`（`:1778`）。实体映射见 `formlab/js/pro/entities.js:17-87`（19 类实体：`entity`、`table`、`dbKey`、`promoted`），`toRow` 在 `formlab/js/pro/entities.js:95-115`（剥离 `structureImg`/`dataUrl`，`:100-106`）；合并逻辑 `formlab/js/pro/merge.js`。
- `js/pro/index.js` 实际调用的 `rpc()` 名称达 **86 个唯一值**（远超背景所述 15 个），包括 `sync_changes`、`sync_digest`、`fl_review`、`fl_issue_package`、`fl_lot_release`、`fl_save_workspace_settings` 等；并含 `SB.auth.getSession()`（`formlab/js/pro/index.js:2654,3617,10970`）与 6 个 Storage 桶。

### 3.2 非 `_proHook` 的旁路挂钩（替换数据源必须逐一处理）
| 挂钩 | 调用点（core） | Pro 实现（pro/index.js） | 性质 |
|---|---|---|---|
| `onBulkReplace` | `formlab/js/db.js:1182-1184`（`applyDataset`） | `:1850-1866`：标记 diverged，Owner 延迟 `_autoPublishBulk()`（`:1860`） | **绕过 `_proHook` 的整库发布** |
| `wouldPublishBulkReplace` / `bulkReplaceHitsCloud` | `formlab/js/db.js:243-249`；`formlab/js/db.js:5965` import 确认 | `:1878-1881` | 破坏性动作确认 |
| `onSettingsChanged` | `formlab/js/db.js:4811-4812`；`formlab/js/cost.js:643,665`（customUnits）；`formlab/js/inventory.js:3035-3036` | `:1793` → `scheduleSettingsFlush()` → `fl_save_workspace_settings` | `workspace_settings` blob，非实体 |
| `onColConfigChanged` | `formlab/js/columns.js:218` | `:1825-1832` | 每用户列配置 blob |
| `onViewPrefsChanged` | `formlab/js/list-shell.js:206-208` | `:1819` | 每用户视图偏好 blob |
| `onSavedViewsChanged` | `formlab/js/db.js:6020` | `:1835-1842` | 每用户保存视图 blob |
| `onWorkflowSave` / `onWorkflowDelete` | `formlab/js/workflows.js:200-201` | `:1797-1813` 直写 `workflows` 表 | 独立表 |
| `onTrashedUpdate` / `hardDeleteEntity` / `purgeTrashCloud` | `formlab/js/db.js:5254` | `:2197-2201` | 回收站墓碑与硬删除 |
| `onAudit` | `formlab/js/db.js:5779` | `:2148-2173` | 审计行 |
| `onFavorite` / `onFavoritesClear` / `onRecent` / `onRecentsClear` | `formlab/js/recents-favorites.js:63,240` | `:2026-2073` | `favorites` 表 + recents |
| `onThemeBg` / `onStructureImg` | `formlab/js/views/data.js`（见 §4）、`formlab/js/struct-cache.js` | `:2107-2131`、`:2087-2105` | Supabase Storage |
| 角色/权限/协作 RPC | `formlab/js/review.js:33,39,469,530`；`formlab/js/inventory.js:2620,2812`；`formlab/js/db.js:3443` | `:2218-2323`、`:2363-2550`（`releaseLot`、`review` 等） | **前端业务权限依赖 Pro 后端** |
| `onBecameEditor` / `onSignout` / `onAuthError` / `getCurrentUser` / `syncStatus` | `formlab/js/db.js:2066,782,958,774,778` | `:1748-1750`、`:1882-1905`、`:2590` | 会话生命周期 |

### 3.3 明确绕过 `_proHook` 的路径
- **bulk replace / import / wipe / restore**：`formlab/js/db.js:211-216`、`5982-6006`、`formlab/js/init.js:95-99`、`formlab/js/backups.js:238-241,444-447`、`formlab/js/views/data.js:2552,3753,3862,3967`、`formlab/js/views/dataDemo.js:622`、`formlab/js/views/dataShowcase.js:2188`、`formlab/js/views/data-stress.js:983` 均走 `applyDataset()` + `saveDB()`，注释直接写 `// sync-exempt`（如 `formlab/js/db.js:212-215`、`:5913`、`:6003-6005`）。
- **Pro pull / 工作区切换**：`formlab/js/pro/index.js:5796-5797,5811`、`:10985-10998` 直接写 `db[...]` + `saveDB()`，无 `_proHook`。
- **seed / demo**：`formlab/js/init.js:126` 调 `loadSeedIfFirstRun()`，但 `formlab/js/db.js:2884-2886` 恒返回 `false`（首启不播种）。`formlab/js/tour.js:80`、`formlab/js/tour-steps.js:182,268` 在 Tour 命名空间内 `applyDataset`。
- **豁免文件**：`formlab/scripts/check-sync-hooks.sh:29` 将 `js/columns.js`、`js/notebook.js`、`js/recents-favorites.js`、`js/views/assembler*.js`、`js/views/data*.js`、`js/attachments.js`、`js/pro/` 等整文件排除在 hook 检查外；另有 `sync-exempt` 注释（`:19-21`）。

**替换数据源时如何处理**：若走注入式快照（§6a），`_proHook` 与全部旁路 hook 必须**整体停用或重定向**到 BioManager 写接口，尤其是 `onBulkReplace`（否则整库导入会绕过写回）、`onSettingsChanged`/`onColConfigChanged`/`onViewPrefsChanged`/`onSavedViewsChanged`（否则工作区设置留在浏览器）、`onFavorite`/`onRecent`/`onAudit`/`onTrashedUpdate`（否则审计与收藏分裂），以及 `review`/`releaseLot`/`projectStaff` 等**服务端鉴权 RPC**（否则角色与审批失效）。若完全不加载 `js/pro/index.js`（`formlab/index.html:207-216`），则 core 中对 `window.__pro` 的 80+ 调用全部退化 no-op（按 `formlab/js/db.js:729-737` 的设计），必须补一个 BioManager 版 `window.__pro` shim 或改造这些调用点。

---

## 4. 写回途径完整清单（`saveDB()` 之外）

### 4.1 `localStorage`
`js/`（排除 vendor）共 **214 处 `localStorage.setItem(`、分布在 67 个文件**。除 `formlab/js/db.js:2558`（主 blob）与 `:2561`（`__at` 时间戳）外，需注意的「业务/半业务」直写：
- 主库/缓存管理：`formlab/js/db.js:50-51`（`formlab_pro_local_mode`）、`:141-143`（旧 restore slot 迁移）、`:803`（侧栏折叠）、`:1070`（列宽 `STORAGE_KEY`）、`:2021`（tab 租约）、`:2309`（`formlab_db_writer`）、`:2667,2699,2720`（删除 cloud 缓存）、`:2706`（配额探针）、`:5726`（`formlab_actor`）、`:5879`（`formlab_last_export`）。
- 收藏与最近：`formlab/js/recents-favorites.js:60,85,140,220,295,302-303`。
- 自定义单位与成本偏好：`formlab/js/cost.js:1072`（FX 缓存）、`:1127,1137`（显示币种）、`:1184`（成本单位）、`:2620,2630`（称量单位）。
- 备份提醒与快照状态：`formlab/js/backup.js:138,144,149,157,164,195,202,241`（+6 处）；`formlab/js/backups.js:464,482`（`formlab_cloud_backup_check`、`BK_AUTO_KEY`）。
- UI/视图/筛选偏好：`formlab/js/views/data.js:429,433,756,923,950,1306,1651,2602`；`formlab/js/list-shell.js:197,199,208,278,1057`；`formlab/js/init.js:31,64`；`formlab/js/utils.js:332,1854,1857,1959,5051,5068,5095`；`formlab/js/router.js:79`（最后视图）；`formlab/js/report-engine.js:473,481,485,490`；`formlab/js/views/batches.js:59,2751,2966`；`formlab/js/views/dashboard.js:292,1028,1830,1860,1920`；`formlab/js/views/documents-library.js:522,532,625`；`formlab/js/views/assembler-doegen.js:1554,1576,1625`；`formlab/js/views/formulations.js`、`js/views/testing.js`、`js/views/templates.js`、`js/views/projects.js`、`js/onboarding.js`、`js/gemini.js`、`js/analytics.js`、`js/supabase.js:134,216,221,240,241,245` 等。
- Pro 会话/队列键：`formlab/js/pro/index.js` 中 69 处 `localStorage.setItem`（如 `:1829`、`:1839`、`:5401`、`:5420`、`:10969`、`:11004-11005`）；`formlab/js/pro/index.js:48-56` 定义 `QUEUE_KEY`、`OFFLINE_RESUME_KEY`、`SELECTED_WS_KEY`、`LOCAL_MODE_KEY` 等。

### 4.2 IndexedDB（7 个文件，14 处 `indexedDB.` 调用，6 个业务 DB）
| DB | 内容 | 来源 |
|---|---|---|
| `formlab-store` / store `db` | 主工作区持久副本（`saveDB()` 无条件写） | `formlab/js/db.js:2620-2658`, `:2532` |
| `formlab-restore` / store `slot` | 单槽恢复点（破坏性操作前全量 blob） | `formlab/js/db.js:91-93`, `:104-135`, `:162-179` |
| `formlab-backups` / store `snapshots` | 滚动备份快照 | `formlab/js/backups.js:24-27`, `:52` |
| `formlab_attachments` | 记录附件二进制（`blobRef.idbKey`） | `formlab/js/attachments.js:56-57`, `:87`, `:163`, `:354-358` |
| `formlab_doc_blobs` / store `blobs` | SDS/CoA 等文档 blob，按 SHA-256 去重 | `formlab/js/doc-blobs.js:37-40`, `:97`, `:186` |
| `formlab_struct_imgs` / store `covers` | 结构式封面 PNG 缓存 | `formlab/js/struct-cache.js:18-25` |
| `formlab_theme` / store `bg` | 工作区背景图 Blob（≤4 MB） | `formlab/js/views/data.js:780-804` |

Tour 隔离名单也枚举了上述 DB：`formlab/js/tour.js:32` `TOUR_IDB_NAMES`（另含 `formlab_theme`）。

### 4.3 Supabase Storage（6 个桶，均不经 `db`）
- `formlab-docs`：`formlab/js/doc-blobs.js:40`（upload `:186`、download `:236`、copy `:245`、remove `:251`）；删除连带 `formlab/js/db.js:5480`。
- `formlab-structures`：`formlab/js/pro/index.js:4319`, `:2094`（`onStructureImg`），读取 `:4337,4355`。
- `formlab-theme`：`formlab/js/pro/index.js:4323`, `:2117,2123,2136`（`onThemeBg`/`fetchThemeBg`）。
- `formlab-backups`：`formlab/js/pro/index.js:6956`, `:6993,7002,7023,7028,7035`。
- `formlab-avatars`：`formlab/js/pro/index.js:12309,12313,12336,12338,12343,12426`。
- 附件直读：`formlab/js/attachments.js:268,272,425-427` 通过 `docBlobDownload`/`docBlobRemoteRemove` 走同一文档桶。
- Cloud SQL 写入：`formlab/js/pro/index.js` 直接 `SB.from(...).upsert/select/update/delete` + 86 个 `rpc()`；`formlab/js/supabase.js:24,108` 创建客户端；主机选择 `formlab/js/db-hosts.js:76` + `formlab/js/supabase.js:26-34`。

### 4.4 可本地化的非业务偏好
`formlab/js/i18n/fl-i18n.js:120,151,749`（语言）、`formlab/js/utils.js:5068`（明暗模式）、`formlab/js/analytics.js:79,106`（同意/地区）、`formlab/js/onboarding.js:42,84,103,112,207,346,348`（引导）等与业务数据无关，可保留在 BioManager 自有偏好机制或浏览器本地，但 `spec.md:107` 已明确「折叠状态走 BioManager 既有偏好机制而非业务数据写 localStorage」。

---

## 5. 启动序列与注入点

1. `<head>` 最前：`formlab/index.html:11-17` 依次加载 `fl-config.js`、i18n、`db-hosts.js`、`tour-wall.js`；`formlab/index.html:52-224` 内联 tier bootstrap 读 `fv_tier` cookie（`:92-93`）、`fv_has_session`/`fv_remember`（`:183-186`），在 `fv_tier=pro` 时 `document.write` 注入 `js/pro/index.js`（`:207-216`）；`formlab/js/pro/index.js:46` **同步**置 `window._fvSplashHold = true`。
2. `formlab/index.html:912` 加载 `js/db.js` → `formlab/js/db.js:2869` 同步 `let db = loadDB()`（从 localStorage 启动缓存）→ `:2874` `initRestorePoint()` 异步读 restore 元数据 → `:2758-2763` 在 `setTimeout(...,0)` 启动 `flDbReadyOnce()` 并置 `_saveHold++`（10 s 兜底释放）。
3. 其余 150+ 个 `<script src=...>` 顺序加载（`formlab/index.html:912-1056`，共 162 个 `<script>` 标签 = 157 个 `script src=` + 5 个内联脚本块）。
4. `DOMContentLoaded`：`formlab/js/init.js:113` 回调开始 → `:119` `await flDbReadyOnce()`（**首个可安全 await 的快照注入点**）→ `:123-145` 恢复背景、Tour 播种、`:126` `await loadSeedIfFirstRun()`、`:127` `migrateUids()`（会 `saveDB()`）、`:129-145` 单位/最近/收藏/封面/附件清理 → `:188` `setupCollapsibleNavSections()` → `:199` `_loadIndustryDemoFromUrl()` → `:205-208` `restoreLastView()` + **首屏 `navigate(...)`** → `:228` `hideBootSplash()`（受 `window._fvSplashHold` 阻塞直至 Pro 释放，`formlab/js/init.js:239-248`）。
5. Pro 并行启动：`formlab/js/pro/index.js:3216` 同样 `await flDbReadyOnce()`（保证两个 await 共享 `_dbReadyP`）；`:3328-3333` 排空 `_proHookPending`；`:3379`/`:3455` 等释放 splash hold；`pull()`（`:5382-5392`, `:5647-5842`）按 19 张表增量/冷启动拉取并写回 `db` + `saveDB()`。

**注入点结论**：
- 若注入式快照（§6a）：最佳位置是 `formlab/js/db.js:2764` `dbReady()`（或新增一个在 `flDbReadyOnce()` `:2736-2739` 内与之串行 await 的 `flDbFromBioManager()`），因为 `formlab/js/init.js:119` 与 `formlab/js/pro/index.js:3216` 都已 await 该 promise，且 `_saveHold` 已阻止早期保存（`formlab/js/db.js:2758-2763`）；必须在 `formlab/js/init.js:127` `migrateUids()` 与 `:206` 首屏渲染**之前**完成。同时把 `formlab/js/db.js:2869` 的 `let db = loadDB()` 改为同步 `defaultDB()` 以去掉 localStorage 依赖。
- 若 BioManager 侧提供 API（§6c）：注入点在 `formlab/index.html` 之前——由 BioManager 模板在 CSP nonce 下加载经改造的静态资源，而非在 formlab 的 bootstrap 里打补丁。

---

## 6. 方案对比与工作量判断

### (a) 注入式快照：`db` 仍是内存对象，启动拉 BioManager 全量快照，每次变更后推送
- **必改核心文件**：`formlab/js/db.js`（`:1188 loadDB`、`:2478 saveDB`、`:2764 dbReady`、`:1157 applyDataset`、`:162-224` restore point、`:2239 _flTabReloadDb`）≈1 个核心文件 + `formlab/index.html`（去 tier bootstrap / `_fvSplashHold`）+ 新建 BioManager 侧快照/变更 API ≈2–3 个后端文件。表面文件数最少。
- **隐藏必改面**：必须停用/重写 `formlab/js/pro/index.js`（945 KB、14347 行、86 个 `rpc()`、6 个 Storage 桶、80+ `__pro` 方法，`formlab/js/pro/index.js:1745-2619`），或用 shim 替代；必须处理 §4 的 214 处 localStorage、6 个 IndexedDB DB、5 个 Supabase Storage 桶（附件/文档/背景/封面/备份）；必须替换 `formlab/js/attachments.js`、`js/doc-blobs.js`、`js/backups.js`、`js/backup.js`、`js/recents-favorites.js`、`js/cost.js`、`js/views/data.js` 等持久化分支；改动波及 **≥70 个 JS 文件**。
- **核心难点**：
  1. `saveDB()` 同步且不 await（`formlab/js/db.js:2478`, `:2530-2531`），推送只能 fire-and-forget；全量 blob（`:2520 serializeDb()`）无事务/版本号/冲突检测，多用户并发下后写覆盖先写，与 BioManager 统一会话/审计（spec.md:72, `:76`）冲突。
  2. `applyDataset()` 换引用（`formlab/js/db.js:1162`）与 `_reportWithDb()` 临时换引用（`formlab/js/report-engine.js:314-315`）要求注入层跟踪身份，不能只绑定初始对象。
  3. Pro 的角色、审批、签名、客户墙、包签发由服务端 RPC 裁定（`formlab/js/review.js:33,469`；`formlab/js/pro/index.js:2218-2323,2376-2479`），不在 `db` JSON 内；只换 `db` 数据源无法继承这些语义。
- **障碍**：CSP（`fl-dev/app/security.py:430,441,447`）、全局命名空间、鉴权三者都未解决。

### (b) 用 Proxy/拦截器替换 `db` 的读写
- **必改文件数**：≥(a)；必须在 `formlab/js/db.js:2869` 换成 Proxy（`let db` 是词法绑定，外部脚本无法重绑定），并改造 `applyDataset`、`dbReady`、`_flTabReloadDb`、`_reportWithDb` 以及所有绕过 Proxy 的整键替换（`formlab/js/db.js:2255-2256,2771-2772`；`formlab/js/pro/index.js:5797,10986`）。
- **核心难点**：Proxy 只拦 `db` 自身属性；`db.ingredients.push(...)`、`db.ingredients[i] = ...` 作用在返回的裸数组/对象上，必须深度 Proxy 递归包装每个数组元素（3868 处 `db.*`、`formlab/js/db.js:2796` `JSON.stringify(db)` 会触发全量 trap 风暴）；`Object.keys(db).forEach(delete)` + `Object.assign(db, ...)` 与原地数组赋值（`:2255-2256`, `:2771-2772`, `formlab/js/pro/index.js:10986`）会绕过或重入；依然无法把同步 `find()` 变成异步网络读，写回仍只能异步 fire-and-forget。
- **结论**：比 (a) 更复杂、风险更高，却不解决任何根本约束（同步读、异步写、旁路持久化、鉴权、CSP），**不建议**。

### (c) 不从 formlab 侧替换：BioManager 侧提供所需 API / 原生模块
- **(c1) BioManager 实现 formlab 兼容 JSON API + 保留 formlab SPA**：仍需把 `formlab/index.html` 的 162 个全局脚本、64 处内联 `onclick`（`formlab/index.html` 统计）、`fv_tier` cookie 鉴权（`formlab/index.html:92`；`formlab/js/db.js:67-69`）、`document.write`（`:216`）、214 处 localStorage 写入改掉，否则无法通过 `fl-dev/app/security.py:430,441` 的 `script-src 'self' 'nonce-...'` / `connect-src 'self'`，也无法接入 BioManager 会话；等于 (a) + 重写后端契约，劣于 (c2)。
- **(c2) 按业务域在 BioManager 内建原生模块（spec 已决策）**：`spec.md:71-76` 明确「按业务域拆分为多个独立原生 `modules/fl*` 模块… 持久层：formlab 单 JSON 文档读写全部改写为 SQLAlchemy ORM + Flask API 层；禁止前端持久化到 localStorage；附件落本地 `DATA_DIR`，不做双写或双向同步」；「拆分 162 个顺序加载脚本的全局耦合，接入 BioManager 静态资源、Tailwind/CSP、i18n 规范；不引入 Supabase SDK、Cloudflare 或 `eval`」。`fl-dev` 已有实现基线：`fl-dev/modules/registry.py:3-18`（`BIOMANAGER_MODULES` 开关）、`fl-dev/modules/fl/fl_routes.py:25`（`/fl` 蓝图）、`:125,226,...`（`@login_required`）、`fl-dev/migrations/versions/fl_0001_fl_core.py:11-29`（`down_revision="0065_box_also_holds"`，10 张 `fl_*` 表）、`fl_0002..fl_0005`。历史数据走一次性离线导入器（`spec.md:74,95`；`issues/12-one-time-importer.md:3,9-16`），不追求双写。
- **文件数**：需新建/改写 4 个业务域模块及其模板、迁移链、API、导入器和测试（按 `spec.md:78` 四阶段 14 issues 交付），但**不需要修改 formlab 的 88 个 JS 文件**，也不需要保留 86 个 Supabase RPC 或 6 个 Storage 桶。

### CSP / 命名空间 / 鉴权障碍（三方案共同绕不开）
- **CSP**：`fl-dev/app/security.py:429-441` 默认强制 `script-src 'self' 'nonce-...'`（`:430`、`:441`）、`connect-src 'self'`（`:447`）、`default-src 'self'`（`:440`），由 `:500-513` `add_security_headers` 注入所有 `text/html`。formlab 的 `formlab/index.html` 有 5 个内联 `<script>` + `onclick=` 内联事件（64 处）+ `document.write`（`:216`）+ `eval`-类公式执行（`formlab/js/safe-expr.js`），均被 CSP 拒绝或需放宽策略；`fl-dev/app/security.py:431-434` 仅允许单视图通过 `g.csp_script_extra` 局部放行 `unsafe-eval`，不放行内联脚本/onclick。
- **命名空间**：formlab 靠顺序加载 157 个外部 classic script 共享全局（`formlab/index.html:912-1056`；`formlab/js/pro/index.js:12-16`；`formlab/js/db.js:2869` 顶层 `db`），`formlab/test/global-function-names.test.js` 就是全局函数名的回归测试；BioManager 的模块静态资源与模板须避免污染全局（`spec.md:52,75`）。
- **鉴权**：formlab 用 `fv_tier=free|pro` JS 可读 cookie（`formlab/index.html:92-154`）+ Supabase `fv_refresh` HttpOnly cookie + `SB.auth.getSession()`（`formlab/js/supabase.js:1-9,108`；`formlab/js/pro/index.js:3617`）；BioManager 用统一 Flask 会话与 `@login_required`（`fl-dev/app/web.py:27-35`），`SESSION_COOKIE_SAMESITE="Lax"`（`fl-dev/app/security.py:316-317`），`g.user` 与角色。注意：`fl-dev/app/` 内**没有 CSRF token 中间件或校验**（全目录 `grep -rni csrf` 仅命中 `fl-dev/app/static/form-memory.js:28` 跳过名为 csrf 的字段），这与 `spec.md:76` 所说的「沿用现有 CSRF 约定」需要实现阶段澄清；不能假设已有 CSRF 防护。

**推荐**：选 **(c2)**（spec.md:71-76 已决策的原生模块路线），一次性导入承接历史（`issues/12-one-time-importer.md`）。若必须在短期内让旧 formlab UI 读取 BioManager 数据，只能选 **(a)** 作为只读/单用户过渡原型，并接受全量 blob 覆盖与hook 重写的代价；**(b)** 无实用价值。

---

## 7. 结论：「替换全局 `db`」是否等同于「重写整个数据层」？

**明确判断：是——在「仍运行 formlab 前端、把数据源换成 BioManager 数据库」的语义下，替换全局 `db` 等价于重写 formlab 的整个数据层与集成边界；单独替换 `db` 对象本身不可行。**

可证伪判据：若存在一个仅改 `formlab/js/db.js:2869`（或仅替换 `loadDB`/`saveDB`）的适配层，使 formlab 88 个 JS 文件 + 162 个 script 标签在 BioManager 的 CSP、会话与角色下零改动运行，且不再向 localStorage/IndexedDB/Supabase 写任何业务数据，则上述判断为假。

一手证据否定该判据：
1. 同步读取面：`formlab/js/db.js:2610-2613` 明确需要同步 `db`；3868 处 `db.*`，如 `formlab/js/cost.js:1382`、`formlab/js/nesting.js:54`、`formlab/js/router.js:412`。
2. 绕过 `saveDB()` 的持久化：214 处 `localStorage.setItem`（67 文件）、6 个 IndexedDB DB（§4.2）、5 个 Supabase Storage 桶（§4.3）、239 处同步 `saveDB()`（36 文件）。
3. 绕过 `db` 的云端语义：`formlab/js/pro/index.js` 86 个 `rpc()`、80+ `__pro` 方法、`formlab/js/pro/entities.js:17-87` 的 19 类实体表、`formlab/scripts/check-sync-hooks.sh:29-37` 承认的 `ALLOW_FILES_REGEX` 与 `sync-exempt` 旁路。
4. 非数据层的硬边界：`fl-dev/app/security.py:430,441,447` 的 CSP、`formlab/index.html:216` 的 `document.write` 与 64 处 `onclick`、`formlab/index.html:92` + `formlab/js/db.js:67-69` 的 cookie 分层鉴权、`fl-dev/app/web.py:27` 的 `@login_required`。

因此 `spec.md:74-76` 的选择（ORM + Flask API + 一次性导入 + 前端接入 BioManager CSP/会话/角色）不是过度设计，而是上述源码事实的唯一一致解。
