importScripts(
  "lib/url.js", "lib/format.js", "lib/tabs-logic.js", "lib/settings.js", "lib/dnr-rules.js", "lib/sessions-logic.js",
  "lib/video-client.js", "lib/tabs-service.js", "lib/sessions-service.js",
);

const DNR_FILTERS_URL = "rules/filters.json";
const DNR_RULES = chrome.declarativeNetRequest;
const DNR_MAX_RULES = 5000;
const VIDEO_SCRIPT_ID = "tab-harbor-video";
const AUTOSAVE_ALARM = "tab-harbor-autosave";

// ---------- indicador no ícone ----------
const badge = { generation: 0, timer: null, heldUntil: 0 };
function scheduleBadgeUpdate() {
  clearTimeout(badge.timer);
  // Enquanto o sinal de um atalho está no ícone, a contagem espera.
  badge.timer = setTimeout(updateBadge, Math.max(100, badge.heldUntil - Date.now()));
}
async function updateBadge() {
  const generation = ++badge.generation;
  try {
    const [tabs, settings] = await Promise.all([chrome.tabs.query({}), TabHarborSettings.getStorage()]);
    if (generation !== badge.generation) return;
    const mode = settings.general.badgeMode;
    for (const tab of tabs.filter((item) => item.active)) {
      // Cada volta espera o navegador; nesse meio-tempo um atalho pode ter posto o sinal dele no ícone.
      if (generation !== badge.generation) return;
      const siblings = tabs.filter((item) => item.windowId === tab.windowId);
      const duplicates = TabHarborTabs.duplicateTabs(siblings).length;
      const count = { duplicates, total: siblings.length }[mode] || 0;
      // A aba pode fechar entre a consulta e a escrita: o erro é esperado e não importa.
      await Promise.allSettled([
        chrome.action.setBadgeText({ tabId: tab.id, text: count ? String(count) : "" }),
        chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#047857" }),
        chrome.action.setBadgeTextColor({ tabId: tab.id, color: "#ffffff" }),
        chrome.action.setTitle({ tabId: tab.id, title: duplicates && mode === "duplicates" ? `Tab Harbor: ${TabHarborFormat.plural(duplicates, "aba duplicada", "abas duplicadas")} nesta janela` : "Tab Harbor" }),
      ]);
    }
  } catch (error) {
    console.warn("Tab Harbor: não foi possível atualizar o indicador.", error.message);
  }
}

// ---------- bloqueio ----------
async function loadFilters() {
  const response = await fetch(chrome.runtime.getURL(DNR_FILTERS_URL));
  if (!response.ok) throw new Error(`Lista de filtros retornou HTTP ${response.status}`);
  return response.json();
}
async function syncDnrRules() {
  try {
    const [settings, filters, existing] = await Promise.all([
      TabHarborSettings.getStorage(),
      loadFilters(),
      DNR_RULES.getDynamicRules(),
    ]);
    const desired = TabHarborDnr.buildRules({
      domains: filters.domains,
      customBlock: settings.adblock.customBlock,
      customAllow: settings.adblock.customAllow,
      pausedSites: settings.adblock.pausedSites,
      enabled: settings.adblock.enabled,
    });
    if (desired.length > DNR_MAX_RULES) throw new Error(`A lista gerou ${desired.length} regras; o limite configurado é ${DNR_MAX_RULES}.`);
    if (TabHarborDnr.rulesSignature(existing) === TabHarborDnr.rulesSignature(desired)) {
      if (settings.adblock.listVersion !== filters.version) await TabHarborSettings.updateStorage({ adblock: { listVersion: filters.version } });
      return;
    }
    await DNR_RULES.updateDynamicRules({
      removeRuleIds: existing.map((rule) => rule.id),
      addRules: desired,
    });
    if (settings.adblock.listVersion !== filters.version) {
      await TabHarborSettings.updateStorage({ adblock: { listVersion: filters.version } });
    }
  } catch (error) {
    console.warn("Tab Harbor: não foi possível sincronizar o bloqueio.", error.message);
  }
}

