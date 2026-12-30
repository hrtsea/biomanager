const task = await useTaskSpace("chem-compare-5000-5001");
const p1 = task.page("p1");
const p2 = task.page("p2");

async function login(page, url, pass) {
  await page.goto(url + "/login");
  await page.evaluate((pass) => {
    const u = document.querySelector('input[name="username"]');
    const p = document.querySelector('input[name="password"]');
    if (u) { u.value = "alex"; u.dispatchEvent(new Event('input', { bubbles: true })); }
    if (p) { p.value = pass; p.dispatchEvent(new Event('input', { bubbles: true })); }
    document.querySelector('form')?.submit();
  }, pass);
  await page.waitForFunction(() => !location.pathname.includes('/login'), undefined, { timeout: 15000 });
}

const A = "http://127.0.0.1:5000";
const B = "http://localhost:5001";
await login(p1, A, "fn0Pz9KH_QDY9vK4");
await login(p2, B, "kJc_9hWK_f4WmxGd");

const extract = (page) => page.evaluate(() => {
  const main = document.querySelector("main") || document.body;
  const txt = (main.innerText || "").replace(/\n{2,}/g, "\n").trim();
  const lines = txt.split("\n").map(s => s.trim()).filter(Boolean);
  const desc = lines.find((s, i) => i > 0 && /按名称|化学品、缓冲液|实验|配方|试剂/.test(s) && s.length > 12 && s.length < 160) || "";
  const cols = lines.slice(lines.indexOf("操作") - 1, lines.indexOf("操作") + 1);
  return {
    url: location.href,
    title: document.title,
    loggedIn: !location.pathname.includes('/login'),
    desc,
    head: lines.slice(0, 28),
    cols,
  };
});

for (const path of ["/inventory/chemicals", "/inventory/reagents", "/chem-experiments"]) {
  await p1.goto(A + path);
  console.log("=== 5000 " + path + " ===");
  console.log(JSON.stringify(await extract(p1), null, 2));
}
await p2.goto(B + "/inventory/chemicals");
console.log("=== 5001 /inventory/chemicals (still logged in?) ===");
console.log(JSON.stringify(await extract(p2), null, 2));
