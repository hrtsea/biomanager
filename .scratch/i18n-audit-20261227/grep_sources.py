import os, re

ROOT = "E:/steven/Documents/zotlab/formlab-i18n"
SKIP = ("node_modules", "fork", "test", "docs", "docs-cn", "_i18n-catalog", ".git", "tmp", "results", "supabase", "scripts", "js/i18n")
keys = [
    "You, click to manage people", "You (you)", "Added to the staff of", "Auto-empty:",
    "Automatically delete trashed items", "Change email", "Change password", "Update password",
    "Close other sessions", "Danger zone", "Delete account", "Show devices", "Show 11 more",
    "Demo datasets", "My Data", "Export JSON", "Import bundle (add)", "Storage & backups",
    "Sort by", "Clear all", "Columns", "Delete Now", "Close filters", "Load a demo dataset",
    "Invite members", "Connect to MCP", "Sync to cloud", "Wipe all data", "Questions or comments?",
    "Reset", "Edit", "Hide column", "Aggregate", "Print / PDF", "Export ▾",
    "Accounts", "Workspaces", "Sign-in", "Optional", "60 minutes", "Off", "Approvals",
    "Part 11 controls", "Your account", "Password", "On", "None", "Add",
    "Deletes your account", "Context",
]
hits = {k: [] for k in keys}
for dirpath, dirnames, filenames in os.walk(ROOT):
    dirnames[:] = [d for d in dirnames if d not in SKIP]
    if any(p in dirpath.replace("\\", "/") for p in SKIP):
        continue
    for fn in filenames:
        if not fn.endswith((".js", ".html")):
            continue
        p = os.path.join(dirpath, fn)
        rel = os.path.relpath(p, ROOT).replace("\\", "/")
        if rel.startswith("js/i18n/"):
            continue
        try:
            lines = open(p, encoding="utf-8", errors="ignore").read().splitlines()
        except OSError:
            continue
        for i, line in enumerate(lines, 1):
            for k in keys:
                if k in line and len(hits[k]) < 8:
                    hits[k].append((rel, i, line.strip()[:180]))

with open("60003-source-lines.txt", "w", encoding="utf-8") as f:
    for k in keys:
        f.write("=== %s\n" % k)
        for rel, i, line in hits[k]:
            f.write("  %s:%d  %s\n" % (rel, i, line))
print("OK")
