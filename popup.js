const tabList = document.querySelector("#tab-list");
const tabCount = document.querySelector("#tab-count");
const refreshButton = document.querySelector("#refresh");
const searchInput = document.querySelector("#search");
const duplicateNotice = document.querySelector("#duplicate-notice");
const duplicateCount = document.querySelector("#duplicate-count");
const closeDuplicatesButton = document.querySelector("#close-duplicates");
const saveSessionButton = document.querySelector("#save-session");
const sessionList = document.querySelector("#session-list");
const sessionCount = document.querySelector("#session-count");
const tabsView = document.querySelector("#tabs-view");
const sessionsView = document.querySelector("#sessions-view");
const toolsView = document.querySelector("#tools-view");
const viewButtons = [...document.querySelectorAll(".view-tab")];
const scanVideoButton = document.querySelector("#scan-video");
const applyVideoButton = document.querySelector("#apply-video");
const resetVideoButton = document.querySelector("#reset-video");
const rateValue = document.querySelector("#rate-value");
const videoState = document.querySelector("#video-state");
const videoHelp = document.querySelector("#video-help");
const liveNotice = document.querySelector("#live-notice");
const rememberSite = document.querySelector("#remember-site");
const adblockToggle = document.querySelector("#adblock-toggle");
const adblockState = document.querySelector("#adblock-state");

let allTabs = [];
let visibleTabs = [];
let selectedIndex = -1;
let currentVideoState = null;
let selectedRate = 1;
let videoSettings = TabHarborSettings.getDefaults().videoSpeed;
const collapsedGroups = new Set();
const FALLBACK_ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23dbeafe'/%3E%3Cpath d='M9 16h14M16 9v14' stroke='%232563eb' stroke-width='2.5' stroke-linecap='round'/%3E%3C/svg%3E";
const SESSION_KEY = "tabHarborSessions";
const { formatRate, formatDate } = TabHarborFormat;

function announce(message) { document.querySelector("#status-message").textContent = message; }
function getTabLabel(tab) { return tab.title || tab.url || "Nova aba"; }
function getFilteredTabs() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  if (!query) return allTabs;
  return allTabs.filter((tab) => `${getTabLabel(tab)} ${tab.url || ""}`.toLocaleLowerCase().includes(query));
}

function updateDuplicateNotice() {
  const count = TabHarborTabs.duplicateTabs(allTabs).length;
  duplicateNotice.hidden = count === 0;
  duplicateCount.textContent = `${count} ${count === 1 ? "duplicada encontrada" : "duplicadas encontradas"}`;
}

function createTabItem(tab, index) {
  const button = document.createElement("button");
  button.className = `tab-item${tab.active ? " is-active" : ""}`;
  button.type = "button";
  button.setAttribute("role", "treeitem");
  button.setAttribute("aria-level", "2");
  button.tabIndex = -1;
  button.dataset.index = index;
  button.id = `tab-item-${tab.id ?? index}`;
  button.title = getTabLabel(tab);
  button.setAttribute("aria-label", `Ativar aba: ${getTabLabel(tab)}`);
  const favicon = document.createElement("img");
  favicon.className = "favicon";
  favicon.src = tab.favIconUrl || FALLBACK_ICON;
  favicon.alt = "";
  favicon.addEventListener("error", () => { favicon.src = FALLBACK_ICON; }, { once: true });
  const content = document.createElement("span");
  content.className = "tab-content";
  const title = document.createElement("span");
  title.className = "tab-title";
  title.textContent = getTabLabel(tab);
  const url = document.createElement("span");
  url.className = "tab-url";
  url.textContent = tab.url || "Página especial do Chrome";
  content.append(title, url);
  button.append(favicon, content);
  button.addEventListener("click", () => activateTab(tab));
  return button;
}

function activateTab(tab) {
  TabHarborApi.tabsUpdate(tab.id, { active: true })
    .then(() => window.close())
    .catch((error) => announce(`Não foi possível ativar a aba: ${error.message}`));
}

