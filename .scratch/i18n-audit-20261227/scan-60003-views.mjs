import { writeFile } from "node:fs/promises";

const task = await useTaskSpace("i18n audit team-owner sandbox 60003");
const page = task.page("p1");

// Dismiss the read-only banner if present so interactive menus work.
await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "在此标签页编辑");
  if (b) b.click();
});
await page.waitForTimeout(200);

const COLLECT_UI = () => {
  const isVisible = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
      n = n.parentElement;
    }
    return true;
  };
  const uiSel = 'button,label,th,option,h1,h2,h3,h4,h5,.nav-item,.tab,.btn,.chip,.badge,.status,.hint,.help,.subtitle,.empty,.toolbar,[role="button"],[role="tab"]';
  const rows = [];
  const seen = new Set();
  document.querySelectorAll(uiSel).forEach((el) => {
    if (!isVisible(el)) return;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim();
    const t = own || (el.textContent || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 220 || !/[A-Za-z]{2,}/.test(t) || seen.has(t)) return;
    seen.add(t);
    rows.push({ sel: el.tagName.toLowerCase() + "." + (el.className || "").toString().trim().split(/\s+/).slice(0, 2).join("."), text: t });
  });
  const attrs = [];
  const aseen = new Set();
  document.querySelectorAll("[title],[placeholder],[aria-label]").forEach((el) => {
    if (!isVisible(el)) return;
    ["title", "placeholder", "aria-label"].forEach((a) => {
      const v = (el.getAttribute(a) || "").replace(/\s+/g, " ").trim();
      if (!v || v.length > 220 || !/[A-Za-z]{2,}/.test(v) || aseen.has(a + "=" + v)) return;
      aseen.add(a + "=" + v);
      attrs.push({ sel: el.tagName.toLowerCase() + "." + (el.className || "").toString().trim().split(/\s+/).slice(0, 2).join("."), attr: a, text: v });
    });
  });
  const mixed = [];
  const mseen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const t = (node.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!/[A-Za-z]{2,}/.test(t) || !/[\u4e00-\u9fff]/.test(t) || mseen.has(t)) continue;
    if (!isVisible(node.parentElement)) continue;
    mseen.add(t);
    mixed.push({ sel: node.parentElement.tagName.toLowerCase() + "." + (node.parentElement.className || "").toString().trim().split(/\s+/).slice(0, 2).join("."), text: t });
  }
  return { url: location.href, title: document.title, rows, attrs, mixed };
};

const results = [];
// Expand all sidebar sections first.
await page.evaluate(() => {
  [...document.querySelectorAll(".nav-section")].forEach((s) => {
    if (s.getAttribute("aria-expanded") === "false") s.click();
  });
});
await page.waitForTimeout(200);
results.push({ view: "仪表板（首页）", ...(await page.evaluate(COLLECT_UI)) });

const targets = [
  "项目", "库存", "原料", "配方", "步骤预设", "测试面板", "测试方法", "设备", "文档",
  "批次", "样品", "测试报告", "DOE 矩阵", "按结果查找", "对比结果", "稳定性与趋势", "测试分析",
  "工作流", "活动日志", "回收站", "反馈",
];
for (const label of targets) {
  try {
    await page.keyboard.press("Escape");
    await page.click(`css=.nav-item:has-text("${label}")`, { timeout: 4000 });
    await page.waitForTimeout(250);
    results.push({ view: label, ...(await page.evaluate(COLLECT_UI)) });
    await page.evaluate(() => {
      const b = document.getElementById("modal-backdrop");
      if (!b || getComputedStyle(b).display === "none") return;
      const btn = [...document.querySelectorAll(".modal button")].find((x) => /^(取消|关闭|✕)$/.test(x.textContent.trim()));
      if (btn) btn.click();
    });
  } catch (e) { console.log("FAIL", label, String(e).slice(0, 120)); }
}

await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-60003-views.json", JSON.stringify(results, null, 2), "utf8");
console.log("WROTE", results.length, "views");