// Syncs serializados: chamadas concorrentes (install + storage) não disputam as regras.
let dnrSync = Promise.resolve();
function scheduleDnrSync() {
  dnrSync = dnrSync
    .catch(() => {})
    .then(() => syncDnrRules())
    .catch((error) => console.warn("Tab Harbor: não foi possível sincronizar o bloqueio.", error.message));
  return dnrSync;
}

// ---------- vídeo automático nos sites autorizados ----------
async function wantedVideoMatches() {
  const { videoSpeed } = await TabHarborSettings.getStorage();
  if (!videoSpeed.enabled) return [];
  if (videoSpeed.persistent && await chrome.permissions.contains({ origins: TabHarborUrl.ALL_SITES })) return TabHarborUrl.ALL_SITES;
  const sites = Object.keys(videoSpeed.perSite).filter((site) => videoSpeed.perSite[site].enabled);
  const granted = await Promise.all(sites.map((site) => TabHarborVideoClient.hasSite(site)));
  return sites.filter((_, index) => granted[index]).flatMap(TabHarborUrl.originsFor).sort();
}
async function syncVideoScript() {
  const matches = await wantedVideoMatches();
  const [current] = await chrome.scripting.getRegisteredContentScripts({ ids: [VIDEO_SCRIPT_ID] });
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  if (current && same(current.matches, matches) && same(current.js, TabHarborVideoClient.FILES)) return;
  if (current) await chrome.scripting.unregisterContentScripts({ ids: [VIDEO_SCRIPT_ID] });
  if (!matches.length) return;
  await chrome.scripting.registerContentScripts([{
    id: VIDEO_SCRIPT_ID, matches, js: TabHarborVideoClient.FILES, allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true, runAt: "document_idle",
  }]);
  // O registro só vale para páginas novas; as já abertas recebem agora. O controlador ignora injeção repetida.
  const open = await chrome.tabs.query({ url: matches, discarded: false });
  await Promise.allSettled(open.map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: TabHarborVideoClient.FILES })));
}
let videoSync = Promise.resolve();
function scheduleVideoSync() {
  videoSync = videoSync.then(syncVideoScript).catch((error) => console.warn("Tab Harbor: não foi possível sincronizar o vídeo automático.", error.message));
  return videoSync;
}

// ---------- cópia automática das sessões ----------
async function syncAutosave() {
  const { general } = await TabHarborSettings.getStorage();
  const alarm = await chrome.alarms.get(AUTOSAVE_ALARM);
  if (!general.autosave) { if (alarm) await chrome.alarms.clear(AUTOSAVE_ALARM); return; }
  if (alarm?.periodInMinutes !== general.autosaveMinutes) await chrome.alarms.create(AUTOSAVE_ALARM, { periodInMinutes: general.autosaveMinutes });
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTOSAVE_ALARM) TabHarborSessionsService.autosave().catch((error) => console.warn("Tab Harbor: a cópia automática falhou.", error.message));
});

// ---------- mensagens das telas ----------
const SETTINGS_API = {
  update: ({ patch }) => TabHarborSettings.updateStorage(patch),
  replace: ({ settings }) => TabHarborSettings.setStorage(settings),
  "remove-entry": ({ mapPath, entryKey }) => {
    if (mapPath !== "videoSpeed.perSite") throw new Error("Operação de configuração inválida.");
    return TabHarborSettings.removeStorageEntry(mapPath, entryKey);
  },
  "set-list-entry": ({ mapPath, entryValue, enabled }) => {
    if (mapPath !== "adblock.pausedSites") throw new Error("Operação de configuração inválida.");
    return TabHarborSettings.setListEntry(mapPath, entryValue, enabled);
  },
};
const APIS = { tabs: TabHarborTabsService, sessions: TabHarborSessionsService };
async function handleMessage(message) {
  const [area, name] = message.type.split(".");
  if (area === "settings" && Object.hasOwn(SETTINGS_API, name)) return { settings: await SETTINGS_API[name](message) };
  if (Object.hasOwn(APIS, area) && Object.hasOwn(APIS[area], name)) return { result: await APIS[area][name](message.payload || {}) };
  throw new Error("Operação desconhecida.");
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Só páginas da própria extensão mandam ordens; scripts de página não.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) {
    respond({ ok: false, error: "Origem não autorizada." });
    return;
  }
  if (typeof message?.type !== "string") {
    respond({ ok: false, error: "Operação desconhecida." });
    return;
  }
  handleMessage(message).then((data) => respond({ ok: true, ...data }), (error) => respond({ ok: false, error: error.message }));
  return true;
});

