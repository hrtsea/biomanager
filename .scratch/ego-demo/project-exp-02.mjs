const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
await page.click('role:link[name="项目"]');
console.log("URL:", await page.url());
console.log(await page.snapshot());
