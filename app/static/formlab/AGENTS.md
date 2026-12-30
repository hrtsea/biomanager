# AGENTS.md（formlab `main` 工作树 · fork 适配）

> 本目录是 formlab 的 `main` 适配工作树：上游线上字节 + 本地化适配。
> 根 `CLAUDE.md` 是上游原厂指引；其中的 `git pull --rebase` / 推进 `VERSION.md` / 直接改镜像文件在本 fork **全部不适用**，以本文件与 `fork/docs/二次开发指南.md` 为准。
> `main` 只含「为了运行上游原厂代码而做的本地化适配」；二次开发在 `dev` 工作树（`E:\steven\Documents\zotlab\formlab-dev`）。

## 分支与改法（先看）

- `upstream` = 纯净上游快照，只由同步器写；`main`（本工作树）= 上游 + `fork/tools/generate.py adapt` 生成式适配；`dev` = 二次开发。
- 其他工作树：`E:\steven\Documents\zotlab\formlab-i18n` = `feat/i18n` 汉化波次 worktree（规则见技能 `formlab-i18n-single-file`）；`formlab-dev` = `dev`；`formlab-upstream` = `upstream`。
- 改适配 / 配置化：只改 `fork/tools/adapt/`、`fork/tools/adapt/files/`、`fork/tools/site_config/`、`fork/config/formlab.config.json`；**不要手改上游镜像文件**（`index.html`、`js/`、`admin/` 等由脚本生成）。改完必须重打并检查幂等：
  ```powershell
  python fork/tools/generate.py adapt --apply      # 重打适配（幂等）
  python fork/tools/generate.py adapt --check      # 必须返回 0；已适配块内容漂移会报 AdaptError
  python fork/tools/generate.py site-config        # 重打站点配置化（幂等）
  python fork/tools/generate.py site-config --check # 必须返回 0
  python fork/tools/run-gates.py                # 全量硬门禁（唯一入口，见下方指针表；较慢）
  ```
  `run-gates.py` 只读跑完全部硬门禁，任一项非零即整体退出码非零。**门禁集合不在本文件枚举**：
  合并阻断集合的唯一定义处是 `fork/tools/common/adapt_contract.py` 的 `HARD_TESTS`，执行顺序见
  `fork/tools/run-gates.py` 的 docstring。新增/移动 i18n 不变量测试必须登记进 `HARD_TESTS`
  （`run-gates.py` 第 1 项自检会抓漏登记）。
- 吸收上游更新只走唯一入口（工作树须干净）：`bash fork/tools/merge-upstream.sh`。细节与回滚见 `fork/docs/上游合并流程.md`。
- 版本号：`main` 不运行 `scripts/next-version.sh`、不改 `VERSION.md` / `#app-version`，跟随上游；也不提交/推送，除非用户明确要求。

## 指针（按场景取阅）

