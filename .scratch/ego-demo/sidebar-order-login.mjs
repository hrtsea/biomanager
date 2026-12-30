const task = await useTaskSpace("diagnose-sidebar-order");
const page = task.page("p1");
console.log(await page.snapshot());
