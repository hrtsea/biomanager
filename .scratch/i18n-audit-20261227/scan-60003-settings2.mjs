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
  const root = [...document.querySelectorAll(".modal,.settings-modal,[role=dialog]")].find(isVisible);
  if (!root) return { error: "no visible modal", texts: [] };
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
  return { texts, cls: root.className };
};

// Close any open modal (e.g. 反馈) and open Settings via account menu.
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".modal button")].find((x) => /^(取消|关闭|✕|×)$/.test((x.textContent || "").trim()));
  if (btn) btn.click();
  const b = document.getElementById("modal-backdrop");
  if (b && getComputedStyle(b).display !== "none" && !btn) b.style.display = "none";
});
await page.waitForTimeout(150);
await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "设置" && x.getClientRects().length);
  if (b) b.click();
});
await page.waitForTimeout(250);

const labels = ["工作区", "安全", "偏好设置", "实验室默认值", "数据", "关于"];
const results = [];
for (const label of labels) {
  const ok = await page.evaluate((lbl) => {
    const b = [...document.querySelectorAll("button")].filter((x) => (x.textContent || "").replace(/\s+/g, " ").trim() === lbl)
      .find((x) => !!(x.getClientRects && x.getClientRects().length));
    if (b) { b.click(); return true; }
    return false;
  }, label);
  if (!ok) { console.log("SKIP", label); continue; }
  await page.waitForTimeout(180);
  const d = await page.evaluate(COLLECT);
  results.push({ view: "设置/" + label, ...d });
  console.log("OK", label, d.texts.length, d.cls || d.error);
}
await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-60003-settings2.json", JSON.stringify(results, null, 2), "utf8");
console.log("WROTE", results.length);
