import { writeFile } from "node:fs/promises";

const task = await useTaskSpace("i18n audit team-owner sandbox 60003");
const page = task.page("p1");

const COLLECT_MODAL = () => {
  const isVisible = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
      n = n.parentElement;
    }
    return true;
  };
  const modals = [...document.querySelectorAll(".modal,[role=dialog],.popover,.dropdown-menu,.settings-modal,.drawer,[class*=drawer]")].filter(isVisible);
  const texts = [];
  const seen = new Set();
  const attrs = [];
  for (const m of modals) {
    const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
      if (!t || t.length > 220 || !/[A-Za-z]{2,}/.test(t) || seen.has(t)) continue;
      seen.add(t);
      texts.push(t);
    }
    m.querySelectorAll("[title],[placeholder],[aria-label]").forEach((el) => {
      if (!isVisible(el)) return;
      ["title", "placeholder", "aria-label"].forEach((a) => {
        const v = (el.getAttribute(a) || "").replace(/\s+/g, " ").trim();
        if (!v || !/[A-Za-z]{2,}/.test(v) || seen.has(a + "=" + v)) return;
        seen.add(a + "=" + v);
        attrs.push(a + "=" + v);
      });
    });
  }
  return { texts, attrs, count: modals.length, url: location.href };
};

const closeModal = async () => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
  await page.evaluate(() => {
    const b = document.getElementById("modal-backdrop");
    if (b && getComputedStyle(b).display !== "none") {
      const btn = [...document.querySelectorAll(".modal button")].find((x) => /^(取消|关闭|✕|×)$/.test(x.textContent.trim()));
      if (btn) btn.click();
    }
    document.querySelectorAll(".settings-close-x").forEach((x) => x.click());
  });
  await page.waitForTimeout(120);
};

const buttons = [
  ["团队管理成员", 'button[aria-label*="manage people"],button[title*="manage people"]'],
  ["账户", 'button[aria-label^="账户"]'],
  ["帮助与提示", 'button[aria-label="帮助与提示"]'],
  ["AI 助手", 'button[aria-label="AI 助手"]'],
  ["布局", 'button:has-text("布局")'],
  ["排列", 'button:has-text("排列")'],
  ["扫描条形码", 'button[aria-label="扫描条形码"]'],
];
const results = [];
for (const [label, sel] of buttons) {
  try {
    await closeModal();
    await page.click("css=" + sel, { timeout: 4000 });
    await page.waitForTimeout(250);
    const d = await page.evaluate(COLLECT_MODAL);
    results.push({ button: label, ...d });
    console.log("OK", label, "modals=", d.count, "texts=", d.texts.length, "attrs=", d.attrs.length);
  } catch (e) {
    console.log("FAIL", label, String(e).slice(0, 160));
    results.push({ button: label, error: String(e).slice(0, 160) });
  }
  await closeModal();
}

// Account menu -> settings drawer subpages
try {
  await page.click('css=button[aria-label^="账户"]', { timeout: 4000 });
  await page.waitForTimeout(200);
  await page.click('css=button:has-text("偏好设置")', { timeout: 4000 });
  await page.waitForTimeout(250);
  for (const label of ["偏好设置", "工作区", "实验室默认值", "数据", "关于", "安全"]) {
    try {
      await page.click(`css=.settings-nav-item:has-text("${label}")`, { timeout: 3000 });
      await page.waitForTimeout(180);
      const d = await page.evaluate(COLLECT_MODAL);
      results.push({ button: "设置/" + label, ...d });
      console.log("OK", "设置/" + label, "texts=", d.texts.length, "attrs=", d.attrs.length);
    } catch (e) { console.log("FAIL", "设置/" + label, String(e).slice(0, 120)); }
  }
} catch (e) { console.log("FAIL settings", String(e).slice(0, 160)); }
await closeModal();

await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-60003-modals.json", JSON.stringify(results, null, 2), "utf8");
console.log("WROTE", results.length);