| 场景 | 先看 |
| --- | --- |
| fork 布局、命令、坑 | `fork/docs/二次开发指南.md` |
| i18n 操作总入口（AI 指引：决策表 / 六类场景 / 症状→修复 / 命令清单） | `fork/docs/i18n-AI操作指引.md` |
| fork/tools 模块、门禁、测试与新增 i18n 条目（`REL`/`OPS`、helper、验证命令）速查 | `fork/tools/README.md` |
| 逐文件汉化操作流程（一次一个文件：盘点 → 词典/op → 生成校验 → golden → 测试 → 提交） | `fork/docs/i18n-单文件汉化流程.md` |
| 汉化执行技能（单文件 / 单 worktree 多 agent 并行波次、避坑、agent brief 纪律） | 技能 `formlab-i18n-single-file`；波次统一校验 `env PYTHONPATH= python fork/tools/i18n/wave_check.py --apply --refresh-golden` |
| 本地启动 / main·dev 双栈 profile（`fork/config/launch.json`、`dev.py`、serve 启动写盘与恢复） | `fork/docs/站点配置化.md` §5.1；`python fork/tools/dev.py <main\|dev> <role>` |
| 站点配置化（`FL_CONFIG`、生成脚本、自托管、`?v=` 策略） | `fork/docs/站点配置化.md` |
| 自托管部署规划（Caddy / Nginx + 自托管 Supabase、配置项与检查清单） | `fork/docs/自托管部署规划.md` |
| 合并 upstream、适配脚本/模板修改与回滚 | `fork/docs/上游合并流程.md` |
| 上游同步后生成合并失败：OPS 锚点失配（`AdaptError`）或 i18n 待译（`coverage gate failed`） | `fork/docs/上游更新-i18n处理流程.md`（锚点对齐与补译分支；快检 `env PYTHONPATH= python fork/tools/i18n/wave_check.py --rel <路径> --base-ref upstream --fast`） |
| 全量测试与基线对账（基线 `fork/tools/test-baseline.json`） | `python fork/tools/test-all.py`（分组并行 + 全量 Node 基线对账） |
| 硬门禁（唯一入口） | `python fork/tools/run-gates.py`（Node ≥24 由 `fork/tools/common/node_runtime.py` 自动解析 `FL_NODE` / PATH / `tmp/node-v24*/node.exe`；直接调 `node --test` 时才需显式 `FL_NODE`）。跑哪些门禁**不在本表枚举**：合并阻断集合的唯一定义处是 `fork/tools/common/adapt_contract.py` 的 `HARD_TESTS`，执行顺序见 `run-gates.py` docstring；新增 i18n 不变量测试未登记进 `HARD_TESTS` 会被第 1 项自检拦下。分组测试与全量失败集合对账走 `python fork/tools/test-all.py` |
| 合成上游合并自测（临时 clone，不动真 main/upstream） | `python fork/tools/upstream.py selftest`（`--keep` 保留临时 clone；细节见 `fork/docs/上游合并流程.md` §9） |

## 环境约定（Windows）

- 路径统一用仓根相对路径或 Windows 盘符绝对路径（`E:/...` 或 `E:\...`）；不要混用 Git Bash 的 `/e/...` 与 `/tmp`（`/tmp` ≠ `E:\tmp`）。
- 搜索限定到具体子目录（如 `fork/`、`test/`），不要在仓根做宽泛 `**/*` glob（易超时）。
- 不拼长 shell 命令（`&&` / heredoc / `python -c "多行"` / 引号嵌套）：把临时脚本写到 `tmp/`（gitignored）再 `python tmp/xxx.py` 执行；临时脚本执行后保留（CONTRACT 规则七），不入库、不留在仓根。
- 提交信息用单行 `-m` 或 `-F <文件>`，不要把 diff 片段或占位符拼进正文；`scripts/hooks/commit-msg` 会拒绝空标题和 diff 标记行（`@@ ... @@`、`diff --git`、`--- a/`、`+++ b/`）。
- Windows 下需要 Git Bash 的脚本在 Git Bash / agent Bash 工具中运行；Python 侧串接合并直接 `[sys.executable, "fork/tools/upstream.py", "merge"]`，避免 native Windows Python 调 `bash` 时出现 `env: 'python': Permission denied`。
- 后台/封装命令必须透传真实退出码（`exec ...`、`set -o pipefail` 后 `exit ${PIPESTATUS[0]}` 或 `rc=$?; ...; exit $rc`），不要以 `echo` 收尾导致失败被报成 0；日志写到被检查工作树的 `tmp/`（gitignored）或仓外，不要留未跟踪日志文件在仓根污染 `git status`。
- 只允许把 Supabase **publishable/anon key** 写进客户端/配置；绝不写 secret、`service_role`、`.env` 或凭据文件。

## Agent skills

### Issue tracker

Issues 与 spec 以本地 markdown 存放在 `fork/.scratch/<feature-slug>/`，不走 GitHub Issues（`gh` 未安装）。见 `fork/docs/agents/issue-tracker.md`。

### Triage labels

沿用五个 canonical 角色，状态字符串与角色名同名（`needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` / `wontfix`）。见 `fork/docs/agents/triage-labels.md`。

### Domain docs

单上下文：`fork/GLOSSARY.md` + `fork/docs/adr/`。见 `fork/docs/agents/domain.md`。
