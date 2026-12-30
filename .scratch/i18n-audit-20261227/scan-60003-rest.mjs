import { writeFile } from "node:fs/promises";

const task = await useTaskSpace("i18n audit team-owner sandbox 60003");
const page = task.page("p1");

const isVisible = `(el) => { let n = el; while (n && n.nodeType === 1) { const s = getComputedStyle(n); if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false; n = n.parentElement; } return true; }`;

const COLLECT = () => {
  const vis = (el) => {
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
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!t || t.length > 220 || !/[A-Za-z]{2,}/.test(t) || seen.has(t) || !vis(n.parentElement)) continue;
    seen.add(t);
    texts.push(t);
  }
  document.querySelectorAll("[title],[placeholder],[aria-label]").forEach((el) => {
    if (!vis(el)) return;
    ["title", "placeholder", "aria-label"].forEach((a) => {
      const v = (el.getAttribute(a) || "").replace(/\s+/g, " ").trim();
      if (!v || v.length > 220 || !/[A-Za-z]{2,}/.test(v) || seen.has(a + "=" + v)) return;
      seen.add(a + "=" + v);
      texts.push(a + "=" + v);
    });
  });
  return { url: location.href, texts };
};

const results = [];
// 1. Close AI drawer and return to dashboard, scroll sidebar to top.
await page.evaluate(() => {
  const ai = document.querySelector('[class*="ai-drawer"],[class*="ai-panel"]');
  const close = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "关闭" && ai && ai.contains(b));
  if (close) close.click();
  else document.querySelectorAll('button[aria-label="关闭"]').forEach((b) => b.click());
});
await page.waitForTimeout(150);
await page.evaluate(() => {
  const item = [...document.querySelectorAll(".nav-item")].find((x) => x.textContent.trim() === "仪表板");
  if (item) item.click();
  document.querySelectorAll('[class*="sidebar"]').forEach((s) => { s.scrollTop = 0; });
  window.scrollTo(0, 0);
});
await page.waitForTimeout(250);
results.push({ view: "顶栏与仪表板（回滚顶部）", ...(await page.evaluate(COLLECT)) });

// 2. Team manage people button + Team workspace button
const teamBtns = await page.evaluate(() => {
  return [...document.querySelectorAll("button")].filter((b) => {
    const s = (b.getAttribute("aria-label") || "") + " " + (b.getAttribute("title") || "") + " " + b.textContent;
    return /manage people|Team 工作区/i.test(s);
  }).map((b) => ({ text: (b.textContent || "").trim(), aria: b.getAttribute("aria-label"), title: b.getAttribute("title"), cls: b.className }));
});
console.log("TEAM BUTTONS", JSON.stringify(teamBtns));
for (let i = 0; i < teamBtns.length; i++) {
  try {
    await page.evaluate((idx) => {
      const b = [...document.querySelectorAll("button")].filter((x) => {
        const s = (x.getAttribute("aria-label") || "") + " " + (x.getAttribute("title") || "") + " " + x.textContent;
        return /manage people|Team 工作区/i.test(s);
      })[idx];
      if (b) b.click();
    }, i);
    await page.waitForTimeout(300);
    const d = await page.evaluate(COLLECT);
    results.push({ view: "Team入口/" + (teamBtns[i].aria || teamBtns[i].title || teamBtns[i].text), ...d });
    console.log("OK Team入口", i, d.texts.length);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
  } catch (e) { console.log("FAIL Team入口", i, String(e).slice(0, 120)); }
}

// 3. Account menu -> settings drawer
try {
  await page.click('css=button[aria-label^="账户"]', { timeout: 4000 });
  await page.waitForTimeout(200);
  results.push({ view: "账户弹出菜单", ...(await page.evaluate(COLLECT)) });
  await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "偏好设置");
    if (b) b.click();
  });
  await page.waitForTimeout(250);
  for (const label of ["偏好设置", "工作区", "实验室默认值", "数据", "关于", "安全"]) {
    try {
      await page.evaluate((lbl) => {
        const b = [...document.querySelectorAll(".settings-nav-item")].find((x) => x.textContent.trim() === lbl);
        if (b) b.click();
      }, label);
      await page.waitForTimeout(180);
      const d = await page.evaluate(COLLECT);
      results.push({ view: "设置/" + label, ...d });
      console.log("OK 设置/" + label, d.texts.length);
    } catch (e) { console.log("FAIL 设置/" + label, String(e).slice(0, 120)); }
  }
} catch (e) { console.log("FAIL account", String(e).slice(0, 160)); }

// 4. AI assistant drawer
await page.evaluate(() => {
  document.querySelectorAll(".settings-close-x").forEach((x) => x.click());
  const b = document.querySelector('button[aria-label="AI 助手"]');
  if (b) b.click();
});
await page.waitForTimeout(250);
results.push({ view: "AI 助手抽屉", ...(await page.evaluate(COLLECT)) });

await writeFile("E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-60003-rest.json", JSON.stringify(results, null, 2), "utf8");
console.log("WROTE", results.length);
