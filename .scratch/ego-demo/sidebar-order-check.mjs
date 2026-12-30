const NAME = "diagnose-sidebar-order";
const spaces = await listTaskSpaces();
const entry = spaces.find(s => s.name === NAME);
const task = !entry ? await createTaskSpace(NAME) : await useTaskSpace(NAME);
const page = task.page("p1");
await page.goto("http://127.0.0.1:5000/organisms/");
const data = await page.evaluate(() => {
  const aside = document.querySelector('aside');
  const navLinks = [...(aside?.querySelectorAll('a') || [])].map(a => ({
    text: a.textContent.replace(/\s+/g, ' ').trim(),
    href: a.getAttribute('href') || '',
  }));
  const orderRows = [...document.querySelectorAll('#database-order [data-db-order-list] input[name="keys"]')]
    .map(i => i.value);
  const orderLabels = [...document.querySelectorAll('#database-order [data-db-order-list] .home-cust-show')]
    .map(e => e.textContent.replace(/\s+/g, ' ').trim());
  return { navLinks, orderRows, orderLabels };
});
const sidebarKeys = data.navLinks.filter(l => /^\/(inventory|stocks|organisms|colony|zebrafish|plasmids)/.test(l.href))
  .map(l => l.href.split('?')[0]);
const inSettingsNotSidebar = data.orderLabels.filter(label =>
  !data.navLinks.some(l => l.text.includes(label)));
console.log(JSON.stringify({ sidebarKeys, orderRows: data.orderRows, orderLabels: data.orderLabels, inSettingsNotSidebar }, null, 2));
if (inSettingsNotSidebar.length) {
  console.log("RED: settings lists databases absent from sidebar:", inSettingsNotSidebar.join(", "));
} else {
  console.log("GREEN: sidebar matches settings order");
}
