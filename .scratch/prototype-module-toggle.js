
// ── 可搬运的纯 logic module（无 DOM，无持久化）───────────────────────────
// 模拟三个彼此独立、在不同时机更新的「生效层」：
//   savedSetting   设置页/管理 API 写入的期望值（数据库设置项）
//   backendActive  当前进程启动时从 savedSetting ?? envDefault 加载的注册表
//   frontendShipped 浏览器当前下载的 notebook-app.js 里编译进去的模块块
// 规则：后端注册表与前端静态产物都在启动/构建时固定，写设置项本身不改变二者。
const ModuleToggle = (() => {
  const initial = () => ({
    envDefault: "chem",
    savedSetting: null,       // null = 未设置，沿用启动环境变量
    backendActive: "chem",
    frontendShipped: "chem",
    schemaTables: "chem_* 表与迁移链保留（不删除数据）",
    lastAction: "初始状态：仅环境变量 chem",
  });

  function reduce(state, action) {
    switch (action.type) {
      case "SAVE_CHEM":
        return { ...state, savedSetting: "chem", lastAction: "设置页 / 管理 API：保存为「启用 chem」" };
      case "SAVE_EMPTY":
        return { ...state, savedSetting: "", lastAction: "设置页 / 管理 API：保存为「禁用全部」" };
      case "CLEAR_SAVED":
        return { ...state, savedSetting: null, lastAction: "清除设置项：恢复由启动环境变量决定" };
      case "SET_ENV_EMPTY":
        return { ...state, envDefault: "", lastAction: "启动环境变量改为空（下次重启生效）" };
      case "SET_ENV_CHEM":
        return { ...state, envDefault: "chem", lastAction: "启动环境变量改为 chem（下次重启生效）" };
      case "RESTART":
        return { ...state, backendActive: state.savedSetting === null ? state.envDefault : state.savedSetting,
                 lastAction: "重启服务：按「设置项 ?? 环境变量」重新加载后端注册表" };
      case "REBUILD":
        return { ...state, frontendShipped: state.backendActive,
                 lastAction: "按当前后端设置重建前端产物并设置新版本" };
      case "RESET":
        return initial();
      default:
        return state;
    }
  }

  function summary(state) {
    const want = state.savedSetting === null ? state.envDefault : state.savedSetting;
    const backendOk = state.backendActive === want;
    const frontendOk = state.frontendShipped === state.backendActive;
    if (backendOk && frontendOk) {
      return { level: "ok", title: "一致：设置、服务与界面相符",
               detail: want ? "化学域已启用并可见。" : "化学域已禁用，路由与界面回到原厂 3.6.4；数据表仍在。" };
    }
    if (!backendOk) {
      return { level: "bad", title: "未生效：服务仍在运行旧注册表",
               detail: "设置项已写入，但已启动的进程不会重新注册蓝图/导航/钩子 → 必须重启服务。" };
    }
    return { level: "bad", title: "半生效：服务已切换，浏览器仍是旧界面",
             detail: "前端 Reaction 块在构建时编译进 notebook-app.js → 必须重建前端并刷新页面。" };
  }

  return { initial, reduce, summary };
})();

// ── 一次性 HTML shell（只读 state，只发 action）──────────────────────────
let state = ModuleToggle.initial();
let tab = 0;
let stepsDone = new Set();

const actions = [
  { label: "设置页 / API：启用化学域", action: { type: "SAVE_CHEM" }, primary: true },
  { label: "设置页 / API：禁用全部", action: { type: "SAVE_EMPTY" }, primary: true },
  { label: "清除设置项（回退到环境变量）", action: { type: "CLEAR_SAVED" } },
  { label: "改启动环境变量为空", action: { type: "SET_ENV_EMPTY" } },
  { label: "改启动环境变量为 chem", action: { type: "SET_ENV_CHEM" } },
  { label: "重启服务", action: { type: "RESTART" } },
  { label: "重建前端产物", action: { type: "REBUILD" } },
  { label: "重置演示", action: { type: "RESET" } },
];

