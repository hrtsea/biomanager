# Triage 标签

安装的 triage skill 使用五个 canonical triage roles。本文件把这些 roles 映射到此仓库 issue tracker 中实际使用的 label 字符串。

| Role in mattpocock/skills | Label in our tracker | Meaning |
| -------------------------- | -------------------- | ------- |
| `needs-triage`             | `needs-triage`       | Maintainer 需要评估 |
| `needs-info`               | `needs-info`         | 等待 reporter 提供更多信息 |
| `ready-for-agent`          | `ready-for-agent`    | 已完整说明，准备给 AFK agent 接手 |
| `ready-for-human`          | `ready-for-human`    | 需要人工实现 |
| `wontfix`                  | `wontfix`            | 不会处理 |

当某个 skill 提到 role（例如 "apply the AFK-ready triage label"）时，使用此表中对应的 label 字符串。

因为 triage skill 已安装且默认 label 与内部 role names 一致，无需覆盖。若未来 tracker 改用其他 vocabulary，编辑右侧 "Label in our tracker" 列即可。