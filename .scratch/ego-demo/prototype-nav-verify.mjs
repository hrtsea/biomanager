const NAME = "recipe-global-nav-prototype";
const spaces = await listTaskSpaces();
const entry = spaces.find((s) => s.name === NAME);
const task = !entry
  ? await createTaskSpace(NAME)
  : entry.ownership === "user"
    ? await claimTaskSpace(NAME)
    : entry.ownership === "agentDelegatedToUser"
      ? await takeOverTaskSpace(NAME)
      : await useTaskSpace(NAME);
const page = task.page("p1");
const base = "http://127.0.0.1:5000/static/prototype-recipe-nav.html";
for (const v of ["A", "B", "C"]) {
  await page.goto(base + "?variant=" + v);
  await page.waitForSelector("#state");
  console.log("VARIANT", v, JSON.stringify(await page.evaluate(() => ({
    railWidth: document.querySelector('.rail')?.getBoundingClientRect().width,
    contentWidth: document.querySelector('.content')?.getBoundingClientRect().width,
    catalogWidth: document.querySelector('.catalog')?.getBoundingClientRect().width || 0,
    navLinks: [...document.querySelectorAll('.rail .nav')].map((n) => n.textContent.trim()),
    state: document.querySelector('#state')?.textContent,
  }))));
  console.log("SHOT", await page.screenshot({ path: `E:/steven/Documents/zotlab/biomanager/.scratch/ego-demo/nav-prototype-${v}.png` }));
}
// Interaction check on B: pick a recipe from the sidebar tree and insert
await page.goto(base + "?variant=B");
await page.waitForSelector(".rail .nav.sub[data-pick]");
console.log("PICK", await page.evaluate(() => {
  const b = document.querySelector('.rail .nav.sub[data-pick]');
  b.click();
  return document.querySelector('.content h2')?.textContent;
}));
console.log("INSERT", await page.evaluate(() => {
  document.querySelector('[data-insert]')?.click();
  return document.querySelector('.done')?.textContent;
}));
await page.keyboard.press("ArrowRight");
console.log("SWITCH_URL", await page.url());
