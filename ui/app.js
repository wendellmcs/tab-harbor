// Central de comando: moldura compartilhada pelo popup e pelo painel lateral.
import { button, empty, explain, fail, formatNumber, formatRate, h, icon, run, swap } from "./dom.js";
import { createSessions } from "./sessions.js";
import { createShield } from "./shield.js";
import { createTabs } from "./tabs.js";
import { createVideo } from "./video.js";

const settingsApi = globalThis.TabHarborSettings;
const { fold } = globalThis.TabHarborTabs;
const SECTION_KEY = "tabHarborSection";
const MAX_RESULTS = 60;

const ctx = {
  surface: document.body.dataset.surface,
  settings: settingsApi.getDefaults(),
  windowId: null,
  tab: null,
  // Sem origem, mudou algo que vale para todas as seções (preferências, por exemplo).
  changed(source) {
    if (pressing) { waiting.add(source); return; }
    renderNav();
    if (!source || source === current || search.value.trim()) renderCurrent();
  },
  openOptions(section = "") {
    chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${section ? `#${section}` : ""}`) });
    if (ctx.surface === "popup") window.close();
  },
};
const sections = { tabs: createTabs(ctx), sessions: createSessions(ctx), video: createVideo(ctx), shield: createShield(ctx) };
const NAV = [["tabs", "Abas"], ["sessions", "Sessões"], ["video", "Vídeo"], ["shield", "Bloqueio"]];
let pressing = false;
const waiting = new Set();
let current = NAV.some(([id]) => id === localStorage.getItem(SECTION_KEY)) ? localStorage.getItem(SECTION_KEY) : "tabs";

// ---------- ações da busca ----------
function openPanel() {
  chrome.sidePanel.open({ windowId: ctx.windowId }).then(() => window.close(), fail);
}
function actions() {
  const windowId = ctx.windowId;
  // As abas são lidas de novo na hora de agir: a lista pode ter mudado desde que a busca foi desenhada.
  const { others, audible } = sections.tabs;
  const idsOf = (tabs) => ({ ids: tabs.map((tab) => tab.id) });
  const setTheme = (theme) => settingsApi.updateStorage({ general: { theme } }).catch(fail);
  return [
    ["Salvar esta janela", "sessions", "sessao guardar", () => sections.sessions.save(windowId)],
    ["Salvar todas as janelas", "window", "sessao guardar tudo", () => sections.sessions.save()],
    ["Fechar abas duplicadas", "copy", "repetidas limpar", () => run("tabs.closeDuplicates", { windowId })],
    ["Reabrir abas fechadas", "undo", "desfazer restaurar", () => run("tabs.undo")],
    ["Agrupar abas por site", "group", "organizar dominio", () => run("tabs.groupBySite", { windowId })],
    ["Ordenar abas por título", "sort", "organizar alfabetica", () => run("tabs.sort", { windowId, by: "title" })],
    ["Ordenar abas por site", "globe", "organizar", () => run("tabs.sort", { windowId, by: "site" })],
    ["Reunir todas as janelas nesta", "window", "juntar mesclar", () => run("tabs.merge", { windowId })],
    others().length > 0 && ["Suspender as outras abas", "sleep", "memoria liberar descartar", () => run("tabs.suspend", idsOf(others()))],
    others().length > 0 && ["Fechar as outras abas", "close", "limpar", () => run("tabs.close", idsOf(others()))],
    audible().length > 0 && ["Silenciar todas as abas com som", "mute", "mudo audio", () => run("tabs.mute", { ...idsOf(audible()), value: true })],
    ...(ctx.settings.videoSpeed.enabled ? ctx.settings.videoSpeed.presets.map((rate) => [`Vídeo em ${formatRate(rate)}`, "video", `velocidade ${rate}x`, () => sections.video.quick("setRate", rate)]) : []),
    ctx.settings.videoSpeed.enabled && ["Vídeo em janela flutuante", "pip", "pip picture in picture", () => sections.video.quick("togglePip")],
    sections.shield.canPause() && ["Pausar ou retomar o bloqueio neste site", "shield", "anuncio", () => sections.shield.pauseHere()],
    ctx.surface === "popup" && ["Abrir o painel lateral", "panel", "lado fixo", openPanel],
    ["Tema claro", "bolt", "aparencia branco", () => setTheme("light")],
    ["Tema escuro", "moon", "aparencia preto noite", () => setTheme("dark")],
    ["Abrir configurações", "settings", "opcoes preferencias atalhos exportar", () => ctx.openOptions()],
  ].filter(Boolean).map(([label, name, words, act]) => ({ label, name, haystack: fold(`${label} ${words}`), run: act }));
}

// ---------- moldura ----------
const search = h("input", { type: "search", id: "search", placeholder: "Buscar abas ou ações (> só ações)", "aria-label": "Buscar abas, sessões e ações", "aria-describedby": "search-help", autocomplete: "off", spellcheck: false, autofocus: true, oninput: () => { resultList.scrollTop = 0; renderCurrent(); } });
const nav = h("nav", { class: "nav", "aria-label": "Seções" });
const main = h("main", { class: "main" });
const resultList = h("div", { class: "list" });
const results = h("section", { class: "section", "aria-label": "Resultados da busca" }, resultList);
document.querySelector("#app").replaceChildren(
  h("header", { class: "top" },
    h("h1", { class: "sr-only" }, "Tab Harbor"),
    h("div", { class: "search" }, h("span", { class: "search-mark" }, icon("anchor")), search),
    h("span", { id: "search-help", class: "sr-only" }, "Enter abre o primeiro resultado. Seta para baixo percorre a lista. Comece com > para ver só ações."),
    ctx.surface === "popup" && button("Abrir no painel lateral", { name: "panel", iconOnly: true, id: "open-panel", onclick: openPanel }),
    button("Configurações", { name: "settings", iconOnly: true, id: "open-options", onclick: () => ctx.openOptions() })),
  nav, main,
  h("div", { id: "toasts", role: "status", "aria-live": "polite" }));

const counts = { tabs: () => sections.tabs.count(), sessions: () => sections.sessions.count() };
const navButtons = new Map(NAV.map(([id, label]) => {
  const count = h("b", {});
  const item = h("button", { type: "button", class: "nav-item", "data-section": id, onclick: () => { search.value = ""; go(id); } }, icon(id), h("span", {}, label), count);
  nav.append(item);
  return [id, { item, count }];
}));
function renderNav() {
  for (const [id, { item, count }] of navButtons) {
    if (id === current && !search.value.trim()) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
    const value = counts[id]?.();
    count.textContent = value ? formatNumber(value) : "";
  }
}
function go(id) {
  sections[current].hide?.();
  current = id;
  localStorage.setItem(SECTION_KEY, id);
  sections[id].show?.();
  ctx.changed();
}
function renderCurrent() {
  const query = search.value.trim();
  const wanted = query ? results : sections[current].element;
  if (main.firstChild !== wanted) { main.replaceChildren(wanted); renderNav(); }
  if (query) renderResults(query);
  else sections[current].render();
}

// ---------- busca ----------
function renderResults(query) {
  const onlyActions = query.startsWith(">");
  const words = fold(onlyActions ? query.slice(1) : query).split(/\s+/).filter(Boolean);
  const found = actions().filter((action) => words.every((word) => action.haystack.includes(word)));
  const tabs = onlyActions ? [] : sections.tabs.search(query);
  const saved = onlyActions ? [] : sections.sessions.search(query);
  const line = (id, name, label, sub, act) => h("div", { class: "row", "data-row": id },
    h("button", { type: "button", class: "row-main", "data-act": "main", onclick: act }, icon(name),
      h("span", { class: "row-text" }, h("span", { class: "row-title" }, label), sub && h("span", { class: "row-sub" }, sub))));
  const block = (title, items, make) => items.length > 0 && h("div", { class: "group", role: "group", "aria-label": title },
    h("h2", { class: "group-title" }, title, h("span", {}, formatNumber(items.length))),
    items.slice(0, MAX_RESULTS).map(make),
    items.length > MAX_RESULTS && h("p", { class: "note" }, `Mostrando ${MAX_RESULTS} de ${formatNumber(items.length)}. Escreva mais para filtrar.`));
  const blocks = [
    block("Abas", tabs, sections.tabs.row),
    block("Ações", found, (action) => line(`acao-${action.label}`, action.name, action.label, "", () => { search.value = ""; search.focus(); renderCurrent(); action.run(); })),
    block("Sessões", saved, (session) => line(`sessao-${session.id}`, "sessions", session.name, "Abrir em janela nova", () => sections.sessions.reopen(session))),
  ].filter(Boolean);
  const nothing = () => empty("search", "Nada encontrado", onlyActions ? `Nenhuma ação corresponde a “${query.slice(1).trim()}”. Apague o “>” para buscar também abas e sessões.` : `Nenhuma aba, sessão ou ação corresponde a “${query}”.`);
  swap(resultList, blocks.length ? blocks : [nothing()]);
  resultList.querySelector(".row")?.classList.add("is-target");
}

// ---------- teclado ----------
document.addEventListener("keydown", (event) => {
  // Durante a composição de um acento ou ideograma, as teclas pertencem ao teclado do sistema.
  if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
  const active = document.activeElement;
  if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
    const index = Number(event.key) - 1;
    if (NAV[index]) { event.preventDefault(); search.value = ""; go(NAV[index][0]); }
    if (event.key.toLowerCase() === "k") { event.preventDefault(); search.focus(); search.select(); }
    return;
  }
  if (event.key === "Escape" && search.value) { event.preventDefault(); search.value = ""; search.focus(); renderCurrent(); return; }
  if (event.key === "Enter" && active === search) { event.preventDefault(); main.querySelector(".is-target .row-main")?.click(); return; }
  const rows = [...main.querySelectorAll(".row-main")];
  const index = rows.indexOf(active);
  if (active === search || index >= 0) {
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: index >= 0 ? 0 : null, End: index >= 0 ? rows.length - 1 : null }[event.key];
    if (next != null) {
      event.preventDefault();
      if (next < 0) search.focus(); else rows[Math.min(next, rows.length - 1)]?.focus();
      return;
    }
  }
  // Digitar em uma linha continua a busca.
  if (index >= 0 && event.key.length === 1 && event.key !== " " && !event.altKey) search.focus();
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

async function start() {
  const [settings, currentWindow] = await Promise.all([settingsApi.getStorage(), chrome.windows.getCurrent()]);
  applySettings(settings);
  ctx.windowId = currentWindow.id;
  await Promise.all([readTab(), sections.tabs.load()]);
  go(current);
  // Dados secundários não atrasam a primeira pintura, e cada seção mostra a própria falha.
  await Promise.all([sections.sessions.load(), sections.shield.load()]);
  ctx.changed();
  document.body.dataset.ready = "true";
}
start().catch((error) => { main.replaceChildren(empty("anchor", "Não foi possível abrir", explain(error), button("Tentar de novo", { name: "undo", kind: "primary", onclick: () => location.reload() }))); });
