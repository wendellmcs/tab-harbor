// Seção Abas: lista, filtros, seleção múltipla e ações por linha.
import { ask, button, createBlocks, describe, empty, fail, favicon, formatNumber, formatSince, h, icon, menu, notify, plural, run, send, swap, swatches, t } from "./dom.js";
import { drag } from "./drag.js";

const logic = globalThis.TabHarborTabs;
const { hostOf } = globalThis.TabHarborUrl;
const VIEW_KEY = "tabHarborView";
const FILTERS = [["all", t("filterAll")], ["audible", t("filterAudible")], ["pinned", t("filterPinned")], ["duplicates", t("filterDuplicates")], ["suspended", t("filterSuspended")]];
// Mudam a lista ou a ordem: pedem uma leitura completa. onUpdated e onActivated trazem o que mudou.
const EVENTS = ["onCreated", "onRemoved", "onMoved", "onAttached", "onDetached", "onReplaced"];
const PACE_MS = 80;
const RECHECK_MS = 1000;
const FIRST_ROWS = 40; // enchem a tela mais alta
const FOLLOW_MS = 600;
// Na ordem do navegador, arrastar é o esperado; nas outras, um clique tremido não pode virar arraste.
const DRAG_SLOP = 5;
const FAR_SLOP = 24;

// Na primeira pintura entram só as linhas que cabem na tela; o resto vem logo depois.
export function firstRows(parts) {
  let room = FIRST_ROWS;
  return parts.map((part) => { const shown = part.items.slice(0, room); room -= shown.length; return { ...part, shown }; }).filter(({ shown, items }) => shown.length || !items.length);
}

function readView() {
  const standard = { scope: "window", groupBy: "window" };
  try { return { ...standard, ...JSON.parse(localStorage.getItem(VIEW_KEY)) }; } catch { return standard; }
}

