const task = await useTaskSpace("chem-compare-5000-5001");
const p1 = task.page("p1");
const p2 = task.page("p2");
const A = "http://127.0.0.1:5000";
const B = "http://localhost:5001";

await p1.goto(A + "/notebook/recipes");
await p2.goto(B + "/notebook/recipes");

const api = async (page) => {
  const out = {};
  for (const u of ["/api/chem/cache", "/notebook/api/recipes", "/notebook/api/reaction"]) {
    const r = await page.fetch(u, { method: u.endsWith("reaction") ? "POST" : "GET", headers: { "content-type": "application/json" }, body: u.endsWith("reaction") ? "{}" : undefined });
    out[u] = { status: r.status, head: (r.body || "").slice(0, 160).replace(/\s+/g, " ") };
  }
  return out;
};
console.log("=== 5000 API ===");
console.log(JSON.stringify(await api(p1), null, 2));
console.log("=== 5001 API ===");
console.log(JSON.stringify(await api(p2), null, 2));

const recipeText = (page) => page.evaluate(() => {
  const main = document.querySelector("main") || document.body;
  const lines = (main.innerText || "").split("\n").map(s => s.trim()).filter(Boolean);
  return { url: location.href, title: document.title, head: lines.slice(0, 22) };
});
console.log("=== 5000 recipes ===");
console.log(JSON.stringify(await recipeText(p1), null, 2));
console.log("=== 5001 recipes ===");
console.log(JSON.stringify(await recipeText(p2), null, 2));
