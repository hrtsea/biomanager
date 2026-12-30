const task = await useTaskSpace("project-new-experiment");
const page = task.page("p1");
const html = await page.evaluate(() => {
  const el = document.querySelector('input[name="feature:colony"]');
  return el ? el.closest('form').outerHTML.slice(0, 2500) : 'not found';
});
console.log(html);
