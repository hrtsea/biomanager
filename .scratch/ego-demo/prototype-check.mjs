const task = await useTaskSpace("recipe-drawer-prototype");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5000/static/prototype-recipe-drawer.html?variant=A");
await page.waitForSelector('button[data-load="3"]');
await page.click('button[data-load="3"]');
console.log("STATE", await page.evaluate(() => document.querySelector('#state')?.textContent));
await page.keyboard.press("ArrowRight");
console.log("AFTER_ARROW", await page.url());
console.log("STATE", await page.evaluate(() => document.querySelector('#state')?.textContent));
