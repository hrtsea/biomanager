const task = await useTaskSpace("diagnose-sidebar-order");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5001/settings#databases");
await page.waitForSelector('input[name="feature:plasmids"]');
await page.click('input[name="feature:plasmids"]');
await page.waitForFunction(() => {
  const el = document.querySelector('[data-save-status]');
  return el && /已保存|Saved/.test(el.textContent);
}, undefined, { timeout: 8000 }).catch(() => {});
console.log("reverted feature:plasmids ->", await page.evaluate(() => document.querySelector('input[name="feature:plasmids"]').checked));
await task.finish({ keep: [] });
