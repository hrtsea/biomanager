const NAME = "project-new-experiment";
const spaces = await listTaskSpaces();
const entry = spaces.find(s => s.name === NAME);
const task = !entry ? await createTaskSpace(NAME) : await useTaskSpace(NAME);
const page = task.page("p1");
await page.goto("http://127.0.0.1:5000/");
console.log("URL:", await page.url());
console.log(await page.snapshot());
