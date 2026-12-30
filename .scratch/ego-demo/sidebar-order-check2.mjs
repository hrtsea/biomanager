const task = await useTaskSpace("diagnose-sidebar-order");
const page = task.page("p1");
console.log("URL:", await page.url());
const info = await page.evaluate(() => ({
  orderLists: [...document.querySelectorAll('[data-db-order-list]')].map(e => e.outerHTML.slice(0, 600)),
  saveButtons: [...document.querySelectorAll('button')].filter(b => /保存顺序|Save the order/.test(b.textContent)).map(b => b.closest('form')?.getAttribute('action')),
  aside: document.querySelector('aside')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 600),
}));
console.log(JSON.stringify(info, null, 2));
