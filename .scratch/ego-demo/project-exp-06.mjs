const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5000/settings");
console.log("URL:", await page.url());
const s = await page.snapshot();
console.log(s.slice(0, 6000));
