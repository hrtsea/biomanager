const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
await page.click('@165');
await page.waitForFunction(() => {
  const el = document.querySelector('[data-save-status]');
  return el && /saved|已保存|保存/.test(el.textContent);
}, undefined, { timeout: 10000 }).catch(() => {});
console.log("save:", await page.evaluate(() => document.querySelector('[data-save-status]')?.textContent));
await page.goto("http://127.0.0.1:5000/projects/1");
const s = await page.snapshot();
console.log("URL:", await page.url());
console.log(s.slice(s.indexOf('header\n')));
