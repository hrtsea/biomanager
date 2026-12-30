const task = await useTaskSpace("chem-compare-5000-5001");
const p1 = task.page("p1");
const p2 = task.page("p2");

const allLinks = (page) => page.evaluate(() =>
  [...document.querySelectorAll('a[href]')]
    .map(a => ({ text: (a.textContent || '').trim().replace(/\s+/g, ' '), href: a.getAttribute('href') }))
    .filter(x => x.text && x.text.length < 30)
);

console.log("=== 5001 links ===");
console.log(JSON.stringify(await allLinks(p2), null, 2));

const probe = async (page, base) => {
  const urls = ["/inventory/chemicals", "/inventory/reagents", "/chem-experiments", "/api/chem/cache", "/notebook/recipes"];
  const out = {};
  for (const u of urls) {
    const r = await page.fetch(base + u);
    const body = r.body || "";
    out[u] = { status: r.status, len: body.length, head: body.slice(0, 220).replace(/\s+/g, " ") };
  }
  return out;
};
console.log("=== 5000 probes ===");
console.log(JSON.stringify(await probe(p1, "http://127.0.0.1:5000"), null, 2));
console.log("=== 5001 probes ===");
console.log(JSON.stringify(await probe(p2, "http://127.0.0.1:5001"), null, 2));
