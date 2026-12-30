import { writeFile, appendFile } from "node:fs/promises";

const task = await useTaskSpace("i18n ui audit 60000");
const page = task.page("p1");
const OUT = "E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-submenus.jsonl";
const q = new URL(import.meta.url).searchParams;
const START = Number(q.get("start") || 0);
const END = Number(q.get("end") || 99);
await appendFile(OUT, "", "utf8");
// expand any collapsed sidebar sections
await page.evaluate(() => {
  [...document.querySelectorAll(".nav-section")].forEach((s) => {
    if (s.getAttribute("aria-expanded") === "false") s.click();
  });
});
await page.waitForTimeout(200);

const COLLECT_MENUS = () => {
  const isVisible = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
      n = n.parentElement;
    }
    return true;
  };
  const menus = [...document.querySelectorAll('[class*="menu"],[class*="dropdown"],[class*="popover"],[role="menu"],[class*="panel"],[class*="filter-pop"]')]
    .filter((e) => isVisible(e) && e.getClientRects().length && (e.textContent || "").trim());
  const texts = [];
  const seen = new Set();
  for (const m of menus) {
    const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
      if (!t || t.length > 180 || !/[A-Za-z]{2,}/.test(t) || seen.has(t)) continue;
      seen.add(t);
      texts.push(t);
    }
    m.querySelectorAll("[title],[placeholder],[aria-label]").forEach((el) => {
      if (!isVisible(el)) return;
      ["title", "placeholder", "aria-label"].forEach((a) => {
        const v = (el.getAttribute(a) || "").replace(/\s+/g, " ").trim();
        if (!v || !/[A-Za-z]{2,}/.test(v) || seen.has(a + "=" + v)) return;
        seen.add(a + "=" + v);
        texts.push(a + "=" + v);
      });
    });
  }
  return texts;
};

const TRIGGERS = () => {
  const isVisible = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
      n = n.parentElement;
    }
    return true;
  };
  const out = [];
  const add = (el, label) => {
    const t = (el.textContent || "").replace(/\s+/g, " ").trim();
    out.push({ label, text: t.slice(0, 40), cls: (el.className || "").toString().slice(0, 50) });
  };
  const btns = [...document.querySelectorAll("button")].filter(isVisible);
  btns.filter((b) => /▾|▿/.test(b.textContent || "")).forEach((b) => add(b, "dropdown"));
  btns.filter((b) => b.classList.contains("fl-dd-trigger")).forEach((b) => add(b, "fl-dd"));
  btns.filter((b) => b.classList.contains("ing-filter-btn") || b.getAttribute("aria-label") === "筛选").slice(0, 1).forEach((b) => add(b, "filter"));
  btns.filter((b) => b.getAttribute("aria-label") === "排序").slice(0, 1).forEach((b) => add(b, "sort"));
  btns.filter((b) => b.getAttribute("aria-label") === "卡片字段").slice(0, 1).forEach((b) => add(b, "fields"));
  btns.filter((b) => b.classList.contains("card-kebab")).slice(0, 1).forEach((b) => add(b, "kebab"));
  btns.filter((b) => /^布局$|^排列$/.test((b.textContent || "").trim())).forEach((b) => add(b, "toolbar"));
  return out;
};

const nav = [
  "仪表板", "项目", "库存", "原料", "配方", "步骤预设", "测试面板", "测试方法", "设备", "文档",
  "批次", "样品", "测试报告", "DOE 矩阵", "按结果查找", "对比结果", "稳定性与趋势", "测试分析",
  "工作流", "活动日志", "回收站", "反馈",
];
const results = [];
for (const label of nav.slice(START, END)) {
  try {
    await page.keyboard.press("Escape");
    await page.click(`css=.nav-item:has-text("${label}")`, { timeout: 3000 });
    await page.waitForTimeout(250);
    const triggers = await page.evaluate(TRIGGERS);
    const menus = [];
    for (let i = 0; i < triggers.length; i++) {
      const t = triggers[i];
      try {
        await page.evaluate((idx) => {
          const b = [...document.querySelectorAll("button")].filter((el) => {
            let n = el; while (n && n.nodeType === 1) { const s = getComputedStyle(n); if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false; n = n.parentElement; } return true;
          });
          const cand = b.filter((el) => /▾|▿/.test(el.textContent || "") || el.classList.contains("fl-dd-trigger") || el.classList.contains("ing-filter-btn") || el.getAttribute("aria-label") === "筛选" || el.getAttribute("aria-label") === "排序" || el.getAttribute("aria-label") === "卡片字段" || el.classList.contains("card-kebab") || /^布局$|^排列$/.test((el.textContent || "").trim()));
          if (cand[idx]) cand[idx].click();
        }, i);
        await page.waitForTimeout(150);
        const texts = await page.evaluate(COLLECT_MENUS);
        if (texts.length) menus.push({ trigger: t.label + ":" + t.text, texts });
      } catch (e) { /* ignore single menu failure */ }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(60);
    }
    results.push({ view: label, triggers: triggers.length, menus });
    await appendFile(OUT, JSON.stringify({ view: label, triggers: triggers.length, menus }) + "\n", "utf8");
    console.log("OK", label, "triggers=", triggers.length, "menusWithEnglish=", menus.length);
  } catch (e) {
    console.log("FAIL", label, String(e).slice(0, 140));
  }
}
await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-submenus.json", JSON.stringify(results, null, 2), "utf8");
console.log("WROTE", results.length);
