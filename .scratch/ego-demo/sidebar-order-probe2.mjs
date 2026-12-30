const task = await useTaskSpace("diagnose-sidebar-order");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5001/plasmids");
const info = await page.evaluate(() => ({
  tabs: [...document.querySelectorAll('a[href^="/inventory/"]')].map(a => ({ text: a.textContent.replace(/\s+/g,' ').trim(), href: a.getAttribute('href') })),
  activeTab: [...document.querySelectorAll('[role="tab"], .tab')].map(e => e.textContent.replace(/\s+/g,' ').trim()).slice(0,20),
}));
console.log(JSON.stringify(info, null, 2));
