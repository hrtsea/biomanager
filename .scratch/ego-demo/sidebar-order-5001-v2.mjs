const fs = await import("node:fs/promises");
const password = (await fs.readFile("E:/steven/Documents/zotlab/biomanager/.scratch/compare-data/demo-password", "utf8")).trim();
const NAME = "diagnose-sidebar-order";
const spaces = await listTaskSpaces();
const entry = spaces.find(s => s.name === NAME);
const task = !entry ? await createTaskSpace(NAME) : await useTaskSpace(NAME);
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
const data = await page.evaluate(() => ({
  nav: [...document.querySelectorAll('aside a')].filter(a => /^\/(inventory|stocks|organisms|colony|zebrafish|plasmids)/.test(a.getAttribute('href')||''))
    .map(a => ({ text: a.textContent.replace(/\s+/g,' ').trim(), href: a.getAttribute('href')||'' })),
  order: [...document.querySelectorAll('[data-db-order-list] .home-cust-show')]
    .map(e => e.textContent.replace(/\s+/g,' ').trim()),
  orderKeys: [...document.querySelectorAll('[data-db-order-list] input[name="keys"]')].map(i => i.value),
}));
console.log(JSON.stringify(data, null, 2));
