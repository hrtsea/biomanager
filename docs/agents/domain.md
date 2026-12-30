# 领域文档

Engineering skills 探索本仓库时，应如何消费本仓库的领域 documentation。

## 探索前先读取这些

- repo 根目录的 `GLOSSARY.md`
- `docs/adr/`：16 个 ADR 文件（0001–0016），与即将处理的区域相关时逐个读取；
  例如修改迁移或 schema 相关代码时，读 `0001-schema-changes-are-alembic-revisions-that-tolerate-the-change.md`。

单上下文仓库（本仓库）：`GLOSSARY.md` 在仓库根，无 `GLOSSARY-MAP.md`。

## 使用 glossary 的词汇

输出时命名某个 domain concept（issue title、refactor proposal、hypothesis、test name），使用 `GLOSSARY.md` 中定义的 term。不要漂移到 glossary 明确避免的 synonyms。

如果需要的概念还不在 glossary 中，这是一个信号：要么你在发明项目没有使用的语言（重新考虑），要么确实存在缺口（为 `/domain-modeling` 记录）。

## 标记 ADR 冲突

如果你的输出与现有 ADR 矛盾，明确指出，而不是静默覆盖：

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_