function createGroup(domain, tabs) {
  const group = document.createElement("section");
  group.className = "tab-group";
  group.setAttribute("role", "treeitem");
  group.setAttribute("aria-level", "1");
  group.setAttribute("aria-expanded", String(!collapsedGroups.has(domain)));
  const heading = document.createElement("button");
  heading.className = "group-heading";
  heading.type = "button";
  const groupId = `group-${encodeURIComponent(domain)}`;
  heading.id = `${groupId}-heading`;
  heading.setAttribute("aria-expanded", String(!collapsedGroups.has(domain)));
  heading.setAttribute("aria-controls", groupId);
  heading.innerHTML = `<span class="group-chevron" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></span><span class="group-domain"></span><span class="group-count"></span>`;
  heading.querySelector(".group-domain").textContent = domain;
  heading.querySelector(".group-count").textContent = `${tabs.length}`;
  const items = document.createElement("div");
  items.id = groupId;
  items.className = "group-items";
  items.setAttribute("role", "group");
  items.setAttribute("aria-label", `${domain}, ${tabs.length} ${tabs.length === 1 ? "aba" : "abas"}`);
  tabs.forEach((tab) => items.append(createTabItem(tab, visibleTabs.indexOf(tab))));
  heading.addEventListener("click", () => {
    const restoreFocus = document.activeElement === heading;
    if (collapsedGroups.has(domain)) collapsedGroups.delete(domain); else collapsedGroups.add(domain);
    group.setAttribute("aria-expanded", String(!collapsedGroups.has(domain)));
    renderTabs();
    if (restoreFocus) document.getElementById(`${groupId}-heading`)?.focus();
  });
  group.append(heading, items);
  if (collapsedGroups.has(domain)) group.classList.add("is-collapsed");
  return group;
}

function emptyState(message) {
  const empty = document.createElement("div");
  empty.className = "empty";
  empty.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2.2"/><path d="M12 7.2V20"/><path d="M8 10.5h8"/><path d="M5 15c0 3.5 3.1 5.6 7 5.6s7-2.1 7-5.6"/><path d="M5 15v-2M19 15v-2"/></svg><span></span>`;
  empty.querySelector("span").textContent = message;
  return empty;
}

function renderTabs() {
  visibleTabs = getFilteredTabs();
  updateDuplicateNotice();
  tabList.replaceChildren();
  tabCount.textContent = `${visibleTabs.length} de ${allTabs.length} ${allTabs.length === 1 ? "aba" : "abas"}`;
  if (!visibleTabs.length) {
    tabList.append(emptyState(allTabs.length ? "Nenhuma aba corresponde à busca." : "Nenhuma aba encontrada."));
    selectedIndex = -1;
    return;
  }
  TabHarborTabs.groupByDomain(visibleTabs).forEach((tabs, domain) => tabList.append(createGroup(domain, tabs)));
  updateSelection();
}

