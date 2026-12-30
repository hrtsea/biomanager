const task = await useTaskSpace("diagnose-sidebar-order");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5001/settings#databases");
await page.waitForSelector('input[name="feature:plasmids"]');
const before = await page.evaluate(() => document.querySelector('input[name="feature:plasmids"]').checked);
await page.click('input[name="feature:plasmids"]');
await page.waitForFunction(() => {
  const el = document.querySelector('[data-save-status]');
  return el && /已保存|Saved/.test(el.textContent);
}, undefined, { timeout: 8000 }).catch(() => {});
console.log("H1 probe: feature:plasmids", before, "->", await page.evaluate(() => document.querySelector('input[name="feature:plasmids"]').checked));
await page.goto("http://127.0.0.1:5001/organisms/");
const data = await page.evaluate(() => ({
  navLinks: [...document.querySelectorAll('aside a')].map(a => ({ text: a.textContent.replace(/\s+/g,' ').trim(), href: a.getAttribute('href')||'' })),
  orderLabels: [...document.querySelectorAll('[data-db-order-list] .home-cust-show')].map(e => e.textContent.replace(/\s+/g,' ').trim()),
  plasmidTabs: [...document.querySelectorAll('[data-tab-bar], .tab-strip, [role="tab"]')].map(e => e.textContent.replace(/\s+/g,' ').trim().slice(0,200)),
}));
console.log(JSON.stringify({ orderLabels: data.orderLabels,
  sidebarDbLinks: data.navLinks.filter(l => /^\/(inventory|stocks|organisms|colony|zebrafish|plasmids)/.test(l.href)),
  plasmidTabs: data.plasmidTabs }, null, 2));