const scenarios = [
  {
    title: "1 · 通过管理 API 干净地禁用",
    desc: "管理员在设置页点「禁用化学域」，然后按正确顺序让改动生效。观察为什么要点两次后续动作。",
    steps: [
      { label: "调用管理 API：禁用全部", action: { type: "SAVE_EMPTY" } },
      { label: "重启服务", action: { type: "RESTART" } },
      { label: "重建前端产物", action: { type: "REBUILD" } },
    ],
  },
  {
    title: "2 · 棘手的边角：只保存设置就以为禁用成功",
    desc: "最常见的误解。保存返回 200，但服务没重启、浏览器还是旧包——页面上仍能看到化学域。",
    steps: [
      { label: "调用管理 API：禁用全部", action: { type: "SAVE_EMPTY" } },
      { label: "打开页面看看（无动作）", action: { type: "NONE" } },
    ],
  },
  {
    title: "3 · 冲突：环境变量与数据库设置不一致",
    desc: "运维用 BIOMANAGER_MODULES=\"\" 启动，而数据库设置项写着 chem。看优先级如何决定实际状态。",
    steps: [
      { label: "改启动环境变量为空", action: { type: "SET_ENV_EMPTY" } },
      { label: "设置页 / API：启用化学域", action: { type: "SAVE_CHEM" } },
      { label: "重启服务", action: { type: "RESTART" } },
    ],
  },
  {
    title: "4 · 回退到「一处开关」",
    desc: "清掉数据库设置，让启动环境变量重新成为唯一来源。",
    steps: [
      { label: "清除设置项", action: { type: "CLEAR_SAVED" } },
      { label: "重启服务", action: { type: "RESTART" } },
      { label: "重建前端产物", action: { type: "REBUILD" } },
    ],
  },
];

function dispatch(action) {
  if (action && action.type !== "NONE") state = ModuleToggle.reduce(state, action);
  render();
}

function render() {
  const show = (v) => (v === "" || v === null ? "（空 · 无模块）" : v);
  const fields = [
    ["启动环境变量（默认）", show(state.envDefault), "进程启动时的回退值"],
    ["保存的设置项（期望）", state.savedSetting === null ? "未设置 → 沿用环境变量" : show(state.savedSetting), "设置页 / 管理 API 写入"],
    ["正在运行的服务（已生效）", show(state.backendActive), "蓝图、导航、注册表在启动时固定"],
    ["浏览器界面（已发布）", show(state.frontendShipped), "notebook-app.js 构建时固定"],
    ["数据库结构", state.schemaTables, "禁用不删表、不回退迁移"],
  ];
  document.getElementById("state").innerHTML = fields.map(([k, v, sub]) =>
    `<div class="card"><span class="k">${k}</span><span class="v ${v.includes("chem") ? "on" : "off"}">${v}</span><span class="sub">${sub}</span></div>`
  ).join("");
  const s = ModuleToggle.summary(state);
  const status = document.getElementById("status");
  status.className = "status" + (s.level === "bad" ? " bad" : "");
  status.innerHTML = `<b>${s.title}</b>${s.detail}`;
  document.getElementById("last").textContent = "刚刚发生：" + state.lastAction;

  document.getElementById("free").innerHTML = actions.map(a =>
    `<button class="${a.primary ? "primary" : ""}" data-free="${a.label}">${a.label}</button>`).join("");
  document.querySelectorAll("[data-free]").forEach(btn => btn.onclick = () =>
    dispatch(actions.find(a => a.label === btn.textContent).action));

  document.getElementById("tabs").innerHTML = scenarios.map((sc, i) =>
    `<button class="tab ${i === tab ? "active" : ""}" data-tab="${i}">${sc.title}</button>`).join("");
  document.querySelectorAll("[data-tab]").forEach(btn => btn.onclick = () => {
    tab = Number(btn.dataset.tab); stepsDone = new Set(); state = ModuleToggle.initial(); render();
  });

  const sc = scenarios[tab];
  document.getElementById("scenario").innerHTML =
    `<p>${sc.desc}</p>` + sc.steps.map((st, i) =>
      `<div class="step ${stepsDone.has(i) ? "done" : ""}"><span class="num">${i + 1}.</span>` +
      `<button data-step="${i}">${st.label}</button></div>`).join("");
  document.querySelectorAll("[data-step]").forEach(btn => btn.onclick = () => {
    const i = Number(btn.dataset.step); stepsDone.add(i); dispatch(sc.steps[i].action);
  });
}
render();
