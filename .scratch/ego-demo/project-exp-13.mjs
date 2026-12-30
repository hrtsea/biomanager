const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5000/projects/1");
const s = await page.snapshot();
console.log(s.slice(s.indexOf('section\n                h2 "实验"')));
const shot = await page.screenshot({ path: "E:/steven/Documents/zotlab/biomanager/.scratch/ego-demo/project-exp-result.png" });
console.log("shot:", shot);
