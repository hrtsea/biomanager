const task = await useTaskSpace("chem-compare-5000-5001");
const p1 = task.page("p1");
const p2 = task.page("p2");
const A = "http://127.0.0.1:5000";
const B = "http://localhost:5001";
const SHOT = "E:/steven/Documents/zotlab/biomanager/.scratch/ego-demo/";

const inspect = (page) => page.evaluate(() => {
  const main = document.querySelector("main") || document.body;
  return {
    url: location.href,
    headers: [...main.querySelectorAll("th")].map(e => (e.innerText || e.textContent || "").trim().replace(/\s+/g, " ")).filter(Boolean),
    countLine: (main.innerText || "").split("\n").map(s => s.trim()).find(s => /^化学品：\d+|^试剂：\d+|^化学实验/.test(s)) || "",
    chemLinks: [...document.querySelectorAll("a[href]")]
      .map(a => ({ text: (a.textContent || "").trim().replace(/\s+/g, " "), href: a.getAttribute("href") }))
      .filter(x => /chem-|reagent|chemistry|管控|领用/i.test(x.href + " " + x.text))
      .slice(0, 30),
    presetOptions: [...main.querySelectorAll("button,label,option,a")]
      .map(e => (e.textContent || "").trim().replace(/\s+/g, " "))
      .filter(s => /reagent bottle|试剂瓶|化学试剂/i.test(s)).slice(0, 10),
  };
});

await p1.goto(A + "/inventory/chemicals");
await p2.goto(B + "/inventory/chemicals");
console.log("=== 5000 chemicals ===");
console.log(JSON.stringify(await inspect(p1), null, 2));
console.log("=== 5001 chemicals ===");
console.log(JSON.stringify(await inspect(p2), null, 2));
console.log("SHOT1", await p1.screenshot({ path: SHOT + "chem-compare-5000-chemicals.png" }));
console.log("SHOT2", await p2.screenshot({ path: SHOT + "chem-compare-5001-chemicals.png" }));

await p1.goto(A + "/chem-experiments");
console.log("=== 5000 chem-experiments links ===");
console.log(JSON.stringify(await inspect(p1), null, 2));
console.log("SHOT3", await p1.screenshot({ path: SHOT + "chem-compare-5000-chem.png" }));

await p1.goto(A + "/organisms/new");
await p2.goto(B + "/organisms/new");
console.log("=== 5000 new-db preset ===");
console.log(JSON.stringify((await inspect(p1)).presetOptions));
console.log("=== 5001 new-db preset ===");
console.log(JSON.stringify((await inspect(p2)).presetOptions));
