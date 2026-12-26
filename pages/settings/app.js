const $ = (id) => document.getElementById(id);
const bridge = window.AstrBotPluginPage;
let state, settings, busy = false, dirty = false, jsonDirty = false;
let page = 1, pageCount = 1, searchTimer, catalog = [];
let view;
const openCommands = new Set();
const pluginTitles = new Map();
const commandCounts = new Map();

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function message(text, error = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
}

function controls() {
  const locked = busy || !state;
  $("reload").disabled = busy || !bridge;
  $("refresh").disabled = locked || dirty || jsonDirty;
  $("refresh").hidden = dirty || jsonDirty;
  $("preview").hidden = !dirty && !jsonDirty;
  $("preview").disabled = locked;
  $("save").disabled = locked || !(dirty || jsonDirty);
  $("reload").textContent = dirty || jsonDirty ? "放弃修改" : "重新读取";
  $("undo-json").disabled = $("apply-json").disabled = !jsonDirty;
  for (const tab of $("views").children) tab.disabled = locked;
  for (const section of document.querySelectorAll("section")) section.inert = locked;
  $("previous-top").disabled = $("previous").disabled = locked || page <= 1;
  $("next-top").disabled = $("next").disabled = locked || page >= pageCount;
}

function draftNotice() {
  message(dirty || jsonDirty ? "有未保存的修改，保存后将一起应用。" : "");
  controls();
}

function changed() {
  dirty = true;
  draftNotice();
}

async function run(action) {
  if (busy) return;
  busy = true;
  controls();
  try { await action(); }
  catch (error) { message(error.message || String(error), true); }
  finally { busy = false; controls(); }
}

function syncJson() {
  $("overrides").value = JSON.stringify(settings.overrides, null, 2);
  jsonDirty = false;
}

function applyJson() {
  let value;
  try { value = JSON.parse($("overrides").value); }
  catch (error) { throw new Error("JSON 格式有误，请检查括号、引号和逗号。" + error.message); }
  const isObject = x => x && typeof x === "object" && !Array.isArray(x);
  if (!isObject(value)) throw new Error("请用 JSON 对象填写各工具的覆盖规则。");
  for (const [tool, entry] of Object.entries(value)) {
    if (!tool.trim() || !isObject(entry)) throw new Error("每条规则都需要工具名和对应的配置对象。");
    for (const [key, item] of Object.entries(entry)) {
      if (key === "params" ? !isObject(item) || Object.values(item).some(v => typeof v !== "string") : typeof item !== "string") {
        throw new Error(`请检查 ${tool} 的 ${key}。说明需填写文本，params 需按参数名填写说明。`);
      }
    }
  }
  settings.overrides = value;
  jsonDirty = false;
  changed();
}

// 先合并 JSON 编辑，再切换到可视化表单，避免两份草稿相互覆盖。
function mergeJson() {
  if (!jsonDirty) return true;
  try { applyJson(); return true; }
  catch (error) {
    message(error.message, true);
    $("overrides").focus();
    return false;
  }
}

function showView(next) {
  if (!mergeJson()) return;
  view = next;
  for (const tab of $("views").children) {
    const active = tab.dataset.view === view;
    tab.setAttribute("aria-pressed", String(active));
    $(tab.dataset.view).hidden = !active;
  }
  if (view === "advanced") syncJson();
  if (view === "directory") renderCommands();
  if (view === "sources") renderPlugins();
  window.scrollTo(0, 0);
}

function adopt(loaded) {
  const next = structuredClone(loaded.settings);
  if (typeof next.overrides === "string") {
    try { next.overrides = JSON.parse(next.overrides.trim() || "{}"); }
    catch { throw new Error("覆盖规则不是有效 JSON，请先在插件基础配置中修正。"); }
  }
  if (!next.overrides || typeof next.overrides !== "object" || Array.isArray(next.overrides)) {
    throw new Error("原有覆盖规则必须是 JSON 对象。");
  }
  settings = next;
  state = loaded;
  dirty = jsonDirty = false;
  pluginTitles.clear();
  commandCounts.clear();
  for (const {name, title} of state.plugins) pluginTitles.set(name, title || name);
  catalog = state.commands.map((command, index) => {
    const {plugin, tool, params, description} = command;
    commandCounts.set(plugin, (commandCounts.get(plugin) || 0) + 1);
    const search = [pluginTitles.get(plugin), plugin, command.command, tool, description,
      ...params.flatMap(p => [p.name, p.description])].join(" ").toLowerCase();
    return {command, index, search};
  });
  const selected = $("plugin-filter").value;
  $("plugin-filter").replaceChildren(new Option("全部插件", ""));
  for (const name of [...commandCounts.keys()].sort((a, b) => a.localeCompare(b, "zh-CN", {numeric: true}))) {
    $("plugin-filter").add(new Option(pluginTitles.get(name) || name, name));
  }
  $("plugin-filter").value = commandCounts.has(selected) ? selected : "";
  openCommands.clear();
  $("summary").textContent = `已桥接 ${state.registered_count} 个工具 · 共 ${catalog.length} 条指令`;
  $("excludes").value = settings.exclude_commands.join("\n");
  $("exclude-count").textContent = settings.exclude_commands.length;
  updateSelection();
  showView(view || (settings.plugins.length ? "directory" : "sources"));
}