export function createTabs(ctx) {
  let all = [];
  let groups = new Map();
  let filter = "all";
  const view = readView();
  const selected = new Set();

  const chips = h("div", { class: "chips", role: "group", "aria-label": t("filterTabs") });
  const rows = createRows();
  const blocks = createBlocks();
  const viewButton = button(t("organizeList"), { name: "sort", iconOnly: true, "aria-haspopup": "menu", onclick: () => openViewMenu() });
  const list = h("div", { class: "list", id: "tab-list" });
  const bar = h("div", { class: "bar" });
  const element = h("section", { class: "section", "aria-label": t("tabs") }, h("div", { class: "toolbar" }, chips, viewButton), list);

  const isElsewhere = (tab) => tab.windowId !== ctx.windowId;
  // Com uma aba de outra janela na seleção, a lista mostra todas as janelas, sem mudar a preferência.
  const scope = () => (all.some((tab) => selected.has(tab.id) && isElsewhere(tab)) ? "all" : view.scope);
  const scoped = () => (scope() === "window" ? all.filter((tab) => tab.windowId === ctx.windowId) : all);
  const target = () => ({ windowId: scope() === "window" ? ctx.windowId : undefined });

  async function load(early) {
    const [tabs, tabGroups] = await Promise.all(early ? [early.tabs, early.groups] : [chrome.tabs.query({ windowType: "normal" }), chrome.tabGroups.query({})]);
    // O que mudou entre o pedido adiantado e esta tela existir não gerou aviso aqui: confere em seguida.
    if (early) recheckSoon();
    all = tabs;
    groups = new Map(tabGroups.map((group) => [group.id, group]));
    const alive = new Set(all.map((tab) => tab.id));
    for (const id of selected) if (!alive.has(id)) drop(id);
  }
  // O primeiro evento age na hora; os seguintes esperam o intervalo, sem recomeçar a contagem:
  // uma página que não para de mudar não segura a lista.
  function paced(action) {
    let timer = null;
    let last = -Infinity;
    return () => { timer ??= setTimeout(() => { timer = null; last = performance.now(); action(); }, Math.max(0, last + PACE_MS - performance.now())); };
  }
  const redraw = paced(() => ctx.changed("tabs"));
  let reading = false;
  let missed = false;
  const read = paced(async () => {
    // Um evento durante a leitura pode ter ficado fora dela: lê de novo em seguida.
    if (reading) { missed = true; return; }
    reading = true;
    missed = false;
    try { await load(); redraw(); } catch (error) { fail(error); } finally { reading = false; }
    if (missed) read();
  });
  // Confere com o navegador pouco depois: a memória nunca fica diferente dele por muito tempo.
  let recheck = null;
  function recheckSoon() { recheck ??= setTimeout(() => { recheck = null; read(); }, RECHECK_MS); }
  function patched(known) {
    if (known) redraw();
    if (!known || reading) { missed = true; read(); }
    recheckSoon();
  }
  function updated(id, change, tab) {
    const at = all.findIndex((item) => item.id === id);
    if (at >= 0) all[at] = tab;
    patched(at >= 0);
  }
  function activated({ tabId, windowId }) {
    const known = all.some((tab) => tab.id === tabId);
    if (known) for (const tab of all) if (tab.windowId === windowId) tab.active = tab.id === tabId;
    if (known) all.find((tab) => tab.id === tabId).lastAccessed = Date.now();
    patched(known);
  }

  function setView(patch) {
    Object.assign(view, patch);
    if (patch.scope === "window") all.filter(isElsewhere).forEach((tab) => drop(tab.id));
    ctx.changed("tabs");
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch { notify(t("viewNotSaved"), { error: true }); }
  }
  function openViewMenu() {
    const windowId = ctx.windowId;
    menu(viewButton, [
      { heading: t("menuShow") },
      { label: t("thisWindow"), checked: scope() === "window", run: () => setView({ scope: "window" }) },
      { label: t("allWindows"), checked: scope() === "all", run: () => setView({ scope: "all" }) },
      { heading: t("menuSplitBy") },
      { label: t("browserOrder"), checked: view.groupBy === "window", run: () => setView({ groupBy: "window" }) },
      { label: t("site"), checked: view.groupBy === "site", run: () => setView({ groupBy: "site" }) },
      { heading: t("menuReorder") },
      { label: t("byTitle"), name: "sort", run: () => run("tabs.sort", { windowId, by: "title" }) },
      { label: t("bySite"), name: "globe", run: () => run("tabs.sort", { windowId, by: "site" }) },
      { label: t("byRecent"), name: "clock", run: () => run("tabs.sort", { windowId, by: "recent" }) },
      { separator: true },
      { label: t("cmdGroupBySite"), name: "group", id: "group-by-site", run: () => run("tabs.groupBySite", { windowId }) },
      { label: t("reopenLast"), name: "undo", id: "undo-close", run: () => run("tabs.undo") },
    ]);
  }

  async function activate(tab) {
    try {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      if (ctx.surface === "popup") window.close();
    } catch (error) { fail(error); }
  }
  // Última linha marcada à mão e a seleção daquele momento: a faixa com Shift parte dela e pode encolher.
  let anchor = null;
  // Quem sai da seleção porque deixou a tela sai também da faixa: Shift não a traz de volta.
  function drop(id) { selected.delete(id); anchor?.base.delete(id); }
  function selectRange(tab, node, from) {
    const order = [...node.closest(".list").querySelectorAll(".row[data-tab]")].map((row) => Number(row.dataset.tab));
    if (!anchor || !order.includes(anchor.id)) anchor = { id: Number(from?.dataset.tab) || tab.id, base: new Set(selected) };
    const [first, last] = [order.indexOf(anchor.id), order.indexOf(tab.id)].sort((a, b) => a - b);
    selected.clear();
    for (const id of [...anchor.base, ...order.slice(first, last + 1)]) selected.add(id);
    unhide();
    ctx.changed();
  }
  // Escolhida na busca, a aba pode estar fora do filtro: ele se abre para ela continuar à vista.
  function unhide() {
    const visible = new Set(logic.filterTabs(scoped(), filter).map((tab) => tab.id));
    if ([...selected].some((id) => !visible.has(id))) filter = "all";
  }
  function clearSelection() {
    const had = selected.size > 0;
    selected.clear();
    anchor = null;
    if (had) ctx.changed();
    return had;
  }
  function toggleSelection(tab) {
    if (!selected.delete(tab.id)) selected.add(tab.id);
    unhide();
    anchor = { id: tab.id, base: new Set(selected) };
    ctx.changed();
  }

  // ---------- mudar de lugar ----------
  const inOrder = () => view.groupBy === "window";
  const inWindow = (windowId) => all.filter((tab) => tab.windowId === windowId).sort((a, b) => a.index - b.index);
  // Quem está na seleção vai junto.
  const together = (id) => (selected.has(id) ? [...selected] : [id]);
  function offerOrder() {
    notify(t("orderNeeded"), { action: { label: t("orderShow"), run: () => { setView({ groupBy: "window" }); ctx.go("tabs"); } } });
  }
  // A linha movida continua à vista enquanto a lista se redesenha.
  let follow = null;
  async function place(id, payload) {
    try {
      const { position, total, groupId, message } = await send("tabs.place", payload);
      follow = { id, until: performance.now() + FOLLOW_MS };
      const group = groups.get(groupId);
      if (group?.collapsed) await fold(group, false);
      ctx.say(group ? t("movedInGroup", position, total, group.title || t("untitled")) : t("movedTo", position, total));
      if (message) notify(message);
    } catch (error) { fail(error); }
  }
  // Uma tecla por vez, sempre a partir de onde a aba está de verdade. A tecla presa não faz fila.
  let moves = Promise.resolve();
  let moving = 0;
  function nudge(tab, step, repeated) {
    if (repeated && moving) return;
    moving += 1;
    moves = moves.then(async () => {
      const { windowId } = await chrome.tabs.get(tab.id);
      const tabs = await chrome.tabs.query({ windowId });
      const ids = together(tab.id).filter((id) => tabs.some((item) => item.id === id));
      const spot = logic.nextSpot(tabs, ids, tab.id, step);
      if (spot) await place(tab.id, { ids, windowId, ...spot });
    }).catch(fail).finally(() => { moving -= 1; });
  }

  // O lugar debaixo do ponteiro. Metade de cima da linha: antes dela; metade de baixo: depois. Os dois no grupo dela.
  function spotAt(y) {
    const area = list.getBoundingClientRect();
    const inside = Math.min(Math.max(y, area.top + 1), area.bottom - 1);
    const node = document.elementFromPoint(area.left + area.width / 2, inside)?.closest("#tab-list .row[data-tab], #tab-list .group-title");
    if (!node) {
      const last = [...list.querySelectorAll(".row[data-tab], .group-title:not([hidden])")].at(-1);
      const windowId = Number(last.dataset.window) || all.find((tab) => tab.id === Number(last.dataset.tab))?.windowId;
      return { windowId, before: null, groupId: -1, y: last.getBoundingClientRect().bottom, inside: false };
    }
    const box = node.getBoundingClientRect();
    const above = y < box.top + box.height / 2;
    const { tab: id, window: windowId, group } = node.dataset;
    if (id) {
      const tab = all.find((item) => item.id === Number(id));
      if (!tab) return null;
      const line = inWindow(tab.windowId);
      const before = above ? tab.id : line[line.indexOf(tab) + 1]?.id ?? null;
      return { windowId: tab.windowId, before, groupId: tab.groupId, y: above ? box.top : box.bottom, inside: tab.groupId >= 0 };
    }
    const line = inWindow(Number(windowId));
    const first = group ? line.find((tab) => tab.groupId === Number(group)) : line[0];
    const enter = Boolean(group) && !above;
    return { windowId: Number(windowId), before: first?.id ?? null, groupId: enter ? Number(group) : -1, y: group && above ? box.top : box.bottom, inside: enter };
  }
  function grab(event) {
    const row = event.target.closest(".row[data-tab]");
    if (!row || event.button !== 0 || event.pointerType === "touch" || event.target.closest(".row-check, .btn-icon")) return;
    if (event.shiftKey || event.metaKey || event.ctrlKey) return;
    const here = inOrder() && list.contains(row);
    const id = Number(row.dataset.tab);
    let ids = [];
    let spot = null;
    const mark = (value) => list.querySelectorAll(".row[data-tab]").forEach((item) => item.classList.toggle("is-moving", value && ids.includes(Number(item.dataset.tab))));
    drag(event, {
      list: row.closest(".list"), slop: here ? DRAG_SLOP : FAR_SLOP,
      begin() {
        if (!here) { offerOrder(); return false; }
        ids = together(id);
        mark(true);
        return true;
      },
      over: (y) => (spot = spotAt(y)),
      drop() {
        if (!spot) return;
        const { windowId, before, groupId } = spot;
        const line = inWindow(windowId);
        const plan = logic.planMove(line, ids, { before, groupId });
        const same = plan.order.length === line.length && line.every((tab, index) => tab.id === plan.order[index] && (!ids.includes(tab.id) || tab.pinned || tab.groupId === plan.groupId));
        if (!same || !ids.every((item) => plan.order.includes(item))) place(id, { ids, windowId, before, groupId });
      },
      end: () => mark(false),
    });
  }

  // ---------- grupos do navegador ----------
  async function fold(group, value) {
    group.collapsed = value;
    ctx.changed("tabs");
    try { await send("tabs.collapse", { groupId: group.id, value }); } catch (error) { group.collapsed = !value; ctx.changed("tabs"); fail(error); }
  }
  async function editGroup({ id, title: name, color: now }) {
    const color = swatches(t("groupColor"), now);
    const title = await ask({
      title: t("groupEdit"), confirm: t("save"),
      field: { label: t("groupName"), value: name, optional: true },
      content: color.element,
    });
    if (title !== null) run("tabs.editGroup", { groupId: id, title, color: color.value() });
  }
  // foldable: só onde recolher muda o que se vê.
  function groupActions(id, foldable = false) {
    const group = groups.get(id);
    if (!group) return [];
    const ids = all.filter((tab) => tab.groupId === id).map((tab) => tab.id);
    return [
      { label: t("groupEdit"), name: "edit", run: () => editGroup(group) },
      foldable && { label: t(group.collapsed ? "expand" : "collapse"), name: group.collapsed ? "down" : "chevron", run: () => fold(group, !group.collapsed) },
      { label: t("groupSave"), name: "sessions", run: () => run("sessions.save", { name: group.title, windowId: group.windowId, ids }) },
      { label: t("groupUndo"), name: "group", run: () => run("tabs.ungroup", { ids }) },
      { separator: true },
      { label: plural("closeTabs", ids.length), name: "close", danger: true, run: () => run("tabs.close", { ids }) },
    ].filter(Boolean);
  }

  function actionsOf(tab, order) {
    const ids = [tab.id];
    const address = tab.url || tab.pendingUrl;
    const muted = tab.mutedInfo?.muted;
    return [
      { label: t("goToTab"), name: "open", keys: "enter", run: () => activate(tab) },
      { label: t(selected.has(tab.id) ? "deselect" : "select"), name: "check", keys: "space", run: () => toggleSelection(tab) },
      { separator: true },
      order && { label: t("moveUp"), name: "up", keys: "alt+arrowup", run: () => nudge(tab, -1) },
      order && { label: t("moveDown"), name: "down", keys: "alt+arrowdown", run: () => nudge(tab, 1) },
      order && { separator: true },
      { label: t(tab.pinned ? "unpin" : "pin"), name: "pin", keys: "mod+p", run: () => run("tabs.pin", { ids, value: !tab.pinned }) },
      { label: t(muted ? "unmute" : "mute"), name: muted ? "sound" : "mute", keys: "mod+s", run: () => run("tabs.mute", { ids, value: !muted }) },
      { label: t("duplicate"), name: "layers", keys: "mod+d", run: () => run("tabs.duplicate", { id: tab.id }) },
      { label: t("suspendForMemory"), name: "sleep", keys: "mod+e", disabled: tab.active || tab.discarded || tab.audible, run: () => run("tabs.suspend", { ids }) },
      { label: t("keepInSession"), name: "sessions", run: () => ctx.keep(document.querySelector(`.main .row[data-tab="${tab.id}"] .row-main`), ids) },
      { label: t("moveToWindow"), name: "window", keys: "mod+enter", run: () => run("tabs.toWindow", { ids }) },
      tab.groupId >= 0 && { label: t("leaveGroup"), name: "group", keys: "mod+g", run: () => run("tabs.ungroup", { ids }) },
      { label: t("copyAddress"), name: "copy", keys: "mod+u", disabled: !address, run: () => navigator.clipboard.writeText(address).then(() => notify(t("addressCopied")), () => notify(t("copyFailed"), { error: true })) },
      { separator: true },
      { label: t("close"), name: "close", keys: "delete", danger: true, run: () => run("tabs.close", { ids }) },
    ].filter(Boolean);
  }

  // host: mostra o site; tag: mostra o grupo do navegador. Quem já está no título do bloco não se repete na linha.
  // order: a linha está na ordem do navegador e pode mudar de lugar.
  function row(tab, { host = true, tag = true, order = false } = {}) {
    const title = tab.title || tab.url || t("newTab");
    const address = hostOf(tab.url) || tab.url;
    const group = groups.get(tab.groupId);
    const groupName = group && (group.title || t("untitled"));
    const muted = tab.mutedInfo?.muted;
    const isSelected = selected.has(tab.id);
    const marks = [tab.active && t("markActive"), tab.pinned && t("markPinned"), muted && t("markMuted"), tab.discarded && t("markSuspended"), group && t("markGroup", groupName), isSelected && t("markSelected")].filter(Boolean);
    const sub = [group && tag && h("i", { class: "dot", "data-color": group.color, title: t("groupNamed", groupName) }), group && tag && !host && groupName, host && address !== title && address].filter(Boolean);
    const items = () => actionsOf(tab, order);
    const node = h("div", { class: `row${tab.active ? " is-active" : ""}${isSelected ? " is-selected" : ""}${tab.discarded ? " is-suspended" : ""}`, "data-tab": tab.id },
      h("input", { type: "checkbox", class: "row-check", "data-act": "check", checked: isSelected, tabIndex: -1, "aria-label": t("selectNamed", title), onclick: (event) => { if (event.shiftKey) { event.preventDefault(); selectRange(tab, node); } }, onchange: () => toggleSelection(tab) }),
      h("button", {
        type: "button", class: "row-main", "data-act": "main", title: `${title}\n${tab.url}`, "aria-current": tab.active ? "true" : null,
        onclick: (event) => { if (event.shiftKey) selectRange(tab, node); else if (event.metaKey || event.ctrlKey) toggleSelection(tab); else activate(tab); },
        onauxclick: (event) => { if (event.button === 1) run("tabs.close", { ids: [tab.id] }); },
      },
        favicon(tab.url),
        h("span", { class: "row-text" }, h("span", { class: "row-title" }, title), sub.length > 0 && h("span", { class: "row-sub" }, sub)),
        marks.length > 0 && h("span", { class: "sr-only" }, marks.join(", ")),
        tab.pinned && icon("pin"), tab.discarded && icon("sleep")),
      (tab.audible || muted) && button(t(muted ? "unmuteNamed" : "muteNamed", title), { name: muted ? "mute" : "sound", iconOnly: true, class: "is-lit", "data-act": "sound", onclick: () => run("tabs.mute", { ids: [tab.id], value: !muted }) }),
      h("div", { class: "row-end" },
        h("span", { class: "row-time" }),
        h("div", { class: "row-actions" },
          button(t("moreActions", title), { name: "more", iconOnly: true, "data-act": "more", "aria-haspopup": "menu", onclick: (event) => menu(event.currentTarget, items()) }),
          button(t("closeNamed", title), { name: "close", iconOnly: true, "data-act": "close", onclick: () => run("tabs.close", { ids: [tab.id] }) }))));
    return describe(node, { verb: t("goToTab"), items, range: (from) => selectRange(tab, node, from), nudge: (step, repeated) => (order ? nudge(tab, step, repeated) : offerOrder()) });
  }

  // Linhas já desenhadas, por aba. Só é refeita a que mudou em algo que aparece ou que os botões usam.
  function createRows() {
    const drawn = new Map();
    return {
      draw(tab, shape = {}) {
        const group = groups.get(tab.groupId);
        const facts = [tab.title, tab.url, tab.pendingUrl, tab.favIconUrl, tab.windowId, tab.active, tab.pinned, tab.audible, tab.mutedInfo?.muted, tab.discarded, tab.groupId, group?.title, group?.color, selected.has(tab.id), shape.host, shape.tag, shape.order];
        let kept = drawn.get(tab.id);
        if (!kept || facts.some((fact, index) => fact !== kept.facts[index])) {
          const node = row(tab, shape);
          kept = { facts, node, time: node.querySelector(".row-time") };
          drawn.set(tab.id, kept);
        }
        // O tempo passa sem que a aba mude: troca só o texto.
        const since = tab.active ? t("now") : formatSince(tab.lastAccessed);
        if (kept.time.textContent !== since) kept.time.textContent = since;
        return kept.node;
      },
      keep(tabs) { const alive = new Set(tabs.map((tab) => tab.id)); for (const id of drawn.keys()) if (!alive.has(id)) drawn.delete(id); },
    };
  }
  let opened = false;

  function sections(tabs) {
    if (view.groupBy === "site") {
      return [...logic.groupByDomain(tabs)].sort(([siteA, a], [siteB, b]) => Number(siteA === "Outros") - Number(siteB === "Outros") || b.length - a.length)
        .map(([site, items]) => ({ key: site, title: site === "Outros" ? t("otherPages") : site, items, shape: { host: site === "Outros" } }));
    }
    const byWindow = Map.groupBy(tabs, (tab) => tab.windowId);
    // Conta todas as janelas, até as que o filtro esconde: o número de cada uma não muda com o filtro.
    const order = [...new Set(all.map((tab) => tab.windowId))].sort((a, b) => Number(b === ctx.windowId) - Number(a === ctx.windowId) || a - b);
    return order.flatMap((id, index) => (byWindow.has(id) ? windowBlocks(id, id === ctx.windowId ? t("thisWindow") : t("windowNumber", index + 1), byWindow.get(id)) : []));
  }
  // Cada janela vira um bloco com título, seguido de um bloco por grupo e um por sequência de abas soltas.
  // A janela de um espaço leva o nome e a cor dele.
  function windowBlocks(windowId, plain, tabs) {
    const { name: title = plain, color } = ctx.spaces.of(windowId) || {};
    const shape = { tag: false, order: true };
    const data = { window: windowId };
    const blocks = [{ key: `w${windowId}`, title, color, total: tabs.length, items: [], shape, data }];
    for (const tab of tabs.sort((a, b) => a.index - b.index)) {
      const group = groups.get(tab.groupId);
      // Entre dois avisos do navegador, um grupo pode parecer partido: continua um bloco só.
      let block = group ? blocks.find((item) => item.group === group) : !blocks.at(-1).group && blocks.at(-1);
      if (!block) {
        block = group
          ? { key: `g${group.id}`, group, title: group.title || t("untitled"), color: group.color, items: [], shape, data: { ...data, group: group.id } }
          : { key: `w${windowId}-${blocks.length}`, label: t("otherTabs"), items: [], shape };
        blocks.push(block);
      }
      block.items.push(tab);
    }
    // Recolhido no navegador, recolhido aqui. Com filtro ou com seleção dentro, as abas aparecem.
    return blocks.map(({ group, ...block }) => {
      if (!group) return block;
      const folded = group.collapsed && filter === "all" && !block.items.some((tab) => selected.has(tab.id));
      const about = { folded, items: () => groupActions(group.id, true), toggle: () => fold(groups.get(group.id) || group, !folded) };
      return { ...block, total: block.items.length, items: folded ? [] : block.items, about };
    });
  }

  function renderChips(tabs) {
    swap(chips, FILTERS.map(([id, label]) => {
      const count = logic.filterTabs(tabs, id).length;
      if (!count && id !== "all" && id !== filter) return null;
      return h("button", { type: "button", class: "chip", "aria-pressed": String(filter === id), "data-filter": id, "data-act": id, onclick: () => { filter = id; ctx.changed("tabs"); } }, label, h("b", {}, formatNumber(count)));
    }));
  }
  // A barra mora na moldura da tela: a seleção vale também em Tudo e na busca.
  function renderBar({ cleaning = false } = {}) {
    if (!selected.size) {
      const duplicates = cleaning ? logic.duplicateTabs(scoped().filter((tab) => !ctx.spaces.isParked(tab.windowId))).length : 0;
      swap(bar, [duplicates > 0 && button(plural("closeDuplicates", duplicates), { name: "copy", kind: "accent", id: "close-duplicates", onclick: () => run("tabs.closeDuplicates", target()) })]);
      return;
    }
    const ids = [...selected];
    const chosen = all.filter((tab) => selected.has(tab.id));
    const pinned = chosen.every((tab) => tab.pinned);
    const act = async (type, payload) => { if (await run(type, { ids, ...payload })) { ids.forEach((id) => selected.delete(id)); anchor = null; ctx.changed(); } };
    swap(bar, [
      h("strong", { class: "bar-count", role: "status" }, plural("selectedCount", ids.length)),
      button(t("group"), { name: "group", iconOnly: true, onclick: () => act("tabs.group") }),
      button(t(pinned ? "unpin" : "pin"), { name: "pin", iconOnly: true, onclick: () => act("tabs.pin", { value: !pinned }) }),
      button(t("suspend"), { name: "sleep", iconOnly: true, onclick: () => act("tabs.suspend") }),
      button(t("moveToWindow"), { name: "window", iconOnly: true, onclick: () => act("tabs.toWindow") }),
      button(t("keepInSession"), { name: "sessions", iconOnly: true, "aria-haspopup": "menu", onclick: (event) => ctx.keep(event.currentTarget, ids) }),
      button(t("close"), { name: "close", kind: "danger", id: "close-selected", onclick: () => act("tabs.close") }),
      button(t("cancelSelection"), { name: "deselect", iconOnly: true, onclick: clearSelection })]);
  }

  function render() {
    const before = scope();
    const tabs = scoped();
    if (filter !== "all" && !logic.filterTabs(tabs, filter).length) filter = "all";
    const shown = logic.filterTabs(tabs, filter);
    // Só fica selecionado o que está à vista: fechar em lote não pode levar uma aba escondida pelo filtro.
    const visible = new Set(shown.map((tab) => tab.id));
    for (const id of selected) if (!visible.has(id)) drop(id);
    if (scope() !== before) { ctx.changed("tabs"); return; }
    renderChips(tabs);
    list.classList.toggle("is-selecting", selected.size > 0);
    const parts = sections(shown);
    const partial = !opened && shown.length > FIRST_ROWS;
    opened = true;
    if (partial) setTimeout(() => ctx.changed("tabs"));
    const drawn = (partial ? firstRows(parts) : parts).map(({ key, title, label, color, about, data, items, shape, total = title ? items.length : undefined, shown: some = items }) => blocks.draw({ key, title, label, color, about, data, total, rows: some.map((tab) => rows.draw(tab, shape)) }));
    swap(list, drawn.length ? drawn : [empty("tabs", t("noTabs"), t("noTabsHint"))]);
    if (follow && performance.now() < follow.until) list.querySelector(`[data-tab="${follow.id}"]`)?.scrollIntoView({ block: "nearest" });
    rows.keep(shown);
    blocks.keep(parts.map(({ key }) => key));
  }

  for (const name of EVENTS) chrome.tabs[name].addListener(read);
  chrome.tabs.onUpdated.addListener(updated);
  chrome.tabs.onActivated.addListener(activated);
  for (const name of ["onCreated", "onUpdated", "onRemoved"]) chrome.tabGroups[name].addListener(read);

  return {
    element, bar, load, render, renderBar, createRows, grab, groupActions, clearSelection,
    count: () => scoped().length,
    search: (query) => logic.searchTabs(all, query),
    chosen: () => all.filter((tab) => selected.has(tab.id)),
    here: () => all.filter((tab) => !isElsewhere(tab)),
    elsewhere: () => all.filter(isElsewhere),
    groupOf: (tab) => groups.get(tab.groupId),
    showAllWindows: () => setView({ scope: "all" }),
    all: () => all,
  };
}
