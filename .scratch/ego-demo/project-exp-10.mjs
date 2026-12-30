const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
await page.click('@192');
console.log(await page.snapshot());