function updateSelection() {
  $("plugin-summary").textContent = `已选 ${settings.plugins.length}`;
}

function renderPlugins() {
  const parent = $("plugins");
  parent.replaceChildren();
  const query = $("plugin-search").value.trim().toLowerCase();
  const filter = $("plugin-mode").value;
  const selected = new Set(settings.plugins);
  for (const plugin of state.plugins) {
    const {name, title, enabled} = plugin;
    const count = commandCounts.get(name) || 0;
    if (!`${title} ${name}`.toLowerCase().includes(query)
        || (filter === "selected" && !selected.has(name))
        || (filter === "commands" && !count) || (filter === "available" && !enabled)) continue;
    const label = node("label", undefined, "check");
    const input = node("input");
    input.type = "checkbox";
    input.checked = selected.has(name);
    input.onchange = () => {
      if (input.checked) selected.add(name);
      else selected.delete(name);
      settings.plugins = [...selected];
      changed();
      updateSelection();
      if (filter === "selected") renderPlugins();
    };
    const text = node("span", title || name);
    if (title && title !== name) text.append(node("small", name));
    label.append(input, text, node("small", enabled ? `${count} 条` : "不可用"));
    parent.append(label);
  }
  if (!parent.children.length) parent.append(node("p", "没有符合条件的插件。", "empty"));
}

function inputField(parent, labelText, value, onChange) {
  const label = node("label", labelText);
  const input = node("textarea");
  input.value = value ?? "";
  input.oninput = () => onChange(input.value);
  label.append(input);
  parent.append(label);
}

function commandRow({command, index}) {
  const card = node("details", undefined, "entry");
  card.dataset.index = index;
  const summary = node("summary");
  const title = node("span", command.command || "未命名指令", "command-title");
  const badge = node("span", "专属说明", "badge");
  badge.hidden = !Object.hasOwn(settings.overrides, command.tool);
  title.append(badge, node("small", command.tool));
  summary.append(title, node("span", pluginTitles.get(command.plugin) || command.plugin, "plugin-name"),
    node("span", command.reason || (command.registered ? "已桥接" : "待注册"),
      command.reason ? "skipped" : command.registered ? "registered" : "pending"));
  card.append(summary);
  let editor;
  function buildEditor() {
    if (editor) return;
    editor = node("div", undefined, "editor");
    editor.append(node("small", command.plugin));
    if (command.inspection_error) editor.append(node("p", command.inspection_error, "error"));
    const grid = node("div", undefined, "grid");
    const override = settings.overrides[command.tool] || {};
    const reset = node("button", "移除专属说明");
    reset.disabled = badge.hidden;
    function edit(key, value, parameter = false) {
      const entry = settings.overrides[command.tool] ??= {
        description: command.description,
        params: Object.fromEntries(command.params.map(p => [p.name, p.description || ""])),
      };
      if (parameter) {
        // 顶层旧参数的优先级更高，直接更新该字段。
        if (Object.hasOwn(entry, key) && !["description", "desc", "params"].includes(key)) entry[key] = value;
        else entry.params = {...entry.params, [key]: value};
      } else entry.description = value;
      badge.hidden = reset.disabled = false;
      changed();
    }
    inputField(grid, "工具说明", override.description ?? override.desc ?? command.description,
      value => edit("description", value));
    for (const param of command.params) {
      const legacy = ["description", "desc", "params"].includes(param.name) ? undefined : override[param.name];
      inputField(grid, `${param.name}（${param.type}）`, legacy ?? override.params?.[param.name] ?? param.description,
        value => edit(param.name, value, true));
    }
    reset.onclick = () => {
      delete settings.overrides[command.tool];
      changed();
      renderCommands();
      message("已从草稿移除专属说明。保存后将重新匹配其他规则或使用原说明。");
    };
    editor.append(grid, reset);
    card.append(editor);
  }
  card.ontoggle = () => {
    if (!card.isConnected) return;
    if (card.open) { openCommands.add(index); buildEditor(); }
    else { openCommands.delete(index); editor?.remove(); editor = undefined; }
  };
  if (openCommands.has(index)) { card.open = true; buildEditor(); }
  return card;
}

