// Seção Abas: lista, filtros, seleção múltipla e ações por linha.
import { button, empty, fail, favicon, formatNumber, h, icon, menu, notify, plural, run, swap } from "./dom.js";

const logic = globalThis.TabHarborTabs;
const { hostOf } = globalThis.TabHarborUrl;
const VIEW_KEY = "tabHarborView";
const FILTERS = [["all", "Todas"], ["audible", "Com som"], ["pinned", "Fixadas"], ["duplicates", "Duplicadas"], ["suspended", "Suspensas"]];
const EVENTS = ["onCreated", "onUpdated", "onRemoved", "onActivated", "onMoved", "onAttached", "onDetached", "onReplaced"];

function readView() {
  try { return { scope: "window", groupBy: "site", ...JSON.parse(localStorage.getItem(VIEW_KEY)) }; } catch { return { scope: "window", groupBy: "site" }; }
}

export function createTabs(ctx) {
  let all = [];
  let groups = new Map();
  let filter = "all";
  let timer = null;
  const view = readView();
  const selected = new Set();

  const chips = h("div", { class: "chips", role: "group", "aria-label": "Filtrar abas" });
  const viewButton = button("Organizar a lista", { name: "sort", iconOnly: true, "aria-haspopup": "menu", onclick: () => openViewMenu() });
  const list = h("div", { class: "list", id: "tab-list" });
  const bar = h("div", { class: "bar" });
  const element = h("section", { class: "section", "aria-label": "Abas" }, h("div", { class: "toolbar" }, chips, viewButton), list, bar);

  const isElsewhere = (tab) => tab.windowId !== ctx.windowId;
  // Com uma aba de outra janela na seleção, a lista mostra todas as janelas, sem mudar a preferência.
  const scope = () => (all.some((tab) => selected.has(tab.id) && isElsewhere(tab)) ? "all" : view.scope);
  const scoped = () => (scope() === "window" ? all.filter((tab) => tab.windowId === ctx.windowId) : all);
  const target = () => ({ windowId: scope() === "window" ? ctx.windowId : undefined });

  async function load() {
    const [tabs, tabGroups] = await Promise.all([chrome.tabs.query({ windowType: "normal" }), chrome.tabGroups.query({})]);
    all = tabs;
    groups = new Map(tabGroups.map((group) => [group.id, group]));
    const alive = new Set(all.map((tab) => tab.id));
    for (const id of selected) if (!alive.has(id)) selected.delete(id);
  }
  // Junta os eventos de 80 ms, sem recomeçar a contagem: uma página que não para de mudar não segura a lista.
  function schedule() {
    timer ??= setTimeout(() => { timer = null; load().then(() => ctx.changed("tabs")).catch(fail); }, 80);
  }

  function setView(patch) {
    Object.assign(view, patch);
    if (patch.scope === "window") all.filter(isElsewhere).forEach((tab) => selected.delete(tab.id));
    ctx.changed("tabs");
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch { notify("A lista mudou, mas o navegador não deixou gravar: a escolha não será lembrada.", { error: true }); }
  }
  function openViewMenu() {
    const windowId = ctx.windowId;
    menu(viewButton, [
      { heading: "Mostrar" },
      { label: "Esta janela", checked: scope() === "window", run: () => setView({ scope: "window" }) },
      { label: "Todas as janelas", checked: scope() === "all", run: () => setView({ scope: "all" }) },
      { heading: "Separar a lista por" },
      { label: "Site", checked: view.groupBy === "site", run: () => setView({ groupBy: "site" }) },
      { label: "Ordem no navegador", checked: view.groupBy === "window", run: () => setView({ groupBy: "window" }) },
      { heading: "Reordenar as abas desta janela" },
      { label: "Por título", name: "sort", run: () => run("tabs.sort", { windowId, by: "title" }) },
      { label: "Por site", name: "globe", run: () => run("tabs.sort", { windowId, by: "site" }) },
      { label: "Usadas há menos tempo", name: "clock", run: () => run("tabs.sort", { windowId, by: "recent" }) },
    ]);
  }

  async function activate(tab) {
    try {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      if (ctx.surface === "popup") window.close();
    } catch (error) { fail(error); }
  }
  function toggleSelection(tab) {
    if (!selected.delete(tab.id)) {
      selected.add(tab.id);
      // Escolhida na busca, a aba pode estar fora do filtro: ele se abre para ela continuar à vista.
      if (!logic.filterTabs(scoped(), filter).some((item) => item.id === tab.id)) filter = "all";
    }
    ctx.changed();
  }
  function openRowMenu(anchor, tab) {
    const ids = [tab.id];
    const address = tab.url || tab.pendingUrl;
    menu(anchor, [
      { label: selected.has(tab.id) ? "Tirar da seleção" : "Selecionar", name: "check", run: () => toggleSelection(tab) },
      { label: tab.pinned ? "Soltar" : "Fixar", name: "pin", run: () => run("tabs.pin", { ids, value: !tab.pinned }) },
      { label: tab.mutedInfo?.muted ? "Ligar o som" : "Silenciar", name: tab.mutedInfo?.muted ? "sound" : "mute", run: () => run("tabs.mute", { ids, value: !tab.mutedInfo?.muted }) },
      { label: "Duplicar", name: "copy", run: () => run("tabs.duplicate", { id: tab.id }) },
      { label: "Suspender para liberar memória", name: "sleep", disabled: tab.active || tab.discarded || tab.audible, run: () => run("tabs.suspend", { ids }) },
      { label: "Mover para outra janela", name: "window", run: () => run("tabs.toWindow", { ids }) },
      tab.groupId >= 0 && { label: "Tirar do grupo", name: "group", run: () => run("tabs.ungroup", { ids }) },
      { label: "Copiar endereço", name: "copy", disabled: !address, run: () => navigator.clipboard.writeText(address).then(() => notify("Endereço copiado."), () => notify("O navegador não deixou copiar.", { error: true })) },
      { label: "Fechar", name: "close", danger: true, run: () => run("tabs.close", { ids }) },
    ]);
  }

  function row(tab) {
    const title = tab.title || tab.url || "Nova aba";
    const group = groups.get(tab.groupId);
    const muted = tab.mutedInfo?.muted;
    const isSelected = selected.has(tab.id);
    const marks = [tab.active && "aba ativa", tab.pinned && "fixada", muted && "sem som", tab.discarded && "suspensa", group && `grupo ${group.title || "sem nome"}`, isSelected && "selecionada"].filter(Boolean);
    return h("div", { class: `row${tab.active ? " is-active" : ""}${isSelected ? " is-selected" : ""}${tab.discarded ? " is-suspended" : ""}`, "data-tab": tab.id },
      h("input", { type: "checkbox", class: "row-check", "data-act": "check", checked: isSelected, tabIndex: -1, "aria-label": `Selecionar ${title}`, onchange: () => toggleSelection(tab) }),
      h("button", {
        type: "button", class: "row-main", "data-act": "main", title: `${title}\n${tab.url}`, "aria-current": tab.active ? "true" : null,
        onclick: (event) => (event.metaKey || event.ctrlKey ? toggleSelection(tab) : activate(tab)),
        onauxclick: (event) => { if (event.button === 1) run("tabs.close", { ids: [tab.id] }); },
        onkeydown: (event) => {
          if (event.key === "Delete" || event.key === "Backspace") {
            event.preventDefault();
            // O foco passa para a linha seguinte: a tecla presa fecharia uma aba atrás da outra.
            if (!event.repeat) run("tabs.close", { ids: [tab.id] });
          }
          if (event.key === " ") { event.preventDefault(); toggleSelection(tab); }
        },
      },
        favicon(tab.url),
        h("span", { class: "row-text" }, h("span", { class: "row-title" }, title), h("span", { class: "row-sub" }, group && h("i", { class: "dot", "data-color": group.color, title: `Grupo ${group.title || "sem nome"}` }), hostOf(tab.url) || tab.url)),
        marks.length > 0 && h("span", { class: "sr-only" }, marks.join(", ")),
        tab.pinned && icon("pin"), tab.discarded && icon("sleep")),
      (tab.audible || muted) && button(muted ? `Ligar o som de ${title}` : `Silenciar ${title}`, { name: muted ? "mute" : "sound", iconOnly: true, class: "is-lit", "data-act": "sound", onclick: () => run("tabs.mute", { ids: [tab.id], value: !muted }) }),
      button(`Mais ações para ${title}`, { name: "more", iconOnly: true, class: "row-action", "data-act": "more", "aria-haspopup": "menu", onclick: (event) => openRowMenu(event.currentTarget, tab) }),
      button(`Fechar ${title}`, { name: "close", iconOnly: true, class: "row-action", "data-act": "close", onclick: () => run("tabs.close", { ids: [tab.id] }) }));
  }

  function sections(tabs) {
    if (view.groupBy === "site") {
      return [...logic.groupByDomain(tabs)].sort(([siteA, a], [siteB, b]) => Number(siteA === "Outros") - Number(siteB === "Outros") || b.length - a.length).map(([site, items]) => [site === "Outros" ? "Outras páginas" : site, items]);
    }
    const byWindow = Map.groupBy(tabs, (tab) => tab.windowId);
    // Conta todas as janelas, até as que o filtro esconde: o número de cada uma não muda com o filtro.
    const order = [...new Set(all.map((tab) => tab.windowId))].sort((a, b) => Number(b === ctx.windowId) - Number(a === ctx.windowId) || a - b);
    return order.map((id, index) => [id === ctx.windowId ? "Esta janela" : `Janela ${index + 1}`, (byWindow.get(id) || []).sort((a, b) => a.index - b.index)]).filter(([, items]) => items.length);
  }

  function renderChips(tabs) {
    swap(chips, FILTERS.map(([id, label]) => {
      const count = logic.filterTabs(tabs, id).length;
      if (!count && id !== "all" && id !== filter) return null;
      return h("button", { type: "button", class: "chip", "aria-pressed": String(filter === id), "data-filter": id, "data-act": id, onclick: () => { filter = id; render(); } }, label, h("b", {}, formatNumber(count)));
    }));
  }
  function renderBar(tabs) {
    if (!selected.size) {
      const duplicates = logic.duplicateTabs(tabs).length;
      swap(bar, [
        button(duplicates ? `Fechar ${plural(duplicates, "duplicada", "duplicadas")}` : "Sem duplicadas", { name: "copy", kind: duplicates ? "accent" : "ghost", disabled: !duplicates, id: "close-duplicates", onclick: () => run("tabs.closeDuplicates", target()) }),
        button(scope() === "all" ? "Agrupar esta janela" : "Agrupar por site", { name: "group", title: "Cria um grupo para cada site com duas ou mais abas nesta janela", id: "group-by-site", onclick: () => run("tabs.groupBySite", { windowId: ctx.windowId }) }),
        button("Reabrir as últimas abas fechadas", { name: "undo", iconOnly: true, id: "undo-close", onclick: () => run("tabs.undo") })]);
      return;
    }
    const ids = [...selected];
    const chosen = all.filter((tab) => selected.has(tab.id));
    const pinned = chosen.every((tab) => tab.pinned);
    const act = async (type, payload) => { if (await run(type, { ids, ...payload })) { selected.clear(); ctx.changed(); } };
    swap(bar, [
      h("strong", { class: "bar-count", role: "status" }, plural(ids.length, "selecionada", "selecionadas")),
      button("Agrupar", { name: "group", iconOnly: true, onclick: () => act("tabs.group") }),
      button(pinned ? "Soltar" : "Fixar", { name: "pin", iconOnly: true, onclick: () => act("tabs.pin", { value: !pinned }) }),
      button("Suspender", { name: "sleep", iconOnly: true, onclick: () => act("tabs.suspend") }),
      button("Mover para outra janela", { name: "window", iconOnly: true, onclick: () => act("tabs.toWindow") }),
      button("Fechar", { name: "close", kind: "danger", id: "close-selected", onclick: () => act("tabs.close") }),
      button("Cancelar seleção", { name: "deselect", iconOnly: true, onclick: () => { selected.clear(); ctx.changed(); } })]);
  }

  function render() {
    const before = scope();
    const tabs = scoped();
    if (filter !== "all" && !logic.filterTabs(tabs, filter).length) filter = "all";
    const shown = logic.filterTabs(tabs, filter);
    // Só fica selecionado o que está à vista: fechar em lote não pode levar uma aba escondida pelo filtro.
    const visible = new Set(shown.map((tab) => tab.id));
    for (const id of selected) if (!visible.has(id)) selected.delete(id);
    if (scope() !== before) { ctx.changed("tabs"); return; }
    renderChips(tabs);
    renderBar(tabs);
    list.classList.toggle("is-selecting", selected.size > 0);
    const block = ([title, items]) => h("div", { class: "group", role: "group", "aria-label": title },
      h("h2", { class: "group-title" }, title, h("span", {}, formatNumber(items.length))), items.map(row));
    swap(list, shown.length ? sections(shown).map(block) : [empty("tabs", "Nenhuma aba aberta aqui", "Abra uma página e ela aparece nesta lista.")]);
  }

  for (const name of EVENTS) chrome.tabs[name].addListener(schedule);
  for (const name of ["onCreated", "onUpdated", "onRemoved"]) chrome.tabGroups[name].addListener(schedule);

  return {
    element, load, render, row, toggleSelection, activate,
    count: () => scoped().length,
    search: (query) => logic.searchTabs(all, query),
    others: () => all.filter((tab) => tab.windowId === ctx.windowId && !tab.active && !tab.pinned),
    audible: () => all.filter((tab) => tab.audible && !tab.mutedInfo?.muted),
  };
}
