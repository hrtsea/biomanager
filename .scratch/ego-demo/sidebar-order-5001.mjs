const fs = await import("node:fs/promises");
const password = (await fs.readFile("E:/steven/Documents/zotlab/biomanager/.scratch/compare-data/demo-password", "utf8")).trim();
const task = await useTaskSpace("diagnose-sidebar-order");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5001/login");
await page.evaluate((pw) => {
  const u = document.querySelector('input[name="username"]');
  const p = document.querySelector('input[name="password"]');
  if (u) u.value = "alex";
  if (p) p.value = pw;
}, password);
await page.click('role:button[name="登录"]');
await page.waitForFunction(() => !location.pathname.includes("/login"), undefined, { timeout: 10000 });
await page.goto("http://127.0.0.1:5001/organisms/");
const data = await page.evaluate(() => {
  const navLinks = [...(document.querySelectorAll('aside a') || [])].map(a => ({
    text: a.textContent.replace(/\s+/g, ' ').trim(),
    href: a.getAttribute('href') || '',
  }));
  const orderLabels = [...document.querySelectorAll('[data-db-order-list] .home-cust-show')]
    .map(e => e.textContent.replace(/\s+/g, ' ').trim());
  return { url: location.href, navLinks, orderLabels };
});
const inSettingsNotSidebar = data.orderLabels.filter(label =>
  !data.navLinks.some(l => l.text === label || l.text.includes(label)));
console.log(JSON.stringify({ url: data.url, orderLabels: data.orderLabels,
  sidebarDbLinks: data.navLinks.filter(l => /^\/(inventory|stocks|organisms|colony|zebrafish|plasmids)/.test(l.href)),
  inSettingsNotSidebar }, null, 2));
console.log(inSettingsNotSidebar.length
  ? "RED: settings lists databases absent from sidebar: " + inSettingsNotSidebar.join(", ")
  : "GREEN: sidebar matches settings order");