function getKeyboardItems() { return [...tabList.querySelectorAll(".tab-item")].filter((item) => !item.closest(".is-collapsed")); }
function updateSelection() {
  const allItems = [...tabList.querySelectorAll(".tab-item")];
  const items = getKeyboardItems();
  if (selectedIndex >= items.length) selectedIndex = items.length - 1;
  allItems.forEach((item) => {
    const isSelected = items[selectedIndex] === item;
    item.classList.toggle("is-selected", isSelected);
    item.setAttribute("aria-selected", String(isSelected));
  });
  if (selectedIndex >= 0 && items[selectedIndex]) searchInput.setAttribute("aria-activedescendant", items[selectedIndex].id);
  else searchInput.removeAttribute("aria-activedescendant");
}
function moveSelection(direction) {
  const items = getKeyboardItems();
  if (!items.length) return;
  selectedIndex = selectedIndex < 0 ? (direction > 0 ? 0 : items.length - 1) : (selectedIndex + direction + items.length) % items.length;
  updateSelection();
  items[selectedIndex].scrollIntoView({ block: "nearest" });
}
function loadTabs() {
  const loading = document.createElement("div");
  loading.className = "status";
  loading.textContent = "Carregando abas...";
  tabList.replaceChildren(loading);
  TabHarborApi.tabsQuery({ currentWindow: true }).then((tabs) => {
    allTabs = tabs || [];
    selectedIndex = -1;
    renderTabs();
  }).catch((error) => {
    allTabs = [];
    renderTabs();
    announce(`Não foi possível carregar as abas: ${error.message}`);
  });
}
function closeDuplicates() {
  const duplicates = TabHarborTabs.duplicateTabs(allTabs);
  if (!duplicates.length) return;
  if (!window.confirm(`Fechar ${duplicates.length} ${duplicates.length === 1 ? "aba duplicada" : "abas duplicadas"}? A aba mais recente de cada grupo será mantida.`)) return;
  TabHarborApi.tabsRemove(duplicates.map((tab) => tab.id)).then(() => {
    announce(`${duplicates.length} ${duplicates.length === 1 ? "aba duplicada fechada" : "abas duplicadas fechadas"}.`);
    loadTabs();
  }).catch((error) => announce(`Não foi possível fechar as duplicadas: ${error.message}`));
}
function loadSessions() {
  return TabHarborApi.storageGet({ [SESSION_KEY]: [] }).then((data) => TabHarborSessions.sanitizeSessions(data[SESSION_KEY]));
}
function getSessions() {
  return loadSessions().then(({ sessions }) => sessions);
}
function setSessions(sessions) {
  return TabHarborApi.storageSet({ [SESSION_KEY]: sessions });
}
async function saveSession() {
  const name = window.prompt("Nome da sessão:", `Sessão ${new Date().toLocaleDateString("pt-BR")}`);
  if (!name || !name.trim()) return;
  let tabs;
  try {
    tabs = await TabHarborApi.tabsQuery({ currentWindow: true });
    allTabs = tabs || [];
    renderTabs();
  } catch (error) {
    announce(`Não foi possível atualizar as abas antes de salvar: ${error.message}`);
    return;
  }
  const session = { id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, name: name.trim(), createdAt: Date.now(), tabs: allTabs.map((tab) => ({ url: tab.url })).filter((tab) => tab.url) };
  TabHarborApi.queueStorage(async () => {
    const sessions = await getSessions();
    const droppedOldest = sessions.length >= 20;
    await setSessions([session, ...sessions].slice(0, 20));
    announce(droppedOldest ? "A sessão mais antiga foi removida para manter o limite de 20." : "Sessão salva.");
    renderSessions();
  }).catch((error) => announce(`Não foi possível salvar a sessão: ${error.message}`));
}
function renderSessions() {
  loadSessions().then(({ sessions, ignored }) => {
    sessionCount.textContent = `${sessions.length}/${TabHarborSessions.MAX_SESSIONS}`;
    if (ignored) announce(`${ignored} sessão${ignored === 1 ? " inválida foi ignorada" : "s inválidas foram ignoradas"}.`);
    sessionList.replaceChildren();
    if (!sessions.length) { sessionList.append(emptyState("Nenhuma sessão salva.")); return; }
    sessions.sort((a, b) => b.createdAt - a.createdAt).forEach((session) => {
      const item = document.createElement("article"); item.className = "session-item";
      const info = document.createElement("div"); info.className = "session-info";
      const name = document.createElement("strong"); name.textContent = session.name;
      const meta = document.createElement("span"); meta.textContent = `${session.tabs.length} ${session.tabs.length === 1 ? "aba" : "abas"} · ${formatDate(session.createdAt)}`;
      info.append(name, meta);
      const actions = document.createElement("div"); actions.className = "session-actions";
      const restore = document.createElement("button"); restore.type = "button"; restore.className = "session-action restore"; restore.textContent = "Restaurar"; restore.setAttribute("aria-label", `Restaurar sessão ${session.name}`); restore.addEventListener("click", () => restoreSession(session));
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "session-action remove"; remove.textContent = "Excluir"; remove.setAttribute("aria-label", `Excluir sessão ${session.name}`); remove.addEventListener("click", () => deleteSession(session.id));
      actions.append(restore, remove); item.append(info, actions); sessionList.append(item);
    });
  }).catch((error) => { sessionList.replaceChildren(Object.assign(document.createElement("div"), { className: "status", textContent: "Não foi possível carregar as sessões." })); announce(`Não foi possível carregar as sessões: ${error.message}`); });
}
function restoreSession(session) {
  const original = Array.isArray(session?.tabs) ? session.tabs : [];
  const urls = original.map((tab) => tab?.url).filter(TabHarborSessions.validUrl);
  const ignored = original.length - urls.length;
  if (!urls.length) { announce("Esta sessão não contém URLs restauráveis."); return; }
  TabHarborApi.windowsCreate({ url: urls })
    .then(() => {
      announce(`${urls.length} ${urls.length === 1 ? "aba restaurada" : "abas restauradas"}${ignored ? `; ${ignored} ignorada${ignored === 1 ? "" : "s"}` : ""}.`);
      setTimeout(() => window.close(), 250);
    })
    .catch((error) => announce(`Não foi possível restaurar as abas válidas: ${error.message}`));
}
function deleteSession(id) {
  if (!window.confirm("Excluir esta sessão salva?")) return;
  TabHarborApi.queueStorage(async () => { const sessions = await getSessions(); await setSessions(sessions.filter((session) => session.id !== id)); announce("Sessão excluída."); renderSessions(); }).catch((error) => announce(`Não foi possível excluir a sessão: ${error.message}`));
}
function showView(view) {
  tabsView.hidden = view !== "tabs";
  sessionsView.hidden = view !== "sessions";
  toolsView.hidden = view !== "tools";
  viewButtons.forEach((button) => { const active = button.dataset.view === view; button.classList.toggle("is-active", active); button.setAttribute("aria-selected", String(active)); button.tabIndex = active ? 0 : -1; });
  if (view === "sessions") renderSessions();
  if (view === "tools") loadToolSettings();
  if (view === "tabs") searchInput.focus();
}