// ---------- atalhos de teclado ----------
const VIDEO_COMMANDS = { "video-faster": ["step", 1, { askHere: true }], "video-slower": ["step", -1, { askHere: true }], "video-reset": ["reset"], "video-pip": ["togglePip"], "video-back": ["seek", -10], "video-forward": ["seek", 10] };
async function handleCommand(command, tab) {
  if (Object.hasOwn(VIDEO_COMMANDS, command)) {
    if (!(await TabHarborSettings.getStorage()).videoSpeed.enabled) throw new Error("as ferramentas de vídeo estão desligadas");
    const { frameId, state } = await TabHarborVideoClient.locate(tab.id);
    if (!state.count) throw new Error("nenhum vídeo nesta página");
    const { error } = await TabHarborVideoClient.run(tab.id, frameId, ...VIDEO_COMMANDS[command]);
    if (error) throw new Error(error);
  } else if (command === "save-session") {
    await TabHarborSessionsService.save({ name: `Janela de ${TabHarborFormat.formatDate(Date.now())}`, windowId: tab.windowId });
    await flash("✓");
  } else if (command === "close-duplicates") await TabHarborTabsService.closeDuplicates({ windowId: tab.windowId });
  else if (command === "undo-close") await TabHarborTabsService.undo();
  else if (command === "group-by-site") await TabHarborTabsService.groupBySite({ windowId: tab.windowId });
}
// Sem tela aberta, o ícone é o único lugar para confirmar um atalho. Falhar aqui não desfaz a ação.
async function flash(text) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) return;
    badge.heldUntil = Date.now() + 1500;
    badge.generation += 1; // descarta a contagem que já estava em curso
    scheduleBadgeUpdate();
    await chrome.action.setBadgeText({ tabId: tab.id, text });
  } catch (error) { console.warn("Tab Harbor: não foi possível sinalizar no ícone.", error.message); }
}
chrome.commands.onCommand.addListener((command, tab) => {
  handleCommand(command, tab).catch((error) => { console.warn(`Tab Harbor: atalho ${command}: ${error.message}`); flash("!"); });
});

// ---------- ciclo de vida ----------
function syncAll() {
  scheduleBadgeUpdate();
  scheduleDnrSync();
  scheduleVideoSync();
  syncAutosave().catch((error) => console.warn("Tab Harbor: não foi possível agendar a cópia automática.", error.message));
}
chrome.runtime.onInstalled.addListener(() => {
  // A 1.x registrava o script de vídeo com outro nome.
  chrome.scripting.unregisterContentScripts({ ids: ["tab-harbor-persistent-video"] }).catch(() => {});
  TabHarborSessionsService.list().catch((error) => console.warn("Tab Harbor: migração das sessões falhou.", error.message));
});
// Vazio de propósito: ter o ouvinte faz o navegador acordar este arquivo ao abrir, e o syncAll() do fim roda.
chrome.runtime.onStartup.addListener(() => {});
chrome.permissions.onAdded.addListener(scheduleVideoSync);
chrome.permissions.onRemoved.addListener(scheduleVideoSync);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[TabHarborSettings.STORAGE_KEY]) syncAll();
});
for (const event of ["onCreated", "onActivated", "onRemoved", "onMoved", "onAttached", "onDetached"]) chrome.tabs[event].addListener(scheduleBadgeUpdate);
chrome.tabs.onUpdated.addListener((tabId, change) => { if (change.url || change.status === "complete") scheduleBadgeUpdate(); });
syncAll();
