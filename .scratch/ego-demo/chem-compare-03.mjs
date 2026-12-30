const task = await useTaskSpace("chem-compare-5000-5001");
const p1 = task.page("p1");
const p2 = task.page("p2");

const extract = (page) => page.evaluate(() => {
  const main = document.querySelector("main") || document.body;
  const txt = (main.innerText || "").replace(/\n{2,}/g, "\n").trim();
  return {
    url: location.href,
    title: document.title,
    headers: [...main.querySelectorAll("h1,h2,h3")].slice(0, 12).map(e => e.textContent.trim()),
    fields: [...main.querySelectorAll("label,th[data-field],input[name],select[name]")].slice(0, 40)
      .map(e => (e.textContent || e.getAttribute("name") || "").trim()).filter(Boolean),
    text: txt.slice(0, 1400),
  };
});

for (const path of ["/inventory/chemicals", "/inventory/reagents"]) {
  await p1.goto("http://127.0.0.1:5000" + path);
  await p2.goto("http://127.0.0.1:5001" + path);
  console.log("=== 5000 " + path + " ===");
  console.log(JSON.stringify(await extract(p1), null, 2));
  console.log("=== 5001 " + path + " ===");
  console.log(JSON.stringify(await extract(p2), null, 2));
}