function hostnameForTab(tab) {
  try {
    return tab?.url ? TabHarborUrl.canonicalHostname(new URL(tab.url).hostname) : "";
  } catch {
    return "";
  }
}
function executeInActiveTab(func, args = []) {
  return TabHarborApi.injectAndRun(["lib/live-detect.js", "lib/video-core.js", "content/speed-bridge.js"], func, args);
}
function videoStateInPage() { return globalThis.__tabHarborSpeedBridge ? globalThis.__tabHarborSpeedBridge.state() : { count: 0, videos: [], dominantIndex: -1, url: location.href, title: document.title }; }
function videoRateInPage(rate, options) { return globalThis.__tabHarborSpeedBridge ? globalThis.__tabHarborSpeedBridge.setRate(rate, options) : { count: 0, videos: [] }; }
function videoResetInPage() { return globalThis.__tabHarborSpeedBridge ? globalThis.__tabHarborSpeedBridge.resetRate() : { count: 0, videos: [] }; }
function dominantVideo(state) { return state && state.dominantIndex >= 0 ? state.videos[state.dominantIndex] : null; }
function livePolicyForUrl(url) {
  try {
    return TabHarborVideo.livePolicyFor(videoSettings, url ? TabHarborUrl.canonicalHostname(new URL(url).hostname) : "");
  } catch {
    return videoSettings.livePolicy || "suggest";
  }
}
function currentLivePolicy() { return livePolicyForUrl(currentVideoState?.url); }
function updateLiveNotice(state) {
  const dominant = dominantVideo(state);
  const live = dominant && TabHarborVideo.isLiveVerdict(dominant.live.verdict);
  liveNotice.hidden = !live;
  if (!live) return;
  liveNotice.replaceChildren();
  const policy = livePolicyForUrl(state?.url);
  const message = document.createElement("span");
  message.textContent = policy === "reset"
    ? `Provável transmissão ao vivo (${TabHarborVideo.formatSignals(dominant.live.signals)}); a política mantém 1x.`
    : `Provável transmissão ao vivo (${TabHarborVideo.formatSignals(dominant.live.signals)}).`;
  const actions = document.createElement("div");
  actions.className = "notice-actions";
  const reset = document.createElement("button"); reset.type = "button"; reset.className = "btn btn-ghost"; reset.textContent = "Voltar a 1x"; reset.addEventListener("click", () => applyVideoRate(1, true));
  const force = document.createElement("button"); force.type = "button"; force.className = "btn btn-ghost"; force.textContent = "Aplicar mesmo assim"; force.addEventListener("click", () => applyVideoRate(selectedRate, true));
  actions.append(reset, force);
  liveNotice.append(message, actions);
}
function updateVideoState(state) {
  currentVideoState = state;
  const dominant = dominantVideo(state);
  videoState.textContent = state && state.count ? `${state.count} vídeo${state.count === 1 ? "" : "s"}` : "Nenhum vídeo";
  videoState.classList.toggle("is-on", Boolean(state && state.count));
  videoHelp.textContent = state && state.count ? `Vídeo dominante: ${dominant?.live?.verdict === "unknown" ? "tipo de transmissão desconhecido" : (dominant?.live?.verdict || "pronto")}.` : "Não encontramos um vídeo visível nesta página.";
  if (dominant && Number.isFinite(dominant.playbackRate)) { selectedRate = dominant.playbackRate; rateValue.value = formatRate(selectedRate); rateValue.textContent = formatRate(selectedRate); }
  updateLiveNotice(state);
}
function scanVideo() {
  scanVideoButton.disabled = true; videoState.textContent = "Verificando…";
  executeInActiveTab(videoStateInPage).then(({ result }) => { updateVideoState(result?.result || { count: 0, videos: [] }); scanVideoButton.textContent = "Atualizar vídeos"; }).catch((error) => { videoState.textContent = "Indisponível"; videoHelp.textContent = "Esta página não permite injeção (por exemplo, uma página interna do Chrome)."; announce(error.message); }).finally(() => { scanVideoButton.disabled = false; });
}
function clampSelectedRate(rate) { return TabHarborVideo.clampRate(rate, videoSettings); }
function applyVideoRate(rate = selectedRate, allowLive = false) {
  const dominant = dominantVideo(currentVideoState);
  const decision = allowLive
    ? { apply: true, prompt: false, forceReset: false }
    : TabHarborVideo.decideLiveRate(dominant?.live?.verdict, rate, currentLivePolicy());
  if (decision.forceReset) {
    rate = 1;
    announce("Transmissão provável: a política deste site mantém a velocidade em 1x.");
  } else if (decision.prompt) {
    updateLiveNotice(currentVideoState);
    announce("A página parece ser uma transmissão ao vivo. Escolha uma ação no aviso.");
    return;
  }
  selectedRate = clampSelectedRate(rate);
  rateValue.value = formatRate(selectedRate); rateValue.textContent = formatRate(selectedRate);
  executeInActiveTab(videoRateInPage, [selectedRate, { min: videoSettings.min, max: videoSettings.max }]).then(({ result, tab }) => {
    updateVideoState(result?.result || { count: 0, videos: [] });
    if (tab?.url) {
      const hostname = hostnameForTab(tab);
      if (hostname && rememberSite.checked) {
        // Não grava livePolicy aqui: o merge preserva a política já salva do site (ou cai no default na leitura).
        TabHarborApi.queueStorage(() => TabHarborSettings.updateStorage({ videoSpeed: { perSite: { [hostname]: { rate: selectedRate, enabled: true } } } }));
      } else if (hostname) {
        TabHarborApi.queueStorage(() => TabHarborSettings.removeStorageEntry("videoSpeed.perSite", hostname))
          .catch((error) => announce(`Não foi possível remover a preferência: ${error.message}`));
      }
    }
    announce(`Velocidade ajustada para ${formatRate(selectedRate)}.`);
  }).catch((error) => announce(error.message));
}
function resetVideo() { selectedRate = 1; executeInActiveTab(videoResetInPage).then(({ result }) => { updateVideoState(result?.result || { count: 0, videos: [] }); announce("Velocidade restaurada para 1x."); }).catch((error) => announce(error.message)); }
function loadToolSettings() {
  TabHarborSettings.getStorage().then((settings) => {
    videoSettings = settings.videoSpeed;
    adblockToggle.checked = settings.adblock.enabled;
    adblockState.textContent = settings.adblock.enabled ? "Ativado" : "Desligado";
    adblockState.classList.toggle("is-on", settings.adblock.enabled);
    TabHarborApi.activeTab().then((tab) => { const hostname = hostnameForTab(tab); const saved = hostname && settings.videoSpeed.perSite[hostname]; rememberSite.checked = Boolean(saved); if (saved) { selectedRate = saved.rate; rateValue.value = formatRate(selectedRate); rateValue.textContent = formatRate(selectedRate); } });
  }).catch((error) => announce(`Não foi possível carregar configurações: ${error.message}`));
}
function updateAdblock(enabled) {
  adblockToggle.disabled = true;
  TabHarborSettings.updateStorage({ adblock: { enabled } }).then(() => { adblockState.textContent = enabled ? "Ativado" : "Desligado"; adblockState.classList.toggle("is-on", enabled); announce(enabled ? "Bloqueio básico ativado." : "Bloqueio desativado."); }).catch((error) => { adblockToggle.checked = !enabled; announce(`Não foi possível alterar o bloqueio: ${error.message}`); }).finally(() => { adblockToggle.disabled = false; });
}

