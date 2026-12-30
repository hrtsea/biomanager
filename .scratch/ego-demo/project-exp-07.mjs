const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
await page.click('@151');
const s = await page.snapshot();
console.log(s.slice(s.indexOf('数据库'), s.indexOf('数据库') + 6000));
