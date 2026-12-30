const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
await page.click('@206');
console.log("URL:", await page.url());
const html = await page.evaluate(() => document.querySelector('#new-experiment')?.outerHTML || 'missing');
console.log(html.slice(0, 2500));