searchInput.addEventListener("input", () => { selectedIndex = -1; renderTabs(); });
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowRight") { event.preventDefault(); moveSelection(1); }
  else if (event.key === "ArrowUp" || event.key === "ArrowLeft") { event.preventDefault(); moveSelection(-1); }
  else if (event.key === "Home") { event.preventDefault(); selectedIndex = -1; moveSelection(1); }
  else if (event.key === "End") { event.preventDefault(); selectedIndex = 0; moveSelection(-1); }
  else if (event.key === "Enter") { event.preventDefault(); const item = getKeyboardItems()[selectedIndex]; if (item) activateTab(visibleTabs[Number(item.dataset.index)]); }
  else if (event.key === "Escape") { searchInput.value = ""; selectedIndex = -1; renderTabs(); }
});
viewButtons.forEach((button, index) => {
  button.addEventListener("click", () => showView(button.dataset.view));
  button.addEventListener("keydown", (event) => {
    let next = index;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % viewButtons.length;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + viewButtons.length) % viewButtons.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = viewButtons.length - 1;
    else return;
    event.preventDefault();
    viewButtons[next].focus(); showView(viewButtons[next].dataset.view);
  });
});
refreshButton.addEventListener("click", loadTabs);
closeDuplicatesButton.addEventListener("click", closeDuplicates);
saveSessionButton.addEventListener("click", saveSession);
scanVideoButton.addEventListener("click", scanVideo);
applyVideoButton.addEventListener("click", () => applyVideoRate());
resetVideoButton.addEventListener("click", resetVideo);
document.querySelector("#rate-down").addEventListener("click", () => { selectedRate = clampSelectedRate(selectedRate - videoSettings.step); rateValue.value = formatRate(selectedRate); rateValue.textContent = formatRate(selectedRate); });
document.querySelector("#rate-up").addEventListener("click", () => { selectedRate = clampSelectedRate(selectedRate + videoSettings.step); rateValue.value = formatRate(selectedRate); rateValue.textContent = formatRate(selectedRate); });
document.querySelectorAll("[data-rate]").forEach((button) => button.addEventListener("click", () => { selectedRate = Number(button.dataset.rate); rateValue.value = formatRate(selectedRate); rateValue.textContent = formatRate(selectedRate); applyVideoRate(selectedRate); }));
adblockToggle.addEventListener("change", () => updateAdblock(adblockToggle.checked));
document.querySelector("#open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.querySelector("#open-sidepanel").addEventListener("click", () => chrome.sidePanel?.open?.({ windowId: chrome.windows.WINDOW_ID_CURRENT }).catch((error) => announce(`Não foi possível abrir o painel: ${error.message}`)));
loadTabs();
renderSessions();
