// Moldura do popup e do painel lateral: busca, listas, ferramentas, rodapé e teclado.
import { KEYWORD, ask, button, createBlocks, detailsOf, empty, explain, fail, formatList, formatNumber, formatRate, h, icon, keyHint, line, matches, menu, notify, rowId, run, spokenKeys, swap, t, tell } from "./dom.js";
import { createArchive } from "./archive.js";
import { createClosed } from "./closed.js";
import { createHome } from "./home.js";
import { createSessions } from "./sessions.js";
import { createShield } from "./shield.js";
import { createSpaces } from "./spaces.js";
import { createTabs } from "./tabs.js";
import { createVideo } from "./video.js";

const settingsApi = globalThis.TabHarborSettings;
const commands = globalThis.TabHarborActions;
const { hostOf } = globalThis.TabHarborUrl;
// Popup e painel lembram cada um o seu lugar: andar pelas listas do popup não tira o painel de onde ele estava.
const PLACE_KEY = document.body.dataset.surface === "panel" ? "tabHarborPanelPlace" : "tabHarborPlace";
const MAX_RESULTS = 60;
const MINUTE_MS = 60000;

const ctx = {
  surface: document.body.dataset.surface,
  settings: settingsApi.getDefaults(),
  windowId: null,
  tab: null,
  // Sem origem, mudou algo que vale para todas as listas (preferências, por exemplo).
  changed(source) {
    if (pressing) { waiting.add(source); return; }
    renderNav();
    if (!source || source === current || current === "all" || search.value.trim()) renderCurrent();
  },
  // Uma ferramenta avisa que a ação principal dela mudou de nome.
  primaryChanged: () => renderFoot(),
  go: (id) => go(id),
  // Sai da busca e mostra a lista inteira.
  reveal(id) { search.value = ""; go(id); },
  keysOf: (id) => keysOf(id),
  keep: (anchor, ids) => sections.sessions.keep(anchor || actionsButton, ids),
  searching: () => Boolean(search.value.trim()),
  // Para quem usa leitor de tela: o resultado de uma ação que só se vê na lista.
  say: (text) => { said.textContent = text; },
  openOptions(section = "") {
    chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${section ? `#${section}` : ""}`) });
    if (ctx.surface === "popup") window.close();
  },
};
const spaces = ctx.spaces = createSpaces(ctx);
const tabs = createTabs(ctx);
const closed = createClosed(ctx);
const sections = { all: createHome(ctx, tabs), tabs, sessions: createSessions(ctx), spaces, archive: createArchive(ctx), video: createVideo(ctx), shield: createShield(ctx) };
// Listas: têm busca e ficam nos botões do alto. Ferramentas: abrem pelo menu, pela busca ou pelo atalho.
const LISTS = [["all", t("everything"), t("searchAll")], ["tabs", t("tabs"), t("searchTabs")], ["sessions", t("sessions"), t("searchSessions")], ["spaces", t("spaces"), t("searchSpaces")], ["archive", t("archive"), t("searchArchive")]];
const TOOLS = [["video", t("video")], ["shield", t("blocking")]];
const PLACES = [...LISTS, ...TOOLS];
const isTool = (id) => TOOLS.some(([tool]) => tool === id);
// O que a busca não conseguiu ler: sem este aviso, "nada encontrado" seria mentira.
const SOURCES = [["sessions", t("sessions"), sections.sessions.source], ["spaces", t("spaces"), spaces.source], ["archive", t("archive"), sections.archive.source], ["closed", t("recentlyClosed"), closed.source]];
const keysOf = (id) => `mod+${PLACES.findIndex(([place]) => place === id) + 1}`;

let pressing = false;
const waiting = new Set();
const remembered = localStorage.getItem(PLACE_KEY);
// O popup abre sempre em uma lista; o painel, que fica ao lado da página, volta aonde estava.
let current = (ctx.surface === "panel" ? PLACES : LISTS).some(([id]) => id === remembered) ? remembered : "all";
let lastList = isTool(current) ? "all" : current;

// ---------- ações da busca ----------
function openPanel() {
  chrome.sidePanel.open({ windowId: ctx.windowId }).then(() => window.close(), fail);
}
function actions() {
  const windowId = ctx.windowId;
  // As abas são lidas de novo na hora de agir: a lista pode ter mudado desde que a busca foi desenhada.
  const now = () => ({ tabs: tabs.all(), windowId });
  // Salvar usa o nome já escrito em Sessões, quando há um.
  const own = { saveWindow: () => sections.sessions.save(windowId), saveAll: () => sections.sessions.save() };
  const shared = commands.available(now()).map((action) => ({ ...action, run: own[action.id] || (() => (action.apply ? action.apply().catch(fail) : run(action.type, action.payload(now())))) }));
  const video = ctx.settings.videoSpeed;
  return [
    ...shared,
    { label: t("newSpace"), icon: "spaces", words: t("actNewSpaceWords"), run: () => spaces.startNew() },
    { label: t("recentlyClosed"), icon: "clock", words: t("actUndoWords"), run: () => closed.open(menuButton) },
    { label: t("actVideo"), icon: "video", words: t("actVideoWords"), run: () => go("video"), keys: keysOf("video") },
    ...(video.enabled ? video.presets.map((rate) => ({ label: t("actVideoRate", formatRate(rate)), icon: "video", words: t("actVideoRateWords", rate), run: () => sections.video.quick("setRate", rate) })) : []),
    video.enabled && { label: t("actPip"), icon: "pip", words: t("actPipWords"), run: () => sections.video.quick("togglePip") },
    { label: t("actShield"), icon: "shield", words: t("actShieldWords"), run: () => go("shield"), keys: keysOf("shield") },
    sections.shield.canPause() && { label: t("actPause"), icon: "shield", words: t("actPauseWords"), run: () => sections.shield.pauseHere() },
    ctx.surface === "popup" && { label: t("actPanel"), icon: "panel", words: t("actPanelWords"), run: openPanel },
    { label: t("shortcuts"), icon: "keyboard", words: t("actShortcutsWords"), run: showShortcuts, keys: "?" },
    { label: t("actOptions"), icon: "settings", words: t("actOptionsWords"), run: () => ctx.openOptions(), keys: "mod+," },
  ].filter(Boolean);
}

// ---------- moldura ----------
const search = h("input", { type: "search", id: "search", "aria-describedby": "search-help", autocomplete: "off", spellcheck: false, autofocus: true, oninput: () => { sections.all.finishWelcome(); resultList.scrollTop = 0; renderCurrent(); } });
const searchBox = h("div", { class: "search" }, icon("search"), search, h("span", { id: "search-help", class: "sr-only" }, t("searchHelp")));
const placeName = h("h2", {});
const placeSite = h("span", {});
const placeBox = h("div", { class: "place" }, button(t("back"), { name: "left", iconOnly: true, id: "back", "aria-keyshortcuts": spokenKeys("escape"), onclick: () => go(lastList) }), placeName, placeSite);
const nav = h("nav", { class: "nav", "aria-label": t("sections") });
// Recebe o foco ao abrir uma ferramenta: dali, Enter e as teclas dela já valem.
const main = h("main", { class: "main", tabIndex: -1 });
const primary = h("button", { type: "button", class: "btn", id: "primary", onclick: () => primaryOf()?.run() }, h("span", {}), keyHint("enter"));
const actionsButton = h("button", { type: "button", class: "btn", id: "open-actions", "aria-haspopup": "menu", "aria-keyshortcuts": spokenKeys("mod+k"), onclick: openActions }, h("span", {}, t("actions")), keyHint("mod+k"));
const menuButton = h("button", { type: "button", class: "btn", id: "open-menu", "aria-haspopup": "menu", "aria-label": t("menu"), onclick: openMenu }, h("span", { class: "foot-mark" }), h("span", { class: "foot-name" }, t("menu")), icon("down"));
const resultList = h("div", { class: "list" });
const said = h("div", { class: "sr-only", id: "said", role: "status" });
const results = h("section", { class: "section", "aria-label": t("searchResults") }, resultList);
document.querySelector("#app").replaceChildren(
  h("header", { class: "top" }, h("h1", { class: "sr-only" }, "Tab Harbor"), searchBox, placeBox),
  nav, main,
  // Antes da barra: o aviso sobe por cima da lista e nunca cobre os botões de baixo.
  h("div", { id: "toasts", role: "status", "aria-live": "polite" }), said,
  tabs.bar,
  h("footer", { class: "foot" }, menuButton, h("span", { class: "foot-gap" }), primary, actionsButton));

function openMenu() {
  menu(menuButton, [
    ...spaces.choices(),
    ...TOOLS.map(([id, label]) => ({ label, name: id, section: id, keys: keysOf(id), run: () => go(id) })),
    { separator: true },
    { label: t("reopenLast"), name: "undo", run: () => run("tabs.undo") },
    { label: t("recentlyClosed"), name: "clock", id: "recently-closed", run: () => closed.open(menuButton) },
    ctx.surface === "popup" && { label: t("openPanel"), name: "panel", id: "open-panel", run: openPanel },
    { separator: true },
    { label: t("shortcuts"), name: "keyboard", keys: "?", run: showShortcuts },
    { label: t("settings"), name: "settings", id: "open-options", keys: "mod+,", run: () => ctx.openOptions() },
  ]);
}
async function showShortcuts() {
  const row = (text, ...keys) => [h("dt", {}, text), h("dd", {}, keys.map((key) => { if (typeof key !== "string") return key; const sign = keyHint(key); sign.removeAttribute("aria-hidden"); return sign; }))];
  const more = await ask({
    title: t("shortcuts"),
    content: h("dl", { class: "keys" },
      row(t("keyMove"), "arrowup", "arrowdown"), row(t("keyRun"), "enter"), row(t("keyActions"), "mod+k"),
      row(t("keyExpand"), "arrowleft", "arrowright"), row(t("keySelect"), "space"), row(t("keyRange"), "shift+arrowup", "shift+arrowdown"), row(t("keyPlace"), "alt+arrowup", "alt+arrowdown"), row(t("keyClose"), "delete"),
      row(t("keyLists"), keysOf(LISTS[0][0]), h("span", {}, "–"), keysOf(LISTS.at(-1)[0])), row(t("keyTools"), ...TOOLS.map(([id]) => keysOf(id))),
      row(t("keyCommands"), ">"), row(t("keyAddress", KEYWORD), h("kbd", {}, KEYWORD)), row(t("keyBack"), "escape")),
    confirm: t("browserShortcuts"), cancel: t("close"),
  });
  if (more) ctx.openOptions("atalhos");
}

const counts = { tabs: tabs.count, sessions: sections.sessions.count, spaces: spaces.count, archive: sections.archive.count };
const navButtons = new Map(LISTS.map(([id, label]) => {
  const count = h("b", {});
  const item = h("button", { type: "button", class: "nav-item", "data-section": id, "aria-keyshortcuts": spokenKeys(keysOf(id)), onclick: () => { go(id); search.focus(); } }, h("span", {}, label), count);
  nav.append(item);
  return [id, { item, count }];
}));
function renderNav() {
  for (const [id, { item, count }] of navButtons) {
    if (id === current) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
    const value = counts[id]?.();
    count.textContent = value ? formatNumber(value) : "";
  }
  // O canto de baixo diz em que espaço a janela está.
  const space = spaces.here();
  const [mark, label] = menuButton.children;
  if (space) mark.dataset.color = space.color; else delete mark.dataset.color;
  label.textContent = space ? space.name : t("menu");
  menuButton.setAttribute("aria-label", space ? t("menuSpace", space.name) : t("menu"));
}
function go(id) {
  if (!isTool(id) || ctx.surface === "panel") localStorage.setItem(PLACE_KEY, id);
  show(id);
}
// Trocar de lista mantém o que foi escrito na busca; abrir uma ferramenta começa do zero.
function show(id) {
  const tool = isTool(id);
  sections[current].hide?.();
  current = id;
  if (tool) search.value = ""; else lastList = id;
  document.body.dataset.place = id;
  const [, label, placeholder] = PLACES.find(([place]) => place === id);
  searchBox.hidden = nav.hidden = tool;
  placeBox.hidden = !tool;
  placeName.textContent = label;
  if (!tool) { search.placeholder = placeholder; search.setAttribute("aria-label", placeholder); }
  renderPlace();
  sections[id].show?.();
  ctx.changed();
  if (tool) main.focus({ preventScroll: true });
  else if (!search.contains(document.activeElement) && !nav.contains(document.activeElement)) search.focus({ preventScroll: true });
}
function renderPlace() { placeSite.textContent = hostOf(ctx.tab?.url); }
let broken = false; // a abertura falhou: a tela com o botão para tentar de novo fica
function renderCurrent() {
  if (broken) return;
  const query = search.value.trim();
  const wanted = query ? results : sections[current].element;
  if (main.firstChild !== wanted) main.replaceChildren(wanted);
  if (query) renderResults(query);
  else sections[current].render();
  const withTabs = current === "all" || current === "tabs";
  if (withTabs) tabs.renderBar({ cleaning: current === "tabs" && !query });
  tabs.bar.hidden = !withTabs;
  renderFoot();
}

// ---------- busca ----------
const resultRows = tabs.createRows();
const resultBlocks = createBlocks();
function searchIn(place) {
  search.focus();
  go(place);
}
function renderResults(query) {
  const onlyActions = query.startsWith(">");
  const inside = (place) => current === "all" || current === place;
  const found = onlyActions || current === "all" ? commands.search(actions(), onlyActions ? query.slice(1) : query) : [];
  const pages = onlyActions || !inside("tabs") ? [] : tabs.search(query);
  const saved = onlyActions || !inside("sessions") ? [] : sections.sessions.search(query);
  const rooms = onlyActions || !inside("spaces") ? [] : spaces.search(query);
  const kept = onlyActions || !inside("archive") ? [] : sections.archive.search(query);
  const gone = onlyActions || current !== "all" ? [] : closed.search(query);
  // O que está selecionado aparece sempre: uma ação em lote não pode levar uma aba que ninguém vê.
  const hidden = inside("tabs") ? tabs.chosen().filter((tab) => !pages.includes(tab)) : [];
  const block = (key, title, items, make) => {
    if (!items.length) return null;
    const rows = items.slice(0, MAX_RESULTS).map(make);
    if (items.length > MAX_RESULTS) rows.push(h("p", { class: "note" }, t("showingSome", MAX_RESULTS, formatNumber(items.length))));
    return resultBlocks.draw({ key, title, total: items.length, rows });
  };
  const act = (action) => () => { search.value = ""; search.focus(); renderCurrent(); action.run(); };
  const blocks = [
    block("tabs", t("tabs"), pages, (tab) => resultRows.draw(tab)),
    block("actions", t("actions"), found, (action) => line(`acao-${action.label}`, { label: action.label, name: action.icon, keys: action.keys, verb: t("runAction"), run: act(action) })),
    block("spaces", t("spaces"), rooms, spaces.found),
    block("sessions", t("sessions"), saved, sections.sessions.found),
    block("archive", t("archive"), kept, sections.archive.found),
    block("closed", t("recentlyClosed"), gone, closed.found),
    block("chosen", t("alsoSelected"), hidden, (tab) => resultRows.draw(tab)),
  ].filter(Boolean);
  const lost = onlyActions ? [] : SOURCES.filter(([id, , source]) => (current === "all" || current === id) && source.failed()).map(([, label]) => label);
  const nothing = () => {
    if (lost.length && current !== "all") return sections[current].source.screen();
    if (onlyActions) return empty("search", t("nothingFound"), t("noActionMatch", query.slice(1).trim()));
    if (current === "all") return empty("search", t("nothingFound"), t("noMatch", query));
    return empty("search", t("nothingFound"), { tabs: t("noTabMatch", query), sessions: t("noSessionMatch", query), spaces: t("noSpaceMatch", query), archive: t("noArchiveMatch", query) }[current], button(t("searchAll"), { name: "search", id: "search-all", onclick: () => searchIn("all") }));
  };
  resultList.classList.toggle("is-selecting", tabs.chosen().length > 0);
  const missed = lost.length > 0 && (blocks.length > 0 || current === "all") && h("div", { class: "notice", role: "status" }, t("searchMissed", formatList(lost)));
  swap(resultList, [missed, ...(blocks.length ? blocks : [nothing()])]);
  resultRows.keep([...pages, ...hidden]);
}

// ---------- linha marcada e rodapé ----------
const rowsNow = () => [...main.querySelectorAll(".row")];
const idOf = (row) => rowId(row.closest("[data-tab], [data-session], [data-row]"));
// A última linha em foco. Vale também com o foco nos botões do rodapé e nos menus, que agem sobre ela.
let held = null;
document.addEventListener("focusin", ({ target }) => {
  const row = target.closest(".row");
  if (row && main.contains(row)) held = idOf(row);
  else if (!target.closest(".foot, .menu, .dialog, #toasts")) held = null;
  renderFoot();
});
// A linha marcada ou, com o foco na busca, a primeira que leva a outro lugar.
function targetRow() {
  if (isTool(current)) return null;
  const marked = held !== null && rowsNow().find((row) => idOf(row) === held);
  if (marked) return marked;
  return (!search.value.trim() && main.querySelector(".row:not(.is-active)")) || main.querySelector(".row");
}
function primaryOf() {
  const own = broken || search.value.trim() ? null : sections[current].primary?.();
  if (own) return own;
  const row = targetRow();
  if (row) return { verb: detailsOf(row).verb, run: () => row.querySelector(".row-main").click() };
  // Tela vazia ou com falha: Enter faz o que o botão dela oferece.
  const offer = main.querySelector(".empty .btn");
  return offer && { verb: offer.textContent, run: () => offer.click() };
}
const actionsNow = () => (isTool(current) ? sections[current].actions() : detailsOf(targetRow())?.items?.() || []);
function renderFoot() {
  const row = targetRow();
  for (const old of main.querySelectorAll(".is-target")) if (old !== row) old.classList.remove("is-target");
  row?.classList.add("is-target");
  const action = primaryOf();
  primary.hidden = !action;
  if (action && primary.firstChild.textContent !== action.verb) primary.firstChild.textContent = action.verb;
  actionsButton.disabled = !actionsNow().length;
}
function openActions() {
  const items = actionsNow();
  if (items.length) menu(actionsButton, items);
}
main.addEventListener("pointerdown", tabs.grab);
main.addEventListener("contextmenu", (event) => {
  const row = event.target.closest(".row, .group-title");
  const items = row && detailsOf(row)?.items?.();
  if (!items) return;
  event.preventDefault();
  // A tecla de menu não tem posição do mouse: o menu sai da própria linha.
  const point = event.pointerType ? { x: event.clientX, y: event.clientY } : null;
  const open = () => menu(row.querySelector("[aria-haspopup=menu]") || row.querySelector(".row-main"), items, point);
  // No Mac o aviso chega com o botão ainda apertado, e soltar fecharia o menu recém-aberto.
  if (event.buttons) document.addEventListener("pointerup", () => setTimeout(open), { once: true }); else open();
});

// ---------- teclado ----------
const TYPED = "input:not([type=checkbox], [type=range]), select, textarea";
function runByKey(event, items) {
  const hit = items.find((item) => item.keys && !item.disabled && matches(event, item.keys));
  if (!hit) return false;
  event.preventDefault();
  // A tecla presa não repete a ação: fecharia uma aba atrás da outra.
  if (!event.repeat || /^arrow/.test(hit.keys)) hit.run();
  return true;
}
function moveBy(event, rows, index) {
  const at = index >= 0 ? index : rows.indexOf(targetRow());
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: index >= 0 ? 0 : null, End: index >= 0 ? rows.length - 1 : null }[event.key];
  if (next == null || !rows.length) return false;
  event.preventDefault();
  if (next < 0) { search.focus(); return true; }
  const row = rows[Math.min(next, rows.length - 1)];
  row.querySelector(".row-main").focus();
  // Com Shift, a seleção acompanha o foco.
  if (event.shiftKey && index >= 0) detailsOf(row).range?.(rows[index]);
  return true;
}
function keyInTool(event, active) {
  if (event.key === "Escape") { event.preventDefault(); go(lastList); return; }
  // Os controles da própria tela usam estas teclas primeiro.
  const own = event.key === "Enter" || event.key === " " ? active.matches("button, input") : event.key.startsWith("Arrow") && active.matches("[type=range]");
  if (own || event.metaKey || event.ctrlKey) return;
  if (event.key === "Enter") { event.preventDefault(); if (!event.repeat) primaryOf()?.run(); } else runByKey(event, sections[current].actions());
}
document.addEventListener("keydown", (event) => {
  // Durante a composição de um acento ou ideograma, as teclas pertencem ao teclado do sistema.
  if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open], .menu:popover-open")) return;
  const active = document.activeElement;
  const wanted = PLACES.find(([id]) => matches(event, keysOf(id)));
  if (wanted) { event.preventDefault(); go(wanted[0]); return; }
  if (matches(event, "mod+k")) { event.preventDefault(); openActions(); return; }
  if (matches(event, "mod+,")) { event.preventDefault(); ctx.openOptions(); return; }
  if (active !== search && active.matches(TYPED)) return;
  if (event.key === "?" && !search.value) { event.preventDefault(); showShortcuts(); return; }
  if (isTool(current)) { keyInTool(event, active); return; }

  const rows = rowsNow();
  const row = active.closest(".row");
  const index = rows.indexOf(row);
  if (event.key === "Escape") {
    if (search.value) { event.preventDefault(); search.value = ""; search.focus(); renderCurrent(); } else if (tabs.clearSelection()) event.preventDefault();
    return;
  }
  const onRow = index >= 0 && active.matches(".row-main");
  if (active !== search && !onRow && active !== document.body && active !== main) return;
  if (event.key === "Enter" && !onRow && !event.metaKey && !event.ctrlKey) { event.preventDefault(); if (!event.repeat) primaryOf()?.run(); return; }
  const about = detailsOf(targetRow());
  if (event.altKey) {
    if (!onRow || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    about.nudge?.(event.key === "ArrowUp" ? -1 : 1, event.repeat);
    return;
  }
  if (moveBy(event, rows, index)) return;
  if (event.metaKey || event.ctrlKey) { if (about?.items) runByKey(event, about.items()); return; }
  if (!onRow) return;
  // Shift+Espaço seleciona até aqui; no botão, ele ativaria a aba.
  if (event.key === " " && event.shiftKey) { event.preventDefault(); if (!event.repeat) about.range?.(); return; }
  if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && about.expand) { event.preventDefault(); about.expand(event.key === "ArrowRight"); return; }
  // Enter na linha é o clique dela.
  if (event.key !== "Enter" && about.items && runByKey(event, about.items())) return;
  // Digitar em uma linha continua a busca.
  if (event.key.length === 1 && event.key !== " ") search.focus();
});

// ---------- estado vivo ----------
// Redesenhar com o botão do mouse apertado perderia o clique ou o arraste: a mudança espera soltar.
function release() {
  if (!pressing) return;
  pressing = false;
  setTimeout(() => {
    const sources = [...waiting];
    waiting.clear();
    if (sources.includes(undefined)) ctx.changed(); else sources.forEach((source) => ctx.changed(source));
  });
}
document.addEventListener("pointerdown", () => { pressing = true; }, true);
// No Mac, o menu do botão direito fica com o pointerup: sem contextmenu a tela esperaria até o clique seguinte.
for (const type of ["pointerup", "pointercancel", "contextmenu"]) document.addEventListener(type, release, true);
window.addEventListener("blur", release);
async function readTab() {
  const [tab] = await chrome.tabs.query({ active: true, windowId: ctx.windowId });
  ctx.tab = tab || null;
}
async function tabChanged() {
  await readTab();
  renderPlace();
  sections[current].tabChanged?.();
}
function applySettings(settings) {
  ctx.settings = settings;
  globalThis.TabHarborTheme.set(settings.general.theme);
}
chrome.tabs.onActivated.addListener(({ windowId }) => { if (windowId === ctx.windowId) tabChanged().catch(fail); });
chrome.tabs.onUpdated.addListener((id, change) => { if (id === ctx.tab?.id && (change.status === "complete" || change.url)) tabChanged().catch(fail); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[settingsApi.STORAGE_KEY]) return;
  applySettings(settingsApi.migrate(changes[settingsApi.STORAGE_KEY].newValue));
  ctx.changed();
});
// "5 min" vira "6 min" sem ninguém mexer em nada.
setInterval(() => { if (!document.hidden && !isTool(current) && !document.querySelector(".menu")) ctx.changed(); }, MINUTE_MS);

async function start() {
  // As respostas já foram pedidas em ui/early.js, antes de este arquivo carregar.
  const early = globalThis.TabHarborEarly;
  const [settings, { id }, [tab]] = await Promise.all([settingsApi.getStorage(), early.window, early.active, tabs.load(early)]);
  ctx.windowId = id;
  ctx.tab = tab || null;
  applySettings(settings);
  show(current); // sem guardar: o popup, que abre sempre em uma lista, apagaria o lugar do painel
  // Dados secundários não atrasam a primeira pintura, e cada seção mostra a própria falha: a das fechadas há pouco
  // aparece na busca e ao abrir o menu delas.
  await Promise.all([sections.sessions.load(), spaces.load(), sections.archive.load(), sections.shield.load(), closed.load().catch(() => {})]);
  ctx.changed();
  document.body.dataset.ready = "true";
  const notice = await globalThis.TabHarborNotice.take().catch(() => null);
  if (notice) tell(notice);
  globalThis.TabHarborNotice.watch(tell);
}
start().catch((error) => {
  broken = true;
  main.replaceChildren(empty("layers", t("errOpen"), explain(error), button(t("tryAgain"), { name: "undo", kind: "primary", onclick: () => location.reload() })));
  renderFoot();
});
