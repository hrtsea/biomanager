const NAME = "recipe-drawer-prototype";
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

await page.goto("http://127.0.0.1:5000/static/prototype-recipe-drawer.html?variant=A");
await page.waitForSelector('button[data-load="3"]');
await page.click('button[data-load="3"]');
const loaded = await page.evaluate(() => ({
  loaded: window.S ? undefined : null,
  editorText: document.querySelector('.editor')?.textContent?.slice(0, 200),
  badge: document.querySelector('[data-loaded]')?.textContent,
  body: document.body.innerText.slice(0, 400),
}));
console.log("LOAD", JSON.stringify(loaded));

await page.keyboard.press("ArrowRight");
console.log("SWITCH_URL", await page.url());
console.log("GEOM", JSON.stringify(await page.evaluate(() => ({
  editor: document.querySelector('.editor')?.getBoundingClientRect().width,
  drawerHidden: document.querySelector('.drawer')?.hidden,
  dockHidden: document.querySelector('.dock')?.hidden,
}))));
