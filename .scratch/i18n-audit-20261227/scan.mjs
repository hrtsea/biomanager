import { writeFile } from "node:fs/promises";

const task = await useTaskSpace("i18n ui audit 60000");
const page = task.page("p1");

const COLLECT = () => {
  const isVisible = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
      n = n.parentElement;
    }
    return true;
  };
  const texts = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const t = (node.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 240 || !/[A-Za-z]{2,}/.test(t)) continue;
    if (!isVisible(node.parentElement)) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    texts.push(t);
  }
  const attrs = [];
  const aseen = new Set();
  document.querySelectorAll("[title],[placeholder],[aria-label],[alt]").forEach((el) => {
    if (!isVisible(el)) return;
    ["title", "placeholder", "aria-label", "alt"].forEach((a) => {
      const v = (el.getAttribute(a) || "").replace(/\s+/g, " ").trim();
      if (!v || !/[A-Za-z]{2,}/.test(v) || aseen.has(a + "=" + v)) return;
      aseen.add(a + "=" + v);
      attrs.push({ tag: el.tagName, cls: (el.className || "").toString().slice(0, 50), attr: a, value: v });
    });
  });
  const heading = [...document.querySelectorAll("h1,h2,h3,.page-title")].filter(isVisible).map((h) => h.textContent.trim().replace(/\s+/g, " ")).slice(0, 4);
  return { url: location.href, heading, texts, attrs };
};

const navItems = await page.evaluate(() =>
  [...document.querySelectorAll(".nav-item")].map((el) => ({
    text: (el.textContent || "").trim().replace(/\s+/g, " "),
    hidden: el.classList.contains("nav-hidden"),
    rect: el.getBoundingClientRect().width,
  })),
);
console.log("NAV ITEMS:", JSON.stringify(navItems));

const results = [];
results.push({ view: "仪表板（首页）", ...(await page.evaluate(COLLECT)) });

const targets = [
  "项目", "库存", "原料", "配方", "步骤预设", "测试面板", "测试方法", "设备", "文档",
  "DOE 矩阵", "按结果查找", "对比结果", "稳定性与趋势", "测试分析",
  "工作流", "活动日志", "回收站", "反馈",
];

for (const label of targets) {
  try {
    const sel = `css=.nav-item:has-text("${label}")`;
    await page.click(sel, { timeout: 5000 });
    await page.waitForTimeout(400);
    const data = await page.evaluate(COLLECT);
    results.push({ view: label, ...data });
    console.log("OK", label, "heading=", JSON.stringify(data.heading), "texts=", data.texts.length);
  } catch (e) {
    console.log("FAIL", label, String(e).slice(0, 200));
  }
}

await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-nav.json", JSON.stringify(results, null, 2), "utf8");
console.log("WROTE", results.length, "views");
