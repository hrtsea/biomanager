const task = await useTaskSpace("recipe-global-nav-prototype");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5000/static/prototype-recipe-nav.html?variant=B");
console.log("RAIL", JSON.stringify(await page.evaluate(() => {
  const r = document.querySelector('.rail');
  const n = document.querySelector('.rail-note');
  return { scrollHeight: r.scrollHeight, clientHeight: r.clientHeight, noteBottom: Math.round(n.getBoundingClientRect().bottom), winHeight: window.innerHeight };
})));
console.log("SHOT", await page.screenshot({ path: "E:/steven/Documents/zotlab/biomanager/.scratch/ego-demo/nav-prototype-B.png" }));
await page.keyboard.press("ArrowRight");
console.log("SWITCH", await page.url());
