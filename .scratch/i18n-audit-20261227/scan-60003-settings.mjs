import { writeFile } from "node:fs/promises";

const task = await useTaskSpace("i18n audit team-owner sandbox 60003");
const page = task.page("p1");

const COLLECT = () => {
  const isVisible = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
      n = n.parentElement;
    }
    return !!(el.getClientRects && el.getClientRects().length);
  };
  const root = document.querySelector(".modal") || document.body;
  const texts = [];
  const seen = new Set();
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 220 || !/[A-Za-z]{2,}/.test(t) || seen.has(t) || !isVisible(n.parentElement)) continue;
    seen.add(t);
    texts.push(t);
  }
  root.querySelectorAll("[title],[placeholder],[aria-label]").forEach((el) => {
    if (!isVisible(el)) return;
    ["title", "placeholder", "aria-label"].forEach((a) => {
      const v = (el.getAttribute(a) || "").replace(/\s+/g, " ").trim();
      if (!v || v.length > 220 || !/[A-Za-z]{2,}/.test(v) || seen.has(a + "=" + v)) return;
      seen.add(a + "=" + v);
      texts.push(a + "=" + v);
    });
  });
  return texts;
};

const navItems = await page.evaluate(() =>
  [...document.querySelectorAll(".settings-nav-item, .modal button")].map((b) => (b.textContent || "").replace(/\s+/g, " ").trim()).filter((t) => t && t.length < 30)
);
console.log("NAV", JSON.stringify([...new Set(navItems)].slice(0, 30)));

const labels = ["Accounts", "工作区", "安全", "偏好设置", "实验室默认值", "数据", "关于"];
const results = [];
for (const label of labels) {
  try {
    const clicked = await page.evaluate((lbl) => {
      const b = [...document.querySelectorAll(".modal button")].find((x) => (x.textContent || "").replace(/\s+/g, " ").trim() === lbl);
      if (b) { b.click(); return true; }
      return false;
    }, label);
    if (!clicked) { console.log("SKIP", label); continue; }
    await page.waitForTimeout(180);
    const texts = await page.evaluate(COLLECT);
    results.push({ view: "设置/" + label, texts });
    console.log("OK", label, texts.length);
  } catch (e) { console.log("FAIL", label, String(e).slice(0, 120)); }
}
await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-60003-settings.json", JSON.stringify(results, null, 2), "utf8");
console.log("WROTE", results.length);
