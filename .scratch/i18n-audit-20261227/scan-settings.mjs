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
  const root = document.querySelector(".settings-modal") || document.body;
  const texts = [];
  const seen = new Set();
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 220 || !/[A-Za-z]{2,}/.test(t) || seen.has(t)) continue;
    if (!isVisible(n.parentElement)) continue;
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

const results = [];
for (const label of ["偏好设置", "工作区", "实验室默认值", "数据", "关于", "安全"]) {
  try {
    await page.click(`css=.settings-nav-item:has-text("${label}")`, { timeout: 3000 });
    await page.waitForTimeout(200);
    const texts = await page.evaluate(COLLECT);
    results.push({ view: "设置/" + label, texts });
    console.log("OK", label, texts.length);
  } catch (e) { console.log("FAIL", label, String(e).slice(0, 120)); }
}
await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-settings.json", JSON.stringify(results, null, 2), "utf8");

// close settings modal, then open AI assistant drawer
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
await page.click('css=button.sidebar-ai', { timeout: 4000 }).catch(() => {});
await page.waitForTimeout(300);
const ai = await page.evaluate(() => {
  const isVisible = (el) => { let n = el; while (n && n.nodeType === 1) { const s = getComputedStyle(n); if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false; n = n.parentElement; } return true; };
  const out = [];
  const seen = new Set();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 220 || !/[A-Za-z]{2,}/.test(t) || seen.has(t) || !isVisible(n.parentElement)) continue;
    seen.add(t); out.push(t);
  }
  return out;
});
await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-ai.json", JSON.stringify(ai, null, 2), "utf8");
console.log("AI texts", ai.length);
