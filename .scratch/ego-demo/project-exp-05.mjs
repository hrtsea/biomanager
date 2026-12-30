const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
const info = await page.evaluate(() => ({
  pjMenu: [...document.querySelectorAll('.pj-menu, details.pj-menu')].map(e => e.outerHTML.slice(0, 900)),
  newExp: [...document.querySelectorAll('a,summary,button')].filter(e => /新建实验|New experiment/.test(e.textContent)).map(e => e.outerHTML.slice(0, 400)),
  headers: [...document.querySelectorAll('header')].map(e => e.textContent.trim().slice(0, 300)),
}));
console.log(JSON.stringify(info, null, 2));
