const task = await createTaskSpace("chem-compare-5000-5001");
const p1 = task.page("p1");
await p1.goto("http://127.0.0.1:5000/login");
const p2 = await task.newPage();
await p2.goto("http://127.0.0.1:5001/login");

async function login(page, user, pass) {
  await page.evaluate(({ user, pass }) => {
    const u = document.querySelector('input[name="username"]');
    const p = document.querySelector('input[name="password"]');
    if (u) { u.value = user; u.dispatchEvent(new Event('input', { bubbles: true })); }
    if (p) { p.value = pass; p.dispatchEvent(new Event('input', { bubbles: true })); }
    const form = document.querySelector('form');
    if (form) form.submit();
  }, { user, pass });
  await page.waitForFunction(() => !location.pathname.includes('/login'), undefined, { timeout: 15000 });
}

await login(p1, "alex", "fn0Pz9KH_QDY9vK4");
await login(p2, "alex", "kJc_9hWK_f4WmxGd");

const navOf = (page) => page.evaluate(() => ({
  url: location.href,
  title: document.title,
  nav: [...document.querySelectorAll('nav a[href], aside a[href], [data-rail-order] a[href], .sidebar a[href]')]
    .map(a => ({ text: (a.textContent || '').trim().replace(/\s+/g, ' '), href: a.getAttribute('href') }))
    .filter((x, i, arr) => arr.findIndex(y => y.href === x.href && y.text === x.text) === i),
  chemLinks: [...document.querySelectorAll('a[href]')]
    .map(a => ({ text: (a.textContent || '').trim().replace(/\s+/g, ' '), href: a.getAttribute('href') }))
    .filter(x => /chem|试剂|化学|配方|formulation|reaction|utilities/i.test(x.href + ' ' + x.text)),
}));

console.log("=== 5000 ===");
console.log(JSON.stringify(await navOf(p1), null, 2));
console.log("=== 5001 ===");
console.log(JSON.stringify(await navOf(p2), null, 2));