function renderCommands() {
  const parent = $("commands");
  const words = $("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const plugin = $("plugin-filter").value;
  const mode = $("state-filter").value;
  const selected = new Set(settings.plugins);
  const rows = catalog.filter(({command, search}) => (!plugin || command.plugin === plugin)
    && (mode === "all" || mode === "selected" && selected.has(command.plugin)
      || mode === "registered" && command.registered
      || mode === "pending" && !command.registered && !command.reason
      || mode === "skipped" && !!command.reason
      || mode === "overridden" && Object.hasOwn(settings.overrides, command.tool))
    && words.every(word => search.includes(word) ||
      JSON.stringify(settings.overrides[command.tool] || {}).toLowerCase().includes(word)));
  const size = Number($("page-size").value);
  pageCount = Math.max(1, Math.ceil(rows.length / size));
  page = Math.min(page, pageCount);
  const start = (page - 1) * size;
  $("result-count").textContent = rows.length
    ? `显示 ${start + 1}–${Math.min(start + size, rows.length)} 条，共 ${rows.length} 条` : "0 条指令";
  $("page-number").value = page;
  $("page-number").max = pageCount;
  $("page-count").textContent = `页，共 ${pageCount} 页`;
  $("page-count-top").textContent = `${page} / ${pageCount}`;
  parent.replaceChildren(...rows.slice(start, start + size).map(commandRow));
  if (!rows.length) parent.append(node("p", catalog.length ? "没有匹配的指令，请调整搜索或筛选条件。" : "当前没有可读取的指令。", "empty"));
  controls();
}

for (const tab of $("views").children) tab.onclick = () => showView(tab.dataset.view);
$("excludes").oninput = () => {
  settings.exclude_commands = [...new Set($("excludes").value.split("\n").map(x => x.trim()).filter(Boolean))];
  $("exclude-count").textContent = settings.exclude_commands.length;
  changed();
};
function filterChanged() {
  clearTimeout(searchTimer);
  page = 1;
  renderCommands();
}
$("search").oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(filterChanged, 180);
};
$("plugin-search").oninput = renderPlugins;
$("plugin-mode").onchange = renderPlugins;
for (const id of ["plugin-filter", "state-filter", "page-size"]) $(id).onchange = filterChanged;
$("clear-filters").onclick = () => {
  $("search").value = $("plugin-filter").value = "";
  $("state-filter").value = "all";
  filterChanged();
};
$("collapse").onclick = () => {
  for (const card of $("commands").children) openCommands.delete(Number(card.dataset.index));
  renderCommands();
};
function goToPage(next) {
  if (!Number.isInteger(next)) { $("page-number").value = page; return; }
  page = Math.max(1, Math.min(pageCount, next));
  renderCommands();
  window.scrollTo(0, 0);
}
$("previous-top").onclick = $("previous").onclick = () => goToPage(page - 1);
$("next-top").onclick = $("next").onclick = () => goToPage(page + 1);
$("page-number").onchange = () => goToPage($("page-number").valueAsNumber);
$("overrides").oninput = () => { jsonDirty = true; draftNotice(); };
$("apply-json").onclick = () => {
  if (mergeJson()) message("已更新草稿，保存并应用后生效。");
};
$("undo-json").onclick = () => { syncJson(); draftNotice(); };

function reload() {
  return run(async () => {
    if (!bridge) throw new Error("请从 AstrBot 的 CmdBridge 插件页面打开指令桥接。");
    await bridge.ready();
    adopt(await bridge.apiGet("settings"));
    message("");
  });
}
$("reload").onclick = () => {
  if (dirty || jsonDirty) {
    $("discard").returnValue = "";
    $("discard").showModal();
  } else reload();
};
$("discard").onclose = () => { if ($("discard").returnValue === "discard") reload(); };
$("refresh").onclick = () => run(async () => {
  message("正在刷新桥接…");
  adopt(await bridge.apiPost("refresh", {}));
  message("已按保存的配置刷新桥接。");
});
$("preview").onclick = () => {
  if (!mergeJson()) return;
  run(async () => {
    const {changes, total} = await bridge.apiPost("settings/preview", {settings, revision: state.revision});
    const removed = changes.filter(change => change.reason).length;
    $("impact-summary").textContent = `新增 ${changes.length - removed} 条，移出 ${removed} 条。保存后预计有 ${total} 条指令符合条件。`;
    const list = $("impact-list");
    list.replaceChildren();
    let shown = 0;
    const more = node("button", "显示更多");
    function appendChanges() {
      const chunk = changes.slice(shown, shown + 50);
      const fragment = document.createDocumentFragment();
      for (const {plugin, command, reason} of chunk) {
        const row = node("div", undefined, "impact-row");
        row.append(node("span", reason ? "移出" : "新增", reason ? "error" : "registered"),
          node("span", command), node("small", reason ? `${plugin} · ${reason}` : plugin));
        fragment.append(row);
      }
      shown += chunk.length;
      more.remove();
      list.append(fragment);
      if (shown < changes.length) list.append(more);
    }
    more.onclick = appendChanges;
    appendChanges();
    if (!changes.length) list.append(node("p", "桥接范围没有变化。此处只比较指令范围，不列出说明修改。"));
    $("impact").showModal();
    list.scrollTop = 0;
  });
};
$("save").onclick = () => {
  if (!mergeJson()) return;
  run(async () => {
    message("正在保存并刷新桥接…");
    adopt(await bridge.apiPost("settings/save", {settings, revision: state.revision}));
    message(`已保存，当前已桥接 ${state.registered_count} 个工具。`);
  });
};
reload();
