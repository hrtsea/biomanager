# FormLab 编译产物集成到 BioManager `frontend/` 目录可行性评估

> 评估对象：将已编译好的 FormLab 前端产物放入 `E:\steven\Documents\zotlab\biomanager\frontend\`。
> 路径口径：不带盘符的 `biomanager/...` 相对 `E:\steven\Documents\zotlab\biomanager`；`formlab/...` 相对 `E:\steven\Documents\zotlab\formlab`；`fl-dev/...` 相对 `E:\steven\Documents\zotlab\fl-dev`。
> 标注口径：**[事实]** = 源码/目录/git 直接可证；**[判断]** = 基于事实的架构判断；**[建议]** = 可执行方案。每条结论均附 `文件:行号`。

---

## 0. 结论速览（先正面回答）

**[判断] 不适合把 FormLab 已编译产物放入 `biomanager/frontend/`，也不建议以任何形式把该产物并入 BioManager。** 四条独立且各自足以否决的理由：

1. **目录性质错配 [事实]**：`biomanager/frontend/` 是纯构建源目录（源码 + `package.json` + `package-lock.json` + `vite.config.js` + 未跟踪的 `node_modules`），自己的 `dist/` 与 `node_modules/` 被忽略；所有构建产物一律输出到 `app/static/`，并随仓库提交。**[事实]** `frontend/.gitignore:1-4`、`frontend/vite.config.js:28`、`frontend/package.json:7-15`、`git ls-files frontend`。
2. **所谓「编译产物」不是可嵌入的 bundle，而是整站静态镜像且已过时 [事实]**：`formlab/dist/` 是 38 MB 的 Cloudflare Pages 部署目录（含 `index.html`/`admin`/`auth`/`pro`/`signin`/`docs-cn`/`vendor` 等），`scripts/build-dist.mjs` 只做 esbuild 空白与注释剥离，**不打包、不改写模块、不改绝对路径**、不消除 162 个顺序脚本的全局耦合；且其 `dist/index.html` 为 2026-12-22，落后于 2026-12-29 的源码。**[事实]** `formlab/scripts/build-dist.mjs:1-14,28,40-56,71-105`、`formlab/dist/index.html:1-30`、`stat formlab/dist/index.html formlab/index.html`。
2. **许可禁止 [事实]**：`formlab/LICENSE:1-6` 为专有闭源，明确禁止在未经书面许可下复制/分发「软件整体或任何部分」，`dist/LICENSE` 亦随产物携带；BioManager 为 MITNC-1.0，既有许可评审基线是「零 formlab 代码入库」。**[事实]** `formlab/LICENSE:1-6`、`formlab/dist/LICENSE:1-6`、`biomanager/LICENSE:1-3`、`fl-dev/docs/formlab-licence-review.md:8-15,29-43`。
4. **架构与既有决策冲突 [事实+判断]**：CSP、站根绝对路径 `/js/...`、localStorage/IndexedDB/Supabase 双真相源、162 个无 nonce 脚本、Biolab 会话/审计/i18n 全部不兼容；ADR 0016 已明确否决「整包搬运 formlab 前端」与「外挂/iframe 集成」。**[事实]** `biomanager/docs/adr/0016-formlab-domains-as-separate-modules.md:16,24-25`、`biomanager/app/security.py:429-455`。

---

## 1. `biomanager/frontend/` 目录性质盘点（事实）

### 1.1 目录里到底有什么

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 源码 | `src/` 下 44 个跟踪文件：`main.js`、`blocks/*.js`（16 个）、`extensions/*.js`（8 个）、`toolbar.js`、`collab.js`、`styles.css`、`blocks.css`、`tailwind.css` 等 | `git ls-files frontend/src`、`frontend/src/main.js:1` |
| 构建配置/脚本 | `package.json`（`scripts` 7 项）、`package-lock.json`（187 KB）、`vite.config.js`（47 行） | `frontend/package.json:1-53`、`frontend/vite.config.js:1-47` |
| `node_modules` | 本机存在，被 `frontend/.gitignore:1` 与根 `.gitignore:18` 双重忽略，未跟踪 | `frontend/.gitignore:1`、`.gitignore:17-18`、`git ls-files frontend` |
| `frontend/dist/` | 不存在；被 `frontend/.gitignore:2` 与根 `.gitignore:14` 忽略 | `frontend/.gitignore:2`、`.gitignore:12-15` |
| 源码目录内是否混入产物 | **否**：`frontend/` 下无任何 `.min.js`、bundle 或编译 CSS | `git ls-files frontend`、`frontend/.gitignore:1-4` |

### 1.2 `frontend/package.json` 的产物去向与 `cp` 步骤

`build` 串起 5 步：**`build:fonts` → `build:css` → `build:notebook` → `build:vendor` → `build:calendar`**（`frontend/package.json:7`）。全部写到 `../app/static/`，不留在 `frontend/`：

| 脚本 | 实际动作 | 产物路径 | 性质 | 证据 |
| --- | --- | --- | --- | --- |
| `build:fonts` | `rm -rf ../app/static/fonts` 后从 `@fontsource-variable/{inter,jetbrains-mono,geist,geist-mono}` 复制 24 个 `.woff2` + 3 个 `LICENSE` 为 `*-OFL.txt` | `app/static/fonts/` | **纯 `cp` 第三方预编译字体** | `frontend/package.json:15`、`app/static/fonts/Inter-OFL.txt:1` |
| `build:css` | `tailwindcss -i src/tailwind.css -o ../app/static/tailwind.css --minify` | `app/static/tailwind.css` | Tailwind v4 CLI 真编译 | `frontend/package.json:12`、`docs/DEVELOPMENT.md:1253-1268` |
| `build:notebook` | `BUILD_TARGET=notebook vite build`；Vite `lib` 模式输出 IIFE `notebook-app.js` + `notebook-app.css` | `app/static/notebook-build/` | Vite 真编译（TipTap/Yjs/KaTeX 等） | `frontend/package.json:8`、`frontend/vite.config.js:28,32-45` |
| `build:vendor` | `rm -rf ../app/static/notebook-build/vendor` 后 `cp` `mermaid.min.js`、`katex.min.js`、`katex.min.css`、`fonts/*.woff2` | `app/static/notebook-build/vendor/` | **纯 `cp` 第三方预编译文件** | `frontend/package.json:14`、`docs/DEVELOPMENT.md:3798-3800` |
| `build:calendar` | `cp node_modules/@toast-ui/calendar/dist/toastui-calendar.min.{js,css}` → `calendar-app.{js,css}` | `app/static/notebook-build/` | **纯 `cp` 第三方预编译文件** | `frontend/package.json:9` |

**注意（历史注释与现状不一致）[事实]**：`frontend/vite.config.js:1-9,29` 的注释仍称质粒包由 `npm run build:plasmid` 复制 `@deltablot/tg-oss-ove-umd` 的 OVE UMD 到 `notebook-build/`；但 `frontend/package.json:7-15` **已无 `build:plasmid` 脚本、依赖中也无 OVE 包**，`app/static/notebook-build/plasmid-app.js` 已在提交 `b76e29cb` 删除（`git show --stat b76e29cb`）。`emptyOutDir: false`（`frontend/vite.config.js:29`）是那段历史留下的保护设置。**[判断]** 这条注释不能作为「本仓已有外部预编译产物入库惯例」的依据；现存惯例是 `calendar-app.*` 与 `vendor/*` 的 `cp`。

### 1.3 `vite.config.js` 的 `__CHEM_ENABLED__` / `@chem` 状态与 `modules/fl` 关系

- **[事实]** `frontend/vite.config.js:19-23` 用 `define.__CHEM_ENABLED__` 读取环境变量 `BIOMANAGER_MODULES`：未设置（null）→ `true`；设置后按逗号切分包含 `chem` → `true`，否则 `false`。注释 `frontend/vite.config.js:18` 说明与后端同一开关。
- **[事实]** `frontend/vite.config.js:25` 设 `resolve.alias: { '@chem': path.resolve(__dirname, '../modules/chem/frontend') }`。目标**存在**：`modules/chem/frontend/reaction.js`、`modules/chem/frontend/reaction.check.mjs`（`git ls-files modules/chem/frontend`）。
- **[事实]** `modules/chem/` 存在且已在提交 `9107f27f` 入库（`git log --oneline -1 -- frontend` 同为 `9107f27f`）。消费点：`frontend/src/blocks/index.js:25,39` 导入 `mountReaction` 并按 `__CHEM_ENABLED__` 条件注册 `reaction` 块；`frontend/src/commands.js:128` 按同一开关挂载命令。即**构建期死代码消除 + 源码级 alias**，不是运行时加载外部产物。
- **[事实]** 后端开关在 `modules/registry.py:13-20`（`ALL_MODULES = ("chem", "fl")` 为当前工作树未提交的改动，HEAD 为 `("chem",)`），`app/app.py:58-66,75-78,674-684` 按开关注册蓝图、模板 loader 与导航。
- **[事实]** `modules/fl` 与 `modules/chem` 并列为第二开发模块，当前工作树中 `modules/fl/` **未跟踪**（`git ls-files modules/fl` 为空），包含 `registry.py`、`routes.py`、`templates/fl_ingredients.html`、`frontend/{ingredient-classes,ingredients-page,ingredients-ui}.js`、`translations/zh/fl.json`。`modules/fl/frontend/` 是模块原生 JS 目录，通过蓝图静态路由 `url_for('fl.static', filename=...)` 加载（`modules/fl/routes.py:12`、`modules/fl/templates/fl_ingredients.html:15-17`），**不经 Vite `__CHEM_ENABLED__` 那条 alias 链**（`frontend/vite.config.js` 无 `@fl` 别名）。
- **[判断]** 因此现有模块前端有两套成熟接线：①核心 notebook 块经 Vite alias + 编译期开关进入 `notebook-app.js`；②模块页面 JS 经 Blueprint `static_folder` 直接由 Flask 提供。`modules/fl/routes.py:1-4` 与 `modules/fl/frontend/ingredients-page.js:1-3` 明确「UI-only pilot，S2 换成 `fl_ingredient` ORM，No localStorage / 视图状态放 URL」，正是 BioManager 原生集成范式。

### 1.4 git 跟踪状态、`.gitignore` 与提交历史

- **[事实]** `git ls-files app/static/notebook-build` → 23 个文件全部跟踪：`calendar-app.{js,css}`、`notebook-app.{js,css}`、`vendor/mermaid.min.js`、`vendor/katex/{katex.min.js,katex.min.css,fonts/*.woff2}`。`git ls-files app/static/fonts` → 27 个文件全部跟踪；`git ls-files --error-unmatch app/static/tailwind.css` 成功。
- **[事实]** 谁生成：这四个区域**全部由 `frontend/package.json:7-15` 的 `npm run build` 生成并提交进仓库**；`Dockerfile:2` 明确「The compiled CSS/JS are committed, so no Node here」，`scripts/build-desktop.sh:11-25` 仅在缺失 `notebook-app.js` 时补跑全量构建、且总是重建 `tailwind.css`。CI `tests.yml:54` 只给 `tests/js` 装 jsdom，不跑 `frontend` 构建；`release.yml:57-60,84` 在桌面打包走 `scripts/build-desktop.sh`。
- **[事实]** `.gitignore:12-15`（`build/`、`dist/`）、`:17-18`（`node_modules/`）、`frontend/.gitignore:1-4`；根 `.gitignore` **没有**忽略 `app/static/notebook-build/`、`app/static/tailwind.css` 或 `app/static/fonts/`。即「源码忽略 dist，产物提交进 app/static」的明确分工。
- **[事实]** 最近提交历史：
  - `git log --oneline -10 -- frontend` 顶部为 `9107f27f Port chemistry domain onto 3.6.4 as a switchable module`，其后为 `d32dc385`、`59d7d478`、`15839023`、`ede81975`、`7152d4dc`、`0afd2cfe`、`571b67e6`、`5059f908`、`961140e2`；与 `git log --oneline -10 -- app/static/notebook-build` 高度重合（如 `9107f27f`、`d32dc385`、`59d7d478`），证明**源码与产物同提交更新**。
  - 当前检出分支为 `fl-ingredient-ui`，HEAD `9107f27f`（不是严格的 `master` 检出；工作树含未提交改动 `app/app.py`、`frontend/vite.config.js`、`modules/fl/`、`docs/adr/0016...` 等）。**[事实]** `git branch --show-current`、`git status --short`。

---

## 2. FormLab「已编译产物」是什么（事实）

### 2.1 产物位置与现状

- **[事实]** 在 `E:\steven\Documents\zotlab` 的 9 个 formlab 相关工作树（`formlab`、`formlab-dev`、`formlab-i18n`、`formlab-pilot`、`formlab-refactor`、`formlab-upstream`、`formlab-custom-ai`、`formlab-custom-ai-t01`、`fl-dev`）中，**只有 `formlab/dist/` 一个已生成的部署产物目录**；其余目录均无 `dist/` 或 `build/`，也没有单文件 HTML 或自研打包 JS。散落的 `*.min.js` 均为第三方库（`chart.umd.min.js`、`html2canvas.min.js`、`JsBarcode.code128.min.js`、`xlsx.full.min.js`、`marked.min.js`、`beacon.min.js`）。**[事实]** `ls -d formlab*/dist`、各目录顶层清单、`find formlab/dist -name "*.min.js"`。
- **[事实]** `formlab/dist/` 约 38 MB，含 `index.html`(60 KB)、`css/`(664 KB)、`js/`(22 MB)、`data/`(1.3 MB)、`icns-svg/`(2.8 MB)、`vendor/`(3.5 MB)、`docs-cn/`(4.9 MB)、`admin`/`auth`/`pro`/`signin`/`team`/`kiosk`/`free`/`welcome` 等子站与 `LICENSE`、`sw.js`、`manifest.webmanifest`。**是整站静态镜像，不是单个前端 bundle。** `formlab/.gitignore:33-35` 显式忽略 `/dist/` 与 `.build-tools/`，`git ls-files dist` 为空。
- **[事实]** `dist/index.html` 时间 2026-12-22 15:03，而 `formlab/index.html` 为 2026-12-29 23:43，`formlab/scripts/build-dist.mjs` 为 2026-12-24 00:44；`dist/index.html` 只有 159 个 `<script>`，而源码 `index.html` 有 162 个 —— **现有产物已过时、与源码不同步**。`stat ...`、`grep -c "<script" ...`。

### 2.2 `scripts/build-dist.mjs` 做了什么

**[事实]** 逐行证据：

- 用途：Cloudflare Pages 的构建命令，输出目录 `dist/`；`node scripts/build-dist.mjs [team|admin|kiosk]` 从仓库根或子站复制一份部署副本（`formlab/scripts/build-dist.mjs:1-7,21-25`）。
- 工具：固定 `esbuild@0.24.2`，安装到 `.build-tools`，无根 `package.json`（`formlab/scripts/build-dist.mjs:27-36`）。
- 过滤：先 `fs.rmSync(out)` 再逐项 `fs.cpSync`；`SKIP_ROOT` 排除 `.git`、`scripts`、`supabase`、`functions`、`fork`、`docs`、`test`、`tmp` 等内部目录，`isVendor` 跳过 `vendor/` 与 `*.min.{js,css}`（`formlab/scripts/build-dist.mjs:38-56,70,89-94`）；子站构建额外复制 `/js/i18n` 与 `translate-guard.js`（`:58-68`）。
- 变换：**只做 `minifyWhitespace: true` + `legalComments: 'none'`**，按 `.js/.mjs/.css/.html` 用 esbuild 去注释与空白，**不重命名、不打包、不改写 import/路径、不转换模块格式**；解析失败则原样保留并报告（`formlab/scripts/build-dist.mjs:70-72,74-105`）。
- **[判断]** 所以 `formlab/dist` 里的 JS 与源码在语义上等价（仅去注释/空白），**把「编译产物」放进来并不能绕开 FormLab 的源码级耦合，只是把同样的耦合以更难维护、不可构建的形式复制一份**。

### 2.3 产物中无法绕开的运行时耦合（事实）

- **[事实]** `formlab/dist/index.html:8` 有 `<base href="/">`；159 个 `<script>` 中 **150 个以 `/js/...` 站根绝对路径加载**（`grep -c '<script[^>]*src="/' dist/index.html` = 150），另有 4 个内联 `<script>`（未带 nonce），顶部脚本直接读写 `localStorage`、写 `document.cookie`、`location.replace("/signin/")` 并按 `fv_tier` cookie 决定加载 `/js/pro/index.js`（`formlab/dist/index.html:9-20`）。
- **[事实]** `formlab/dist/` 下 **94 个 js/html 文件引用 `localStorage`**，**32 个引用 `supabase`**，**6 个 `dist/js` 文件含 `eval(`/`new Function`**（`grep -rl` 统计）；`formlab/js/db.js:10-27` 定义 `DB_KEY='formlab_db'` 与 `DB_KEY_CLOUD='formlab_db_cloud'` 两处浏览器真相源；`formlab/js/db-hosts.js:1-20` 按**主机名**映射到 Supabase 数据库，未列主机直接 `window.FL_DB_BLOCKED`（`:5-7`）。
- **[事实]** `formlab/_headers:1-6` 的 CSP 允许 `'unsafe-inline' 'unsafe-eval'`、`https://cdn.jsdelivr.net`、`https://challenges.cloudflare.com`、`connect-src` 一批 `https://*.supabase.co`/Google/Anthropic/Groq/PubChem 等外站，且 `X-Frame-Options: SAMEORIGIN`、`frame-ancestors 'self'`；源码 `formlab/index.html` 含 **64 处 `onclick=`**（`grep -o "onclick=" index.html | wc -l`）。

### 2.4 许可判定：编译产物能否随 BioManager 分发/入库

- **[事实]** `formlab/LICENSE:1-6`：「proprietary and confidential. No license is granted to use, copy, modify, merge, publish, distribute, sublicense, or sell copies of the software, **in whole or in part**, without the prior written permission of the copyright holder.」——措辞覆盖「整体或任何部分」，**去注释/空白后的 `dist/` 同样是受版权保护的复制件**；`formlab/dist/LICENSE:1-6` 也随产物分发。
- **[事实]** `biomanager/LICENSE:1-3` 为 MITNC-1.0（`LicenseRef-MITNC-1.0`），`docs/adr/0012-mitnc-licence-and-no-claude-author.md:10-13` 要求衍生作品沿用第 2 节限制，第三方代码/字体保留自身许可。
- **[事实]** 任务提到的 `biomanager/docs/formlab-licence-review.md` **在 biomanager 中不存在**；实际许可评审文件在 `E:\steven\Documents\zotlab\fl-dev\docs\formlab-licence-review.md:1-43`（提交 `0fbecadf`）。其结论：`fl-dev` 未复制任何 formlab JS/CSS/HTML/SQL/二进制资产，**因此与 MITNC-1.0 无许可冲突**；若后续逐字粘贴 formlab 源码，须保留版权头并在对外再分发前做兼容检查（`:8-15,29-43`）。
- **[事实]** `biomanager/docs/formlab-移植调研.md:17,79` 与 `biomanager/docs/adr/0016-formlab-domains-as-separate-modules.md:18` 则记录了另一口径：「内部使用可按已有授权执行；对外再分发前须书面确认许可兼容，且搬运代码需保留原版权声明」。`fl-dev/docs/adr/0016-formlab-domains-as-separate-modules.md:8-9` 最终选择「Rather than porting formlab's browser SPA」的原生实现。
- **[判断]** 两口径共同点是：**内部使用也需有明确授权，对外分发必须书面确认**。把 `formlab/dist/` 整个提交进公开/可再分发的 `biomanager` 仓库，是「逐字复制专有软件整体」，比 ADR 0016:16 允许的「搬运业务算法/UI 组件并保留版权头」越界得多；在取得版权方书面许可之前，**不得入库，更不得随 BioManager 发布**。

### 2.5 既有 ADR 与 docs 对「移植/集成 formlab SPA」的结论

| 文档 | 结论 | 证据 |
| --- | --- | --- |
| `biomanager/docs/adr/0016-formlab-domains-as-separate-modules.md` | accepted（2026-12-29）；按业务域拆 `modules/fl*`、`<域前缀>_XXXX` 迁移链、复用 BioManager 公共底座、**禁止 `localStorage` 双真相源**；明确**否决**「整包搬运 formlab 前端与 Supabase 迁移」与「外挂/iframe 集成（无法复用认证/审计/权限）」 | `:3,14-18,24-25` |
| `biomanager/docs/formlab-移植调研.md` | 「可行，但不能整包搬运」；formlab 是 162 `<script>` 的原生 SPA + `localStorage` 单 JSON + Supabase；按四阶段以原生模块落地；「整包搬运」列入 Avoid | `:8,42-49,64-69,86,90,105-125,131` |
| `biomanager/docs/化学域移植记录.md` | 化学域先例：`modules/chem` 经 `BIOMANAGER_MODULES` 开关与 `@chem` alias 接入，核心最小追加 | `:16-24,32,36` |
| `fl-dev/docs/adr/0016-formlab-domains-as-separate-modules.md` | 已落地的最终决策：不移植浏览器 SPA，原生 `modules/fl` + `fl_XXXX` 迁移链 + 离线一次性导入器 | `:8-15,20-26,34-37` |
| `fl-dev/docs/formlab-licence-review.md` | 零 formlab 代码入库的合规基线 | `:8-15,29-43` |

---

## 3. 集成可行性逐项评估

### 3.1 合理性：已编译产物（无源码、零构建）与原生 Jinja + 原生 ES module 能否共存

**[事实]** BioManager 页面体系为 Jinja2 模板（`app/templates/base.html:26-70,399-421`）加载 `app/static/*.js`（原生 ES module/普通脚本，如 `app/static/shell.js`）、Tailwind v4 编译 CSS（`app/static/tailwind.css`）与 Vite IIFE 笔记本包（`app/static/notebook-build/notebook-app.js`）；`app/security.py:429-455` 的 CSP 为 `script-src 'self' 'nonce-<每次请求随机>'`、`connect-src 'self'`、`frame-src 'self'`、`base-uri 'self'`，`tests/test_security.py:493-521` 强制每个内联脚本带 nonce、模板无内联事件处理器。

**[判断] 不能共存；且「编译产物」绕不开这些限制：**

| 限制 | 编译产物能否绕开 | 证据 |
| --- | --- | --- |
| 162 顺序脚本全局作用域污染 | **不能**：`build-dist.mjs` 不打包、不封装作用域，仍是 159 个全局脚本 | `formlab/scripts/build-dist.mjs:10-13,71-72`、`formlab/dist/index.html:1-30`；对照 `biomanager/docs/formlab-移植调研.md:86` |
| CSP 内联脚本与 `onclick` | **不能**：`dist/index.html` 4 个内联 `<script>` 无 nonce，64 处 `onclick` 违反 `test_no_template_uses_inline_event_handlers_or_unnonced_scripts` | `formlab/dist/index.html:9-20`、`formlab/index.html`、`biomanager/tests/test_security.py:509-521` |
| `eval` / `new Function` | **不能**：`dist/js` 6 个文件含 eval/Function，且 `build-dist.mjs` 明示不重写代码 | `formlab/_headers:6`、`formlab/scripts/build-dist.mjs:71-72` |
| 站根绝对路径 `/js/...` 与 `<base href="/">` | **不能**：150 个 `/js/...` 硬编码站根，挂到 `/fl/` 或 `/static/` 前缀全部 404；只能部署在独立域名根 | `formlab/dist/index.html:8-20`、`formlab/js/db-hosts.js:1-20`、`fl-dev/docs/前端结构与formlab整合调研.md:167` |
| `localStorage` / IndexedDB / Supabase | **不能**：94 个文件用 localStorage、32 个引用 supabase，且按主机名锁库；与 BioManager 服务端单真相源冲突 | `formlab/js/db.js:10-27`、`formlab/js/db-hosts.js:1-20`、`biomanager/docs/adr/0016-formlab-domains-as-separate-modules.md:16,24` |
| 登录态/会话与角色 | **不能**：FormLab 用 `fv_tier` cookie + Supabase Auth/RLS；`connect-src` 与 `form-action` 均限 `'self'` | `formlab/dist/index.html:9-20`、`biomanager/app/security.py:438-455`、`biomanager/docs/formlab-移植调研.md:45,77` |
| 样式/图标/主题冲突 | **不能**：FormLab 自带 664 KB `css/styles.css`、独立 `icns-svg`、蓝色品牌与 `--dkn-*` 暗色；BioManager 为 Tailwind v4 tokens + Lucide sprite | `formlab/dist/css`、`fl-dev/docs/前端结构与formlab整合调研.md:148,158` |

**[判断]** 更关键的是：**编译产物 = 没有源码可改**。要解决上述任何一项，都必须改 FormLab 的 HTML/JS（改路径、去内联、加 nonce、替换 `db.save()`、换认证、拆表），这等于放弃「零构建、直接放产物」的前提，回到源码移植——而 ADR 0016 已经选定这条路线。

### 3.2 构建产物管理与版本同步

- **[事实]** 现有产物入库惯例：`app/static/notebook-build/*`（23 文件）、`app/static/tailwind.css`、`app/static/fonts/*`（27 文件）全部 git 跟踪，与 `frontend/src` 源码同提交更新（`git ls-files app/static/notebook-build`、`git log --oneline -10 -- frontend` 与 `-- app/static/notebook-build` 重合）。
- **[事实]** 缓存机制：`app/app.py:936-950` 的 `inject_asset_version()` 以 `int(os.path.getmtime(app/static/<rel_path>))` 提供 `asset_version(rel_path)`；模板以 `?v={{ asset_version(...) }}` 引用（`app/templates/base.html:26,61,399-421`、`app/templates/calendar.html:9,536`）；`app/app.py:953-961` 对 `security.versioned_asset()`（`/static/` 且带 `?v=`：`app/security.py:287-291`）设置 `Cache-Control: public, max-age=31536000, immutable`。
- **[事实]** CI/Docker **不跑 npm build**：`Dockerfile:2,18-25` 无 Node，直接 `COPY app app`；`.github/workflows/tests.yml:50-60` 只给 `tests/js` 跑 `npm ci`；`.github/workflows/release.yml:57-60,84` 在桌面构建经 `scripts/build-desktop.sh:11-25` 才执行 `npm run build`（且仅当 notebook 产物缺失时）。
- **[判断]** 由此推出外部预编译产物若入库必须满足的治理条件，以及为什么 `formlab/dist` 不合格：

| 要求 | 现有机制 | `formlab/dist` 现状 |
| --- | --- | --- |
| 版本锁定 | `frontend/package-lock.json` + 同提交源码 | 只有 `scripts/build-dist.mjs:28` 固定 `esbuild@0.24.2`，**无产物版本/提交哈希/上游 tag 记录**；产物已落后源码 7 天（`stat`） |
| 校验和 | 源码可重建，git blob 即校验 | 仓库内无 SHA-256 清单；38 MB 二进制/文本混杂入库无法审核 diff |
| 上游同步 | `npm run build` 一条命令重建 | 需 `node scripts/build-dist.mjs` 重跑并全量替换 38 MB 目录，同时重跑 `check-cache-stamp.sh` 等 FormLab 自己的门禁（`formlab/scripts/`），与 BioManager 门禁不共用 |
| 缓存失效 | `asset_version` 依赖 mtime，git clone 后 mtime 不保证单调 | 若仅放产物不接入模板 `?v=`，`immutable` 不会生效；若接 `?v=`，150 个 `/js/...` 自带静态 `?v=<hash>`（`formlab/dist/index.html:9-20`）无法由 Jinja 统一刷新 |
| 回滚 | `git revert` 单提交、产物随源码回退 | 38 MB 目录回滚与 BioManager 前端版本无关，且 FormLab 产物版本与 `fl_` 表结构无对应关系 |

**[判断]** 结论：现有基础设施只支持「**本仓源码可重建的受控产物**」，不支持「外部专有整站镜像的版本锁定与同步」。

### 3.3 依赖耦合与隔离：CSP、白名单、路由、登录态、static、i18n、审计/同步、数据库

| 耦合面 | BioManager 现状 [事实] | FormLab 产物要求 [事实] | 集成代价 [判断] |
| --- | --- | --- | --- |
| CSP | `app/security.py:429-455`：`script-src 'self' 'nonce-…'`、`connect-src 'self'`、`frame-src 'self'`、`base-uri 'self'`；`g.csp_script_extra` 仅按单响应放宽（`:431-434`）；`tests/test_security.py:493-521` 门禁 | `formlab/_headers:6`：`unsafe-inline`、`unsafe-eval`、jsdelivr、Cloudflare challenge、几十个外站 connect-src | 必须为该路径全局放宽 CSP，等同取消全站 XSS 防线；违反既有门禁 |
| CSP 白名单 | 默认 `'self'`，仅 `app/oauth.py:246` 为单个 OAuth 回跳放宽 `form-action` | 需放宽 `connect-src`/`img-src`/`script-src`/`font-src`/`frame-src` | 无安全白名单可复用，需新增一整套例外 |
| 路由前缀 | Flask Blueprint + `url_prefix`（`modules/fl/routes.py:12`）、`url_for('static', ...)` | `<base href="/">` + 150 个 `/js/...` + `/signin/`、`/pro/` 等子站 | 前缀部署不可行；只能独占域名根 |
| 登录态/会话 | 签名 Cookie + `@login_required`（`modules/fl/routes.py:22`、`app/security.py:294-307`）、`member/care/facility/admin` | `fv_tier` cookie + Supabase Auth + `fv_has_session`/`fv_validated`（`formlab/dist/index.html:9-20`） | 两套会话互不识别；无法共享登录与角色 |
| static 路径 | `app/static/` 由 Flask 提供；`asset_version` 以 `app/static` 为根（`app/app.py:942-946`） | 站根 `/js/`、`/css/`、`/icns-svg/`、`/vendor/` | 需nginx/Caddy 独立 location 或独立服务，不能挂进 `frontend/` |
| i18n | `app/i18n.py` + 模块 `translations/zh/*.json` + `TheTranslations` 门禁（`docs/formlab-移植调研.md:76`） | `window.FL_I18N` + `js/i18n` 内容哈希资源（`formlab/scripts/build-dist.mjs:58-68`、`formlab/js/db.js:1-6`） | 两套译文体系并存，中文文案过不了 BioManager 门禁 |
| 审计/同步 | `app/audit.py` 的 `TRACKED_TABLES`、`app/sync_clock.py` 的 `SYNCED_TABLES`（`docs/formlab-移植调研.md:46,77`） | 浏览器 localStorage/Supabase 写库，不经过 Flask `before_flush` | 无审计、无离线动作队列、无备份覆盖 |
| 数据库 | SQLite/PostgreSQL 单真相源，`fl_*`/`chem_*`（`docs/adr/0016...:14,17`） | `formlab_db`/`formlab_db_cloud` + Supabase（`formlab/js/db.js:10-27`） | 双真相源，违反 ADR 0016:16 |

**iframe 隔离 vs 路径隔离的代价 [判断]：**

- **路径隔离（挂 `/fl/` 或 `/static/fl-dist/`）**：**直接不可行**——150 个 `/js/...` 与 `<base href="/">` 全部失效，`formlab/js/db-hosts.js:5-7` 只认白名单主机名且未列主机锁库，除非 fork 改 FormLab 源码（不再是「编译产物原样集成」）。
- **同域 iframe（同源 `/` 下某路径）**：仍需解决站根路径与 host-lock；且 FormLab 与 BioManager 共享 origin 后，FormLab 的 `localStorage`/cookie 与 BioManager 同源，**反而更容易互相污染**，CSP 仍须放宽（或 iframe 单独响应头，但同源下 BioManager 的 `frame-ancestors 'self'` 与 `SAMEORIGIN` 无法提供真正隔离）。`fl-dev/docs/前端结构与formlab整合调研.md:167,169-170` 已论证此路不通。
- **独立子域 iframe（不同源）**：技术上可让 150 个 `/js/...` 与 FormLab 的 CSP 生效，且两侧 `frame-ancestors`/`SAMEORIGIN` 需互改（`formlab/_headers:6`、`biomanager/app/security.py:453,503`）；但**登录态、角色、审计、数据库、i18n 全不共享**，且 BioManager `frame-src 'self'` 需为该子域开口。代价是一个独立部署单元 + 许可授权 + 数据双真相源，得到的只是一个「不能互通的展示窗口」，与 ADR 0016:25「外挂/iframe 集成被否决」一致。

### 3.4 对现有目录结构的影响

**[事实]** 现有三层边界清晰：

1. `frontend/` = **构建源**（`package.json:7-15`、`vite.config.js:28`、`.gitignore:1-4`）；
2. `app/static/notebook-build/`、`app/static/tailwind.css`、`app/static/fonts/` = **本仓可重建的构建输出**（全部 git 跟踪，`frontend/package.json:7-15`、`Dockerfile:2`）；
3. `app/static/*.js` 与 `modules/<domain>/frontend/` = **原生页面脚本/模块前端**（`modules/fl/routes.py:12`、`modules/fl/templates/fl_ingredients.html:15-17`、`app/templates/base.html:61-70`）。

**[判断]** 把 FormLab 编译产物放进 `frontend/` 会同时破坏三层：①`frontend/` 变成「源码 + 外部专有整站镜像」混合目录，`.gitignore:2` 的 `dist/` 约定失效，无法用 `npm run build` 解释其来源；②产物实际由 Flask 静态服务提供，放在 `frontend/` 却由 `app/static/` 消费，形成「源目录放产物、static 目录放别处产物」的错位；③会与 `frontend/` 的 Vite/Tailwind 构建（空目录清理、静态扫描 `docs/DEVELOPMENT.md:1267-1268`）相互干扰。若仅为「避免改后端」，也应放在专属路径如 `third_party/formlab/` 或部署在外部，而**不是** `frontend/`——但即便换目录，前述许可与架构阻塞仍然存在。

### 3.5 数据层重构约束与风险

**[事实]** 目标数据层：`modules/fl/` 以 `fl_` 表承接（当前为 UI-only pilot，`modules/fl/routes.py:1-4` 写明 S2 替换为 `fl_ingredient` ORM）；`modules/chem` 有 15 张 `chem_*` 表与 `chem_0001…chem_0007` 迁移链（`docs/化学域移植记录.md:22,30`），每域独立 `<域前缀>_XXXX`、已发布 revision 永不回改、单 head（`docs/adr/0016...:15`、`fl-dev/docs/adr/0016...:36-37`）；一次性导入器保留 `source_uid` 做幂等与引用重映射、导入前只读备份、导入后行数与校验和对账（`docs/formlab-移植调研.md:64-67,89`、`fl-dev/docs/adr/0016...:20-26`）。

**[判断]** 若先集成编译产物、后续再把数据重构进 `fl_`/`chem_` 表，会承受以下约束：

1. **版本耦合**：FormLab 产物无 API 层，只有 `db.save()` 直接写浏览器存储（`formlab/js/db.js:10-27`、`docs/formlab-移植调研.md:66`）；产物版本与 `fl_` 表结构、Alembic head 没有契约，任一升级都可能使数据读写路径失配。
2. **双真相源**：编译产物运行期间持续写 `localStorage['formlab_db']`/IndexedDB，与 `fl_`/`chem_` 表并存；违反 ADR 0016:16 与 `docs/formlab-移植调研.md:90`，且离线回写无法进入 `app/audit.py` 与 `app/sync_clock.py`。
3. **迁移一致性**：162 个脚本的业务校验与配方算法（如 `nesting.js` 的循环检测、`docs/formlab-移植调研.md:68`）封装在产物里，服务端 Python 需另写等价校验；发布后的 `fl_XXXX` revision 不可回改，一旦产物数据结构与已发布表冲突，只能追加新 revision 而非修正。
4. **导入幂等性**：`source_uid` 幂等的前提是导入器只向空的 `fl_` 命名空间单向写入（`docs/formlab-移植调研.md:89`、`fl-dev/docs/adr/0016...:22-26,34-35`）；若浏览器产物仍在写同一浏览器/同一实验室的数据，无法保证「导入一次且仅一次」，且附件哈希对账（`docs/formlab-移植调研.md:67`）会被 IndexedDB 侧写破坏。
5. **回滚**：模块关闭时 `BIOMANAGER_MODULES` 只停注册、保留表与迁移链（`modules/registry.py:1-10`、`docs/adr/0016...:14`）；而编译产物一旦写入浏览器 localStorage，禁用模块**不会**清除客户端数据，留下不可回滚的影子数据。

---

## 4. 明确结论与可执行建议

### 4.1 明确回答

**[判断] FormLab 是否适合放在 `biomanager/frontend/` 目录下？——不适合（明确否定）。** 原因按强度排序：

1. **[事实]** `frontend/` 是构建源目录，产物目录是 `app/static/`；放编译产物直接违反 `frontend/.gitignore:1-4`、`frontend/package.json:7-15`、`frontend/vite.config.js:28`、`Dockerfile:2`。
2. **[事实]** `formlab/dist` 不是打包产物而是 38 MB 整站镜像，且已落后源码（`formlab/scripts/build-dist.mjs:1-14,71-105`、`stat`），无法被 BioManager 的 Vite/Tailwind 构建管理。
3. **[事实]** 许可禁止复制/分发专有软件任何部分（`formlab/LICENSE:1-6`、`formlab/dist/LICENSE:1-6`），`fl-dev/docs/formlab-licence-review.md:8-15,29-43` 的合规基线是零 formlab 代码入库。
4. **[事实+判断]** 编译产物无法绕开 CSP、站根绝对路径、localStorage/Supabase、162 全局脚本与认证/审计/i18n 冲突（`app/security.py:429-455`、`formlab/_headers:6`、`formlab/dist/index.html:8-20`、`formlab/js/db-hosts.js:1-20`）。
5. **[事实]** ADR 0016 已明确否决整包搬运与 iframe 集成（`biomanager/docs/adr/0016-formlab-domains-as-separate-modules.md:24-25`）。

### 4.2 推荐做法 [建议]

**继续沿 ADR 0016 与 `modules/fl` 原生模块路线，不引入任何 FormLab 前端产物：**

1. **目录职责保持三层**：`frontend/` 只放 Vite/Tailwind 源码；`app/static/notebook-build/` 只放由 `frontend/package.json:7-15` 可重建的产物；模块页面 JS 放 `modules/fl/frontend/`（现状已如此，`modules/fl/routes.py:12`、`modules/fl/templates/fl_ingredients.html:15-17`）。
2. **若需 notebook 块**：沿用 `modules/chem` 先例——在 `frontend/vite.config.js` 增加 `__FL_ENABLED__` 与 `@fl → ../modules/fl/frontend`，在 `frontend/src/blocks/index.js`/`commands.js` 按开关注册；模块禁用时编译期消除，与 `modules/registry.py:13-20` 同源（`frontend/vite.config.js:18-26,25`、`frontend/src/blocks/index.js:25,39`、`docs/化学域移植记录.md:32,36`）。
3. **业务算法/UI 借鉴**：仅在取得授权且保留版权头的前提下搬运纯计算逻辑（如 `nesting.js` 循环检测、配方分析），由 BioManager 原生 JS/Tailwind 重写 UI，不复制 `css/styles.css` 或 `js/` 整目录（`docs/formlab-移植调研.md:68,86,131`、`fl-dev/docs/前端结构与formlab整合调研.md:154-159`）。
4. **数据接入**：S2 起把 `modules/fl/routes.py:1-4` 的 demo 换为 `fl_` ORM + `@login_required` API；历史数据走离线一次性导入器（`source_uid` 幂等 + 只读备份 + 行数/校验和对账），不留 localStorage（`docs/formlab-移植调研.md:64-69,89-90`、`fl-dev/docs/adr/0016...:20-26`）。
5. **版本治理**（针对任何未来新增的外部预编译资产，参照现有日历/KaTeX `cp` 惯例）：只用 `frontend/package.json` 声明固定版本的 npm 依赖 + `package-lock.json` 锁定，构建脚本 `cp` 到 `app/static/`，与源码同提交；模板统一 `?v={{ asset_version(...) }}`；CI 增加「产物与重建结果一致」校验。不要提交来源不明的 38 MB 目录。

### 4.3 必须规避的做法 [建议]

- ❌ 把 `formlab/dist/` 整体复制到 `biomanager/frontend/`（或 `app/static/`）并提交；❌ 在 `frontend/` 中混放外部专有整站镜像。
- ❌ 为 FormLab 放宽全站 CSP（`unsafe-inline`/`unsafe-eval`/外站 `connect-src`）或绕过 `tests/test_security.py:493-521` 门禁。
- ❌ 把 FormLab 挂到 `/fl/` 路径前缀或用同域 iframe 假定能共享登录态与数据（`formlab/dist/index.html:8-20`、`formlab/js/db-hosts.js:1-20`、`biomanager/docs/adr/0016...:25`）。
- ❌ 让 FormLab 产物继续写 `localStorage`/IndexedDB 与 `fl_`/`chem_` 表形成双真相源（`biomanager/docs/adr/0016...:16`、`fl-dev/docs/adr/0016...:34-35`）。
- ❌ 在未取得版权方书面许可前对外再分发任何 FormLab 复制件（含去注释后的 `dist/`）（`formlab/LICENSE:1-6`、`biomanager/docs/formlab-移植调研.md:17`）。

### 4.4 条件性替代路径（若只需「看得到 FormLab 界面」）[建议]

仅当**已取得 FormLab 版权方书面许可**、且需求只是独立查看演示/历史数据时：把 `formlab/dist/` 作为**独立站点部署在独立子域**（保持其站根 `/js/...` 与 `formlab/_headers:1-6` 的 CSP），从 BioManager 导航提供外链或跨域 iframe（需双方显式放宽 `frame-ancestors`/`frame-src`，接受无法共享登录态/角色/审计/数据库与双真相源）。此路径**不改动 `biomanager/frontend/`、不把二进制产物入库、不做数据打通**；它只是许可允许下的展示窗口，与 ADR 0016 的原生模块路线并行但不替代它（`biomanager/docs/adr/0016-formlab-domains-as-separate-modules.md:24-25`、`fl-dev/docs/前端结构与formlab整合调研.md:161-170`）。

---

## 5. 证据索引（事实 / 判断 / 建议 分界）

- **事实（源码/目录/git）**：§1 全部；§2 全部；§3 中每个表格的「BioManager 现状」「FormLab 产物要求」列；§4.1 的 5 条理由。
- **判断（架构推论）**：§0 总结；§2.2 末段；§2.4 末段；§3.1 的「不能共存」与逐项能否绕开；§3.2 的治理条件表；§3.3 的「代价」列与隔离比较；§3.4 三层边界破坏推论；§3.5 五项风险；§4.1 的定性。
- **建议（可执行方案）**：§4.2、§4.3、§4.4。

关键 source 汇总：`frontend/package.json:7-15`、`frontend/vite.config.js:1-47`、`frontend/.gitignore:1-4`、`.gitignore:12-18`、`app/app.py:936-961`、`app/security.py:287-307,429-455,500-524`、`app/templates/base.html:26-70,399-421`、`tests/test_security.py:483-543`、`Dockerfile:2,18-25`、`scripts/build-desktop.sh:11-25`、`.github/workflows/tests.yml:50-60`、`.github/workflows/release.yml:57-60,84`、`modules/registry.py:1-20`、`modules/fl/routes.py:1-22`、`modules/fl/templates/fl_ingredients.html:15-17`、`formlab/scripts/build-dist.mjs:1-109`、`formlab/LICENSE:1-6`、`formlab/_headers:1-6`、`formlab/dist/index.html:8-20`、`formlab/js/db.js:10-27`、`formlab/js/db-hosts.js:1-20`、`fl-dev/docs/formlab-licence-review.md:1-43`、`biomanager/docs/adr/0016-formlab-domains-as-separate-modules.md:1-26`、`biomanager/docs/formlab-移植调研.md:1-141`、`biomanager/docs/化学域移植记录.md:1-54`、`fl-dev/docs/adr/0016-formlab-domains-as-separate-modules.md:1-37`、`fl-dev/docs/前端结构与formlab整合调研.md:140-199`。
